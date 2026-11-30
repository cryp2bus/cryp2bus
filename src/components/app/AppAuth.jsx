import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/c2b/supabase';

const AuthContext = createContext(null);

/**
 * Session state for the Cryp2bus cabinet.
 * mfa.needsChallenge: user has a verified factor but this session is aal1.
 * mfa.mustEnroll: admins must enroll a factor before using the back office.
 */
export function AppAuthProvider({ children }) {
  const [session, setSession] = useState(undefined);
  const [state, setState] = useState({ loading: true, isAdmin: false, aal: null, nextAal: null, factors: [] });
  const [recovery, setRecovery] = useState(false);

  const refresh = useCallback(async (current) => {
    const s = current === undefined ? (await supabase.auth.getSession()).data.session : current;
    if (!s) {
      setState({ loading: false, isAdmin: false, aal: null, nextAal: null, factors: [] });
      return;
    }
    const [{ data: aal }, { data: factors }, { data: isAdmin }] = await Promise.all([
      supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
      supabase.auth.mfa.listFactors(),
      supabase.rpc('c2b_is_admin_member'),
    ]);
    setState({
      loading: false,
      isAdmin: Boolean(isAdmin),
      aal: aal?.currentLevel ?? null,
      nextAal: aal?.nextLevel ?? null,
      factors: (factors?.totp ?? []).filter((f) => f.status === 'verified'),
    });
  }, []);

  useEffect(() => {
    let active = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      setSession(data.session);
      refresh(data.session);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, next) => {
      if (event === 'PASSWORD_RECOVERY') setRecovery(true);
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'MFA_CHALLENGE_VERIFIED') {
        setState((s) => ({ ...s, loading: true }));
      }
      setSession(next);
      // Defer: calling Supabase inside the callback can deadlock the auth lock.
      setTimeout(() => refresh(next), 0);
    });
    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [refresh]);

  const value = useMemo(() => {
    const hasFactor = state.factors.length > 0;
    return {
      session,
      user: session?.user ?? null,
      loading: session === undefined || state.loading,
      isAdmin: state.isAdmin,
      aal: state.aal,
      factors: state.factors,
      recovery,
      clearRecovery: () => setRecovery(false),
      mfa: {
        hasFactor,
        needsChallenge: Boolean(session) && state.nextAal === 'aal2' && state.aal !== 'aal2',
        mustEnroll: Boolean(session) && state.isAdmin && !hasFactor,
      },
      refresh: () => refresh(),
      signOut: async () => {
        await supabase.auth.signOut();
        setSession(null);
        setState({ loading: false, isAdmin: false, aal: null, nextAal: null, factors: [] });
      },
    };
  }, [session, state, recovery, refresh]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAppAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAppAuth must be used inside AppAuthProvider');
  return ctx;
}

/** Small data loader: returns { data, error, loading, reload }. */
export function useLoad(loader, deps = []) {
  const [result, setResult] = useState({ data: null, error: null, loading: true });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let active = true;
    setResult((r) => ({ ...r, loading: true }));
    Promise.resolve()
      .then(loader)
      .then(
        (data) => active && setResult({ data, error: null, loading: false }),
        (error) => active && setResult({ data: null, error, loading: false }),
      );
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { ...result, reload: () => setTick((t) => t + 1) };
}

/** Throw on Supabase errors so useLoad can catch them. */
export function must({ data, error }) {
  if (error) throw error;
  return data;
}
