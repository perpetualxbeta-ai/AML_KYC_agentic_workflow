/**
 * Exports the screening agent's real prompts as a queries file for
 * https://github.com/perpetualxbeta-ai/ai-model-benchmarker. All customers are synthetic.
 *   npx tsx scripts/export-benchmark-queries.ts out.json [customers per scenario]
 *
 * The app passes the output schema to Gemini as a request parameter. Other providers
 * differ, so here the schema is part of the prompt and every model gets identical text.
 * `expected.sample_output` is the mock agent's answer in the LLM's output format.
 */
import { writeFileSync } from "node:fs";
import { toJsonSchema } from "@genkit-ai/core/schema";
import { LlmFindingsSchema } from "../src/lib/agent/genkit-agent";
import { createMockAgent } from "../src/lib/agent/mock-agent";
import { buildScreeningPrompt, SCREENING_SYSTEM_PROMPT } from "../src/lib/agent/prompts";
import { mockBiometricMatch, mockOcrPassport, parseTransactionsCsv, preScreenTransactions } from "../src/lib/agent/tools";
import { buildSampleDocuments, buildTransactionsCsv, randomCustomer } from "../src/lib/mock-documents";

// Seeded so that repeated exports produce the same customers.
let seed = 42;
Math.random = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const FIXED_NOW = Date.UTC(2026, 11, 1);
Date.now = () => FIXED_NOW;

async function main() {
  const [out = "queries.kyc.json", per = "10"] = process.argv.slice(2);
  const schema = JSON.stringify(toJsonSchema({ schema: LlmFindingsSchema }));
  const queries = [];
  for (const scenario of ["LOW", "MEDIUM", "HIGH"] as const) {
    for (let i = 1; i <= Number(per); i++) {
      const profile = randomCustomer();
      const docs = buildSampleDocuments(profile);
      const transactionsCsv = buildTransactionsCsv({ suspiciousCount: scenario === "HIGH" ? 1 + (i % 3) : 0 });
      const ocr = mockOcrPassport(docs.passport.data, profile);
      const candidates = preScreenTransactions(parseTransactionsCsv(transactionsCsv));
      const evidence = buildScreeningPrompt({ profile, ocr, biometric: mockBiometricMatch(), candidates, transactionsCsv });
      const result = await createMockAgent({ delayMs: 0, forceScenario: scenario }).run(
        { profile, passportPdf: docs.passport.data, utilityBillJpeg: docs.utilityBill.data, selfiePng: docs.selfie.data, transactionsCsv },
        () => {},
      );
      queries.push({
        id: `kyc-${scenario.toLowerCase()}-${String(i).padStart(2, "0")}`,
        category: `kyc_${scenario.toLowerCase()}`,
        title: `Synthetic ${scenario} risk customer ${i}`,
        prompt: `${evidence}\n\n## Output JSON schema\n\n${schema}`,
        expected: { sample_output: JSON.stringify(LlmFindingsSchema.parse(result)) },
      });
    }
  }
  writeFileSync(out, JSON.stringify({ version: 1, description: "KYC screening prompts exported from AML_KYC_agentic_workflow. All customers are synthetic.", default_system_prompt: SCREENING_SYSTEM_PROMPT, queries }, null, 2) + "\n");
  console.log(`Wrote ${queries.length} queries to ${out}`);
}

main();
