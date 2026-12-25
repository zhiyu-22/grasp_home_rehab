import { createClient } from 'npm:@supabase/supabase-js@2';

function corsHeaders(req: Request) {
  const origin = req.headers.get('Origin') || '';
  const allowedOrigins = (Deno.env.get('GRASP_ALLOWED_ORIGINS') || '')
    .split(',').map((value) => value.trim()).filter(Boolean);
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '86400',
    'Content-Type': 'application/json',
    'Vary': 'Origin',
  };
  // No wildcard: allow only the exact GitHub Pages/custom-domain origin(s) configured by the operator.
  if (origin && allowedOrigins.includes(origin)) headers['Access-Control-Allow-Origin'] = origin;
  return headers;
}
const json = (req: Request, status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: corsHeaders(req) });

function randomChars(length: number) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // avoid ambiguous I, O, 0, 1
  let out = '';
  while (out.length < length) {
    const bytes = new Uint8Array(length * 2);
    crypto.getRandomValues(bytes);
    for (const b of bytes) {
      if (b < 256 - (256 % alphabet.length)) out += alphabet[b % alphabet.length];
      if (out.length === length) break;
    }
  }
  return out;
}
function randomPin() {
  const max = 100_000_000;
  const range = 0x1_0000_0000;
  const limit = range - (range % max);
  const buf = new Uint32Array(1);
  let n: number;
  do { crypto.getRandomValues(buf); n = buf[0]; } while (n >= limit);
  return String(n % max).padStart(8, '0');
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(req) });
  if (req.method !== 'POST') return json(req, 405, { error: 'Method not allowed' });

  const authHeader = req.headers.get('Authorization') || '';
  const token = authHeader.replace(/^Bearer\s+/i, '');
  if (!token) return json(req, 401, { error: 'Authentication required' });

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const publicKey = Deno.env.get('GRASP_PUBLIC_KEY')!;
  const adminKey = Deno.env.get('GRASP_ADMIN_KEY')!;
  if (!supabaseUrl || !publicKey || !adminKey) {
    return json(req, 500, { error: 'Server is missing required Supabase secrets' });
  }

  const userClient = createClient(supabaseUrl, publicKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const admin = createClient(supabaseUrl, adminKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userResult, error: userError } = await userClient.auth.getUser(token);
  if (userError || !userResult.user) return json(req, 401, { error: 'Invalid session' });
  const actor = userResult.user;

  const { data: actorProfile, error: profileError } = await admin
    .from('profiles')
    .select('id,clinic_id,role,is_active')
    .eq('id', actor.id)
    .single();
  if (profileError || !actorProfile || actorProfile.role !== 'therapist' || !actorProfile.is_active) {
    return json(req, 403, { error: 'Only an active therapist can perform this action' });
  }

  let body: { action?: string; display_name?: string; patient_id?: string };
  try { body = await req.json(); } catch { return json(req, 400, { error: 'Invalid JSON body' }); }

  if (body.action === 'create_patient') {
    const displayName = String(body.display_name || '').trim();
    if (!displayName || displayName.length > 80) return json(req, 400, { error: 'Display name is required (maximum 80 characters)' });

    for (let attempt = 0; attempt < 5; attempt++) {
      const accountCode = `GR-${randomChars(8)}`;
      const initialPin = randomPin();
      const syntheticEmail = `${accountCode.toLowerCase()}@patient.grasp.invalid`;
      const { data: created, error: createError } = await admin.auth.admin.createUser({
        email: syntheticEmail,
        password: initialPin,
        email_confirm: true,
        user_metadata: { account_code: accountCode, account_type: 'patient' },
      });
      if (createError) {
        if (/already|registered|duplicate/i.test(createError.message)) continue;
        return json(req, 400, { error: 'Unable to create patient login. Check Auth password settings and try again.' });
      }
      const newUserId = created.user.id;
      const { error: profileInsertError } = await admin.from('profiles').insert({
        id: newUserId,
        clinic_id: actorProfile.clinic_id,
        role: 'patient',
        display_name: displayName,
        is_active: true,
      });
      if (profileInsertError) {
        await admin.auth.admin.deleteUser(newUserId);
        return json(req, 500, { error: 'Unable to create patient profile' });
      }
      const { data: patient, error: patientInsertError } = await admin.from('patients').insert({
        clinic_id: actorProfile.clinic_id,
        auth_user_id: newUserId,
        account_code: accountCode,
        display_name: displayName,
      }).select('id').single();
      if (patientInsertError) {
        await admin.from('profiles').delete().eq('id', newUserId);
        await admin.auth.admin.deleteUser(newUserId);
        return json(req, 500, { error: 'Unable to create patient record' });
      }
      await admin.from('audit_logs').insert({
        clinic_id: actorProfile.clinic_id,
        actor_user_id: actor.id,
        entity_type: 'patient',
        entity_id: patient.id,
        action: 'create_login',
        details: { account_code: accountCode },
      });
      // PIN is returned once only. Supabase Auth stores the password securely; the app never stores the PIN.
      return json(req, 200, { patient_id: patient.id, account_code: accountCode, initial_pin: initialPin });
    }
    return json(req, 503, { error: 'Could not allocate a unique patient serial. Please try again.' });
  }

  if (body.action === 'reset_pin') {
    const patientId = String(body.patient_id || '');
    if (!patientId) return json(req, 400, { error: 'patient_id is required' });
    const { data: patient, error: patientError } = await admin
      .from('patients')
      .select('id,clinic_id,auth_user_id,account_code')
      .eq('id', patientId)
      .eq('clinic_id', actorProfile.clinic_id)
      .single();
    if (patientError || !patient) return json(req, 404, { error: 'Patient not found' });
    const newPin = randomPin();
    const { error: resetError } = await admin.auth.admin.updateUserById(patient.auth_user_id, { password: newPin });
    if (resetError) return json(req, 500, { error: 'Unable to reset patient PIN' });
    await admin.from('audit_logs').insert({
      clinic_id: actorProfile.clinic_id,
      actor_user_id: actor.id,
      entity_type: 'patient',
      entity_id: patient.id,
      action: 'reset_pin',
      details: { account_code: patient.account_code },
    });
    return json(req, 200, { account_code: patient.account_code, initial_pin: newPin });
  }

  return json(req, 400, { error: 'Unsupported action' });
});
