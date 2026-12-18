// Cryp2bus website leads -> cryp2bus.leads (private schema, no public API access).
// Contract (unchanged from the old webhook): POST text/plain JSON, reply {"result":"ok"}.
// After a successful insert, queue an ops email (C2B_LEAD_NOTIFY_TO) and trigger c2b-notify.
// A notify failure is logged and never fails the lead insert.
import postgres from "npm:postgres@3.4.5";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 1 });

const ALLOWED = new Set([
  "https://cryp2bus.com",
  "https://www.cryp2bus.com",
  "http://localhost:4173",
  "http://localhost:5173",
  // Optional extra origins (TEST site), comma-separated; unset in PROD.
  ...(Deno.env.get("C2B_ALLOWED_ORIGINS") ?? "").split(",").map((o) => o.trim()).filter(Boolean),
]);

const CHANNELS = new Set(["whatsapp", "telegram", "signal", "email", "phone"]);
const HANDLE_REQUIRED = new Set(["whatsapp", "telegram", "signal"]);
// contact-v4 (landing contact form, 18 Dec 2026): E-mail required; Phone and "WhatsApp or Telegram" optional.
const CONTACT_FORM = "contact-v4";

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
const dash = (v: string | null) => v || "—";

function phoneOk(v: string | null) {
  if (!v) return false;
  const digits = v.replace(/\D/g, "");
  return digits.length >= 8 && digits.length <= 15;
}

function recipientsFromEnv() {
  return (Deno.env.get("C2B_LEAD_NOTIFY_TO") ?? "")
    .split(/[,;]+/)
    .map((e) => e.trim().toLowerCase())
    .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) && e.length <= 200);
}

function tbilisiStamp(d: Date) {
  const stamp = d.toLocaleString("en-GB", {
    timeZone: "Asia/Tbilisi",
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  return `${stamp} (Asia/Tbilisi)`;
}

async function enqueueLeadEmails(row: {
  company: string | null;
  country: string | null;
  name: string | null;
  email: string;
  phone: string | null;
  contact_channel: string | null;
  contact_handle: string | null;
  interest: string | null;
  monthly_volume: string | null;
  asset: string | null;
  side: string | null;
  message: string | null;
  utm_source: string | null;
  utm_campaign: string | null;
  created_at: Date | string;
}) {
  const to = recipientsFromEnv();
  if (!to.length) {
    console.error("lead notify skipped: C2B_LEAD_NOTIFY_TO is empty");
    return;
  }
  const company = row.company || (row.email ? `contact ${row.email}` : "—");
  const country = dash(row.country);
  const subject = `New Cryp2bus application: ${company} (${country})`.replace(/[\r\n]+/g, " ").slice(0, 200);
  const contact = row.contact_channel
    ? row.contact_handle
      ? `${row.contact_channel}: ${row.contact_handle}`
      : row.contact_channel
    : row.contact_handle
    ? `WhatsApp or Telegram: ${row.contact_handle}`
    : "—";
  const created = tbilisiStamp(row.created_at instanceof Date ? row.created_at : new Date(row.created_at));
  const body = [
    Deno.env.get("C2B_ENV") === "test" ? "[TEST] A new application was submitted on the TEST site." : "A new application was submitted on cryp2bus.com.",
    "",
    `Company: ${dash(row.company)}`,
    `Country: ${country}`,
    `Name: ${dash(row.name)}`,
    `Email: ${row.email}`,
    `Phone: ${dash(row.phone)}`,
    `Contact: ${contact}`,
    `Interest: ${dash(row.interest)}`,
    `Side: ${dash(row.side)}`,
    `Asset: ${dash(row.asset)}`,
    `Monthly volume: ${dash(row.monthly_volume)}`,
    `Message: ${dash(row.message)}`,
    `UTM source: ${dash(row.utm_source)}`,
    `UTM campaign: ${dash(row.utm_campaign)}`,
    `Submitted: ${created}`,
  ].join("\n");
  for (const email of to) {
    await sql`select c2b_private.enqueue_lead_notification(${email}, ${row.email}, ${subject}, ${body})`;
  }
  const base = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  const cron = Deno.env.get("C2B_CRON_SECRET") ?? "";
  if (!base || !anon) {
    console.error("lead notify trigger skipped: missing SUPABASE_URL or SUPABASE_ANON_KEY");
    return;
  }
  const res = await fetch(`${base}/functions/v1/c2b-notify`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${anon}`,
      apikey: anon,
      "x-c2b-cron": cron,
    },
    body: "{}",
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    console.error("lead notify trigger failed", res.status, (await res.text()).slice(0, 300));
  }
}

async function sha256Hex(v: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function verifyTurnstile(secret: string, token: string, ip: string): Promise<boolean> {
  try {
    const form = new FormData();
    form.set("secret", secret);
    form.set("response", token);
    if (ip && ip !== "unknown") form.set("remoteip", ip);
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form, signal: AbortSignal.timeout(8000) });
    const data = await res.json();
    return data?.success === true;
  } catch (e) {
    console.error("turnstile verify failed", e instanceof Error ? e.message : e);
    return false;
  }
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

  // Rate limit per caller IP (hashed), sliding window. Defaults: 5 per 10 minutes.
  const ip = (req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
  const ipHash = await sha256Hex(`lead:${ip}`);
  const rlMax = Number(Deno.env.get("C2B_LEAD_RATE_MAX") ?? "5");
  const rlMin = Number(Deno.env.get("C2B_LEAD_RATE_WINDOW_MIN") ?? "10");
  try {
    const rl = await sql`select c2b_private.edge_rate_limit('lead', ${ipHash}, ${rlMax}, ${rlMin} * interval '1 minute') as ok`;
    if (rl[0] && rl[0].ok === false) {
      return new Response(JSON.stringify({ result: "error", error: "rate_limited" }), { status: 429, headers: { ...headers, "Retry-After": String(rlMin * 60) } });
    }
  } catch (e) {
    console.error("rate limit check failed", e instanceof Error ? e.message : e);
  }

  // Honeypot: bots fill this hidden field; accept and drop.
  if (s(d.website_url, 200)) {
    return new Response(JSON.stringify({ result: "ok" }), { headers });
  }

  // Captcha (Cloudflare Turnstile), verified server-side. Enforced only when TURNSTILE_SECRET_KEY is set.
  const captchaSecret = Deno.env.get("TURNSTILE_SECRET_KEY") ?? "";
  if (captchaSecret) {
    const token = s(d.captcha_token, 4000);
    const ok = token ? await verifyTurnstile(captchaSecret, token, ip) : false;
    if (!ok) return new Response(JSON.stringify({ result: "error", error: "captcha" }), { status: 400, headers });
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
    // Phone is optional when the visitor prefers to be contacted by email.
    if (channel === "email" ? Boolean(phone) && !phoneOk(phone) : !phoneOk(phone)) {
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
  // contact-v4 sends the free "WhatsApp or Telegram" value as contact_handle without a channel.
  const storedHandle = (storedChannel && HANDLE_REQUIRED.has(storedChannel)) || (formId === CONTACT_FORM && !storedChannel)
    ? handle
    : null;
  const company = s(d.company, 200);
  const country = s(d.country, 100);
  const name = s(d.name, 200);
  const interest = s(d.interest, 50);
  const volume = s(d.monthly_volume, 50);
  const asset = s(d.asset, 20);
  const side = s(d.side, 10);
  const message = s(d.message, 4000);
  const utmSource = s(d.utm_source, 200);
  const utmCampaign = s(d.utm_campaign, 200);

  // Country is free text (any jurisdiction). There is no server-side country allowlist.
  let inserted: { id: number; created_at: Date | string } | null = null;
  try {
    const rows = await sql`
      insert into cryp2bus.leads (company, country, name, email, phone, interest, monthly_volume, asset, side, message,
        contact_channel, contact_handle,
        privacy_notice_ack, b2b_confirmed, marketing_consent, source, form, project,
        utm_source, utm_medium, utm_campaign, utm_content, utm_term, fbclid, gclid, raw)
      values (${company}, ${country}, ${name}, ${email}, ${phone},
        ${interest}, ${volume}, ${asset}, ${side}, ${message},
        ${storedChannel}, ${storedHandle},
        ${yes(d.privacy_notice_ack) || yes(d.consent)}, ${yes(d.b2b_confirmed)}, ${yes(d.marketing_consent)},
        ${s(d.source, 200)}, ${formId}, ${s(d.project, 50)},
        ${utmSource}, ${s(d.utm_medium, 200)}, ${utmCampaign}, ${s(d.utm_content, 200)},
        ${s(d.utm_term, 200)}, ${s(d.fbclid, 300)}, ${s(d.gclid, 300)}, ${sql.json(d as Parameters<typeof sql.json>[0])})
      returning id, created_at`;
    inserted = rows[0] as { id: number; created_at: Date | string };
  } catch (e) {
    console.error("insert failed", e instanceof Error ? e.message : e);
    return new Response(JSON.stringify({ result: "error", error: "storage" }), { status: 500, headers });
  }

  try {
    await enqueueLeadEmails({
      company,
      country,
      name,
      email,
      phone,
      contact_channel: storedChannel,
      contact_handle: storedHandle,
      interest,
      monthly_volume: volume,
      asset,
      side,
      message,
      utm_source: utmSource,
      utm_campaign: utmCampaign,
      created_at: inserted?.created_at ?? new Date(),
    });
  } catch (e) {
    console.error("lead notify failed", e instanceof Error ? e.message : e);
  }
  return new Response(JSON.stringify({ result: "ok" }), { headers });
});
