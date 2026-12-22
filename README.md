# Sentinel KYC: agentic AML/KYC onboarding pipeline

This is a full-stack onboarding pipeline for Anti-Money Laundering (AML) and Know Your Customer (KYC) checks. An **LLM agent** screens each applicant in place of a rigid rule engine. A strict **state machine** controls the lifecycle, and a **Human-in-the-Loop** case file keeps a regulator-grade audit trail.

**Stack:** Next.js 15 (App Router) · Tailwind CSS · shadcn/ui · Next.js API routes · Google Genkit + Gemini · PostgreSQL via Prisma 7 (driver adapter, JSONB audit trail)

```
DATA_INGESTION ──► AI_AGENTIC_SCREENING ──► DYNAMIC_RISK_ROUTING ──┬──► ACTIVE            (LOW, auto-approve)
   4 files staged     OCR · biometrics · LLM     deterministic rules  ├──► EDD_QUEUE ──┐     (MEDIUM)
                              │                                       └──► HUMAN_IN_THE_LOOP (HIGH)
                              └── agent error (fail-safe) ──────────────►      ▲       │
                                                                               └───────┘
                                                              analyst decision + justification ──► ACTIVE / REJECTED
```

## Quick start

```bash
cp .env.example .env
docker compose up -d                 # Postgres 16 on :5432
npm install                          # also runs `prisma generate`
npx prisma migrate deploy            # applies prisma/migrations
npm run analyst:add -- AML-042 "J. Lim"   # prints an access code for approving cases
npm run dev                          # http://localhost:3000
```

On the board, click **Simulate 5 customers**. Each request runs through ingestion and then the mock agent (about 2 seconds). The mock agent picks a low, medium or high risk outcome at random, and the request lands in *Active*, *EDD* or *Human in the loop*. Expect fewer *Active* results than a third, because a customer with a pre-screen hit the agent did not flag goes to *EDD* instead. Open a red card to see the case file and record a decision. `npm run db:seed` fills the board from the CLI instead.

`npm test` runs the unit tests for the state machine, router, pre-screen, file validation and the three mock-agent scenarios. `npm run test:integration` runs the pipeline and sign-in tests against a real Postgres; point `DATABASE_URL` at a throwaway database first, because they write rows.

### Live LLM mode

```bash
AGENT_MODE=live GEMINI_API_KEY=... GEMINI_MODEL=gemini-2.5-flash npm run dev
```

## State machine (`src/lib/state-machine.ts`)

| State | Entry criteria | Exit criteria (enforced) |
|---|---|---|
| `DATA_INGESTION` | Client initiates onboarding | Passport **PDF**, utility bill **JPEG**, selfie **PNG** and transactions **CSV** are all staged. Each is validated by extension, MIME type and magic bytes, then SHA-256 hashed. |
| `AI_AGENTIC_SCREENING` | Complete payload | Agent output passes `ScreeningResultSchema` (zod), including `confidence_score`, `aml_hit_count` and `audit_summary`. On agent error it goes to HITL; failures are never auto-approved. |
| `DYNAMIC_RISK_ROUTING` | Valid result persisted | The only allowed target is the one `routeRisk()` selects |
| `EDD_QUEUE` | Discrepancy, weak identity match or unflagged pre-screen hit | Analyst decision plus justification of at least 20 chars, or escalation to HITL |
| `HUMAN_IN_THE_LOOP` | Sanctions hit, flagged transaction, escalation, or agent failure | Analyst name plus justification of at least 20 chars. Moves to `ACTIVE` or `REJECTED`. |

Every transition runs in `transition()` (`src/lib/pipeline.ts`), which:
1. takes a `SELECT … FOR UPDATE` row lock,
2. checks that the current state matches the expected one (so double-submits get a 409),
3. re-evaluates the exit criteria with `assertTransition()`,
4. commits the new state **and** appends a `STATE_TRANSITION` event to `ai_audit_trail` in the same transaction.

Agent steps are appended with an atomic JSONB concat (`ai_audit_trail || $1::jsonb`).

### Risk router (`src/lib/risk-router.ts`)

The router is deterministic code. The LLM supplies evidence; the router makes the decision.

1. **R1:** sanctions hit, any flagged transaction, or `aml_hit_count > 0` → `HUMAN_IN_THE_LOOP`
2. **R2:** any discrepancy, face match ≤ 95%, failed liveness, or a pre-screen hit the agent did not flag → `EDD_QUEUE`
3. **R3:** face match > 95% **and** `aml_hit_count == 0` → `ACTIVE`

The last R2 condition covers tax-haven, high-risk-jurisdiction and structuring hits. The pipeline works it out from the CSV without the LLM, so text injected into a transaction description cannot get a customer auto-approved. Crypto hits can still be dismissed by the agent (`NON_DISMISSIBLE_CATEGORIES` in `tools.ts`).

R2 is checked before R3, so a misspelled name on a utility bill can never be auto-approved, even with a 99% face match.

## Agent layer (`src/lib/agent/`)

- **`mock-agent.ts`** (default): runs OCR, biometric and transaction steps on the real uploaded payload, waits about 2 seconds, then **randomly picks a low, medium or high risk scenario**. The pipeline's pre-screen check still applies afterwards, so a low-risk scenario can end in `EDD_QUEUE`. Its findings come from the customer's actual CSV rows, so the case file is realistic.
- **`genkit-agent.ts`**: Genkit `ai.generate()` against Gemini, with a strict system prompt (`prompts.ts`), a zod output schema and `temperature: 0`. Post-validation removes flags that cite txn_ids not in the CSV, and `aml_hit_count` is recomputed from the evidence.
- **`tools.ts`**: CSV parsing, a rule-based pre-screen (tax havens, high-risk jurisdictions, crypto exchanges, structuring below 10k) that gives the LLM hints, and the mocked OCR and biometric vendor APIs.

### Comparing models

Tokens per customer screened, from [ai-model-benchmarker](https://github.com/perpetualxbeta-ai/ai-model-benchmarker). All customers are synthetic.

**Measured** on 22 December 2026, one run of 15 customers per model:

| Model | Completed | Input | Output | Total | List cost per 1,000 customers | Mean time per customer |
|---|---|---|---|---|---|---|
| Gemini 3.8 Flash | 13 of 15 | 1,788 | 1,844 | 3,632 | $8.26 | 45 s |
| Llama 3.2 3B (local, MacBook Air) | 15 of 15 | 1,574 | 774 | 2,348 | $0 | 78 s |

- "Completed" means the model replied, not that the reply was correct.
- About 79% of Gemini's output (1,452 tokens) was hidden reasoning, which is billed as output.
- Two Gemini requests failed with provider errors (a rate limit and service unavailable) and are left out of the averages.
- Gemini 3.8 Flash doubles in price on 1 January 2027, to about $16.51 per 1,000 customers.

**Estimated offline**, not run live, averaged over 30 customers:

| Model | Input | Output | Total | List cost per 1,000 customers |
|---|---|---|---|---|
| Gemini 3.1 Pro | 1,790 | 268 | 2,058 | $6.79 |
| Claude Sonnet 4.5 | 1,604 | 248 | 1,853 | $8.54 |
| Llama 3.3 70B | 1,545 | 240 | 1,785 | $0.23 |
| Llama 3.2 3B (OpenRouter) | 1,545 | 240 | 1,785 | $0.16 |

- **Real output and cost are probably much higher.** The same method estimated 268 output tokens for Gemini 3.8 Flash and 240 for Llama 3.2 3B, against 1,844 and 774 measured. Input was within 2% for both.
- Output is counted on one sample answer per customer and leaves out reasoning tokens. Gemini and Claude counts use proxy tokenizers, and Claude's is the roughest.

Neither table measures how accurately a model screens customers. Prices are from the benchmarker's `config/models.yaml`, dated 1 November 2026. The app's default live model, `gemini-2.5-flash`, is not in the benchmarker's model list.

To repeat the measured run on the free tier and a local model, run this in the benchmarker:

```bash
python benchmarker.py --free-only --tiers mid lightweight --queries queries.kyc.json --limit 5 --max-tokens 8192 --sequential
```

To reproduce the estimates, follow [Offline token estimate](https://github.com/perpetualxbeta-ai/ai-model-benchmarker#offline-token-estimate) in the benchmarker's README.

`scripts/export-benchmark-queries.ts` exports the agent's real prompts for 30 synthetic customers as a queries file for [ai-model-benchmarker](https://github.com/perpetualxbeta-ai/ai-model-benchmarker):

```bash
npx tsx scripts/export-benchmark-queries.ts queries.kyc.json
```

Pass a number after the filename to change the customers per risk level (default 10).

## Analyst case file (`/cases/[id]`)

The case file is a pre-packaged dossier, not a set of raw PDFs:
- routing rule fired and the reasons behind it; `audit_summary`; confidence, AML hits, face match and discrepancies
- the agent's step-by-step reasoning chain
- suspicious transactions, each with typology, severity and a specific reason, plus a full-ledger view with flagged rows highlighted
- identity verification: declared vs OCR fields, face-match bar against the threshold, discrepancies and sanctions hits
- source evidence as metadata with SHA-256 hashes
- a timestamped, append-only audit trail with JSON export
- a decision panel whose buttons stay disabled until the exit criteria are met (the same `checkTransition()` runs on client and server)

## API

| Method | Path | Purpose |
|---|---|---|
| `GET/POST` | `/api/requests` | List / create (`{ profile, useSampleDocuments? }`) |
| `GET` | `/api/requests/:id` | Fetch one request |
| `POST` | `/api/requests/:id/documents` | Multipart `passport`, `utilityBill`, `selfie`, `transactions` (or `sample=true`) |
| `POST` | `/api/requests/:id/screen` | Resume a request stuck in screening or routing |
| `POST/DELETE` | `/api/session` | Analyst sign-in `{ analystId, accessCode }` / sign-out |
| `POST` | `/api/requests/:id/decision` | Signed-in analyst: `{ decision: APPROVE\|REJECT, justification }` |
| `POST` | `/api/requests/:id/escalate` | Signed-in analyst: EDD → HITL `{ reason }` |
| `POST` | `/api/demo` | Create N dummy customers with sample docs (off in production unless `ENABLE_DEMO=true`) |

## Production notes

- Staged files go to `./.staging`. Replace `src/lib/storage.ts` with encrypted object storage and a retention policy.
- The screening run uses Next.js `after()`. At scale, move `runScreening()` to a job queue (the state machine already makes retries idempotent).
- Only decisions and escalations need a sign-in. The board, case files and `GET /api/requests` are still open to anyone who can reach the server, so put the app behind SSO before using real customer data, and add roles (analyst vs supervisor).
- Sanctions screening is simulated. Integrate a real list provider for production.
