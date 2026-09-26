/**
 * Generates dummy customers and sample onboarding files (PDF passport, JPEG
 * utility bill, PNG selfie, CSV transactions) so the pipeline can be exercised
 * without real PII.
 */
import type { CustomerProfile, DocumentKind } from "./types";

const FIRST = ["Amelia", "Rahul", "Mei Ling", "Oliver", "Siti", "Lucas", "Priya", "Daniel", "Hannah", "Kenji", "Farah", "Matteo"];
const LAST = ["Tan", "Sharma", "Wong", "Bennett", "Rahman", "Moreau", "Iyer", "Schneider", "Lim", "Nakamura", "Haddad", "Rossi"];
const COUNTRIES = ["Singapore", "India", "Malaysia", "United Kingdom", "Indonesia", "France", "Germany", "Japan", "Italy", "Australia"];
const STREETS = ["Orchard Road", "Tanjong Pagar Rd", "Robinson Road", "Holland Ave", "Bukit Timah Rd", "Marine Parade Rd"];

const pick = <T,>(a: readonly T[]) => a[Math.floor(Math.random() * a.length)];

export function randomCustomer(): CustomerProfile {
  const first = pick(FIRST);
  const last = pick(LAST);
  const y = 1960 + Math.floor(Math.random() * 42);
  const m = String(1 + Math.floor(Math.random() * 12)).padStart(2, "0");
  const d = String(1 + Math.floor(Math.random() * 28)).padStart(2, "0");
  return {
    customerName: `${first} ${last}`,
    email: `${first.split(" ")[0].toLowerCase()}.${last.toLowerCase()}@example.com`,
    dateOfBirth: `${y}-${m}-${d}`,
    nationality: pick(COUNTRIES),
    address: `${10 + Math.floor(Math.random() * 400)} ${pick(STREETS)}, #${String(2 + Math.floor(Math.random() * 30)).padStart(2, "0")}-${String(1 + Math.floor(Math.random() * 20)).padStart(2, "0")}, Singapore ${238000 + Math.floor(Math.random() * 999)}`,
  };
}

// ---------------------------------------------------------------------------
// File builders
// ---------------------------------------------------------------------------

function buildPdf(lines: string[]): Buffer {
  const esc = (s: string) => s.replace(/[\\()]/g, (c) => `\\${c}`);
  const content = ["BT", "/F1 12 Tf", "72 760 Td", "16 TL", ...lines.map((l) => `(${esc(l)}) '`), "ET"].join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(Buffer.byteLength(body));
    body += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(body);
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  body += offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, "latin1");
}

// 1×1 placeholders with correct magic bytes
const TINY_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const TINY_JPEG =
  "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=";

const ORDINARY: Array<[string, string, string, number, "IN" | "OUT"]> = [
  ["Monthly salary", "ACME Pte Ltd", "SG", 7800, "IN"],
  ["Rent payment", "Landlord – K. Ong", "SG", 2900, "OUT"],
  ["NTUC FairPrice", "NTUC FairPrice", "SG", 184.35, "OUT"],
  ["SP Group utilities", "SP Services", "SG", 142.1, "OUT"],
  ["Grab ride", "Grab", "SG", 18.6, "OUT"],
  ["Singtel mobile", "Singtel", "SG", 58, "OUT"],
  ["Netflix", "Netflix", "US", 19.98, "OUT"],
  ["Cold Storage", "Cold Storage", "SG", 96.4, "OUT"],
  ["Dividend", "DBS Vickers", "SG", 312.5, "IN"],
  ["Transfer to savings", "Own account", "SG", 1500, "OUT"],
  ["Amazon purchase", "Amazon", "US", 76.2, "OUT"],
  ["Restaurant", "Din Tai Fung", "SG", 88.9, "OUT"],
];

const SUSPICIOUS: Array<[string, string, string, number, "IN" | "OUT"]> = [
  ["Crypto exchange withdrawal", "Binance", "SC", 4800, "OUT"],
  ["Wire – consulting fee", "Harbour Crest Holdings Ltd", "KY", 25000, "OUT"],
  ["Wire transfer", "Emerald Bay Trading SA", "PA", 9800, "OUT"],
  ["Wire transfer", "Emerald Bay Trading SA", "PA", 9650, "OUT"],
  ["Incoming wire", "Nordwind Logistics OOO", "RU", 42000, "IN"],
  ["USDT purchase", "Kraken", "US", 3200, "OUT"],
];

export function buildTransactionsCsv(opts: { suspiciousCount?: number } = {}): string {
  const suspiciousCount = opts.suspiciousCount ?? Math.floor(Math.random() * 3); // 0–2
  const rows: Array<[string, string, string, number, "IN" | "OUT"]> = [];
  for (let i = 0; i < 16; i++) rows.push(ORDINARY[i % ORDINARY.length]);
  const shuffled = [...SUSPICIOUS].sort(() => Math.random() - 0.5);
  rows.push(...shuffled.slice(0, suspiciousCount));
  rows.sort(() => Math.random() - 0.5);

  const start = Date.now() - 60 * 86_400_000;
  const lines = ["txn_id,date,description,counterparty,country,amount,currency,direction"];
  rows.forEach((r, i) => {
    const date = new Date(start + i * 3.5 * 86_400_000).toISOString().slice(0, 10);
    const jitter = r[3] > 1000 ? r[3] : Math.round(r[3] * (0.85 + Math.random() * 0.3) * 100) / 100;
    lines.push([`TXN-${String(i + 1).padStart(4, "0")}`, date, r[0], `"${r[1]}"`, r[2], jitter.toFixed(2), "SGD", r[4]].join(","));
  });
  return lines.join("\n") + "\n";
}

export function buildSampleDocuments(profile: CustomerProfile): Record<DocumentKind, { fileName: string; mimeType: string; data: Buffer }> {
  const slug = profile.customerName.toLowerCase().replace(/[^a-z]+/g, "_");
  const passport = buildPdf([
    "PASSPORT / SPECIMEN - SYNTHETIC TEST DOCUMENT",
    `NAME: ${profile.customerName.toUpperCase()}`,
    `DOB: ${profile.dateOfBirth}`,
    `NATIONALITY: ${profile.nationality}`,
    `DOCNO: P${Math.floor(10_000_000 + Math.random() * 89_999_999)}`,
    "EXPIRY: 2031-04-30",
  ]);
  return {
    passport: { fileName: `passport_${slug}.pdf`, mimeType: "application/pdf", data: passport },
    utilityBill: { fileName: `utility_bill_${slug}.jpg`, mimeType: "image/jpeg", data: Buffer.from(TINY_JPEG, "base64") },
    selfie: { fileName: `selfie_${slug}.png`, mimeType: "image/png", data: Buffer.from(TINY_PNG, "base64") },
    transactions: { fileName: `transactions_${slug}.csv`, mimeType: "text/csv", data: Buffer.from(buildTransactionsCsv()) },
  };
}
