// Invoice OCR adapter (provider-agnostic), same idea as providers.ts for KYB/KYT.
//   mock  -> default: reads the text layer of digital PDFs locally (no vendor, no cost) and applies
//            invoice heuristics; scanned PDFs and photos return an empty result for manual entry.
//   azure -> Azure AI Document Intelligence, prebuilt invoice model (pay per page, see
//            docs/architecture/INVOICE_OCR.md). Used only when C2B_OCR_PROVIDER=azure and the
//            AZURE_DOCINTEL_ENDPOINT / AZURE_DOCINTEL_KEY secrets are set.
// Extracted values are suggestions: the client reviews and confirms them before sending the request.

export interface InvoiceExtraction {
  provider: string;
  invoiceNumber: string | null;
  invoiceDate: string | null; // YYYY-MM-DD
  amount: string | null; // decimal string, dot separator
  currency: string | null; // EUR, USD, ...
  beneficiary: string | null; // supplier / vendor name
  iban: string | null;
  bic: string | null;
  wallet: string | null;
  confidence: "high" | "medium" | "low" | "none";
  note: string;
  warnings?: string[]; // e.g. the document lists more than one total / currency
}

export interface InvoiceOcrProvider {
  readonly name: string;
  extract(file: Uint8Array, mime: string, fileName?: string): Promise<InvoiceExtraction>;
}

const EMPTY: Omit<InvoiceExtraction, "provider" | "note"> = {
  invoiceNumber: null, invoiceDate: null, amount: null, currency: null, beneficiary: null, iban: null, bic: null, wallet: null, confidence: "none",
};

// ---------------------------------------------------------------------------------------------
// Helpers: IBAN check, amounts, dates, crypto addresses
// ---------------------------------------------------------------------------------------------
export function ibanValid(value: string): boolean {
  const s = value.replace(/\s/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s)) return false;
  const r = s.slice(4) + s.slice(0, 4);
  let rem = 0;
  for (const ch of r) {
    const c = /[A-Z]/.test(ch) ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of c) rem = (rem * 10 + Number(d)) % 97;
  }
  return rem === 1;
}

const CURRENCY_WORDS: Record<string, string> = { "€": "EUR", eur: "EUR", euro: "EUR", euros: "EUR", "$": "USD", usd: "USD", "£": "GBP", gbp: "GBP", chf: "CHF" };

export function normaliseAmount(raw: string): string | null {
  let s = raw.replace(/[\s'\u00a0]/g, "");
  if (!s) return null;
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma >= 0 && lastDot >= 0) {
    // the rightmost separator is the decimal one
    s = lastComma > lastDot ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  } else if (lastComma >= 0) {
    const decimals = s.length - lastComma - 1;
    s = decimals === 2 ? s.replace(",", ".") : s.replace(/,/g, "");
  } else if (lastDot >= 0) {
    const decimals = s.length - lastDot - 1;
    if (decimals === 3 && /^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  }
  if (!/^\d+(\.\d{1,8})?$/.test(s)) return null;
  return s;
}

function isoDate(raw: string): string | null {
  const s = raw.trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (m) {
    // day first (European invoices); if the first number is > 12 swap
    let d = Number(m[1]), mo = Number(m[2]);
    if (d <= 12 && mo > 12) [d, mo] = [mo, d];
    return `${m[3]}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  }
  const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  m = s.match(/^(\d{1,2})\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})$/);
  if (m) {
    const i = months.indexOf(m[2].slice(0, 3).toLowerCase());
    if (i >= 0) return `${m[3]}-${String(i + 1).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  }
  m = s.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})$/);
  if (m) {
    const i = months.indexOf(m[1].slice(0, 3).toLowerCase());
    if (i >= 0) return `${m[3]}-${String(i + 1).padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  }
  return null;
}

const DATE_RE = String.raw`(\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{4}|\d{1,2}\s+[A-Za-z]{3,9}\.?,?\s+\d{4}|[A-Za-z]{3,9}\.?\s+\d{1,2},?\s+\d{4})`;
// Grouped form needs at least one thousands group; otherwise the plain form reads the whole number
// ("1234,56" used to match only "123").
const AMOUNT_RE = String.raw`(\d{1,3}(?:[ ,.'\u00a0]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)`;
const CUR_RE = String.raw`(EUR|USD|GBP|CHF|€|\$|£|euros?)`;

/** Heuristics over plain invoice text. Shared by the mock (PDF text layer) and usable for vendor fallbacks. */
export function parseInvoiceText(text: string): Omit<InvoiceExtraction, "provider" | "note"> {
  const t = text.replace(/\r/g, "");
  const lines = t.split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const flat = lines.join("\n");
  const out = { ...EMPTY };

  // IBAN (with optional spaces), validated by checksum
  for (const m of flat.matchAll(/\b([A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){2,7}(?:\s?[A-Z0-9]{1,4})?)\b/g)) {
    const cand = m[1].replace(/\s/g, "");
    if (ibanValid(cand)) { out.iban = cand; break; }
  }
  const bic = flat.match(/\b(?:BIC|SWIFT)(?:\s*code)?\s*[:#]?\s*([A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?)\b/i);
  if (bic) out.bic = bic[1].toUpperCase();

  // crypto wallet
  const wallet = flat.match(/\b(0x[a-fA-F0-9]{40}|T[1-9A-HJ-NP-Za-km-z]{33}|bc1[02-9ac-hj-np-z]{11,71}|[13][1-9A-HJ-NP-Za-km-z]{25,34})\b/);
  if (wallet) out.wallet = wallet[1];

  // invoice number: on one line "Invoice No: X", "Invoice #X", "Invoice number X"; the value must contain a digit
  for (const line of lines) {
    const m = line.match(/\binvoice[ \t]*(?:no\b\.?|number|nr\b\.?|num\b\.?|#|id\b)?[ \t]*[:#]?[ \t]*([A-Z0-9][A-Z0-9\-\/.]{1,40})[ \t]*$/i)
      ?? line.match(/\binvoice[ \t]*(?:no\b\.?|number|nr\b\.?|num\b\.?|#|id\b)?[ \t]*[:#][ \t]*([A-Z0-9][A-Z0-9\-\/.]{1,40})/i);
    if (m && /\d/.test(m[1]) && !/^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}$/.test(m[1])) { out.invoiceNumber = m[1].replace(/[.\/]$/, ""); break; }
  }

  // invoice date
  const dt = flat.match(new RegExp(String.raw`\b(?:invoice\s*date|date\s*of\s*invoice|issued|date|rechnungsdatum|datum)\s*[:#]?\s*` + DATE_RE, "i"));
  if (dt) out.invoiceDate = isoDate(dt[1]);

  // amount: prefer labelled totals
  const labels = [
    String.raw`(?:total\s*amount\s*due|amount\s*due|balance\s*due|grand\s*total|total\s*due|invoice\s*total|total\s*amount|amount\s*to\s*pay|total\s*payable)`,
    String.raw`(?:^|\n)\s*total\b`,
  ];
  for (const lab of labels) {
    const re1 = new RegExp(lab + String.raw`[^\d\n€$£]{0,20}` + CUR_RE + String.raw`?\s*` + AMOUNT_RE + String.raw`\s*` + CUR_RE + "?", "i");
    const m = flat.match(re1);
    if (m) {
      const amt = normaliseAmount(m[2]);
      if (amt) {
        out.amount = amt;
        const cur = m[3] ?? m[1];
        if (cur) out.currency = CURRENCY_WORDS[cur.toLowerCase()] ?? cur.toUpperCase();
        break;
      }
    }
  }
  if (!out.currency) {
    const c = flat.match(/\b(EUR|USD|GBP|CHF)\b/) ?? flat.match(/[€£]/);
    if (c) out.currency = CURRENCY_WORDS[c[0].toLowerCase()] ?? c[0].toUpperCase();
  }

  // Several different totals or currencies (e.g. "Total: EUR 10.00" and "Alternative total: USD 11.85"):
  // do not silently pick one; leave the amount empty and tell the client to enter it.
  const warnings: string[] = [];
  const totals = new Map<string, string>();
  const totalRe = new RegExp(String.raw`\b(?:[a-z]+\s+)?total\b[^\d\n€$£A-Za-z]{0,20}` + CUR_RE + String.raw`?\s*` + AMOUNT_RE + String.raw`\s*` + CUR_RE + "?", "gi");
  for (const m of flat.matchAll(totalRe)) {
    const amt = normaliseAmount(m[2]);
    if (!amt) continue;
    const cur = m[3] ?? m[1];
    const code = cur ? (CURRENCY_WORDS[cur.toLowerCase()] ?? cur.toUpperCase()) : "";
    totals.set(`${Number(amt)}|${code}`, code);
  }
  const amounts = new Set([...totals.keys()].map((k) => k.split("|")[0]));
  const codes = new Set([...totals.values()].filter(Boolean));
  if (amounts.size > 1 || codes.size > 1) {
    const shown = [...totals.entries()].map(([k, c]) => `${k.split("|")[0]}${c ? " " + c : ""}`);
    warnings.push(`The invoice lists more than one total (${shown.join("; ")}). Enter the amount and currency to pay manually.`);
    out.amount = null;
  }

  // supplier / beneficiary: labelled, else the first substantial line that is not a heading
  const sup = flat.match(/(?:^|\n)\s*(?:from|supplier|vendor|beneficiary|seller|payee|account\s*holder|issued\s*by)\s*[:#]\s*([^\n]{2,120})/i);
  if (sup) out.beneficiary = sup[1].trim();

  const found = [out.amount, out.invoiceNumber, out.iban ?? out.wallet].filter(Boolean).length;
  out.confidence = found >= 3 ? "high" : found === 2 ? "medium" : found === 1 ? "low" : "none";
  return warnings.length ? { ...out, warnings } : out;
}

// ---------------------------------------------------------------------------------------------
// PDF text layer (digital PDFs only). Inflates FlateDecode streams with the platform DecompressionStream.
// ---------------------------------------------------------------------------------------------
function ascii85Decode(bytes: Uint8Array): Uint8Array | null {
  let s = new TextDecoder("latin1").decode(bytes).replace(/\s/g, "");
  if (s.startsWith("<~")) s = s.slice(2);
  const end = s.indexOf("~>");
  if (end >= 0) s = s.slice(0, end);
  const out: number[] = [];
  let group: number[] = [];
  const flush = (n: number) => {
    let v = 0;
    for (let i = 0; i < 5; i++) v = v * 85 + (i < group.length ? group[i] : 84);
    const b = [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
    for (let i = 0; i < n; i++) out.push(b[i]);
    group = [];
  };
  for (const ch of s) {
    if (ch === "z" && group.length === 0) { out.push(0, 0, 0, 0); continue; }
    const c = ch.charCodeAt(0) - 33;
    if (c < 0 || c > 84) return null;
    group.push(c);
    if (group.length === 5) flush(4);
  }
  if (group.length === 1) return null;
  if (group.length > 1) flush(group.length - 1);
  return new Uint8Array(out);
}

function asciiHexDecode(bytes: Uint8Array): Uint8Array | null {
  let s = new TextDecoder("latin1").decode(bytes).replace(/\s/g, "");
  const end = s.indexOf(">");
  if (end >= 0) s = s.slice(0, end);
  if (s.length % 2) s += "0";
  if (!/^[0-9a-fA-F]*$/.test(s)) return null;
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
  return out;
}

async function inflate(bytes: Uint8Array): Promise<Uint8Array | null> {
  for (const format of ["deflate", "deflate-raw"] as const) {
    try {
      const ds = new DecompressionStream(format);
      const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(ds);
      return new Uint8Array(await new Response(stream).arrayBuffer());
    } catch { /* try next */ }
  }
  return null;
}

function decodePdfString(s: string): string {
  return s.replace(/\\(\d{1,3}|[nrtbf()\\])/g, (_, e: string) => {
    if (/^\d/.test(e)) return String.fromCharCode(parseInt(e, 8));
    return ({ n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", "(": "(", ")": ")", "\\": "\\" } as Record<string, string>)[e] ?? e;
  });
}

function textFromContentStream(src: string): string {
  let out = "";
  // Walk text operators: (str) Tj, [(a) -10 (b)] TJ, ' and ", and line moves Td/TD/T*/ET.
  const re = /\((?:\\.|[^\\)])*\)|\[(?:[^\]\\]|\\.|\((?:\\.|[^\\)])*\))*\]|\bT\*|\bTd\b|\bTD\b|\bET\b|\bTj\b|\bTJ\b|'|"/g;
  let pending = "";
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const tok = m[0];
    if (tok.startsWith("(")) {
      pending += decodePdfString(tok.slice(1, -1));
    } else if (tok.startsWith("[")) {
      for (const part of tok.matchAll(/\((?:\\.|[^\\)])*\)|-?\d+(?:\.\d+)?/g)) {
        const p = part[0];
        if (p.startsWith("(")) pending += decodePdfString(p.slice(1, -1));
        else if (Number(p) < -180) pending += " ";
      }
    } else if (tok === "T*" || tok === "Td" || tok === "TD" || tok === "ET" || tok === "'" || tok === '"') {
      if (pending.trim()) out += pending + "\n";
      pending = "";
    }
  }
  if (pending.trim()) out += pending + "\n";
  return out;
}

export async function pdfTextLayer(bytes: Uint8Array): Promise<string> {
  const latin = new TextDecoder("latin1").decode(bytes);
  if (!latin.startsWith("%PDF")) return "";
  let text = "";
  const streamRe = /stream\r?\n/g;
  let m: RegExpExecArray | null;
  while ((m = streamRe.exec(latin))) {
    const start = m.index + m[0].length;
    const end = latin.indexOf("endstream", start);
    if (end < 0) break;
    const dictStart = latin.lastIndexOf("obj", m.index);
    const dict = latin.slice(Math.max(0, dictStart), m.index);
    let chunk = bytes.subarray(start, end);
    while (chunk.length && (chunk[chunk.length - 1] === 10 || chunk[chunk.length - 1] === 13)) chunk = chunk.subarray(0, chunk.length - 1);
    let data: Uint8Array | null = chunk;
    // Filters are applied in order; ReportLab and others write [/ASCII85Decode /FlateDecode].
    const filterMatch = dict.match(/\/Filter\s*(\[([^\]]*)\]|\/[A-Za-z0-9]+)/);
    const filters = filterMatch ? [...filterMatch[1].matchAll(/\/([A-Za-z0-9]+)/g)].map((x) => x[1]) : [];
    for (const f of filters) {
      if (!data) break;
      if (f === "ASCII85Decode") data = ascii85Decode(data);
      else if (f === "FlateDecode") data = await inflate(data);
      else if (f === "ASCIIHexDecode") data = asciiHexDecode(data);
      else { data = null; }
    }
    if (!data) continue;
    const src = new TextDecoder("latin1").decode(data);
    if (/\bBT\b/.test(src) && /\bT[jJ]\b|'/.test(src)) text += textFromContentStream(src);
    streamRe.lastIndex = end;
  }
  return text;
}

// ---------------------------------------------------------------------------------------------
// Providers
// ---------------------------------------------------------------------------------------------
export class MockInvoiceOcrProvider implements InvoiceOcrProvider {
  readonly name = "mock";
  async extract(file: Uint8Array, mime: string): Promise<InvoiceExtraction> {
    if (mime === "application/pdf") {
      const text = await pdfTextLayer(file);
      if (text.trim()) {
        return { provider: this.name, ...parseInvoiceText(text), note: "Extracted from the PDF text layer (mock provider, no external service)." };
      }
      return { provider: this.name, ...EMPTY, note: "This PDF has no text layer (scanned). Fill in the invoice details manually, or connect an OCR provider." };
    }
    return { provider: this.name, ...EMPTY, note: "Photos need an OCR provider. Fill in the invoice details manually for now." };
  }
}

type AzureField = { valueString?: string; valueDate?: string; valueNumber?: number; content?: string; valueCurrency?: { amount?: number; currencyCode?: string }; valueArray?: { valueObject?: Record<string, AzureField> }[] };

export class AzureInvoiceOcrProvider implements InvoiceOcrProvider {
  readonly name = "azure";
  constructor(private readonly endpoint: string, private readonly key: string, private readonly apiVersion = "2024-11-30") {}

  async extract(file: Uint8Array, mime: string): Promise<InvoiceExtraction> {
    const base = this.endpoint.replace(/\/$/, "");
    let bin = "";
    for (let i = 0; i < file.length; i += 0x8000) bin += String.fromCharCode(...file.subarray(i, i + 0x8000));
    const start = await fetch(`${base}/documentintelligence/documentModels/prebuilt-invoice:analyze?api-version=${this.apiVersion}`, {
      method: "POST",
      headers: { "Ocp-Apim-Subscription-Key": this.key, "Content-Type": "application/json" },
      body: JSON.stringify({ base64Source: btoa(bin) }),
      signal: AbortSignal.timeout(20000),
    });
    if (start.status !== 202) throw new Error(`azure analyze failed: ${start.status}`);
    const op = start.headers.get("operation-location");
    if (!op) throw new Error("azure analyze: no operation-location");
    let result: Record<string, unknown> | null = null;
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      const poll = await fetch(op, { headers: { "Ocp-Apim-Subscription-Key": this.key }, signal: AbortSignal.timeout(15000) });
      const d = await poll.json();
      if (d.status === "succeeded") { result = d.analyzeResult ?? null; break; }
      if (d.status === "failed") throw new Error("azure analyze failed");
    }
    if (!result) throw new Error("azure analyze timed out");
    const docs = (result.documents ?? []) as { fields?: Record<string, AzureField> }[];
    const f = docs[0]?.fields ?? {};
    const str = (x?: AzureField) => (x?.valueString ?? x?.content ?? null)?.toString().trim() || null;
    const cur = f.InvoiceTotal ?? f.AmountDue;
    const amount = cur?.valueCurrency?.amount ?? cur?.valueNumber ?? null;
    let iban: string | null = null;
    let bic: string | null = null;
    for (const p of f.PaymentDetails?.valueArray ?? []) {
      const o = p.valueObject ?? {};
      if (!iban && o.IBAN) iban = str(o.IBAN)?.replace(/\s/g, "").toUpperCase() ?? null;
      if (!bic && o.SWIFT) bic = str(o.SWIFT)?.replace(/\s/g, "").toUpperCase() ?? null;
    }
    const out: InvoiceExtraction = {
      provider: this.name,
      invoiceNumber: str(f.InvoiceId),
      invoiceDate: f.InvoiceDate?.valueDate ?? (str(f.InvoiceDate) ? isoDate(str(f.InvoiceDate)!) : null),
      amount: amount !== null ? String(amount) : null,
      currency: cur?.valueCurrency?.currencyCode ?? null,
      beneficiary: str(f.VendorName) ?? str(f.VendorAddressRecipient),
      iban: iban && ibanValid(iban) ? iban : iban,
      bic,
      wallet: null,
      confidence: "medium",
      note: "Extracted by Azure AI Document Intelligence (prebuilt invoice).",
    };
    if (!out.currency || !out.wallet) {
      const content = String(result.content ?? "");
      const h = parseInvoiceText(content);
      out.currency = out.currency ?? h.currency;
      out.wallet = h.wallet;
    }
    void mime;
    return out;
  }
}

export function invoiceOcrProvider(): InvoiceOcrProvider {
  const want = (Deno.env.get("C2B_OCR_PROVIDER") ?? "mock").toLowerCase();
  const endpoint = Deno.env.get("AZURE_DOCINTEL_ENDPOINT") ?? "";
  const key = Deno.env.get("AZURE_DOCINTEL_KEY") ?? "";
  if (want === "azure" && endpoint && key) return new AzureInvoiceOcrProvider(endpoint, key);
  return new MockInvoiceOcrProvider();
}
