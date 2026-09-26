/**
 * Mock screening agent.
 *
 * Runs the same steps as the live agent (OCR → biometrics → transaction
 * analysis) against the real uploaded payload, waits ~2 seconds, and then
 * randomly picks one of the three routing outcomes. Findings are built from
 * the customer's actual data so the case file stays realistic.
 */
import type { ScreeningResult } from "../types";
import {
  HIGH_RISK_JURISDICTIONS,
  TAX_HAVEN_JURISDICTIONS,
  mockBiometricMatch,
  mockOcrPassport,
  normalizeName,
  parseTransactionsCsv,
  preScreenTransactions,
} from "./tools";
import type { AgentInput, AgentStepReporter, ScreeningAgent } from "./types";

export type MockScenario = "LOW" | "MEDIUM" | "HIGH";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const round1 = (n: number) => Math.round(n * 10) / 10;
const between = (lo: number, hi: number) => round1(lo + Math.random() * (hi - lo));

function misspell(name: string): string {
  const parts = name.split(" ");
  const last = parts[parts.length - 1];
  let mutated: string;
  if (last.length > 3) {
    const i = 1 + Math.floor(Math.random() * (last.length - 2));
    mutated = last.slice(0, i) + last[i + 1] + last[i] + last.slice(i + 2); // swap adjacent letters
    if (mutated === last) mutated = last + last[last.length - 1];
  } else {
    mutated = last + last[last.length - 1];
  }
  parts[parts.length - 1] = mutated;
  return parts.join(" ");
}

export function createMockAgent(opts: { delayMs?: number; forceScenario?: MockScenario } = {}): ScreeningAgent {
  const delayMs = opts.delayMs ?? 2000;
  return {
    mode: "mock",
    async run(input: AgentInput, onStep: AgentStepReporter): Promise<ScreeningResult> {
      const started = Date.now();
      const scenario: MockScenario = opts.forceScenario ?? (["LOW", "MEDIUM", "HIGH"] as const)[Math.floor(Math.random() * 3)];
      const reasoning: string[] = [];

      // Step 1 – OCR
      await sleep(delayMs * 0.3);
      const ocr = mockOcrPassport(input.passportPdf, input.profile);
      await onStep("OCR API extracted identity fields from passport PDF", { name: ocr.full_name, dob: ocr.date_of_birth, confidence: round1(ocr.extraction_confidence) });
      reasoning.push(`OCR read passport ${ocr.document_number}: name "${ocr.full_name}", DOB ${ocr.date_of_birth}, ${ocr.extraction_confidence.toFixed(1)}% extraction confidence.`);

      const discrepancies: ScreeningResult["discrepancies"] = [];
      if (normalizeName(ocr.full_name) !== normalizeName(input.profile.customerName)) {
        discrepancies.push({ field: "full_name", declared: input.profile.customerName, observed: ocr.full_name, source: "Passport (OCR)", severity: "minor", explanation: "Declared name differs from the name read off the passport." });
      }
      if (ocr.date_of_birth !== input.profile.dateOfBirth) {
        discrepancies.push({ field: "date_of_birth", declared: input.profile.dateOfBirth, observed: ocr.date_of_birth, source: "Passport (OCR)", severity: "major", explanation: "Declared DOB does not match the passport." });
      }

      // Step 2 – Biometrics
      await sleep(delayMs * 0.3);
      const faceRange: [number, number] = scenario === "MEDIUM" && Math.random() < 0.4 ? [89, 94.8] : [95.6, 99.7];
      const biometric = mockBiometricMatch(faceRange);
      await onStep("Biometric API compared live selfie (PNG) to passport photo", biometric);
      reasoning.push(`Selfie vs passport photo similarity ${biometric.face_match_score}% with liveness ${biometric.liveness_passed ? "passed" : "failed"}.`);

      // Step 3 – Transactions
      await sleep(delayMs * 0.4);
      const txns = parseTransactionsCsv(input.transactionsCsv);
      const candidates = preScreenTransactions(txns);
      await onStep(`LLM analysed ${txns.length} transactions (${candidates.length} pre-screen candidates)`, { transactions: txns.length, candidates: candidates.map((c) => c.txn.txn_id) });
      reasoning.push(`Parsed ${txns.length} transactions from the CSV. The rule-based pre-screen surfaced ${candidates.length} candidate(s) for review.`);

      const flagged: ScreeningResult["flagged_transactions"] = [];
      const sanctions: ScreeningResult["sanctions_hits"] = [];

      if (scenario === "MEDIUM") {
        const observed = misspell(input.profile.customerName);
        discrepancies.push({ field: "full_name", declared: input.profile.customerName, observed, source: "Utility bill (JPEG)", severity: "minor", explanation: "Name on the utility bill is a one-letter variant of the declared name. Likely a clerical error, but it needs confirmation." });
        reasoning.push(`The utility bill is addressed to "${observed}", a spelling variant of "${input.profile.customerName}". Recorded as a minor discrepancy.`);
      }

      if (scenario === "HIGH") {
        for (const c of candidates) {
          const severe = !!(TAX_HAVEN_JURISDICTIONS[c.txn.country] || HIGH_RISK_JURISDICTIONS[c.txn.country]) || c.category === "Possible structuring";
          flagged.push({
            txn_id: c.txn.txn_id, date: c.txn.date, amount: c.txn.amount, currency: c.txn.currency,
            counterparty: c.txn.counterparty, country: c.txn.country, category: c.category,
            severity: severe ? "high" : "medium",
            reason: `${c.txn.direction === "OUT" ? "Outgoing" : "Incoming"} ${c.txn.currency} ${c.txn.amount.toLocaleString()} ${c.txn.direction === "OUT" ? "to" : "from"} ${c.txn.counterparty}. ${c.reason} This is inconsistent with a salaried retail profile and has no documented economic purpose.`,
          });
        }
        if (flagged.length === 0 || Math.random() < 0.35) {
          sanctions.push({ list: "OFAC SDN (simulated)", matched_name: `${input.profile.customerName.split(" ")[0].toUpperCase()} ${input.profile.customerName.split(" ").slice(-1)[0].toUpperCase()}-AL`, match_score: between(78, 89), details: "Fuzzy name match against a designated individual. The DOB is within ±2 years, so it cannot be cleared automatically." });
          reasoning.push(`Sanctions screening returned a fuzzy match (${sanctions[0].match_score}%) against ${sanctions[0].list}. This needs manual disambiguation.`);
        }
        if (flagged.length) reasoning.push(`Flagged ${flagged.length} transaction(s): ${flagged.map((f) => `${f.txn_id} (${f.category})`).join(", ")}.`);
      } else if (candidates.length) {
        reasoning.push(`Reviewed and dismissed ${candidates.length} pre-screen candidate(s): amounts are proportionate to declared income and the counterparties are regulated entities. No AML typology is established.`);
      }

      const amlHits = sanctions.length + flagged.filter((f) => f.severity !== "low").length;
      const summaries: Record<MockScenario, string> = {
        LOW: `Identity verified: passport OCR matches the declared profile and the face match is ${biometric.face_match_score}%. No sanctions matches and no suspicious transactions across ${txns.length} records.`,
        MEDIUM: `No AML concerns in ${txns.length} transactions and no sanctions matches. However, ${discrepancies.length} minor identity discrepancy(ies)${biometric.face_match_score <= 95 ? ` and a borderline ${biometric.face_match_score}% face match` : ""} need enhanced due diligence before the account is opened.`,
        HIGH: `${amlHits} AML hit(s): ${flagged.length} suspicious transaction(s)${sanctions.length ? ` and ${sanctions.length} sanctions list match(es)` : ""}. The customer's activity shows typologies (${[...new Set(flagged.map((f) => f.category))].join(", ") || "sanctions exposure"}) that need an analyst decision.`,
      };

      const result: ScreeningResult = {
        confidence_score: scenario === "LOW" ? between(90, 98) : scenario === "MEDIUM" ? between(74, 88) : between(80, 93),
        aml_hit_count: amlHits,
        audit_summary: summaries[scenario],
        ocr: { ...ocr, extraction_confidence: round1(ocr.extraction_confidence) },
        biometric,
        discrepancies,
        sanctions_hits: sanctions,
        flagged_transactions: flagged,
        reasoning,
        agent: { mode: "mock", model: `mock-agent (scenario ${scenario})`, duration_ms: Date.now() - started },
      };
      await onStep("Agent emitted structured screening result", { confidence_score: result.confidence_score, aml_hit_count: result.aml_hit_count });
      return result;
    },
  };
}
