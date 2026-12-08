// Sends queued Cryp2bus status emails from public.c2b_notifications.
// Safe by default: unless C2B_EMAIL_MODE=live and RESEND_API_KEY + C2B_EMAIL_FROM are set,
// messages are only marked "logged" (nothing is sent).
// Callable by a signed-in user (cabinet) or by an internal caller with x-c2b-cron
// (same secret as c2b-cron), so the public lead form can drain the queue.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

// C2B_APP_URL / C2B_ALLOWED_ORIGINS are optional (used by the TEST project); PROD keeps the defaults.
const APP_URL = Deno.env.get("C2B_APP_URL") || "https://cryp2bus.com/app";
const DISCLOSURE =
  "Cryp2bus is operated by TELEPORT FINANCIAL SERVICES s.r.o. (VASP, Czech Republic, IČO 21369909) under a white-label agreement with VS Digital Europe Ltd., a crypto-asset service provider authorised under MiCA by the Malta Financial Services Authority (LEI 984500G55775959B9C37).";
const BLOCKED_DOMAINS = /@(example\.(com|org|net)|.*\.test|.*\.invalid)$/i;

const ORIGINS = new Set([
  "https://cryp2bus.com",
  "https://www.cryp2bus.com",
  "http://localhost:4173",
  "http://localhost:5173",
  ...(Deno.env.get("C2B_ALLOWED_ORIGINS") ?? "").split(",").map((o) => o.trim()).filter(Boolean),
]);
let cors: Record<string, string> = {};

function esc(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
}

function safeEqual(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function isOps(claimed: { template?: string; audience?: string }) {
  return claimed.template === "lead.new" || claimed.audience === "ops";
}

Deno.serve(async (req) => {
  const origin = req.headers.get("Origin") ?? "";
  cors = {
    "Access-Control-Allow-Origin": ORIGINS.has(origin) ? origin : "https://cryp2bus.com",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-c2b-cron",
    Vary: "Origin",
  };
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const isCron = safeEqual(req.headers.get("x-c2b-cron") ?? "", Deno.env.get("C2B_CRON_SECRET") ?? "");
  if (!isCron) {
    const { data: who } = token ? await db.auth.getUser(token) : { data: { user: null } };
    if (!who?.user) return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401, headers: cors });
  }
  const live = Deno.env.get("C2B_EMAIL_MODE") === "live" && !!Deno.env.get("RESEND_API_KEY") && !!Deno.env.get("C2B_EMAIL_FROM");

  // Batch size: C2B_NOTIFY_BATCH (default 50, max 500). Cabinet invitations go first so a backlog of status
  // e-mails never delays an invite.
  const batch = Math.min(500, Math.max(1, Number(Deno.env.get("C2B_NOTIFY_BATCH") ?? "50") || 50));
  const { data: invites } = await db.from("c2b_notifications").select("id").eq("status", "queued").is("processed_at", null)
    .eq("audience", "invite").order("id").limit(batch);
  const { data: rest, error } = await db.from("c2b_notifications").select("id").eq("status", "queued").is("processed_at", null)
    .neq("audience", "invite").order("id").limit(batch);
  const queued = [...(invites ?? []), ...(rest ?? [])].slice(0, batch);
  if (error) return new Response(JSON.stringify({ error: error.message }), { status: 500, headers: cors });

  let sent = 0, logged = 0, failed = 0;
  for (const { id } of queued ?? []) {
    // Claim the row so parallel runs never send twice.
    const { data: claimed } = await db.from("c2b_notifications").update({ processed_at: new Date().toISOString() })
      .eq("id", id).eq("status", "queued").is("processed_at", null).select("*").maybeSingle();
    if (!claimed) continue;
    if (!live || BLOCKED_DOMAINS.test(claimed.to_email)) {
      await db.from("c2b_notifications").update({ status: "logged" }).eq("id", id);
      logged++;
      continue;
    }
    const bodyHtml = esc(claimed.body ?? "").replace(/\r\n|\n|\r/g, "<br>");
    const html = isOps(claimed)
      ? `<div style="font-family:Arial,sans-serif;font-size:14px;color:#111">
      <p>${bodyHtml}</p>
      <p style="font-size:11px;color:#666">Cryp2bus internal notification. Reply to this email to contact the applicant.</p></div>`
      : `<div style="font-family:Arial,sans-serif;font-size:14px;color:#111">
      <p>${bodyHtml}</p>
      <p><a href="${APP_URL}">Open the Cryp2bus cabinet</a></p>
      <p style="font-size:11px;color:#666">${esc(DISCLOSURE)}</p></div>`;
    const text = isOps(claimed)
      ? `${claimed.body}\n\nCryp2bus internal notification. Reply to this email to contact the applicant.`
      : `${claimed.body}\n\n${APP_URL}\n\n${DISCLOSURE}`;
    const payload: Record<string, unknown> = {
      from: Deno.env.get("C2B_EMAIL_FROM"),
      to: [claimed.to_email],
      subject: claimed.subject,
      html,
      text,
    };
    if (claimed.reply_to && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(claimed.reply_to))) {
      payload.reply_to = claimed.reply_to;
    }
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${Deno.env.get("RESEND_API_KEY")}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      await db.from("c2b_notifications").update({ status: "sent" }).eq("id", id);
      sent++;
    } else {
      await db.from("c2b_notifications").update({ status: "failed", error: (await res.text()).slice(0, 500) }).eq("id", id);
      failed++;
    }
  }
  return new Response(JSON.stringify({ mode: live ? "live" : "log-only", sent, logged, failed }), { headers: { ...cors, "Content-Type": "application/json" } });
});
