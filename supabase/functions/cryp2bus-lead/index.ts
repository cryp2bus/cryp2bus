// Cryp2bus website leads -> cryp2bus.leads (private schema, no public API access).
// Contract (unchanged from the old webhook): POST text/plain JSON, reply {"result":"ok"}.
import postgres from "npm:postgres@3.4.5";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 1 });

const ALLOWED = new Set([
  "https://cryp2bus.com",
  "https://www.cryp2bus.com",
  "http://localhost:4173",
  "http://localhost:5173",
]);

const CHANNELS = new Set(["whatsapp", "telegram", "signal", "email", "phone"]);
const HANDLE_REQUIRED = new Set(["whatsapp", "telegram", "signal"]);

function cors(origin: string | null) {
  const h: Record<string, string> = { "Content-Type": "application/json", Vary: "Origin" };
  if (origin && ALLOWED.has(origin)) {
    h["Access-Control-Allow-Origin"] = origin;
    h["Access-Control-Allow-Methods"] = "POST, GET, OPTIONS";
    h["Access-Control-Allow-Headers"] = "Content-Type";
  }
  return h;
}

const s = (v: unknown, max = 500) =>
  v == null || String(v).trim() === "" ? null : String(v).trim().slice(0, max);
const yes = (v: unknown) => v === true || v === "yes" || v === "true";

function phoneOk(v: string | null) {
  if (!v) return false;
  const digits = v.replace(/\D/g, "");
  return digits.length >= 8 && digits.length <= 15;
}

Deno.serve(async (req) => {
  const origin = req.headers.get("Origin");
  const headers = cors(origin);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method === "GET") {
    // Health check (also keeps the project active).
    await sql`select 1 from cryp2bus.leads limit 1`;
    return new Response(JSON.stringify({ result: "ok" }), { headers });
  }
  if (req.method !== "POST") return new Response(JSON.stringify({ result: "error" }), { status: 405, headers });
  if (origin && !ALLOWED.has(origin)) {
    return new Response(JSON.stringify({ result: "error", error: "origin" }), { status: 403, headers });
  }

  const text = await req.text();
  if (text.length > 20000) return new Response(JSON.stringify({ result: "error", error: "too large" }), { status: 413, headers });
  let d: Record<string, unknown>;
  try {
    d = JSON.parse(text);
  } catch {
    return new Response(JSON.stringify({ result: "error", error: "bad json" }), { status: 400, headers });
  }

  // Honeypot: bots fill this hidden field; accept and drop.
  if (s(d.website_url, 200)) {
    return new Response(JSON.stringify({ result: "ok" }), { headers });
  }

  const email = s(d.email, 200);
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    return new Response(JSON.stringify({ result: "error", error: "email" }), { status: 400, headers });
  }

  const phone = s(d.phone, 50);
  const channel = (s(d.contact_channel, 20) || "").toLowerCase();
  const handle = s(d.contact_handle, 200);
  const formId = s(d.form, 50);
  const requireContact = formId === "apply-v3";

  if (requireContact) {
    if (!phoneOk(phone)) {
      return new Response(JSON.stringify({ result: "error", error: "phone" }), { status: 400, headers });
    }
    if (!CHANNELS.has(channel)) {
      return new Response(JSON.stringify({ result: "error", error: "contact_channel" }), { status: 400, headers });
    }
    if (HANDLE_REQUIRED.has(channel) && (!handle || handle.length < 2)) {
      return new Response(JSON.stringify({ result: "error", error: "contact_handle" }), { status: 400, headers });
    }
  } else if (phone && !phoneOk(phone)) {
    return new Response(JSON.stringify({ result: "error", error: "phone" }), { status: 400, headers });
  } else if (channel && !CHANNELS.has(channel)) {
    return new Response(JSON.stringify({ result: "error", error: "contact_channel" }), { status: 400, headers });
  }

  const storedChannel = CHANNELS.has(channel) ? channel : null;
  const storedHandle = storedChannel && HANDLE_REQUIRED.has(storedChannel) ? handle : null;

  // Country is free text (any jurisdiction). There is no server-side country allowlist.
  try {
    await sql`
      insert into cryp2bus.leads (company, country, name, email, phone, interest, monthly_volume, asset, side, message,
        contact_channel, contact_handle,
        privacy_notice_ack, b2b_confirmed, marketing_consent, source, form, project,
        utm_source, utm_medium, utm_campaign, utm_content, utm_term, fbclid, gclid, raw)
      values (${s(d.company, 200)}, ${s(d.country, 100)}, ${s(d.name, 200)}, ${email}, ${phone},
        ${s(d.interest, 50)}, ${s(d.monthly_volume, 50)}, ${s(d.asset, 20)}, ${s(d.side, 10)}, ${s(d.message, 4000)},
        ${storedChannel}, ${storedHandle},
        ${yes(d.privacy_notice_ack) || yes(d.consent)}, ${yes(d.b2b_confirmed)}, ${yes(d.marketing_consent)},
        ${s(d.source, 200)}, ${formId}, ${s(d.project, 50)},
        ${s(d.utm_source, 200)}, ${s(d.utm_medium, 200)}, ${s(d.utm_campaign, 200)}, ${s(d.utm_content, 200)},
        ${s(d.utm_term, 200)}, ${s(d.fbclid, 300)}, ${s(d.gclid, 300)}, ${sql.json(d)})`;
  } catch (e) {
    console.error("insert failed", e instanceof Error ? e.message : e);
    return new Response(JSON.stringify({ result: "error", error: "storage" }), { status: 500, headers });
  }
  return new Response(JSON.stringify({ result: "ok" }), { headers });
});
