/**
 * The onboarding state machine.
 *
 * Every transition is declared here with its exit criteria. `checkTransition`
 * is a pure function: it never touches the database, so the rules can be unit
 * tested and reused by both the API layer and the UI (to explain why a button
 * is disabled).
 */
import { routeRisk } from "./risk-router";
import {
  DOCUMENT_KINDS,
  ScreeningResultSchema,
  type AccountState,
  type DocumentMap,
} from "./types";

export interface StateDefinition {
  label: string;
  short: string;
  description: string;
  entry: string;
  exit: string;
  terminal?: boolean;
  transient?: boolean;
  requiresHuman?: boolean;
}

export const STATE_DEFINITIONS: Record<AccountState, StateDefinition> = {
  DATA_INGESTION: {
    label: "Data ingestion",
    short: "Ingestion",
    description: "Collecting passport (PDF), utility bill (JPEG), live selfie (PNG) and transaction log (CSV).",
    entry: "Client initiates onboarding.",
    exit: "All four required files are uploaded, validated and staged.",
  },
  AI_AGENTIC_SCREENING: {
    label: "AI agentic screening",
    short: "AI screening",
    description: "Agent runs OCR, biometric face match and LLM transaction-anomaly analysis.",
    entry: "Complete document payload received from ingestion.",
    exit: "Agent emits a schema-valid JSON result with confidence_score, aml_hit_count and audit_summary.",
    transient: true,
  },
  DYNAMIC_RISK_ROUTING: {
    label: "Dynamic risk routing",
    short: "Routing",
    description: "Deterministic router triages the agent output. No LLM is involved in this decision.",
    entry: "Valid screening result persisted.",
    exit: "Router selects exactly one of ACTIVE, EDD_QUEUE or HUMAN_IN_THE_LOOP.",
    transient: true,
  },
  EDD_QUEUE: {
    label: "Enhanced due diligence",
    short: "EDD queue",
    description: "Medium risk. Minor discrepancies or a borderline face match need an analyst to check them.",
    entry: "Router found a discrepancy, a weak identity match or a pre-screen hit the agent did not flag.",
    exit: "Analyst approves or rejects with written justification, or escalates to HITL.",
    requiresHuman: true,
  },
  HUMAN_IN_THE_LOOP: {
    label: "Human in the loop",
    short: "HITL review",
    description: "High risk. A sanctions hit or suspicious transactions need a documented analyst decision.",
    entry: "Router found a sanctions hit or flagged transaction, an EDD escalation, or the agent failed.",
    exit: "Analyst records a final decision with written justification.",
    requiresHuman: true,
  },
  ACTIVE: {
    label: "Active",
    short: "Active",
    description: "Account opened.",
    entry: "Auto-approved as low risk, or approved by an analyst.",
    exit: "Terminal state.",
    terminal: true,
  },
  REJECTED: {
    label: "Rejected",
    short: "Rejected",
    description: "Onboarding declined.",
    entry: "Rejected by an analyst.",
    exit: "Terminal state.",
    terminal: true,
  },
};

/** Allowed edges of the graph. Anything not listed here is rejected. */
export const TRANSITIONS: Record<AccountState, readonly AccountState[]> = {
  DATA_INGESTION: ["AI_AGENTIC_SCREENING"],
  // HUMAN_IN_THE_LOOP here is the fail-safe: an agent failure must never auto-approve.
  AI_AGENTIC_SCREENING: ["DYNAMIC_RISK_ROUTING", "HUMAN_IN_THE_LOOP"],
  DYNAMIC_RISK_ROUTING: ["ACTIVE", "EDD_QUEUE", "HUMAN_IN_THE_LOOP"],
  EDD_QUEUE: ["HUMAN_IN_THE_LOOP", "ACTIVE", "REJECTED"],
  HUMAN_IN_THE_LOOP: ["ACTIVE", "REJECTED"],
  ACTIVE: [],
  REJECTED: [],
};

export const MIN_JUSTIFICATION_LENGTH = 20;

export interface TransitionContext {
  documents?: DocumentMap | null;
  screeningResult?: unknown;
  agentError?: string | null;
  analystName?: string | null;
  justification?: string | null;
}

export interface TransitionCheck {
  allowed: boolean;
  unmet: string[];
}

export function canTransition(from: AccountState, to: AccountState): boolean {
  return TRANSITIONS[from].includes(to);
}

export function missingDocuments(documents: DocumentMap | null | undefined) {
  return DOCUMENT_KINDS.filter((k) => !documents?.[k]);
}

/** Evaluate the exit criteria of `from` for a move to `to`. */
export function checkTransition(
  from: AccountState,
  to: AccountState,
  ctx: TransitionContext = {},
): TransitionCheck {
  if (!canTransition(from, to)) {
    return { allowed: false, unmet: [`Illegal transition ${from} → ${to}`] };
  }
  const unmet: string[] = [];

  const requireAnalystDecision = () => {
    if (!ctx.analystName?.trim()) unmet.push("Analyst name is required");
    if ((ctx.justification?.trim().length ?? 0) < MIN_JUSTIFICATION_LENGTH)
      unmet.push(`Written justification of at least ${MIN_JUSTIFICATION_LENGTH} characters is required`);
  };

  switch (from) {
    case "DATA_INGESTION": {
      const missing = missingDocuments(ctx.documents);
      if (missing.length) unmet.push(`Missing staged documents: ${missing.join(", ")}`);
      break;
    }
    case "AI_AGENTIC_SCREENING": {
      if (to === "DYNAMIC_RISK_ROUTING") {
        const parsed = ScreeningResultSchema.safeParse(ctx.screeningResult);
        if (!parsed.success)
          unmet.push(`Agent output does not satisfy the screening contract: ${parsed.error.issues[0]?.message}`);
      } else if (!ctx.agentError) {
        unmet.push("Fail-safe escalation requires a recorded agent error");
      }
      break;
    }
    case "DYNAMIC_RISK_ROUTING": {
      const parsed = ScreeningResultSchema.safeParse(ctx.screeningResult);
      if (!parsed.success) {
        unmet.push("Routing requires a valid screening result");
      } else {
        const decision = routeRisk(parsed.data);
        if (decision.state !== to) unmet.push(`Router selected ${decision.state}, not ${to}`);
      }
      break;
    }
    case "EDD_QUEUE": {
      if (to === "HUMAN_IN_THE_LOOP") {
        if (!ctx.analystName?.trim()) unmet.push("Analyst name is required");
        if ((ctx.justification?.trim().length ?? 0) < 10)
          unmet.push("Escalation reason of at least 10 characters is required");
      } else {
        requireAnalystDecision();
      }
      break;
    }
    case "HUMAN_IN_THE_LOOP":
      requireAnalystDecision();
      break;
    default:
      break;
  }

  return { allowed: unmet.length === 0, unmet };
}

export class TransitionError extends Error {
  constructor(
    public from: AccountState,
    public to: AccountState,
    public unmet: string[],
  ) {
    super(`Cannot transition ${from} → ${to}: ${unmet.join("; ")}`);
    this.name = "TransitionError";
  }
}

export function assertTransition(from: AccountState, to: AccountState, ctx: TransitionContext = {}) {
  const check = checkTransition(from, to, ctx);
  if (!check.allowed) throw new TransitionError(from, to, check.unmet);
}
