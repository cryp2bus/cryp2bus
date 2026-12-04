// Inbound KYB provider webhooks (Sumsub-style). JWT verification OFF: authenticity is the HMAC
// signature (x-payload-digest). Raw events are stored idempotently by (provider, event_id);
// duplicates are acknowledged with 200 and ignored.
// ?provider=mock  -> mock adapter secret C2B_KYB_WEBHOOK_SECRET
// ?provider=sumsub (default when configured) -> SUMSUB_WEBHOOK_SECRET
import postgres from "npm:postgres@3.4.5";
import { MockKybProvider, SumsubKybProvider } from "../_shared/providers.ts";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 1 });

function pick(provider: string) {
  if (provider === "sumsub") {
    return new SumsubKybProvider(
      Deno.env.get("SUMSUB_APP_TOKEN") ?? "",
      Deno.env.get("SUMSUB_SECRET_KEY") ?? "",
      Deno.env.get("SUMSUB_WEBHOOK_SECRET") ?? "",
    );
  }
  return new MockKybProvider(Deno.env.get("C2B_KYB_WEBHOOK_SECRET") ?? "");
}

Deno.serve(async (req) => {
  const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const provider = (new URL(req.url).searchParams.get("provider") ?? "mock").toLowerCase();
  if (!["mock", "sumsub"].includes(provider)) return json({ error: "unknown provider" }, 404);
  const raw = await req.text();
  if (raw.length > 100_000) return json({ error: "too large" }, 413);
  let ev;
  try {
    ev = await pick(provider).parseWebhook(raw, req.headers);
  } catch (e) {
    console.error("kyb webhook rejected", e instanceof Error ? e.message : e);
    return json({ error: "invalid signature or payload" }, 401);
  }
  try {
    const rows = await sql`
      select c2b_private.c2b_kyb_apply_provider_event(
        ${ev.provider}, ${ev.eventId}, ${ev.applicantId}, ${ev.status}, ${ev.verdict},
        ${ev.labels}::text[], ${sql.json(JSON.parse(raw))}, true) as result`;
    return json({ result: rows[0]?.result ?? "ok" });
  } catch (e) {
    console.error("kyb webhook processing failed", e instanceof Error ? e.message : e);
    return json({ error: "processing" }, 500);
  }
});
