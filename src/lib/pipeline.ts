/**
 * Pipeline orchestration. Every state change goes through `transition()`,
 * which locks the row, re-checks the state machine's exit criteria inside the
 * transaction, and appends a STATE_TRANSITION event to the audit trail
 * atomically with the change.
 */
import { randomUUID } from "node:crypto";
import { trace } from "@opentelemetry/api";
import type { AccountRequest, Prisma } from "@/generated/prisma/client";
import { getScreeningAgent } from "./agent";
import { getJudge, getJudgeMode, runJudge } from "./agent/judge";
import { findIdentityMismatches, findUnresolvedPreScreen } from "./agent/tools";
import { prisma } from "./db";
import { buildSampleDocuments } from "./mock-documents";
import { routeRisk } from "./risk-router";
import { assertTransition, missingDocuments, STATE_DEFINITIONS, type TransitionContext } from "./state-machine";
import { readStaged, stageDocument, validateDocument } from "./storage";
import {
  DOCUMENT_KINDS,
  ScreeningResultSchema,
  type AccountState,
  type AuditEvent,
  type CustomerProfile,
  type DocumentKind,
  type DocumentMap,
  type JudgeReview,
  type RiskLevel,
  type ScreeningResult,
} from "./types";

export class PipelineError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

function event(e: Omit<AuditEvent, "id" | "timestamp">): AuditEvent {
  return { id: randomUUID(), timestamp: new Date().toISOString(), ...e };
}

const json = (v: unknown) => v as Prisma.InputJsonValue;

function newReference() {
  const year = new Date().getFullYear();
  return `KYC-${year}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
}

/** Atomic JSONB append for events that do not change state (agent steps, staging). */
export async function appendAudit(id: string, events: AuditEvent[]) {
  await prisma.$executeRaw`UPDATE account_requests
    SET ai_audit_trail = ai_audit_trail || ${JSON.stringify(events)}::jsonb, updated_at = NOW()
    WHERE id = ${id}`;
}

interface TransitionOptions {
  expectedFrom?: AccountState | AccountState[];
  actor: string;
  reason: string;
  ctx?: TransitionContext;
  events?: AuditEvent[];
  data?: Prisma.AccountRequestUpdateInput;
}

export async function transition(id: string, to: AccountState, opts: TransitionOptions): Promise<AccountRequest> {
  return prisma.$transaction((tx) => transitionIn(tx, id, to, opts));
}

/** `transition()` for callers that already have a transaction open. */
async function transitionIn(tx: Prisma.TransactionClient, id: string, to: AccountState, opts: TransitionOptions): Promise<AccountRequest> {
  await tx.$queryRaw`SELECT id FROM account_requests WHERE id = ${id} FOR UPDATE`;
  const row = await tx.accountRequest.findUnique({ where: { id } });
  if (!row) throw new PipelineError("Account request not found", 404);

  const from = row.state as AccountState;
  const expected = opts.expectedFrom && (Array.isArray(opts.expectedFrom) ? opts.expectedFrom : [opts.expectedFrom]);
  if (expected && !expected.includes(from))
    throw new PipelineError(`Request is in ${from}; expected ${expected.join(" or ")}`, 409);

  assertTransition(from, to, {
    documents: row.documents as DocumentMap,
    screeningResult: row.screeningResult,
    ...opts.ctx,
  });

  const trail = [
    ...((row.aiAuditTrail as unknown as AuditEvent[]) ?? []),
    ...(opts.events ?? []),
    event({
      actor: opts.actor,
      type: "STATE_TRANSITION",
      from,
      to,
      message: `${STATE_DEFINITIONS[from].label} → ${STATE_DEFINITIONS[to].label}: ${opts.reason}`,
    }),
  ];
  return tx.accountRequest.update({
    where: { id },
    data: { ...opts.data, state: to, aiAuditTrail: json(trail) },
  });
}

// ---------------------------------------------------------------------------
// 1. DATA_INGESTION
// ---------------------------------------------------------------------------

export async function createAccountRequest(profile: CustomerProfile) {
  const trail = [
    event({ actor: "client", type: "REQUEST_CREATED", message: `Onboarding initiated by ${profile.customerName}`, data: { email: profile.email } }),
    event({ actor: "system", type: "STATE_TRANSITION", to: "DATA_INGESTION", message: `Entered ${STATE_DEFINITIONS.DATA_INGESTION.label}: client initiated onboarding` }),
  ];
  return prisma.accountRequest.create({
    data: { ...profile, reference: newReference(), state: "DATA_INGESTION", documents: {}, aiAuditTrail: json(trail) },
  });
}

export interface IncomingFile {
  kind: DocumentKind;
  fileName: string;
  mimeType: string;
  data: Buffer;
  source: "upload" | "sample";
}

/**
 * Validate and stage files. When all four are present, the exit criteria are
 * met and the request moves to AI_AGENTIC_SCREENING. Returns `ready: true` so
 * the caller can start the agent.
 */
export async function stageDocuments(id: string, files: IncomingFile[]) {
  const assertIngesting = (state: string) => {
    if (state !== "DATA_INGESTION") throw new PipelineError(`Documents can only be staged in DATA_INGESTION (currently ${state})`, 409);
  };
  const row = await prisma.accountRequest.findUnique({ where: { id } });
  if (!row) throw new PipelineError("Account request not found", 404);
  assertIngesting(row.state);

  const errors = files.map((f) => validateDocument(f.kind, f.fileName, f.mimeType, f.data)).filter(Boolean) as string[];
  if (errors.length) throw new PipelineError(errors.join("; "), 422);

  const staged = await Promise.all(files.map((f) => stageDocument(id, f.kind, f.fileName, f.mimeType, f.data, f.source)));

  // Merge under row lock so concurrent uploads of different files do not clobber each other.
  // The state is checked again under the lock, and the move to screening commits with the
  // merge, so the evidence is frozen from the moment the agent can see it.
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM account_requests WHERE id = ${id} FOR UPDATE`;
    const fresh = await tx.accountRequest.findUniqueOrThrow({ where: { id } });
    assertIngesting(fresh.state);
    const docs = { ...(fresh.documents as DocumentMap) };
    for (const s of staged) docs[s.kind] = s;
    const events = staged.map((s) =>
      event({ actor: s.source === "sample" ? "system" : "client", type: "DOCUMENT_STAGED", message: `${s.kind} staged: ${s.fileName} (${(s.sizeBytes / 1024).toFixed(1)} KB)`, data: { sha256: s.sha256, mimeType: s.mimeType, source: s.source } }),
    );
    const updated = await tx.accountRequest.update({
      where: { id },
      data: { documents: json(docs), aiAuditTrail: json([...(fresh.aiAuditTrail as unknown as AuditEvent[]), ...events]) },
    });

    const missing = missingDocuments(docs);
    if (missing.length) return { request: updated, ready: false, missing };

    const moved = await transitionIn(tx, id, "AI_AGENTIC_SCREENING", {
      expectedFrom: "DATA_INGESTION",
      actor: "system",
      reason: "all 4 required documents staged",
    });
    return { request: moved, ready: true, missing: [] as DocumentKind[] };
  });
}

export async function stageSampleDocuments(id: string) {
  const row = await prisma.accountRequest.findUnique({ where: { id } });
  if (!row) throw new PipelineError("Account request not found", 404);
  const existing = row.documents as DocumentMap;
  const samples = buildSampleDocuments(row);
  const files: IncomingFile[] = DOCUMENT_KINDS.filter((k) => !existing[k]).map((k) => ({ kind: k, ...samples[k], source: "sample" }));
  return stageDocuments(id, files);
}

// ---------------------------------------------------------------------------
// 2. AI_AGENTIC_SCREENING → 3. DYNAMIC_RISK_ROUTING → target
// ---------------------------------------------------------------------------

const inFlight = new Set<string>();

/** States `runScreening` can pick up, including after a crash part-way through. */
export const RESUMABLE_STATES: AccountState[] = ["AI_AGENTIC_SCREENING", "DYNAMIC_RISK_ROUTING"];

/** `routeRisk()` inside a trace span. Does nothing extra when tracing is off. */
function tracedRouteRisk(requestId: string, result: ScreeningResult) {
  return trace.getTracer("sentinel-kyc").startActiveSpan("risk_router.evaluate", { root: true }, (span) => {
    try {
      const decision = routeRisk(result);
      span.setAttributes({
        requestId,
        routing_rule: decision.rule,
        target_state: decision.state,
        face_match_score: result.biometric.face_match_score,
      });
      return decision;
    } finally {
      span.end();
    }
  });
}

/** Apply the router to the stored result. Safe to repeat: the state machine refuses a second run. */
async function completeRouting(id: string, stored: unknown) {
  const decision = tracedRouteRisk(id, ScreeningResultSchema.parse(stored));
  await transition(id, decision.state, {
    expectedFrom: "DYNAMIC_RISK_ROUTING",
    actor: "router",
    reason: `${decision.riskLevel} risk. ${decision.rule}`,
    events: [event({ actor: "router", type: "ROUTING_DECISION", message: `${decision.rule}`, data: { riskLevel: decision.riskLevel, reasons: decision.reasons } })],
    data: { riskLevel: decision.riskLevel as RiskLevel },
  });
}

function judgeEvent(j: JudgeReview): AuditEvent {
  const outcome = {
    pass: "no objections",
    objection: `${j.objections.length} objection(s): ${j.objections.map((o) => o.check.replaceAll("_", " ")).join(", ")}`,
    unavailable: `no usable verdict (${j.error})`,
  }[j.status];
  return event({ actor: "judge", type: "JUDGE_REVIEW", message: `Second review: ${outcome}${j.enforced ? "" : ". Shadow mode, so routing is not affected"}`, data: { ...j } });
}

export async function runScreening(id: string) {
  if (inFlight.has(id)) return;
  inFlight.add(id);
  try {
    const row = await prisma.accountRequest.findUnique({ where: { id } });
    if (row?.state === "DYNAMIC_RISK_ROUTING") return await completeRouting(id, row.screeningResult);
    if (!row || row.state !== "AI_AGENTIC_SCREENING") return;
    const docs = row.documents as DocumentMap;

    let result: ScreeningResult;
    try {
      const judgeMode = getJudgeMode();
      const agent = await getScreeningAgent();
      await appendAudit(id, [event({ actor: "agent", type: "AGENT_STEP", message: `Screening agent started (${agent.mode} mode)` })]);
      const [passportPdf, utilityBillJpeg, selfiePng, csv] = await Promise.all(
        (["passport", "utilityBill", "selfie", "transactions"] as const).map((k) => readStaged(docs[k]!)),
      );
      const transactionsCsv = csv.toString("utf8");
      const raw = await agent.run(
        { requestId: id, profile: row, passportPdf, utilityBillJpeg, selfiePng, transactionsCsv },
        (message, data) => appendAudit(id, [event({ actor: "agent", type: "AGENT_STEP", message, data })]),
      );
      result = ScreeningResultSchema.parse({
        ...raw,
        discrepancies: [...raw.discrepancies, ...findIdentityMismatches(row, raw)],
        unresolved_prescreen: findUnresolvedPreScreen(transactionsCsv, raw.flagged_transactions),
        judge: undefined,
      });

      // Second review, only for cases that would otherwise be approved without a human.
      if (judgeMode !== "off" && routeRisk(result).state === "ACTIVE") {
        const judge = getJudge();
        await appendAudit(id, [event({ actor: "judge", type: "JUDGE_REVIEW", message: `Second review started (${judge.model}, ${judgeMode} mode)` })]);
        result.judge = await runJudge(judge, { requestId: id, profile: row, result, transactionsCsv }, judgeMode === "enforce");
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // Fail-safe: never auto-approve on agent failure.
      await transition(id, "HUMAN_IN_THE_LOOP", {
        expectedFrom: "AI_AGENTIC_SCREENING",
        actor: "system",
        reason: "agent failure, routed to a human (fail-safe)",
        ctx: { agentError: message },
        events: [event({ actor: "agent", type: "ERROR", message: `Screening agent failed: ${message}` })],
        data: { riskLevel: "HIGH" },
      });
      return;
    }

    await transition(id, "DYNAMIC_RISK_ROUTING", {
      expectedFrom: "AI_AGENTIC_SCREENING",
      actor: "agent",
      reason: `structured output received (confidence ${result.confidence_score}, AML hits ${result.aml_hit_count})`,
      ctx: { screeningResult: result },
      events: result.judge ? [judgeEvent(result.judge)] : [],
      data: { screeningResult: json(result) },
    });

    // Brief pause so the transient routing state is visible on the board.
    await new Promise((r) => setTimeout(r, Number(process.env.ROUTING_PAUSE_MS ?? 600)));

    await completeRouting(id, result);
  } finally {
    inFlight.delete(id);
  }
}

// ---------------------------------------------------------------------------
// 4. HUMAN_IN_THE_LOOP / EDD_QUEUE decisions
// ---------------------------------------------------------------------------

export async function recordDecision(id: string, input: { decision: "APPROVE" | "REJECT"; analystName: string; justification: string }) {
  const to: AccountState = input.decision === "APPROVE" ? "ACTIVE" : "REJECTED";
  const actor = `analyst:${input.analystName.trim()}`;
  return transition(id, to, {
    expectedFrom: ["HUMAN_IN_THE_LOOP", "EDD_QUEUE"],
    actor,
    reason: `analyst ${input.decision === "APPROVE" ? "approved" : "rejected"}`,
    ctx: { analystName: input.analystName, justification: input.justification },
    events: [event({ actor, type: "ANALYST_DECISION", message: `${input.decision}: ${input.justification.trim()}` })],
    data: {
      analystDecision: input.decision,
      analystJustification: input.justification.trim(),
      analystName: input.analystName.trim(),
      decidedAt: new Date(),
    },
  });
}

export async function escalateToHitl(id: string, input: { analystName: string; reason: string }) {
  const actor = `analyst:${input.analystName.trim()}`;
  return transition(id, "HUMAN_IN_THE_LOOP", {
    expectedFrom: "EDD_QUEUE",
    actor,
    reason: "escalated from EDD",
    ctx: { analystName: input.analystName, justification: input.reason },
    events: [event({ actor, type: "ESCALATION", message: `Escalated to HITL: ${input.reason.trim()}` })],
    data: { riskLevel: "HIGH" },
  });
}
