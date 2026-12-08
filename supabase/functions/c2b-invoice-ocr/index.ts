// Invoice OCR for the client request form (feature flag invoice_ocr, off by default).
// JWT verification ON. The caller's token is forwarded to PostgREST and Storage, so the database checks
// the flag and company membership (public.c2b_invoice_ocr_start) and Storage RLS limits the file to the
// caller's own company folder. The file is read by the provider adapter (_shared/invoice_ocr.ts) and the
// normalised result is stored with public.c2b_invoice_ocr_finish.
// POST JSON { path }  -> { extraction: {...}, extraction_id }
import { createClient } from "npm:@supabase/supabase-js@2";
import { invoiceOcrProvider } from "../_shared/invoice_ocr.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const MAX_BYTES = 10 * 1024 * 1024;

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

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return reply({ error: "bad json" }, 400);
  }
  const path = String(body.path ?? "");
  if (!path || path.length > 300 || path.includes("..")) return reply({ error: "path required" }, 400);

  const provider = invoiceOcrProvider();
  const { data: started, error: startErr } = await db.rpc("c2b_invoice_ocr_start", { p_path: path, p_provider: provider.name });
  if (startErr) return reply({ error: startErr.message }, startErr.code === "42501" ? 403 : 400);
  const extractionId = (started as { id: string }).id;

  const { data: blob, error: dlErr } = await db.storage.from("c2b-invoices").download(path);
  if (dlErr || !blob) {
    await db.rpc("c2b_invoice_ocr_finish", { p_id: extractionId, p_status: "failed", p_result: { error: "file not readable" } });
    return reply({ error: "Invoice file not found" }, 404);
  }
  if (blob.size > MAX_BYTES) {
    await db.rpc("c2b_invoice_ocr_finish", { p_id: extractionId, p_status: "failed", p_result: { error: "file too large" } });
    return reply({ error: "The file is larger than 10 MB." }, 413);
  }
  const mime = blob.type || (path.endsWith(".pdf") ? "application/pdf" : path.endsWith(".png") ? "image/png" : "image/jpeg");

  try {
    const extraction = await provider.extract(new Uint8Array(await blob.arrayBuffer()), mime, path.split("/").pop());
    await db.rpc("c2b_invoice_ocr_finish", { p_id: extractionId, p_status: "done", p_result: extraction });
    return reply({ extraction, extraction_id: extractionId });
  } catch (e) {
    console.error("invoice ocr", e instanceof Error ? e.message : e);
    await db.rpc("c2b_invoice_ocr_finish", { p_id: extractionId, p_status: "failed", p_result: { error: "provider error" } });
    return reply({ error: "Could not read the invoice automatically. Fill in the details manually." }, 502);
  }
});
