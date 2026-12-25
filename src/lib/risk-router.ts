/**
 * DYNAMIC_RISK_ROUTING – deterministic triage of the agent's output.
 *
 * The LLM gives evidence; this function makes the routing decision. Keeping it
 * as plain code means every routing outcome can be reproduced exactly for an
 * auditor.
 *
 * Rules are evaluated in order of severity:
 *   1. Sanctions hit OR any flagged transaction OR aml_hit_count > 0 → HUMAN_IN_THE_LOOP (HIGH)
 *   2. Any discrepancy, face match ≤ 95%, failed liveness, or a
 *      pre-screen hit the agent did not flag, or a judge objection  → EDD_QUEUE        (MEDIUM)
 *   J. The judge was required but gave no usable verdict             → HUMAN_IN_THE_LOOP (HIGH)
 *   3. Face match > 95% AND aml_hit_count == 0                       → ACTIVE           (LOW)
 *
 * Rule 3 also requires "no discrepancies", which rule 2 already excludes, so a
 * misspelled name can never be auto-approved.
 *
 * The LLM judge can only move a case away from ACTIVE, and only when its review
 * is marked `enforced`. In shadow mode this function ignores it.
 */
import type { AccountState, AgentResult, RiskLevel, ScreeningResult } from "./types";

export const FACE_MATCH_AUTO_APPROVE_THRESHOLD = 95;

export interface RoutingDecision {
  state: Extract<AccountState, "ACTIVE" | "EDD_QUEUE" | "HUMAN_IN_THE_LOOP">;
  riskLevel: Exclude<RiskLevel, "UNASSESSED">;
  rule: string;
  reasons: string[];
}

export function routeRisk(r: AgentResult & Partial<ScreeningResult>): RoutingDecision {
  const high: string[] = [];
  if (r.sanctions_hits.length > 0)
    high.push(`${r.sanctions_hits.length} sanctions/PEP list match(es): ${r.sanctions_hits.map((s) => s.list).join(", ")}`);
  if (r.flagged_transactions.length > 0)
    high.push(`${r.flagged_transactions.length} suspicious transaction(s) flagged by the agent`);
  if (r.aml_hit_count > 0 && high.length === 0) high.push(`aml_hit_count = ${r.aml_hit_count}`);

  if (high.length) {
    return {
      state: "HUMAN_IN_THE_LOOP",
      riskLevel: "HIGH",
      rule: "R1: sanctions hit or suspicious transaction → HUMAN_IN_THE_LOOP",
      reasons: high,
    };
  }

  const medium: string[] = [];
  for (const d of r.discrepancies) medium.push(`${d.severity} discrepancy in ${d.field} (${d.source}): "${d.declared}" vs "${d.observed}"`);
  if (r.biometric.face_match_score <= FACE_MATCH_AUTO_APPROVE_THRESHOLD)
    medium.push(`Face match ${r.biometric.face_match_score.toFixed(1)}% is not above the ${FACE_MATCH_AUTO_APPROVE_THRESHOLD}% auto-approve threshold`);
  if (!r.biometric.liveness_passed) medium.push("Liveness check did not pass");
  for (const u of r.unresolved_prescreen ?? []) medium.push(`${u.txn_id} matched the pre-screen (${u.category}) but the agent did not flag it. ${u.reason}`);
  const judge = r.judge?.enforced ? r.judge : undefined;
  for (const o of judge?.objections ?? []) medium.push(`Judge objection, ${o.check.replaceAll("_", " ")} (${o.citations.join(", ")}): ${o.explanation}`);

  if (medium.length) {
    return {
      state: "EDD_QUEUE",
      riskLevel: "MEDIUM",
      rule: "R2: discrepancy, weak identity match, unflagged pre-screen hit or judge objection → EDD_QUEUE",
      reasons: medium,
    };
  }

  if (judge?.status === "unavailable") {
    return {
      state: "HUMAN_IN_THE_LOOP",
      riskLevel: "HIGH",
      rule: "RJ: required judge review did not complete → HUMAN_IN_THE_LOOP",
      reasons: [`The second review gave no usable verdict: ${judge.error ?? "unknown error"}`],
    };
  }

  return {
    state: "ACTIVE",
    riskLevel: "LOW",
    rule: `R3: face match > ${FACE_MATCH_AUTO_APPROVE_THRESHOLD}% AND aml_hit_count == 0 → ACTIVE`,
    reasons: [
      `Face match ${r.biometric.face_match_score.toFixed(1)}%`,
      "0 AML hits",
      "No discrepancies between declared data and documents",
    ],
  };
}
