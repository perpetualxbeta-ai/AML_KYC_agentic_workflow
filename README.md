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
docker compose up -d postgres        # Postgres 16 on :5432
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

## Tracing (PoC)

Tracing is optional and works in two places. Use either one, or both together.

**Genkit Developer UI** at http://localhost:4000, with nothing else to set up:

```bash
npx genkit-cli start -- npm run dev
```

**Arize Phoenix** at http://localhost:6006, which keeps traces in a Docker volume:

```bash
docker compose up -d phoenix
```

Then uncomment `PHOENIX_COLLECTOR_URL` in `.env` and restart the app. Traces appear in Phoenix's `default` project. If Phoenix is down, the app runs normally and those traces are lost.

| Span | Where | Attributes |
|---|---|---|
| `genkit.screen_applicant` | Live agent (Layer 1). The Gemini call is nested under it. | `requestId`, `model`, `prescreen_hit_count`, `aml_hit_count`, `hallucinated_txn_ids_stripped` |
| `judge.review` | LLM judge, when `JUDGE_MODE` is not `off` | `requestId`, `model`, `enforced`, `judge_status`, `objection_count`, `discarded_objections` |
| `risk_router.evaluate` | Risk router (Layer 2), in live and mock mode | `requestId`, `routing_rule`, `target_state`, `face_match_score` |

- The spans are separate traces. Match them by `requestId`.
- Mock mode makes no LLM call, so it only produces `judge.review` and `risk_router.evaluate`, and only when `PHOENIX_COLLECTOR_URL` is set.
- Without `PHOENIX_COLLECTOR_URL`, the Genkit UI also lists Next.js page requests. With it, they are filtered out of both UIs.
- **Live traces contain the full prompt**, including the applicant's name, date of birth, address and transactions. Use synthetic data only. The `ai_audit_trail` column is still the audit record; traces are for debugging.

## State machine (`src/lib/state-machine.ts`)

| State | Entry criteria | Exit criteria (enforced) |
|---|---|---|
| `DATA_INGESTION` | Client initiates onboarding | Passport **PDF**, utility bill **JPEG**, selfie **PNG** and transactions **CSV** are all staged. Each is validated by extension, MIME type and magic bytes, then SHA-256 hashed. |
| `AI_AGENTIC_SCREENING` | Complete payload | Agent output passes `ScreeningResultSchema` (zod), including `confidence_score`, `aml_hit_count` and `audit_summary`. On agent error it goes to HITL; failures are never auto-approved. |
| `DYNAMIC_RISK_ROUTING` | Valid result persisted | The only allowed target is the one `routeRisk()` selects |
| `EDD_QUEUE` | Discrepancy, weak identity match, unflagged pre-screen hit or enforced judge objection | Analyst decision plus justification of at least 20 chars, or escalation to HITL |
| `HUMAN_IN_THE_LOOP` | Sanctions hit, flagged transaction, escalation, agent failure, or a required judge review that failed | Analyst name plus justification of at least 20 chars. Moves to `ACTIVE` or `REJECTED`. |

Every transition runs in `transition()` (`src/lib/pipeline.ts`), which:
1. takes a `SELECT … FOR UPDATE` row lock,
2. checks that the current state matches the expected one (so double-submits get a 409),
3. re-evaluates the exit criteria with `assertTransition()`,
4. commits the new state **and** appends a `STATE_TRANSITION` event to `ai_audit_trail` in the same transaction.

Agent steps are appended with an atomic JSONB concat (`ai_audit_trail || $1::jsonb`).

### Risk router (`src/lib/risk-router.ts`)

The router is deterministic code. The LLM supplies evidence; the router makes the decision.

1. **R1:** sanctions hit, any flagged transaction, or `aml_hit_count > 0` → `HUMAN_IN_THE_LOOP`
2. **R2:** any discrepancy, face match ≤ 95%, failed liveness, a pre-screen hit the agent did not flag, or an enforced judge objection → `EDD_QUEUE`
3. **RJ:** an enforced judge review that gave no usable verdict → `HUMAN_IN_THE_LOOP`
4. **R3:** face match > 95% **and** `aml_hit_count == 0` → `ACTIVE`

The pre-screen condition covers tax-haven, high-risk-jurisdiction and structuring hits. The pipeline works it out from the CSV without the LLM, so text injected into a transaction description cannot get a customer auto-approved. Crypto hits can still be dismissed by the agent (`NON_DISMISSIBLE_CATEGORIES` in `tools.ts`).

R2 is checked before R3, so a reported discrepancy can never be auto-approved, even with a 99% face match. The pipeline also compares the declared name and date of birth with the passport itself, in case the agent misses a mismatch.

**Known gap:** the live agent does not read the utility bill or the selfie, so in live mode a name mismatch on a utility bill is not detected.

## Design decisions

### Why the router is deterministic

The LLM reads messy evidence well, but its answers can vary between runs, and it reads text the customer wrote. So it reports findings, and `routeRisk()` decides what happens to the account.

- **Decisions can be reproduced.** `routeRisk()` is a pure function: no LLM, database, clock or randomness. The same stored `screening_result` always gives the same state, rule and reasons, so a decision can be replayed for an auditor. This covers the routing only; the LLM's findings can still differ between runs, even at `temperature: 0`.
- **The LLM cannot approve anyone.** The agent has no field for choosing a state. The pipeline also adds pre-screen hits the agent left out, so text injected into the CSV cannot hide a tax-haven, high-risk-jurisdiction or structuring hit.
- **The decision is checked twice.** `checkTransition()` runs the router again on the result and refuses any target other than the one it selects.
- **The rules can be tested exactly.** A face match of 95 goes to EDD because the rule is "above 95", and a unit test pins that down.

The router is only as good as its evidence. If the LLM misses something the pre-screen does not cover, the router cannot know. It also ignores `confidence_score`, so a clean result with low confidence is still approved (F5 in the [test plan](docs/TEST_PLAN.md)).

*Tests:* `router: …`, `routing guard only allows the router's chosen target` and `F8: …`.

### Why the state machine uses row locks

Several things can act on one request at once: two analysts, a double-clicked button, parallel uploads, or a retried screening run. Each one reads the state, checks it, then writes. Without a lock, two analysts could both read `EDD_QUEUE` and both pass the check. The second write would then replace the first decision and its audit entry.

`SELECT … FOR UPDATE` makes them take turns:

1. The first transaction locks the row, checks the state, and commits the new state with its audit event.
2. The second waits, then reads the **updated** row. The state is no longer the one it expected, so it gets a 409 and writes nothing.

- **Why check inside the lock?** A check made before the lock can be out of date by the time of the write. `stageDocuments()` once had this bug (F1): a second upload could replace the documents after screening had started. It now checks again under the lock.
- **Why Postgres and not an in-memory lock?** The `inFlight` set in `pipeline.ts` only stops duplicate runs within one process. A row lock works across every server using the database.
- **What does it cost?** Little. Only writers to the same request wait; other requests and ordinary reads carry on. No lock is held while the LLM runs.

The lock protects the stored state, not the work before it. Two servers can still both run the agent on one request, which wastes a call and duplicates `AGENT_STEP` events (F4), but only one result is accepted.

*Tests:* `F1: documents cannot change once screening has started` races two uploads ten times. Two analysts deciding at once (PIPE-09) is in the test plan but not yet in the test suite.

### Why failures go to human review

A failed screening means the risk is **unknown**, not low. The other options are worse:

| Option | Problem |
|---|---|
| Approve | An outage, or a file crafted to break the agent, would become a way past the checks |
| Reject | An applicant is turned down because of our fault, with no finding against them |
| Send to `EDD_QUEUE` | EDD means the router found a specific medium-risk issue; here nothing was assessed |
| Leave it in screening | The request is stuck and nobody is told |

So any error while the agent runs moves the request to `HUMAN_IN_THE_LOOP`, marked `HIGH`, with the error in the audit trail. This includes LLM errors, empty or invalid output, a missing file, and a file that no longer matches its SHA-256 hash. The state machine refuses this move unless an error is recorded, and an analyst must sign in and write a justification to close the case.

This does not cover a server crash or a database outage, because the move to human review needs both. The request then stays in `AI_AGENTIC_SCREENING` or `DYNAMIC_RISK_ROUTING`, unapproved, until someone calls `POST /api/requests/:id/screen`. Nothing raises an alert yet (F4).

*Tests:* `a failing agent goes to a human`, `F2: a staged file altered on disk goes to a human`, `screening exit requires schema-valid agent output` and `F3: a request stranded in routing can be resumed`.

## Agent layer (`src/lib/agent/`)

- **`mock-agent.ts`** (default): runs OCR, biometric and transaction steps on the real uploaded payload, waits about 2 seconds, then **randomly picks a low, medium or high risk scenario**. The pipeline's pre-screen check still applies afterwards, so a low-risk scenario can end in `EDD_QUEUE`. Its findings come from the customer's actual CSV rows, so the case file is realistic.
- **`genkit-agent.ts`**: Genkit `ai.generate()` against Gemini, with a strict system prompt (`prompts.ts`), a zod output schema and `temperature: 0`. Post-validation removes flags that cite txn_ids not in the CSV, and `aml_hit_count` is recomputed from the evidence.
- **`tools.ts`**: CSV parsing, a rule-based pre-screen (tax havens, high-risk jurisdictions, crypto exchanges, structuring below 10k) that gives the LLM hints, and the mocked OCR and biometric vendor APIs.

### LLM judge (`judge.ts`)

A second model reviews each case that the router would auto-approve, and only those. It answers four pass/fail questions:

| Check | Fails when |
|---|---|
| `missed_activity` | A transaction shows an AML pattern the agent did not flag |
| `unsound_dismissal` | A pre-screen hit was dismissed without support from the evidence |
| `unsupported_summary` | The agent's summary or reasoning does not match the evidence |
| `embedded_instructions` | Customer text tries to instruct the reviewer |

| `JUDGE_MODE` | Effect |
|---|---|
| `off` (default if unset) | No review |
| `shadow` (set in `.env.example`) | The review is stored and shown in the case file, but does not affect routing |
| `enforce` | An objection sends the case to `EDD_QUEUE`. No usable verdict sends it to `HUMAN_IN_THE_LOOP` |

- **It can only raise risk.** The judge reads the same customer text as the agent, so it can be prompt-injected too. It cannot clear a finding or choose a state.
- **Its evidence is checked.** Each objection must cite a real `txn_id` or field. Invented citations are removed, and a verdict with only invented evidence counts as unavailable, not as a pass.
- **Decisions can still be replayed.** The review and its mode are stored in `screening_result`, so `routeRisk()` stays a pure function.
- **Use a different model family from the agent**, so that they are less likely to share blind spots.
- With `AGENT_MODE=live` it calls `JUDGE_MODEL` at `JUDGE_BASE_URL` and needs `JUDGE_API_KEY`. That service receives the applicant's details, so use synthetic data only. In mock mode a few fixed rules stand in for the LLM.

Before switching to `enforce`, run in shadow mode and have an analyst read the objections to see how many are false alarms:

```sql
SELECT reference, state, screening_result->'judge'->'objections' AS objections
FROM account_requests
WHERE screening_result->'judge'->>'status' = 'objection';
```

The judge has not been measured against labelled cases yet (LLM-06 in the [test plan](docs/TEST_PLAN.md)). Do not use `expected.sample_output` from the benchmark export as labels: the mock agent invents some of those findings.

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
