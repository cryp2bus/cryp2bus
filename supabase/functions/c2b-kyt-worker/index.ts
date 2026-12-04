// KYT vendor worker: processes queued automatic screenings (c2b_private.kyt_jobs) through the KYT provider
// adapter (_shared/providers.ts). Called by the database (pg_net right after a job is queued, and pg_cron every
// 2 minutes as a retry) with the x-c2b-cron secret, like c2b-cron. JWT verification OFF.
// With the mock provider there are no jobs (SQL screens with the mock directly), so this is idle on TEST.
// Once C2B_KYT_PROVIDER=chainalysis|elliptic and the vendor keys are set as function secrets, and the database
// provider setting (c2b_provider_settings, kind 'kyt') names the same vendor, queued jobs are screened automatically.
import { createClient } from "npm:@supabase/supabase-js@2";
import { kytProvider } from "../_shared/providers.ts";

function safeEqual(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

type Job = {
  id: number; subject_type: string; subject_id: string; check_type: "address" | "transaction";
  address: string | null; tx_reference: string | null; asset: string | null; network: string | null; provider: string;
};

Deno.serve(async (req) => {
  const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  if (!safeEqual(req.headers.get("x-c2b-cron") ?? "", Deno.env.get("C2B_CRON_SECRET") ?? "")) return json({ error: "forbidden" }, 403);

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const kyt = kytProvider();
  const { data: jobs, error } = await db.rpc("c2b_kyt_jobs_claim", { p_limit: 10 });
  if (error) return json({ error: error.message }, 500);

  let done = 0, failed = 0;
  for (const job of (jobs ?? []) as Job[]) {
    try {
      if (kyt.name !== job.provider) {
        throw new Error(`edge KYT provider is ${kyt.name}, job expects ${job.provider}: set C2B_KYT_PROVIDER and the vendor key`);
      }
      const screening = job.check_type === "address"
        ? await kyt.screenAddress({ address: job.address ?? "", asset: job.asset ?? undefined, network: job.network ?? undefined })
        : await kyt.screenTransaction({ txReference: job.tx_reference ?? "", address: job.address ?? undefined, asset: job.asset ?? undefined, network: job.network ?? undefined });
      const { error: doneErr } = await db.rpc("c2b_kyt_job_complete", {
        p_job: job.id, p_provider: screening.provider, p_risk_score: screening.riskScore, p_risk_level: screening.riskLevel,
        p_result: screening.result, p_categories: screening.categories, p_external_ref: screening.externalRef,
      });
      if (doneErr) throw new Error(doneErr.message);
      done++;
    } catch (e) {
      failed++;
      await db.rpc("c2b_kyt_job_fail", { p_job: job.id, p_error: e instanceof Error ? e.message : String(e) });
    }
  }
  return json({ provider: kyt.name, claimed: (jobs ?? []).length, done, failed });
});
