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
// ISO 3166-1: Sumsub expects alpha-3 codes. Cryp2bus stores the country of registration as an
// English name (company form) — map names and alpha-2 codes; unknown values are omitted.
const ISO3: Record<string, string> = {
  AF: "AFG", AX: "ALA", AL: "ALB", DZ: "DZA", AS: "ASM", AD: "AND", AO: "AGO", AI: "AIA", AQ: "ATA", AG: "ATG", AR: "ARG", AM: "ARM",
  AW: "ABW", AU: "AUS", AT: "AUT", AZ: "AZE", BS: "BHS", BH: "BHR", BD: "BGD", BB: "BRB", BY: "BLR", BE: "BEL", BZ: "BLZ", BJ: "BEN",
  BM: "BMU", BT: "BTN", BO: "BOL", BQ: "BES", BA: "BIH", BW: "BWA", BV: "BVT", BR: "BRA", IO: "IOT", BN: "BRN", BG: "BGR", BF: "BFA",
  BI: "BDI", CV: "CPV", KH: "KHM", CM: "CMR", CA: "CAN", KY: "CYM", CF: "CAF", TD: "TCD", CL: "CHL", CN: "CHN", CX: "CXR", CC: "CCK",
  CO: "COL", KM: "COM", CG: "COG", CD: "COD", CK: "COK", CR: "CRI", CI: "CIV", HR: "HRV", CU: "CUB", CW: "CUW", CY: "CYP", CZ: "CZE",
  DK: "DNK", DJ: "DJI", DM: "DMA", DO: "DOM", EC: "ECU", EG: "EGY", SV: "SLV", GQ: "GNQ", ER: "ERI", EE: "EST", SZ: "SWZ", ET: "ETH",
  FK: "FLK", FO: "FRO", FJ: "FJI", FI: "FIN", FR: "FRA", GF: "GUF", PF: "PYF", TF: "ATF", GA: "GAB", GM: "GMB", GE: "GEO", DE: "DEU",
  GH: "GHA", GI: "GIB", GR: "GRC", GL: "GRL", GD: "GRD", GP: "GLP", GU: "GUM", GT: "GTM", GG: "GGY", GN: "GIN", GW: "GNB", GY: "GUY",
  HT: "HTI", HM: "HMD", VA: "VAT", HN: "HND", HK: "HKG", HU: "HUN", IS: "ISL", IN: "IND", ID: "IDN", IR: "IRN", IQ: "IRQ", IE: "IRL",
  IM: "IMN", IL: "ISR", IT: "ITA", JM: "JAM", JP: "JPN", JE: "JEY", JO: "JOR", KZ: "KAZ", KE: "KEN", KI: "KIR", KP: "PRK", KR: "KOR",
  KW: "KWT", KG: "KGZ", LA: "LAO", LV: "LVA", LB: "LBN", LS: "LSO", LR: "LBR", LY: "LBY", LI: "LIE", LT: "LTU", LU: "LUX", MO: "MAC",
  MG: "MDG", MW: "MWI", MY: "MYS", MV: "MDV", ML: "MLI", MT: "MLT", MH: "MHL", MQ: "MTQ", MR: "MRT", MU: "MUS", YT: "MYT", MX: "MEX",
  FM: "FSM", MD: "MDA", MC: "MCO", MN: "MNG", ME: "MNE", MS: "MSR", MA: "MAR", MZ: "MOZ", MM: "MMR", NA: "NAM", NR: "NRU", NP: "NPL",
  NL: "NLD", NC: "NCL", NZ: "NZL", NI: "NIC", NE: "NER", NG: "NGA", NU: "NIU", NF: "NFK", MK: "MKD", MP: "MNP", NO: "NOR", OM: "OMN",
  PK: "PAK", PW: "PLW", PS: "PSE", PA: "PAN", PG: "PNG", PY: "PRY", PE: "PER", PH: "PHL", PN: "PCN", PL: "POL", PT: "PRT", PR: "PRI",
  QA: "QAT", RE: "REU", RO: "ROU", RU: "RUS", RW: "RWA", BL: "BLM", SH: "SHN", KN: "KNA", LC: "LCA", MF: "MAF", PM: "SPM", VC: "VCT",
  WS: "WSM", SM: "SMR", ST: "STP", SA: "SAU", SN: "SEN", RS: "SRB", SC: "SYC", SL: "SLE", SG: "SGP", SX: "SXM", SK: "SVK", SI: "SVN",
  SB: "SLB", SO: "SOM", ZA: "ZAF", GS: "SGS", SS: "SSD", ES: "ESP", LK: "LKA", SD: "SDN", SR: "SUR", SJ: "SJM", SE: "SWE", CH: "CHE",
  SY: "SYR", TW: "TWN", TJ: "TJK", TZ: "TZA", TH: "THA", TL: "TLS", TG: "TGO", TK: "TKL", TO: "TON", TT: "TTO", TN: "TUN", TR: "TUR",
  TM: "TKM", TC: "TCA", TV: "TUV", UG: "UGA", UA: "UKR", AE: "ARE", GB: "GBR", US: "USA", UM: "UMI", UY: "URY", UZ: "UZB", VU: "VUT",
  VE: "VEN", VN: "VNM", VG: "VGB", VI: "VIR", WF: "WLF", EH: "ESH", YE: "YEM", ZM: "ZMB", ZW: "ZWE", XK: "XKX",
};
const NAME3: Record<string, string> = {
  "afghanistan": "AFG", "albania": "ALB", "algeria": "DZA", "andorra": "AND", "angola": "AGO", "argentina": "ARG", "armenia": "ARM",
  "australia": "AUS", "austria": "AUT", "azerbaijan": "AZE", "bahamas": "BHS", "bahrain": "BHR", "bangladesh": "BGD", "barbados": "BRB",
  "belarus": "BLR", "belgium": "BEL", "belize": "BLZ", "benin": "BEN", "bhutan": "BTN", "bolivia": "BOL", "bosnia and herzegovina": "BIH",
  "botswana": "BWA", "brazil": "BRA", "brunei": "BRN", "bulgaria": "BGR", "burkina faso": "BFA", "cambodia": "KHM", "cameroon": "CMR",
  "canada": "CAN", "chile": "CHL", "china": "CHN", "colombia": "COL", "costa rica": "CRI", "croatia": "HRV", "cuba": "CUB", "cyprus": "CYP",
  "czech republic": "CZE", "czechia": "CZE", "denmark": "DNK", "dominican republic": "DOM", "ecuador": "ECU", "egypt": "EGY",
  "el salvador": "SLV", "estonia": "EST", "ethiopia": "ETH", "finland": "FIN", "france": "FRA", "georgia": "GEO", "germany": "DEU",
  "ghana": "GHA", "greece": "GRC", "guatemala": "GTM", "hong kong": "HKG", "hungary": "HUN", "iceland": "ISL", "india": "IND",
  "indonesia": "IDN", "iran": "IRN", "iraq": "IRQ", "ireland": "IRL", "israel": "ISR", "italy": "ITA", "jamaica": "JAM", "japan": "JPN",
  "jordan": "JOR", "kazakhstan": "KAZ", "kenya": "KEN", "kuwait": "KWT", "kyrgyzstan": "KGZ", "latvia": "LVA", "lebanon": "LBN",
  "liechtenstein": "LIE", "lithuania": "LTU", "luxembourg": "LUX", "malaysia": "MYS", "malta": "MLT", "mauritius": "MUS", "mexico": "MEX",
  "moldova": "MDA", "monaco": "MCO", "mongolia": "MNG", "montenegro": "MNE", "morocco": "MAR", "netherlands": "NLD", "new zealand": "NZL",
  "nigeria": "NGA", "north macedonia": "MKD", "macedonia": "MKD", "norway": "NOR", "oman": "OMN", "pakistan": "PAK", "panama": "PAN",
  "paraguay": "PRY", "peru": "PER", "philippines": "PHL", "poland": "POL", "portugal": "PRT", "qatar": "QAT", "romania": "ROU",
  "russia": "RUS", "san marino": "SMR", "saudi arabia": "SAU", "senegal": "SEN", "serbia": "SRB", "singapore": "SGP", "slovakia": "SVK",
  "slovenia": "SVN", "south africa": "ZAF", "south korea": "KOR", "korea": "KOR", "spain": "ESP", "sri lanka": "LKA", "sweden": "SWE",
  "switzerland": "CHE", "taiwan": "TWN", "thailand": "THA", "tunisia": "TUN", "turkey": "TUR", "turkiye": "TUR", "ukraine": "UKR",
  "united arab emirates": "ARE", "uae": "ARE", "united kingdom": "GBR", "uk": "GBR", "great britain": "GBR", "united states": "USA",
  "united states of america": "USA", "usa": "USA", "uruguay": "URY", "uzbekistan": "UZB", "venezuela": "VEN", "vietnam": "VNM",
  "kosovo": "XKX",
};

/** Country name / ISO alpha-2 / alpha-3 -> ISO alpha-3, or "" when unknown. */
export function toAlpha3(country?: string | null): string {
  const c = String(country ?? "").trim();
  if (!c) return "";
  const up = c.toUpperCase();
  if (/^[A-Z]{3}$/.test(up) && Object.values(ISO3).includes(up)) return up;
  if (/^[A-Z]{2}$/.test(up) && ISO3[up]) return ISO3[up];
  return NAME3[c.toLowerCase()] ?? "";
}

export type SumsubApplicantType = "company" | "individual";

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
    private readonly applicantType: SumsubApplicantType = "company",
  ) {}

  /** Sandbox app tokens start with "sbx:"; only then is the review simulation endpoint allowed. */
  get sandbox(): boolean {
    return this.appToken.startsWith("sbx:");
  }
  get level(): string {
    return this.levelName;
  }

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

  private applicantBody(input: KybApplicantInput, type: SumsubApplicantType): string {
    const country = toAlpha3(input.country);
    if (type === "company") {
      return JSON.stringify({
        externalUserId: input.externalUserId,
        type: "company",
        info: { companyInfo: { companyName: input.companyName, registrationNumber: input.registrationNumber ?? "", ...(country ? { country } : {}) } },
      });
    }
    // Individual fallback (Sandbox plans without company applicants): the company is represented by
    // its externalUserId (our company id); the company name is kept as the applicant's last name.
    return JSON.stringify({
      externalUserId: input.externalUserId,
      type: "individual",
      fixedInfo: { firstName: "Company", lastName: input.companyName.slice(0, 100), ...(country ? { country } : {}) },
    });
  }

  private async findByExternalUserId(externalUserId: string): Promise<string> {
    const res = await this.signed("GET", `/resources/applicants/-;externalUserId=${encodeURIComponent(externalUserId)}/one`);
    if (!res.ok) return "";
    const d = await res.json().catch(() => ({}));
    return String(d.id ?? "");
  }

  private async postApplicant(input: KybApplicantInput, type: SumsubApplicantType): Promise<{ status: number; data: Record<string, unknown>; text: string }> {
    const path = `/resources/applicants?levelName=${encodeURIComponent(this.levelName)}`;
    const res = await this.signed("POST", path, this.applicantBody(input, type));
    const text = await res.text();
    let data: Record<string, unknown> = {};
    try { data = JSON.parse(text); } catch { /* non-json error body */ }
    return { status: res.status, data, text };
  }

  async createApplicant(input: KybApplicantInput): Promise<KybApplicant & { applicantType: SumsubApplicantType; existing: boolean }> {
    let type = this.applicantType;
    let r = await this.postApplicant(input, type);
    // Sandbox plans without company (KYB) levels refuse or ignore type "company": fall back to an
    // individual applicant on the same level, only in Sandbox. Production keeps the company path.
    if (type === "company" && this.sandbox && ((r.status >= 400 && !(r.status === 409 && /already exists/i.test(r.text))) || (r.status < 300 && r.data.type === "individual"))) {
      if (r.status < 300 && r.data.id) {
        // Sumsub created it as an individual anyway: reuse it.
        return { provider: this.name, applicantId: String(r.data.id), externalUserId: input.externalUserId, status: "created", applicantType: "individual", existing: false };
      }
      type = "individual";
      r = await this.postApplicant(input, type);
    }
    if (r.status === 409 && !/already exists/i.test(r.text)) {
      throw new Error(`sumsub create applicant failed: 409 ${String(r.data.description ?? "").slice(0, 160)}`);
    }
    if (r.status === 409) {
      const m = /already exists:\s*([0-9a-f]{16,40})/i.exec(r.text);
      const id = (m?.[1] ?? "") || await this.findByExternalUserId(input.externalUserId);
      if (!id) throw new Error("sumsub applicant exists but could not be loaded");
      return { provider: this.name, applicantId: id, externalUserId: input.externalUserId, status: "created", applicantType: type, existing: true };
    }
    if (r.status >= 300) throw new Error(`sumsub create applicant failed: ${r.status} ${String(r.data.description ?? "").slice(0, 160)}`);
    const id = String(r.data.id ?? "");
    if (!id) throw new Error("sumsub create applicant: empty id");
    return { provider: this.name, applicantId: id, externalUserId: input.externalUserId, status: "created", applicantType: type, existing: false };
  }

  async getStatus(applicantId: string): Promise<{ status: KybStatus; verdict: KybVerdict; labels: string[] }> {
    const res = await this.signed("GET", `/resources/applicants/${encodeURIComponent(applicantId)}/status`);
    if (!res.ok) throw new Error(`sumsub status failed: ${res.status}`);
    const d = await res.json();
    const ev = await normaliseSumsubPayload(this.name, JSON.stringify({ applicantId, reviewStatus: d.reviewStatus, reviewResult: d.reviewResult }));
    return { status: ev.status, verdict: ev.verdict, labels: ev.labels };
  }

  /** Sandbox only: ask Sumsub to finish the review with a test verdict. Sumsub then sends its signed webhook. */
  async simulateReview(applicantId: string, outcome: "green" | "red" | "retry"): Promise<void> {
    if (!this.sandbox) throw new Error("simulation is available only with a Sumsub Sandbox token");
    const body = JSON.stringify(outcome === "green"
      ? { reviewAnswer: "GREEN" }
      : { reviewAnswer: "RED", reviewRejectType: outcome === "retry" ? "RETRY" : "FINAL", rejectLabels: [outcome === "retry" ? "DOCUMENT_PAGE_MISSING" : "COMPANY_NOT_FOUND"] });
    const res = await this.signed("POST", `/resources/applicants/${encodeURIComponent(applicantId)}/status/testCompleted`, body);
    if (!res.ok) {
      const t = await res.text().catch(() => "");
      let d = "";
      try { d = String(JSON.parse(t).description ?? ""); } catch { /* ignore */ }
      throw new Error(`sumsub sandbox review failed: ${res.status} ${d.slice(0, 160)}`);
    }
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
    const t = (Deno.env.get("SUMSUB_APPLICANT_TYPE") ?? "company").toLowerCase() === "individual" ? "individual" : "company";
    return new SumsubKybProvider(token, secret, Deno.env.get("SUMSUB_WEBHOOK_SECRET") ?? "", Deno.env.get("SUMSUB_KYB_LEVEL") ?? "basic-kyb-level", "https://api.sumsub.com", t);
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
