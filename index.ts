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

  let body: { action?: string; account_code?: string; password?: string; patient_id?: string };
  try { body = await req.json(); } catch { return json(req, 400, { error: 'Invalid JSON body' }); }

  if (body.action === 'create_patient') {
    // Therapists choose a de-identified account code and an initial password.
    // Password is sent only to Supabase Auth; it is never written to the app tables.
    const accountCode = String(body.account_code || '').trim().toUpperCase();
    const initialPassword = String(body.password || '');
    if (!/^[A-Z0-9][A-Z0-9_-]{2,23}$/.test(accountCode)) {
      return json(req, 400, { error: '個案編號需為 3–24 個英文字母、數字、底線或連字號，且第一個字元須為英文字母或數字。' });
    }
    if (initialPassword.length < 6 || initialPassword.length > 64) {
      return json(req, 400, { error: '登入密碼長度需為 6–64 個字元。' });
    }

    const { data: existingPatient, error: lookupError } = await admin
      .from('patients').select('id').eq('account_code', accountCode).maybeSingle();
    if (lookupError) return json(req, 500, { error: 'Unable to check account code' });
    if (existingPatient) return json(req, 409, { error: '這個個案編號已使用，請設定另一個編號。' });

    const syntheticEmail = `${accountCode.toLowerCase()}@patient.grasp.invalid`;
    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email: syntheticEmail,
      password: initialPassword,
      email_confirm: true,
      user_metadata: { account_code: accountCode, account_type: 'patient' },
    });
    if (createError) {
      if (/already|registered|duplicate/i.test(createError.message)) {
        return json(req, 409, { error: '這個個案編號已使用，請設定另一個編號。' });
      }
      return json(req, 400, { error: '無法建立登入帳號。請確認 Supabase Auth 密碼長度設定至少允許 6 個字元。' });
    }

    const newUserId = created.user.id;
    const { error: profileInsertError } = await admin.from('profiles').insert({
      id: newUserId,
      clinic_id: actorProfile.clinic_id,
      role: 'patient',
      display_name: accountCode,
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
      display_name: accountCode,
    }).select('id').single();
    if (patientInsertError) {
      await admin.from('profiles').delete().eq('id', newUserId);
      await admin.auth.admin.deleteUser(newUserId);
      if (patientInsertError.code === '23505') return json(req, 409, { error: '這個個案編號已使用，請設定另一個編號。' });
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
    return json(req, 200, { patient_id: patient.id, account_code: accountCode });
  }

  if (body.action === 'set_password') {
    const patientId = String(body.patient_id || '');
    const newPassword = String(body.password || '');
    if (!patientId) return json(req, 400, { error: 'patient_id is required' });
    if (newPassword.length < 6 || newPassword.length > 64) {
      return json(req, 400, { error: '登入密碼長度需為 6–64 個字元。' });
    }
    const { data: patient, error: patientError } = await admin
      .from('patients')
      .select('id,clinic_id,auth_user_id,account_code')
      .eq('id', patientId)
      .eq('clinic_id', actorProfile.clinic_id)
      .single();
    if (patientError || !patient) return json(req, 404, { error: '找不到此個案。' });
    const { error: resetError } = await admin.auth.admin.updateUserById(patient.auth_user_id, { password: newPassword });
    if (resetError) return json(req, 500, { error: '無法更新登入密碼；請確認 Supabase Auth 密碼規則。' });
    await admin.from('audit_logs').insert({
      clinic_id: actorProfile.clinic_id,
      actor_user_id: actor.id,
      entity_type: 'patient',
      entity_id: patient.id,
      action: 'set_password',
      details: { account_code: patient.account_code },
    });
    return json(req, 200, { account_code: patient.account_code });
  }

  return json(req, 400, { error: 'Unsupported action' });
});
