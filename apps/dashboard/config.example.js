// Copy to config.local.js (gitignored) and fill in the Supabase project's URL and
// publishable key. The key can only sign in and call public.dashboard, which refuses
// anyone not on analytics.developers.
window.PS_DASHBOARD = {
  url: "https://<project-ref>.supabase.co",
  key: "sb_publishable_...",
};
