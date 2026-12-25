/*
 * Public browser configuration only.
 * SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY are intended to be visible in the browser.
 * NEVER put SUPABASE_SERVICE_ROLE_KEY, a secret key, database password, or Edge Function secret here.
 */
window.GRASP_CONFIG = {
  SUPABASE_URL: "https://YOUR_PROJECT_REF.supabase.co",
  SUPABASE_PUBLISHABLE_KEY: "YOUR_SUPABASE_PUBLISHABLE_OR_ANON_KEY"
};
