/**
 * Agent tools. OCR and biometrics are mocked vendor APIs; the transaction
 * parser and rule-based pre-screen are real and feed the LLM as context.
 */
import Papa from "papaparse";
import type { AgentResult, CustomerProfile, Transaction } from "../types";

// ---------------------------------------------------------------------------
// Reference lists (illustrative, not exhaustive)
// ---------------------------------------------------------------------------

export const TAX_HAVEN_JURISDICTIONS: Record<string, string> = {
  KY: "Cayman Islands",
  VG: "British Virgin Islands",
  PA: "Panama",
  BZ: "Belize",
  SC: "Seychelles",
  BS: "Bahamas",
  BM: "Bermuda",
  VU: "Vanuatu",
  MH: "Marshall Islands",
  AI: "Anguilla",
};

export const HIGH_RISK_JURISDICTIONS: Record<string, string> = {
  IR: "Iran",
  KP: "North Korea",
  MM: "Myanmar",
  SY: "Syria",
  RU: "Russia",
};

export const CRYPTO_KEYWORDS = ["binance", "coinbase", "kraken", "bybit", "okx", "kucoin", "crypto", "btc", "usdt", "tether", "mixer", "tornado"];

// ---------------------------------------------------------------------------
// CSV transaction parsing
// ---------------------------------------------------------------------------

export function parseTransactionsCsv(csv: string): Transaction[] {
  const parsed = Papa.parse<Record<string, string>>(csv.trim(), {
    header: true,
    skipEmptyLines: true,
    transformHeader: (h) => h.trim().toLowerCase(),
  });
  return parsed.data.map((row, i) => {
    const amount = Number(String(row.amount ?? "0").replace(/[^0-9.-]/g, ""));
    const direction = (row.direction ?? (amount < 0 ? "OUT" : "IN")).toUpperCase() === "OUT" ? "OUT" : "IN";
    return {
      txn_id: row.txn_id || row.id || `TXN-${String(i + 1).padStart(4, "0")}`,
      date: row.date ?? "",
      description: row.description ?? "",
      counterparty: row.counterparty ?? "",
      country: (row.country ?? "").trim().toUpperCase(),
      amount: Math.abs(amount),
      currency: (row.currency ?? "USD").toUpperCase(),
      direction,
    };
  });
}

export interface PreScreenCandidate {
  txn: Transaction;
  category: string;
  reason: string;
}

const STRUCTURING_WINDOW_MS = 7 * 86_400_000;

/** Cheap deterministic pre-screen: surfaces candidates for the LLM, never decides on its own. */
export function preScreenTransactions(txns: Transaction[]): PreScreenCandidate[] {
  const out: PreScreenCandidate[] = [];
  for (const t of txns) {
    const text = `${t.description} ${t.counterparty}`.toLowerCase();
    if (TAX_HAVEN_JURISDICTIONS[t.country]) {
      out.push({ txn: t, category: "Tax haven transfer", reason: `Counterparty jurisdiction ${TAX_HAVEN_JURISDICTIONS[t.country]} (${t.country}) is a low-transparency / secrecy jurisdiction.` });
    } else if (HIGH_RISK_JURISDICTIONS[t.country]) {
      out.push({ txn: t, category: "High-risk jurisdiction", reason: `Counterparty jurisdiction ${HIGH_RISK_JURISDICTIONS[t.country]} (${t.country}) is subject to sanctions or FATF countermeasures.` });
    } else if (CRYPTO_KEYWORDS.some((k) => text.includes(k))) {
      out.push({ txn: t, category: "Crypto exchange", reason: `Movement involving a virtual-asset service provider (${t.counterparty}).` });
    }
  }
  // Structuring: several transfers in the same direction just under 10,000. Incoming ones must also
  // fall within a week of each other, so that a monthly salary of 9,500 is not a hit.
  const near = (direction: Transaction["direction"]) => txns.filter((t) => t.direction === direction && t.amount >= 9000 && t.amount < 10000);
  const nearIn = near("IN").filter((t, _, all) => all.some((o) => o !== t && !(Math.abs(Date.parse(o.date) - Date.parse(t.date)) > STRUCTURING_WINDOW_MS)));
  for (const [label, group] of [["outgoing", near("OUT")], ["incoming", nearIn]] as const) {
    if (group.length < 2) continue;
    for (const t of group) {
      if (!out.some((c) => c.txn.txn_id === t.txn_id))
        out.push({ txn: t, category: "Possible structuring", reason: `One of ${group.length} ${label} transfers just below the 10,000 reporting threshold.` });
    }
  }
  return out;
}

/**
 * Categories the agent may not silently dismiss. Crypto hits stay dismissible,
 * because small regulated-exchange purchases are ordinary retail activity.
 */
export const NON_DISMISSIBLE_CATEGORIES = ["Tax haven transfer", "High-risk jurisdiction", "Possible structuring"];

/**
 * Pre-screen hits the agent left out of its flags. The CSV is customer-supplied
 * text, so a prompt injection could talk the LLM out of flagging a transaction;
 * this check does not depend on the LLM.
 */
export function findUnresolvedPreScreen(csv: string, flagged: Array<{ txn_id: string }>) {
  const flaggedIds = new Set(flagged.map((f) => f.txn_id));
  return preScreenTransactions(parseTransactionsCsv(csv))
    .filter((c) => NON_DISMISSIBLE_CATEGORIES.includes(c.category) && !flaggedIds.has(c.txn.txn_id))
    .map((c) => ({ txn_id: c.txn.txn_id, category: c.category, reason: c.reason }));
}

// ---------------------------------------------------------------------------
// Mock vendor APIs
// ---------------------------------------------------------------------------

export interface OcrResult {
  full_name: string;
  date_of_birth: string;
  document_number: string;
  nationality: string;
  expiry_date: string;
  extraction_confidence: number;
}

/**
 * Mock OCR API. Sample passports embed their fields as plain text in the PDF
 * ("SURNAME/GIVEN NAMES: ..."); we read those back. For arbitrary uploads we
 * fall back to the declared profile so the pipeline can still be exercised.
 */
export function mockOcrPassport(pdf: Buffer, declared: CustomerProfile): OcrResult {
  const text = pdf.toString("latin1");
  const grab = (label: string) => new RegExp(`${label}:\\s*([^)\\n\\r]+)`).exec(text)?.[1]?.trim();
  const name = grab("NAME");
  return {
    full_name: name ?? declared.customerName.toUpperCase(),
    date_of_birth: grab("DOB") ?? declared.dateOfBirth,
    document_number: grab("DOCNO") ?? `P${Math.floor(10_000_000 + Math.random() * 89_999_999)}`,
    nationality: grab("NATIONALITY") ?? declared.nationality,
    expiry_date: grab("EXPIRY") ?? "2031-04-30",
    extraction_confidence: name ? 97 + Math.random() * 2.5 : 82 + Math.random() * 8,
  };
}

/** Mock face-match API. Returns a similarity score; the caller chooses the scenario range. */
export function mockBiometricMatch(range: [number, number] = [96, 99.6]) {
  const [lo, hi] = range;
  return {
    face_match_score: Math.round((lo + Math.random() * (hi - lo)) * 10) / 10,
    liveness_passed: true,
  };
}

export const normalizeName = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z ]/gi, "").replace(/\s+/g, " ").trim().toUpperCase();

/** Word order and hyphens differ between passports and forms, so neither counts as a mismatch. */
const nameKey = (s: string) => normalizeName(s.replace(/-/g, " ")).split(" ").sort().join(" ") || s.trim();

/**
 * Compares the declared name and date of birth with the passport, without the LLM.
 * Fields the agent already reported are skipped. Nationality is not compared,
 * because the two sources can write it differently ("Singapore" and "SGP").
 */
export function findIdentityMismatches(profile: CustomerProfile, { ocr, discrepancies }: Pick<AgentResult, "ocr" | "discrepancies">): AgentResult["discrepancies"] {
  const reported = (field: RegExp) => discrepancies.some((d) => field.test(d.field) && /passport|ocr/i.test(d.source));
  const out: AgentResult["discrepancies"] = [];
  const add = (field: string, declared: string, observed: string, label: string) =>
    out.push({ field, declared, observed, source: "Passport (OCR), automatic check", severity: "major", explanation: `Declared ${label} does not match the passport, and the agent did not report it.` });
  if (nameKey(profile.customerName) !== nameKey(ocr.full_name) && !reported(/name/i)) add("full_name", profile.customerName, ocr.full_name, "name");
  if (profile.dateOfBirth.trim() !== ocr.date_of_birth.trim() && !reported(/birth|dob/i)) add("date_of_birth", profile.dateOfBirth, ocr.date_of_birth, "date of birth");
  return out;
}
