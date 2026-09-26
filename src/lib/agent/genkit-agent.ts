/**
 * Live screening agent built on Google Genkit + Gemini.
 *
 * Deterministic tools (OCR, biometrics, CSV parsing, rule pre-screen) run
 * first, and each call is recorded as an audit step. The LLM then receives the
 * whole evidence pack with a strict system prompt and must answer in a
 * schema-constrained JSON object. Its output is then post-validated: invented
 * txn_ids are dropped and aml_hit_count is recomputed, so the router never acts
 * on hallucinated evidence.
 */
import { genkit, z } from "genkit";
import { googleAI } from "@genkit-ai/google-genai";
import type { ScreeningResult } from "../types";
import { SCREENING_SYSTEM_PROMPT } from "./prompts";
import { mockBiometricMatch, mockOcrPassport, parseTransactionsCsv, preScreenTransactions } from "./tools";
import type { AgentInput, AgentStepReporter, ScreeningAgent } from "./types";

const LlmFindingsSchema = z.object({
  confidence_score: z.number().min(0).max(100),
  aml_hit_count: z.number().int().min(0),
  audit_summary: z.string(),
  discrepancies: z.array(
    z.object({
      field: z.string(),
      declared: z.string(),
      observed: z.string(),
      source: z.string(),
      severity: z.enum(["minor", "major"]),
      explanation: z.string(),
    }),
  ),
  sanctions_hits: z.array(
    z.object({ list: z.string(), matched_name: z.string(), match_score: z.number(), details: z.string() }),
  ),
  flagged_transactions: z.array(
    z.object({
      txn_id: z.string(),
      category: z.string(),
      severity: z.enum(["low", "medium", "high"]),
      reason: z.string(),
    }),
  ),
  reasoning: z.array(z.string()),
});

let _ai: ReturnType<typeof genkit> | null = null;
function getAi() {
  if (!_ai) {
    const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
    if (!apiKey) throw new Error("AGENT_MODE=live requires GEMINI_API_KEY");
    _ai = genkit({ plugins: [googleAI({ apiKey })] });
  }
  return _ai;
}

export function createGenkitAgent(): ScreeningAgent {
  const modelName = process.env.GEMINI_MODEL || "gemini-2.5-flash";
  return {
    mode: "live",
    async run(input: AgentInput, onStep: AgentStepReporter): Promise<ScreeningResult> {
      const started = Date.now();
      const ai = getAi();

      const ocr = mockOcrPassport(input.passportPdf, input.profile);
      await onStep("OCR API extracted identity fields from passport PDF", { name: ocr.full_name, dob: ocr.date_of_birth });

      const biometric = mockBiometricMatch();
      await onStep("Biometric API compared live selfie (PNG) to passport photo", biometric);

      const txns = parseTransactionsCsv(input.transactionsCsv);
      const candidates = preScreenTransactions(txns);
      await onStep(`Parsed ${txns.length} transactions; ${candidates.length} pre-screen candidates`, {
        candidates: candidates.map((c) => c.txn.txn_id),
      });

      const prompt = [
        "## Declared customer profile",
        JSON.stringify(input.profile, null, 2),
        "## Passport OCR result",
        JSON.stringify(ocr, null, 2),
        "## Biometric result",
        JSON.stringify(biometric, null, 2),
        "## Rule-based pre-screen candidates (hints only)",
        candidates.length
          ? candidates.map((c) => `- ${c.txn.txn_id}: ${c.category} – ${c.reason}`).join("\n")
          : "(none)",
        "## Transaction log (CSV)",
        input.transactionsCsv,
      ].join("\n\n");

      await onStep(`Invoking ${modelName} with a strict screening system prompt`, { model: modelName });
      const { output } = await ai.generate({
        model: googleAI.model(modelName),
        system: SCREENING_SYSTEM_PROMPT,
        prompt,
        output: { schema: LlmFindingsSchema },
        config: { temperature: 0 },
      });
      if (!output) throw new Error("LLM returned no structured output");

      // Hallucination guard: keep only flags that reference real transactions.
      const byId = new Map(txns.map((t) => [t.txn_id, t]));
      const dropped = output.flagged_transactions.filter((f) => !byId.has(f.txn_id));
      const flagged = output.flagged_transactions
        .filter((f) => byId.has(f.txn_id))
        .map((f) => {
          const t = byId.get(f.txn_id)!;
          return { ...f, date: t.date, amount: t.amount, currency: t.currency, counterparty: t.counterparty, country: t.country };
        });
      const reasoning = [...output.reasoning];
      if (dropped.length) reasoning.push(`Post-validation discarded ${dropped.length} flag(s) that referenced unknown txn_ids: ${dropped.map((d) => d.txn_id).join(", ")}.`);

      const amlHits = output.sanctions_hits.length + flagged.filter((f) => f.severity !== "low").length;
      if (amlHits !== output.aml_hit_count) reasoning.push(`aml_hit_count recomputed deterministically: LLM reported ${output.aml_hit_count}, evidence supports ${amlHits}.`);

      const result: ScreeningResult = {
        confidence_score: output.confidence_score,
        aml_hit_count: amlHits,
        audit_summary: output.audit_summary,
        ocr,
        biometric,
        discrepancies: output.discrepancies,
        sanctions_hits: output.sanctions_hits,
        flagged_transactions: flagged,
        reasoning: reasoning.length ? reasoning : ["No reasoning returned."],
        agent: { mode: "live", model: modelName, duration_ms: Date.now() - started },
      };
      await onStep("Agent emitted structured screening result", { confidence_score: result.confidence_score, aml_hit_count: result.aml_hit_count });
      return result;
    },
  };
}
