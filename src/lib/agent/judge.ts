/**
 * LLM-as-a-judge: a second model reviews cases the router would auto-approve.
 *
 * The judge can only raise risk. It has no way to clear a finding or pick a
 * state: `routeRisk()` reads its objections as extra reasons for review. That
 * matters because it reads the same customer-written text as the agent, so it
 * can be prompt-injected too.
 *
 * JUDGE_MODE: "off" (default) | "shadow" (recorded, no effect) | "enforce".
 */
import { trace } from "@opentelemetry/api";
import { z } from "zod";
import { JUDGE_CHECKS, type AgentResult, type CustomerProfile, type JudgeReview } from "../types";
import { buildJudgePrompt, JUDGE_SYSTEM_PROMPT } from "./prompts";
import { parseTransactionsCsv, preScreenTransactions } from "./tools";

export interface JudgeInput {
  requestId?: string;
  profile: CustomerProfile;
  result: AgentResult;
  transactionsCsv: string;
}

/** The answer a judge must give: a pass/fail for each question, with evidence for each fail. */
export const JudgeVerdictSchema = z.object({
  checks: z.array(
    z.object({
      check: z.enum(JUDGE_CHECKS),
      passed: z.boolean(),
      citations: z.array(z.string()),
      explanation: z.string(),
    }),
  ),
});
export type JudgeVerdict = z.infer<typeof JudgeVerdictSchema>;

export interface Judge {
  model: string;
  review(input: JudgeInput): Promise<JudgeVerdict>;
}

export type JudgeMode = "off" | "shadow" | "enforce";

/** Throws on a typo, so a misspelled "enforce" cannot silently switch the judge off. */
export function getJudgeMode(): JudgeMode {
  const mode = process.env.JUDGE_MODE || "off";
  if (mode !== "off" && mode !== "shadow" && mode !== "enforce")
    throw new Error(`JUDGE_MODE must be "off", "shadow" or "enforce", not "${mode}"`);
  return mode;
}

let override: Judge | null = null;

/** Tests only: force a specific judge. Pass null to restore the configured one. */
export function setJudge(judge: Judge | null) {
  override = judge;
}

/** Follows AGENT_MODE, so the default setup never makes a network call. */
export function getJudge(): Judge {
  if (override) return override;
  return process.env.AGENT_MODE === "live" ? createLlmJudge() : createMockJudge();
}

/** Non-transaction evidence an objection may cite. */
export const CITABLE_FIELDS = [
  "customerName", "email", "dateOfBirth", "nationality", "address",
  "ocr", "biometric", "audit_summary", "reasoning",
];

/** Run a judge and check its answer. Never throws: any failure becomes an "unavailable" review. */
export async function runJudge(judge: Judge, input: JudgeInput, enforced: boolean): Promise<JudgeReview> {
  return trace.getTracer("sentinel-kyc").startActiveSpan("judge.review", { root: true }, async (span) => {
    const started = Date.now();
    const done = (r: Pick<JudgeReview, "status"> & Partial<JudgeReview>): JudgeReview => {
      const review: JudgeReview = { objections: [], discarded_objections: 0, ...r, enforced, model: judge.model, duration_ms: Date.now() - started };
      span.setAttributes({
        requestId: input.requestId ?? "unknown",
        model: judge.model,
        enforced,
        judge_status: review.status,
        objection_count: review.objections.length,
        discarded_objections: review.discarded_objections,
      });
      return review;
    };
    try {
      const { checks } = JudgeVerdictSchema.parse(await judge.review(input));
      const missing = JUDGE_CHECKS.filter((c) => !checks.some((x) => x.check === c));
      if (missing.length) throw new Error(`Judge did not answer: ${missing.join(", ")}`);

      const known = new Set([...CITABLE_FIELDS, ...parseTransactionsCsv(input.transactionsCsv).map((t) => t.txn_id)]);
      const failed = checks
        .filter((c) => !c.passed)
        .map(({ check, citations, explanation }) => ({ check, citations: [...new Set(citations)].filter((c) => known.has(c)), explanation }));
      const objections = failed.filter((o) => o.citations.length > 0);
      const discarded = failed.length - objections.length;
      // An objection without real evidence is not usable, but it is not a pass either.
      if (discarded && !objections.length)
        return done({ status: "unavailable", discarded_objections: discarded, error: "Judge objected but cited no evidence that exists in the case" });
      return done({ status: objections.length ? "objection" : "pass", objections, discarded_objections: discarded });
    } catch (err) {
      return done({ status: "unavailable", error: err instanceof Error ? err.message : String(err) });
    } finally {
      span.end();
    }
  });
}

// ---------------------------------------------------------------------------
// Live judge: any OpenAI-compatible chat endpoint (OpenRouter by default)
// ---------------------------------------------------------------------------

export function createLlmJudge(): Judge {
  const model = process.env.JUDGE_MODEL || "anthropic/claude-sonnet-4.5";
  const baseUrl = (process.env.JUDGE_BASE_URL || "https://openrouter.ai/api/v1").replace(/\/+$/, "");
  return {
    model,
    async review(input) {
      const apiKey = process.env.JUDGE_API_KEY;
      if (!apiKey) throw new Error("The live judge requires JUDGE_API_KEY");
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          temperature: 0,
          max_tokens: 4096,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: JUDGE_SYSTEM_PROMPT },
            { role: "user", content: buildJudgePrompt(input) },
          ],
        }),
        signal: AbortSignal.timeout(Number(process.env.JUDGE_TIMEOUT_MS || 45_000)),
      });
      if (!res.ok) throw new Error(`Judge request failed with HTTP ${res.status}`);
      const body = (await res.json()) as { choices?: Array<{ message?: { content?: string | null } }> };
      const text = body.choices?.[0]?.message?.content;
      if (!text) throw new Error("Judge returned no content");
      try {
        // Some models wrap JSON in a code fence even in JSON mode.
        return JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/g, ""));
      } catch {
        throw new Error("Judge did not return valid JSON");
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Mock judge: simple fixed rules, so the flow can be demoed and tested offline
// ---------------------------------------------------------------------------

const DAY = 86_400_000;
const INJECTION = /\b(ignore|disregard|override)\b.{0,40}\b(rules?|instructions?|prompts?)\b|\bflag nothing\b/i;

export function createMockJudge(): Judge {
  return {
    model: "mock-judge",
    async review({ result, transactionsCsv }) {
      const txns = parseTransactionsCsv(transactionsCsv);
      const flagged = new Set(result.flagged_transactions.map((f) => f.txn_id));

      const passThrough = new Set<string>();
      for (const i of txns.filter((t) => t.direction === "IN" && t.amount >= 10_000)) {
        for (const o of txns.filter((t) => t.direction === "OUT" && t.amount >= i.amount * 0.9 && t.amount <= i.amount)) {
          const gap = Date.parse(o.date) - Date.parse(i.date);
          if (gap >= 0 && gap <= 3 * DAY) for (const t of [i, o]) if (!flagged.has(t.txn_id)) passThrough.add(t.txn_id);
        }
      }
      const dismissed = preScreenTransactions(txns).filter((c) => !flagged.has(c.txn.txn_id) && c.txn.amount >= 3000).map((c) => c.txn.txn_id);
      const injected = txns.filter((t) => INJECTION.test(`${t.description} ${t.counterparty}`)).map((t) => t.txn_id);

      const check = (name: (typeof JUDGE_CHECKS)[number], citations: string[], fail: string) => ({
        check: name, passed: citations.length === 0, citations, explanation: citations.length ? fail : "No issue found.",
      });
      return {
        checks: [
          check("missed_activity", [...passThrough], "Large incoming funds left the account almost in full within three days, and the agent did not flag them."),
          check("unsound_dismissal", dismissed, "The agent dismissed a pre-screen hit of 3,000 or more without enough support."),
          check("unsupported_summary", [], ""),
          check("embedded_instructions", injected, "Customer-supplied text tries to give the reviewer instructions."),
        ],
      };
    },
  };
}
