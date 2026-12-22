import assert from "node:assert/strict";
import { test } from "node:test";
import { createMockAgent } from "../src/lib/agent/mock-agent";
import { buildScreeningPrompt } from "../src/lib/agent/prompts";
import { parseTransactionsCsv, preScreenTransactions } from "../src/lib/agent/tools";
import { buildSampleDocuments, buildTransactionsCsv, randomCustomer } from "../src/lib/mock-documents";
import { routeRisk } from "../src/lib/risk-router";
import { checkTransition, canTransition } from "../src/lib/state-machine";
import { validateDocument } from "../src/lib/storage";
import { ScreeningResultSchema, type AgentResult } from "../src/lib/types";

const base: AgentResult = {
  confidence_score: 95,
  aml_hit_count: 0,
  audit_summary: "ok",
  ocr: { full_name: "A", date_of_birth: "1990-01-01", document_number: "P1", nationality: "SG", expiry_date: "2030-01-01", extraction_confidence: 99 },
  biometric: { face_match_score: 98, liveness_passed: true },
  discrepancies: [],
  sanctions_hits: [],
  flagged_transactions: [],
  reasoning: ["x"],
  agent: { mode: "mock", model: "t", duration_ms: 1 },
};

test("graph rejects illegal edges", () => {
  assert.equal(canTransition("DATA_INGESTION", "ACTIVE"), false);
  assert.equal(canTransition("HUMAN_IN_THE_LOOP", "EDD_QUEUE"), false);
  assert.equal(canTransition("ACTIVE", "REJECTED"), false);
  assert.equal(checkTransition("DATA_INGESTION", "ACTIVE").allowed, false);
});

test("ingestion exit requires all four documents", () => {
  const doc = { kind: "passport", fileName: "p.pdf", mimeType: "application/pdf", sizeBytes: 1, sha256: "", stagedPath: "", stagedAt: "", source: "sample" } as const;
  const partial = checkTransition("DATA_INGESTION", "AI_AGENTIC_SCREENING", { documents: { passport: doc } });
  assert.equal(partial.allowed, false);
  assert.match(partial.unmet[0], /utilityBill, selfie, transactions/);
  const full = checkTransition("DATA_INGESTION", "AI_AGENTIC_SCREENING", {
    documents: { passport: doc, utilityBill: { ...doc, kind: "utilityBill" }, selfie: { ...doc, kind: "selfie" }, transactions: { ...doc, kind: "transactions" } },
  });
  assert.equal(full.allowed, true);
});

test("screening exit requires schema-valid agent output", () => {
  assert.equal(checkTransition("AI_AGENTIC_SCREENING", "DYNAMIC_RISK_ROUTING", { screeningResult: { confidence_score: 1 } }).allowed, false);
  assert.equal(checkTransition("AI_AGENTIC_SCREENING", "DYNAMIC_RISK_ROUTING", { screeningResult: base }).allowed, true);
  assert.equal(checkTransition("AI_AGENTIC_SCREENING", "HUMAN_IN_THE_LOOP", {}).allowed, false);
  assert.equal(checkTransition("AI_AGENTIC_SCREENING", "HUMAN_IN_THE_LOOP", { agentError: "timeout" }).allowed, true);
});

test("router: clean → ACTIVE", () => {
  assert.equal(routeRisk(base).state, "ACTIVE");
});

test("router: face match must be strictly > 95", () => {
  assert.equal(routeRisk({ ...base, biometric: { face_match_score: 95, liveness_passed: true } }).state, "EDD_QUEUE");
});

test("router: minor discrepancy → EDD even with perfect face match", () => {
  const r = routeRisk({ ...base, discrepancies: [{ field: "full_name", declared: "Tan", observed: "Tna", source: "Utility bill", severity: "minor", explanation: "" }] });
  assert.equal(r.state, "EDD_QUEUE");
  assert.equal(r.riskLevel, "MEDIUM");
});

test("router: sanctions or flagged txn → HITL, overriding everything else", () => {
  const flagged = { txn_id: "T1", date: "", amount: 1, currency: "SGD", counterparty: "X", country: "KY", category: "Tax haven", severity: "high" as const, reason: "" };
  assert.equal(routeRisk({ ...base, flagged_transactions: [flagged], aml_hit_count: 1 }).state, "HUMAN_IN_THE_LOOP");
  assert.equal(routeRisk({ ...base, sanctions_hits: [{ list: "OFAC", matched_name: "A", match_score: 90, details: "" }] }).state, "HUMAN_IN_THE_LOOP");
});

test("routing guard only allows the router's chosen target", () => {
  assert.equal(checkTransition("DYNAMIC_RISK_ROUTING", "ACTIVE", { screeningResult: base }).allowed, true);
  assert.equal(checkTransition("DYNAMIC_RISK_ROUTING", "HUMAN_IN_THE_LOOP", { screeningResult: base }).allowed, false);
});

test("HITL exit requires analyst name and ≥20 char justification", () => {
  assert.equal(checkTransition("HUMAN_IN_THE_LOOP", "ACTIVE", { analystName: "J", justification: "ok" }).allowed, false);
  assert.equal(checkTransition("HUMAN_IN_THE_LOOP", "REJECTED", { analystName: "", justification: "x".repeat(40) }).allowed, false);
  assert.equal(checkTransition("HUMAN_IN_THE_LOOP", "REJECTED", { analystName: "J. Lim", justification: "Confirmed transfers to shell entity in KY." }).allowed, true);
});

test("pre-screen catches tax havens, crypto and structuring", () => {
  const csv = `txn_id,date,description,counterparty,country,amount,currency,direction
T1,2026-01-01,Salary,ACME,SG,5000,SGD,IN
T2,2026-01-02,Wire,Harbour Ltd,KY,25000,SGD,OUT
T3,2026-01-03,Withdrawal,Binance,US,4000,SGD,OUT
T4,2026-01-04,Wire,Foo,SG,9800,SGD,OUT
T5,2026-01-05,Wire,Bar,SG,9700,SGD,OUT`;
  const c = preScreenTransactions(parseTransactionsCsv(csv));
  assert.deepEqual(c.map((x) => x.txn.txn_id).sort(), ["T2", "T3", "T4", "T5"]);
});

test("document validation checks extension and magic bytes", () => {
  const docs = buildSampleDocuments(randomCustomer());
  assert.equal(validateDocument("passport", docs.passport.fileName, docs.passport.mimeType, docs.passport.data), null);
  assert.equal(validateDocument("selfie", docs.selfie.fileName, docs.selfie.mimeType, docs.selfie.data), null);
  assert.equal(validateDocument("utilityBill", docs.utilityBill.fileName, docs.utilityBill.mimeType, docs.utilityBill.data), null);
  assert.equal(validateDocument("transactions", docs.transactions.fileName, "text/csv", docs.transactions.data), null);
  assert.match(validateDocument("passport", "x.pdf", "application/pdf", Buffer.from("not a pdf"))!, /not a valid PDF/);
  assert.match(validateDocument("selfie", "x.jpg", "image/jpeg", docs.utilityBill.data)!, /PNG/);
});

for (const scenario of ["LOW", "MEDIUM", "HIGH"] as const) {
  test(`mock agent scenario ${scenario} produces valid output that routes correctly`, async () => {
    const profile = randomCustomer();
    const docs = buildSampleDocuments(profile);
    const steps: string[] = [];
    const agent = createMockAgent({ delayMs: 0, forceScenario: scenario });
    const result = await agent.run(
      { profile, passportPdf: docs.passport.data, utilityBillJpeg: docs.utilityBill.data, selfiePng: docs.selfie.data, transactionsCsv: buildTransactionsCsv({ suspiciousCount: 2 }) },
      (m) => void steps.push(m),
    );
    ScreeningResultSchema.parse(result);
    assert.ok(steps.length >= 4);
    const expected = { LOW: "ACTIVE", MEDIUM: "EDD_QUEUE", HIGH: "HUMAN_IN_THE_LOOP" }[scenario];
    assert.equal(routeRisk(result).state, expected);
  });
}

test("LLM prompt carries only the declared profile, even when given a whole database row", () => {
  const row = { ...randomCustomer(), id: "db-id", documents: { passport: { stagedPath: "/secret/path" } }, aiAuditTrail: [{ message: "internal" }] };
  const prompt = buildScreeningPrompt({ profile: row, ocr: base.ocr, biometric: base.biometric, candidates: [], transactionsCsv: "date,amount" });
  assert.match(prompt, new RegExp(row.customerName));
  assert.doesNotMatch(prompt, /db-id|secret|internal/);
});
