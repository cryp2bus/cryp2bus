// Back office "Leads": one-click invitation to the business cabinet.
// JWT verification ON: the caller's token is forwarded to PostgREST, so the staff-role check of
// public.c2b_admin_lead_invite runs in the database.
// Actions (POST JSON { action, ... }):
//   invite { lead_id } -> generates a personal Supabase Auth link (type "invite" for a new e-mail,
//                         "magiclink" for an existing account) with the service role, then queues the
//                         invitation e-mail with that link through the outbox (c2b_notifications).
//                         On TEST the outbox is log-only, so nothing is sent.
//                         If the link cannot be generated, the e-mail points to the cabinet sign-up page.
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const APP_URL = (Deno.env.get("C2B_APP_URL") || "https://cryp2bus.com/app").replace(/\/$/, "");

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

async function personalLink(email: string): Promise<{ link: string | null; type: string }> {
  if (!SERVICE) return { link: null, type: "none" };
  const admin = createClient(SUPABASE_URL, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
  const redirectTo = `${APP_URL}/reset-password`;
  for (const type of ["invite", "magiclink"] as const) {
    const { data, error } = await admin.auth.admin.generateLink({ type, email, options: { redirectTo } });
    if (!error && data?.properties?.action_link) return { link: data.properties.action_link, type };
  }
  return { link: null, type: "none" };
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
  if (String(body.action ?? "") !== "invite") return reply({ error: "unknown action" }, 400);
  const leadId = String(body.lead_id ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(leadId)) return reply({ error: "lead_id required" }, 400);

  const { data: detail, error: detErr } = await db.rpc("c2b_admin_lead_detail", { p_lead: leadId });
  if (detErr) return reply({ error: detErr.message }, 400);
  const lead = (detail as { lead?: { email?: string; status?: string } })?.lead;
  if (!lead?.email) return reply({ error: "lead not found" }, 404);
  if (!["new", "contacted", "invited"].includes(String(lead.status))) {
    return reply({ error: "Only new, contacted or invited leads can be invited to the cabinet" }, 400);
  }

  const { link, type } = await personalLink(String(lead.email).toLowerCase());
  const { data: result, error } = await db.rpc("c2b_admin_lead_invite", { p_lead: leadId, p_link: link });
  if (error) return reply({ error: error.message }, 400);
  return reply({ detail: result, link_type: link ? type : "signup_page" });
});
