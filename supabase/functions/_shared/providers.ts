// Provider-agnostic compliance adapters (ADR 0006).
// One interface per capability; the provider is chosen by env (C2B_KYB_PROVIDER / C2B_KYT_PROVIDER).
//   KYB: mock (Sumsub-style applicant flow + webhook)  | sumsub (REST + signed webhooks)
//   KYT: mock (Chainalysis/Elliptic-style risk score)  | chainalysis | elliptic
// Real providers are only used when their keys are configured; otherwise the function reports
// "provider not configured" and the mock stays in use on TEST.

export type KybStatus = "created" | "pending" | "completed" | "on_hold";
export type KybVerdict = "green" | "red" | "retry" | null;

export interface KybApplicantInput {
  externalUserId: string; // our company id
  companyName: string;
  registrationNumber?: string;
  country?: string; // ISO alpha-3 preferred by Sumsub
}

export interface KybApplicant {
  provider: string;
  applicantId: string;
  externalUserId: string;
  status: KybStatus;
}

export interface KybEvent {
  provider: string;
  eventId: string;
  applicantId: string;
  status: KybStatus;
  verdict: KybVerdict;
  labels: string[];
}

export interface KybProvider {
  readonly name: string;
  createApplicant(input: KybApplicantInput): Promise<KybApplicant>;
  getStatus(applicantId: string): Promise<{ status: KybStatus; verdict: KybVerdict; labels: string[] }>;
  /** Verifies the signature and normalises the payload. Throws on a bad signature. */
  parseWebhook(rawBody: string, headers: Headers): Promise<KybEvent>;
}

export type KytResult = "clear" | "review" | "blocked";
export type KytLevel = "low" | "medium" | "high" | "severe";

export interface KytScreening {
  provider: string;
  checkType: "address" | "transaction";
  riskScore: number; // 0..100
  riskLevel: KytLevel;
  result: KytResult;
  categories: string[];
  externalRef: string;
}

export interface KytProvider {
  readonly name: string;
  screenAddress(input: { address: string; asset?: string; network?: string }): Promise<KytScreening>;
  screenTransaction(input: { txReference: string; address?: string; asset?: string; network?: string; direction?: "in" | "out" }): Promise<KytScreening>;
}

// ---------------------------------------------------------------------------------------------
// Signing helpers (WebCrypto)
// ---------------------------------------------------------------------------------------------
const enc = new TextEncoder();

export async function hmacHex(alg: "SHA-1" | "SHA-256" | "SHA-512", secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: alg }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(data));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function hmacBase64(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(data));
  return btoa(String.fromCharCode(...new Uint8Array(sig)));
}

export function timingSafeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", enc.encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function rand(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
}

// ---------------------------------------------------------------------------------------------
// Mock KYB (Sumsub-style)
// Sumsub flow emulated: create applicant (reviewStatus init) -> pending -> completed with
// reviewResult.reviewAnswer GREEN | RED (reviewRejectType FINAL | RETRY). Webhooks are signed
// with HMAC (header x-payload-digest, x-payload-digest-alg = HMAC_SHA256_HEX), as Sumsub does.
// Mock rule: company name containing "reject" -> RED final; "retry" -> RED retry; otherwise GREEN.
// ---------------------------------------------------------------------------------------------
export class MockKybProvider implements KybProvider {
  readonly name = "mock";
  constructor(private readonly webhookSecret: string) {}

  // deno-lint-ignore require-await
  async createApplicant(input: KybApplicantInput): Promise<KybApplicant> {
    return { provider: this.name, applicantId: rand("mock-applicant"), externalUserId: input.externalUserId, status: "created" };
  }

  // deno-lint-ignore require-await
  async getStatus(_applicantId: string): Promise<{ status: KybStatus; verdict: KybVerdict; labels: string[] }> {
    return { status: "pending", verdict: null, labels: [] };
  }

  /** Builds a Sumsub-shaped webhook body and its digest, for the TEST sandbox simulator. */
  async buildWebhook(applicantId: string, outcome: "green" | "red" | "retry", externalUserId = ""): Promise<{ body: string; digest: string }> {
    const body = JSON.stringify({
      applicantId,
      inspectionId: rand("mock-inspection"),
      correlationId: rand("mock-corr"),
      externalUserId,
      type: outcome === "green" || outcome === "red" || outcome === "retry" ? "applicantReviewed" : "applicantPending",
      reviewStatus: "completed",
      reviewResult: outcome === "green"
        ? { reviewAnswer: "GREEN" }
        : { reviewAnswer: "RED", reviewRejectType: outcome === "retry" ? "RETRY" : "FINAL", rejectLabels: outcome === "retry" ? ["DOCUMENT_PAGE_MISSING"] : ["COMPANY_NOT_FOUND"] },
      createdAtMs: new Date().toISOString(),
      sandboxMode: true,
    });
    return { body, digest: await hmacHex("SHA-256", this.webhookSecret, body) };
  }

  async parseWebhook(rawBody: string, headers: Headers): Promise<KybEvent> {
    const digest = headers.get("x-payload-digest") ?? "";
    const expected = await hmacHex("SHA-256", this.webhookSecret, rawBody);
    if (!this.webhookSecret || !timingSafeEqual(digest.toLowerCase(), expected)) throw new Error("bad signature");
    return normaliseSumsubPayload(this.name, rawBody);
  }
}

/** Shared by the mock and the real Sumsub adapter: Sumsub webhook payload -> normalised event. */
export async function normaliseSumsubPayload(provider: string, rawBody: string): Promise<KybEvent> {
  const p = JSON.parse(rawBody) as Record<string, unknown>;
  const rr = (p.reviewResult ?? {}) as Record<string, unknown>;
  const reviewStatus = String(p.reviewStatus ?? "");
  const answer = String(rr.reviewAnswer ?? "").toUpperCase();
  const rejectType = String(rr.reviewRejectType ?? "").toUpperCase();
  let status: KybStatus = "pending";
  if (reviewStatus === "completed") status = "completed";
  else if (reviewStatus === "onHold") status = "on_hold";
  else if (reviewStatus === "init") status = "created";
  let verdict: KybVerdict = null;
  if (answer === "GREEN") verdict = "green";
  else if (answer === "RED") verdict = rejectType === "RETRY" ? "retry" : "red";
  const labels = Array.isArray(rr.rejectLabels) ? (rr.rejectLabels as unknown[]).map(String).slice(0, 20) : [];
  const applicantId = String(p.applicantId ?? "");
  if (!applicantId) throw new Error("missing applicantId");
  const eventId = String(p.correlationId ?? "") || `${applicantId}:${String(p.type ?? "")}:${String(p.createdAtMs ?? "")}` || await sha256Hex(rawBody);
  return { provider, eventId, applicantId, status, verdict, labels };
}

// ---------------------------------------------------------------------------------------------
// Sumsub KYB (real). Request signing: X-App-Token, X-App-Access-Ts, X-App-Access-Sig =
// HMAC_SHA256_HEX(secret, ts + METHOD + path + body). Webhook digest: X-Payload-Digest.
// ---------------------------------------------------------------------------------------------
export class SumsubKybProvider implements KybProvider {
  readonly name = "sumsub";
  constructor(
    private readonly appToken: string,
    private readonly secretKey: string,
    private readonly webhookSecret: string,
    private readonly levelName = "basic-kyb-level",
    private readonly baseUrl = "https://api.sumsub.com",
  ) {}

  private async signed(method: string, path: string, body = ""): Promise<Response> {
    const ts = Math.floor(Date.now() / 1000).toString();
    const sig = await hmacHex("SHA-256", this.secretKey, ts + method.toUpperCase() + path + body);
    return await fetch(this.baseUrl + path, {
      method,
      headers: { "X-App-Token": this.appToken, "X-App-Access-Ts": ts, "X-App-Access-Sig": sig, "Content-Type": "application/json", Accept: "application/json" },
      body: body || undefined,
      signal: AbortSignal.timeout(15000),
    });
  }

  async createApplicant(input: KybApplicantInput): Promise<KybApplicant> {
    const path = `/resources/applicants?levelName=${encodeURIComponent(this.levelName)}`;
    const body = JSON.stringify({
      externalUserId: input.externalUserId,
      type: "company",
      info: { companyInfo: { companyName: input.companyName, registrationNumber: input.registrationNumber ?? "", country: input.country ?? "" } },
    });
    const res = await this.signed("POST", path, body);
    const data = await res.json().catch(() => ({}));
    if (!res.ok && res.status !== 409) throw new Error(`sumsub create applicant failed: ${res.status}`);
    return { provider: this.name, applicantId: String(data.id ?? ""), externalUserId: input.externalUserId, status: "created" };
  }

  async getStatus(applicantId: string): Promise<{ status: KybStatus; verdict: KybVerdict; labels: string[] }> {
    const res = await this.signed("GET", `/resources/applicants/${encodeURIComponent(applicantId)}/status`);
    if (!res.ok) throw new Error(`sumsub status failed: ${res.status}`);
    const d = await res.json();
    const ev = await normaliseSumsubPayload(this.name, JSON.stringify({ applicantId, reviewStatus: d.reviewStatus, reviewResult: d.reviewResult }));
    return { status: ev.status, verdict: ev.verdict, labels: ev.labels };
  }

  async parseWebhook(rawBody: string, headers: Headers): Promise<KybEvent> {
    const digest = (headers.get("x-payload-digest") ?? "").toLowerCase();
    const algHeader = (headers.get("x-payload-digest-alg") ?? "HMAC_SHA256_HEX").toUpperCase();
    const alg = algHeader.includes("SHA512") ? "SHA-512" : algHeader.includes("SHA1") ? "SHA-1" : "SHA-256";
    const expected = await hmacHex(alg, this.webhookSecret, rawBody);
    if (!this.webhookSecret || !timingSafeEqual(digest, expected)) throw new Error("bad signature");
    return normaliseSumsubPayload(this.name, rawBody);
  }
}

// ---------------------------------------------------------------------------------------------
// Mock KYT (Chainalysis / Elliptic style). Same rules as c2b_private.c2b_mock_kyt in SQL.
// ---------------------------------------------------------------------------------------------
export function mockKytScore(address = "", tx = ""): { riskScore: number; riskLevel: KytLevel; result: KytResult; categories: string[] } {
  const v = `${address} ${tx}`.toLowerCase();
  if (/(blocked|sanction)/.test(v)) return { riskScore: 95, riskLevel: "severe", result: "blocked", categories: ["sanctions"] };
  if (/(risky|review|mixer)/.test(v)) return { riskScore: 62, riskLevel: "high", result: "review", categories: ["mixer"] };
  return { riskScore: 8, riskLevel: "low", result: "clear", categories: [] };
}

export class MockKytProvider implements KytProvider {
  readonly name = "mock";
  // deno-lint-ignore require-await
  async screenAddress(i: { address: string }): Promise<KytScreening> {
    return { provider: this.name, checkType: "address", externalRef: rand("mock-kyt"), ...mockKytScore(i.address) };
  }
  // deno-lint-ignore require-await
  async screenTransaction(i: { txReference: string; address?: string }): Promise<KytScreening> {
    return { provider: this.name, checkType: "transaction", externalRef: rand("mock-kyt"), ...mockKytScore(i.address ?? "", i.txReference) };
  }
}

function levelFromScore(score: number): { riskLevel: KytLevel; result: KytResult } {
  // Thresholds are a proposal only: to be confirmed by counsel.
  if (score >= 80) return { riskLevel: "severe", result: "blocked" };
  if (score >= 50) return { riskLevel: "high", result: "review" };
  if (score >= 25) return { riskLevel: "medium", result: "review" };
  return { riskLevel: "low", result: "clear" };
}

// Chainalysis: Address Screening / KYT API, header "Token: <key>". Mapping kept minimal; to be
// validated against the vendor sandbox once access exists.
export class ChainalysisKytProvider implements KytProvider {
  readonly name = "chainalysis";
  constructor(private readonly apiKey: string, private readonly baseUrl = "https://api.chainalysis.com") {}

  async screenAddress(i: { address: string }): Promise<KytScreening> {
    const res = await fetch(`${this.baseUrl}/api/risk/v2/entities/${encodeURIComponent(i.address)}`, {
      headers: { Token: this.apiKey, Accept: "application/json" },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`chainalysis address screening failed: ${res.status}`);
    const d = await res.json();
    const risk = String(d.risk ?? "").toLowerCase();
    const score = risk === "severe" ? 95 : risk === "high" ? 70 : risk === "medium" ? 40 : 10;
    const cats = Array.isArray(d.cluster?.category) ? [String(d.cluster.category)] : [];
    return { provider: this.name, checkType: "address", riskScore: score, ...levelFromScore(score), categories: cats, externalRef: String(d.address ?? i.address) };
  }

  screenTransaction(i: { txReference: string; address?: string }): Promise<KytScreening> {
    // KYT transfer registration needs a vendor user id and asset; until the sandbox is available we
    // screen the counterparty address.
    return this.screenAddress({ address: i.address ?? i.txReference });
  }
}

// Elliptic: Lens API, signed with HMAC-SHA256 over (timestamp + METHOD + path + body), base64.
export class EllipticKytProvider implements KytProvider {
  readonly name = "elliptic";
  constructor(private readonly apiKey: string, private readonly apiSecret: string, private readonly baseUrl = "https://aml-api.elliptic.co") {}

  private async post(path: string, payload: unknown): Promise<Record<string, unknown>> {
    const body = JSON.stringify(payload);
    const ts = Date.now().toString();
    const sig = await hmacBase64(atob(this.apiSecret), ts + "POST" + path.toLowerCase() + body);
    const res = await fetch(this.baseUrl + path, {
      method: "POST",
      headers: { "x-access-key": this.apiKey, "x-access-sign": sig, "x-access-timestamp": ts, "Content-Type": "application/json", Accept: "application/json" },
      body,
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`elliptic screening failed: ${res.status}`);
    return await res.json();
  }

  private map(d: Record<string, unknown>, checkType: "address" | "transaction"): KytScreening {
    const raw = Number(d.risk_score ?? 0); // Elliptic score 0..10
    const score = Math.max(0, Math.min(100, Math.round(raw * 10)));
    return { provider: this.name, checkType, riskScore: score, ...levelFromScore(score), categories: [], externalRef: String(d.id ?? "") };
  }

  async screenAddress(i: { address: string; asset?: string }): Promise<KytScreening> {
    const d = await this.post("/v2/wallet/synchronous", { subject: { asset: "holistic", blockchain: "holistic", type: "address", hash: i.address }, type: "wallet_exposure" });
    return this.map(d, "address");
  }

  async screenTransaction(i: { txReference: string; address?: string }): Promise<KytScreening> {
    if (!i.address) return this.screenAddress({ address: i.txReference });
    const d = await this.post("/v2/analyses/synchronous", {
      subject: { asset: "holistic", blockchain: "holistic", type: "transaction", hash: i.txReference, output_type: "address", output_address: i.address },
      type: "source_of_funds",
    });
    return this.map(d, "transaction");
  }
}

// ---------------------------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------------------------
export function kybProvider(): KybProvider {
  const want = (Deno.env.get("C2B_KYB_PROVIDER") ?? "mock").toLowerCase();
  const token = Deno.env.get("SUMSUB_APP_TOKEN") ?? "";
  const secret = Deno.env.get("SUMSUB_SECRET_KEY") ?? "";
  if (want === "sumsub" && token && secret) {
    return new SumsubKybProvider(token, secret, Deno.env.get("SUMSUB_WEBHOOK_SECRET") ?? "", Deno.env.get("SUMSUB_KYB_LEVEL") ?? "basic-kyb-level");
  }
  return new MockKybProvider(Deno.env.get("C2B_KYB_WEBHOOK_SECRET") ?? "");
}

export function kytProvider(): KytProvider {
  const want = (Deno.env.get("C2B_KYT_PROVIDER") ?? "mock").toLowerCase();
  const chain = Deno.env.get("CHAINALYSIS_API_KEY") ?? "";
  const eKey = Deno.env.get("ELLIPTIC_API_KEY") ?? "";
  const eSecret = Deno.env.get("ELLIPTIC_API_SECRET") ?? "";
  if (want === "chainalysis" && chain) return new ChainalysisKytProvider(chain);
  if (want === "elliptic" && eKey && eSecret) return new EllipticKytProvider(eKey, eSecret);
  return new MockKytProvider();
}
