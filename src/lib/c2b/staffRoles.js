import { must, useLoad } from '@/components/app/AppAuth';
import { supabase } from '@/lib/c2b/supabase';

// Staff roles of the signed-in back-office user (ops / compliance / admin), from public.c2b_my_staff_roles.
// Used only to hide buttons the role cannot use; the database still enforces every check.
export function useStaffRoles() {
  return useLoad(async () => must(await supabase.rpc('c2b_my_staff_roles')) ?? []);
}

export function hasStaffRole(roles, allowed) {
  return Array.isArray(roles) && roles.some((r) => allowed.includes(r));
}

// While the roles are still loading, keep the current UI (no flicker); once loaded, hide what the role cannot use.
export function staffCan(rolesLoad, allowed) {
  if (!rolesLoad || (rolesLoad.loading && !rolesLoad.data)) return true;
  return hasStaffRole(rolesLoad.data, allowed);
}

// Mirrors public.c2b_rpc_roles and the c2b_require_staff(...) calls in the staff RPCs.
export const STAFF_ACTION_ROLES = {
  quote_request: ['ops', 'admin'],
  prepare_execution: ['ops', 'admin'],
  confirm_execution: ['compliance', 'admin'],
  reject_request: ['ops', 'compliance', 'admin'],
  review_company: ['compliance', 'admin'],
  review_beneficiary: ['compliance', 'admin'],
  export_company: ['compliance', 'admin'],
  propose_resolution: ['compliance', 'admin'],
  decide_resolution: ['compliance', 'admin'],
  propose_fees: ['admin'],
  decide_fees: ['admin'],
  flags: ['admin'],
  screening_decision: ['compliance', 'admin'],
  rescreen: ['compliance', 'admin'],
  mp_prepare_movement: ['ops', 'admin'],
  mp_confirm_movement: ['compliance', 'admin'],
  mp_void_movement: ['ops', 'compliance', 'admin'],
  support: ['ops', 'compliance', 'admin'],
  analytics: ['ops', 'compliance', 'admin'],
};
