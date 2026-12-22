// Back-office compliance actions through the provider adapters (ADR 0006). JWT verification ON:
// the caller's own token is forwarded to PostgREST, so staff-role checks run in the database.
// Actions (POST JSON { action, ... }):
//   status                                  -> providers in use, switches
//   kyb_open        { company_id }          -> open a provider applicant for a submitted company
//   kyb_refresh     { company_id }          -> re-fetch applicant status from the provider
//   kyb_simulate    { company_id, outcome } -> TEST/mock only: send a signed Sumsub-style webhook to c2b-kyb-webhook
//                   with the Sumsub Sandbox (token sbx:...) it asks Sumsub to finish the review with a test verdict;
//                   the real signed Sumsub webhook then updates the case.
//   kyt_screen      { subject_type, subject_id } -> screen a wallet / movement / desk request with the KYT adapter
import { createClient } from "npm:@supabase/supabase-js@2";
import postgres from "npm:postgres@3.4.5";
import { kybProvider, kytProvider, SumsubKybProvider } from "../_shared/providers.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY") ?? "";

const ALLOWED = new Set([
  "https://cryp2bus.com",
  "https://www.cryp2bus.com",
  "http://localhost:4173",
  "http://localhost:5173",
  ...(Deno.env.get("C2B_ALLOWED_ORIGINS") ?? "").split(",").map((o) => o.trim()).filter(Boolean),
]);

function cors(origin: string | null) {
  const h: Record<string, string> = { "Content-Type": "application/json", Vary: "Origin" };
  if (origin && ALLOWED.has(origin)) {
    h["Access-Control-Allow-Origin"] = origin;
    h["Access-Control-Allow-Methods"] = "POST, OPTIONS";
    h["Access-Control-Allow-Headers"] = "authorization, x-client-info, apikey, content-type";
  }
  return h;
}

Deno.serve(async (req) => {
  const headers = cors(req.headers.get("Origin"));
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "POST") return reply({ error: "method" }, 405);

  const auth = req.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return reply({ error: "auth" }, 401);
  const db = createClient(SUPABASE_URL, ANON, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const { data: roles, error: roleErr } = await db.rpc("c2b_my_staff_roles");
  if (roleErr || !Array.isArray(roles) || roles.length === 0) return reply({ error: "staff only" }, 403);

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return reply({ error: "bad json" }, 400);
  }
  const action = String(body.action ?? "");
  const kyb = kybProvider();
  const kyt = kytProvider();

  try {
    // Direct DB connection (same as c2b-kyb-webhook) for service-only writes after the staff check above.
    const withSql = async <T>(fn: (sql: ReturnType<typeof postgres>) => Promise<T>): Promise<T> => {
      const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 1 });
      try {
        return await fn(sql);
      } finally {
        await sql.end({ timeout: 5 });
      }
    };
    const sumsub = kyb.name === "sumsub" ? (kyb as SumsubKybProvider) : null;
    const isTestEnv = async () =>
      await withSql(async (sql) => {
        const rows = await sql`select decrypted_secret as v from vault.decrypted_secrets where name = 'c2b_environment'`;
        return String(rows[0]?.v ?? "") === "test";
      }).catch(() => false);

    if (action === "status") {
      const { data: flags } = await db.from("c2b_feature_flags").select("key, enabled").in("key", ["kyb_provider_checks", "kyt_screening"]);
      const sandbox = Boolean(sumsub?.sandbox) && await isTestEnv();
      return reply({
        kyb_provider: kyb.name,
        kyt_provider: kyt.name,
        mock_simulator: kyb.name === "mock" && Boolean(Deno.env.get("C2B_KYB_WEBHOOK_SECRET")),
        sandbox_simulator: sandbox,
        kyb_level: sumsub ? sumsub.level : null,
        flags: Object.fromEntries((flags ?? []).map((f: { key: string; enabled: boolean }) => [f.key, f.enabled])),
      });
    }

    if (action === "kyb_open") {
      const companyId = String(body.company_id ?? "");
      // Staff check + idempotent case row happen in the database RPC (compliance / admin only).
      const { data: kase, error: openErr } = await db.rpc("c2b_admin_kyb_open_case", { p_company: companyId });
      if (openErr) return reply({ error: openErr.message }, 400);
      if (!sumsub) return reply({ case: kase });
      const { data: c, error } = await db.from("c2b_companies").select("id, legal_name, registration_number, country, status").eq("id", companyId).maybeSingle();
      if (error || !c) return reply({ error: "company not found" }, 404);
      const row = Array.isArray(kase) ? kase[0] : kase;
      if (row?.provider === "sumsub" && row?.applicant_id && !String(row.applicant_id).startsWith("sumsub-pending-")) {
        return reply({ case: row, provider_applicant: { provider: "sumsub", applicantId: row.applicant_id, existing: true } });
      }
      // Real provider: create the applicant in Sumsub (or load the existing one for this company) and
      // store provider = sumsub and the real applicant id, so signed Sumsub webhooks find the case.
      const applicant = await sumsub.createApplicant({ externalUserId: c.id, companyName: c.legal_name, registrationNumber: c.registration_number, country: c.country });
      const saved = await withSql(async (sql) => {
        const rows = await sql`
          update public.c2b_kyb_cases
             set provider = 'sumsub', applicant_id = ${applicant.applicantId}, level_name = ${sumsub.level}, updated_at = now()
           where id = ${row.id}::uuid
           returning *`;
        await sql`select c2b_private.c2b_audit('kyb_case.sumsub_applicant', 'kyb_case', ${row.id}::uuid, ${c.id}::uuid,
          ${sql.json({ provider: "sumsub", applicant_id: applicant.applicantId, level: sumsub.level, applicant_type: applicant.applicantType, existing: applicant.existing })})`;
        return rows[0];
      });
      return reply({ case: saved ?? row, provider_applicant: applicant });
    }

    if (action === "kyb_refresh") {
      const companyId = String(body.company_id ?? "");
      if (!roles.some((r: string) => ["compliance", "admin"].includes(r))) return reply({ error: "compliance or admin only" }, 403);
      const { data: kase } = await db.from("c2b_kyb_cases").select("*").eq("company_id", companyId).order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (!kase) return reply({ error: "no provider case" }, 404);
      if (!sumsub || kase.provider !== "sumsub") return reply({ case: kase, note: "mock: status arrives through the signed webhook" });
      const st = await sumsub.getStatus(kase.applicant_id);
      const applied = await withSql(async (sql) => {
        const rows = await sql`
          select c2b_private.c2b_kyb_apply_provider_event(
            'sumsub', ${`refresh-${crypto.randomUUID()}`}, ${kase.applicant_id}, ${st.status}, ${st.verdict},
            ${st.labels}::text[], ${sql.json({ source: "kyb_refresh", reviewStatus: st.status, verdict: st.verdict })}, true) as result`;
        const after = await sql`select * from public.c2b_kyb_cases where id = ${kase.id}::uuid`;
        return { result: rows[0]?.result ?? "ok", case: after[0] };
      });
      return reply({ case: applied.case ?? kase, provider_status: st, result: applied.result });
    }

    if (action === "kyb_simulate") {
      const outcome = String(body.outcome ?? "green");
      if (!["green", "red", "retry"].includes(outcome)) return reply({ error: "outcome must be green, red or retry" }, 400);
      const companyId = String(body.company_id ?? "");
      if (sumsub) {
        if (!sumsub.sandbox) return reply({ error: "simulation is available only with a Sumsub Sandbox token" }, 400);
        if (!(await isTestEnv())) return reply({ error: "simulation is available only on TEST" }, 403);
        if (!roles.some((r: string) => ["compliance", "admin"].includes(r))) return reply({ error: "compliance or admin only" }, 403);
        const { data: kase } = await db.from("c2b_kyb_cases").select("applicant_id, provider").eq("company_id", companyId).order("created_at", { ascending: false }).limit(1).maybeSingle();
        if (!kase) return reply({ error: "no provider case" }, 404);
        if (kase.provider !== "sumsub") return reply({ error: "create the Sumsub applicant first" }, 400);
        await sumsub.simulateReview(kase.applicant_id, outcome as "green" | "red" | "retry");
        return reply({ ok: true, provider: "sumsub", sandbox: true, outcome, note: "Sumsub Sandbox will send the signed webhook" });
      }
      if (kyb.name !== "mock") return reply({ error: "simulation is available only with the mock provider" }, 400);
      const secret = Deno.env.get("C2B_KYB_WEBHOOK_SECRET") ?? "";
      if (!secret) return reply({ error: "mock webhook secret not configured" }, 503);
      const { data: kase } = await db.from("c2b_kyb_cases").select("applicant_id, external_user_id").eq("company_id", companyId).order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (!kase) return reply({ error: "no provider case" }, 404);
      const mock = kyb as unknown as { buildWebhook(a: string, o: "green" | "red" | "retry", e?: string): Promise<{ body: string; digest: string }> };
      const hook = await mock.buildWebhook(kase.applicant_id, outcome as "green" | "red" | "retry", kase.external_user_id);
      const res = await fetch(`${SUPABASE_URL}/functions/v1/c2b-kyb-webhook?provider=mock`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-payload-digest": hook.digest, "x-payload-digest-alg": "HMAC_SHA256_HEX" },
        body: hook.body,
        signal: AbortSignal.timeout(15000),
      });
      const out = await res.json().catch(() => ({}));
      return reply({ webhook_status: res.status, webhook: out }, res.ok ? 200 : 502);
    }

    if (action === "kyt_screen") {
      const subjectType = String(body.subject_type ?? "");
      const subjectId = String(body.subject_id ?? "");
      let address = "";
      let tx = "";
      let asset = "";
      let network = "";
      let companyId: string | null = null;
      let checkType: "address" | "transaction" = "address";
      if (subjectType === "beneficiary") {
        const { data: b } = await db.from("c2b_beneficiaries").select("id, company_id, kind, address, network").eq("id", subjectId).maybeSingle();
        if (!b || b.kind !== "wallet") return reply({ error: "wallet not found" }, 404);
        address = b.address; network = b.network; companyId = b.company_id;
      } else if (subjectType === "movement") {
        const { data: m } = await db.from("mp_movements").select("id, trade_id, address, tx_reference, asset").eq("id", subjectId).maybeSingle();
        if (!m) return reply({ error: "movement not found" }, 404);
        const { data: t } = await db.from("mp_trades").select("seller_company_id, network").eq("id", m.trade_id).maybeSingle();
        address = m.address; tx = m.tx_reference; asset = m.asset; network = t?.network ?? ""; companyId = t?.seller_company_id ?? null;
        checkType = "transaction";
      } else if (subjectType === "request") {
        const { data: r } = await db.from("c2b_requests").select("id, company_id, destination, tx_reference, asset, network").eq("id", subjectId).maybeSingle();
        if (!r) return reply({ error: "request not found" }, 404);
        address = r.destination; tx = r.tx_reference ?? ""; asset = r.asset; network = r.network; companyId = r.company_id;
        checkType = "transaction";
      } else {
        return reply({ error: "subject_type must be beneficiary, movement or request" }, 400);
      }
      const screening = checkType === "address"
        ? await kyt.screenAddress({ address, asset, network })
        : await kyt.screenTransaction({ txReference: tx, address, asset, network });
      const { data: saved, error: saveErr } = await db.rpc("c2b_service_record_screening", {
        p_subject_type: subjectType, p_subject_id: subjectId, p_company: companyId, p_check_type: screening.checkType,
        p_address: address, p_tx: tx || null, p_asset: asset || null, p_network: network || null,
        p_provider: screening.provider, p_risk_score: screening.riskScore, p_risk_level: screening.riskLevel,
        p_result: screening.result, p_categories: screening.categories, p_external_ref: screening.externalRef,
      });
      if (saveErr) return reply({ error: saveErr.message }, 400);
      return reply({ screening: saved });
    }

    return reply({ error: "unknown action" }, 400);
  } catch (e) {
    console.error("c2b-compliance", e instanceof Error ? e.message : e);
    return reply({ error: "provider error" }, 502);
  }
});
