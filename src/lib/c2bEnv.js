// Build-time environment marker. PROD builds leave VITE_C2B_ENV unset.
// TEST builds (separate site, separate Supabase project) set VITE_C2B_ENV=test.
export const C2B_ENV = import.meta.env.VITE_C2B_ENV || 'prod';
export const IS_TEST_ENV = C2B_ENV === 'test';
