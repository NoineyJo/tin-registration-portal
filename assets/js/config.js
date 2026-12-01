// ---------------------------------------------------------------------------
//  Portal configuration
//  Leave SUPABASE_URL empty to run in DEMO MODE (data kept only in this
//  browser's local storage – good for clicking through the workflow).
//  When deployed with GitHub Actions, this file is rewritten from the
//  repository variables SUPABASE_URL / SUPABASE_ANON_KEY / PORTAL_ENV.
// ---------------------------------------------------------------------------
window.TIN_CONFIG = {
  SUPABASE_URL: '',
  SUPABASE_ANON_KEY: '',
  // 'test' prints a SPECIMEN watermark on certificates. Set to 'production' at go-live.
  ENVIRONMENT: 'test',
  ISSUING_AUTHORITY_DEFAULT: 'IRC HEAD OFFICE',
  // Public address used in the "verify this certificate" line. Empty = current site.
  PUBLIC_BASE_URL: ''
};
