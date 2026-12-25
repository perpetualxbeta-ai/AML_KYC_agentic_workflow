import { z } from "zod";

/** Mirrors the Prisma `AccountState` enum. Kept as a plain const so it can be used in client bundles and tests. */
export const ACCOUNT_STATES = [
  "DATA_INGESTION",
  "AI_AGENTIC_SCREENING",
  "DYNAMIC_RISK_ROUTING",
  "EDD_QUEUE",
  "HUMAN_IN_THE_LOOP",
  "ACTIVE",
  "REJECTED",
] as const;
export type AccountState = (typeof ACCOUNT_STATES)[number];

export const RISK_LEVELS = ["UNASSESSED", "LOW", "MEDIUM", "HIGH"] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

// ---------------------------------------------------------------------------
// Documents
// ---------------------------------------------------------------------------

export const DOCUMENT_KINDS = ["passport", "utilityBill", "selfie", "transactions"] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

export const DOCUMENT_REQUIREMENTS: Record<
  DocumentKind,
  { label: string; format: string; mime: string[]; extensions: string[]; magic?: number[] }
> = {
  passport: {
    label: "Passport",
    format: "PDF",
    mime: ["application/pdf"],
    extensions: [".pdf"],
    magic: [0x25, 0x50, 0x44, 0x46], // %PDF
  },
  utilityBill: {
    label: "Utility bill",
    format: "JPEG",
    mime: ["image/jpeg"],
    extensions: [".jpg", ".jpeg"],
    magic: [0xff, 0xd8, 0xff],
  },
  selfie: {
    label: "Live selfie",
    format: "PNG",
    mime: ["image/png"],
    extensions: [".png"],
    magic: [0x89, 0x50, 0x4e, 0x47],
  },
  transactions: {
    label: "Transaction log",
    format: "CSV",
    mime: ["text/csv", "application/vnd.ms-excel", "text/plain"],
    extensions: [".csv"],
  },
};

export interface StagedDocument {
  kind: DocumentKind;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  stagedPath: string;
  stagedAt: string;
  source: "upload" | "sample";
}

export type DocumentMap = Partial<Record<DocumentKind, StagedDocument>>;

export interface Transaction {
  txn_id: string;
  date: string;
  description: string;
  counterparty: string;
  country: string;
  amount: number;
  currency: string;
  direction: "IN" | "OUT";
}

// ---------------------------------------------------------------------------
// Agent output – the exit contract of AI_AGENTIC_SCREENING
// ---------------------------------------------------------------------------

export const SeveritySchema = z.enum(["low", "medium", "high"]);

/** The questions the LLM judge answers. See `agent/judge.ts`. */
export const JUDGE_CHECKS = ["missed_activity", "unsound_dismissal", "unsupported_summary", "embedded_instructions"] as const;

export const JudgeReviewSchema = z.object({
  /** "unavailable" means no usable verdict, which is not the same as a pass. */
  status: z.enum(["pass", "objection", "unavailable"]),
  /** Stored with the result so that routing can be replayed without knowing the server's settings. */
  enforced: z.boolean(),
  model: z.string(),
  duration_ms: z.number(),
  objections: z.array(z.object({ check: z.enum(JUDGE_CHECKS), citations: z.array(z.string()).min(1), explanation: z.string() })),
  discarded_objections: z.number().int().min(0),
  error: z.string().optional(),
});
export type JudgeReview = z.infer<typeof JudgeReviewSchema>;

export const ScreeningResultSchema = z.object({
  confidence_score: z.number().min(0).max(100),
  aml_hit_count: z.number().int().min(0),
  audit_summary: z.string().min(1),
  ocr: z.object({
    full_name: z.string(),
    date_of_birth: z.string(),
    document_number: z.string(),
    nationality: z.string(),
    expiry_date: z.string(),
    extraction_confidence: z.number().min(0).max(100),
  }),
  biometric: z.object({
    face_match_score: z.number().min(0).max(100),
    liveness_passed: z.boolean(),
  }),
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
    z.object({
      list: z.string(),
      matched_name: z.string(),
      match_score: z.number().min(0).max(100),
      details: z.string(),
    }),
  ),
  flagged_transactions: z.array(
    z.object({
      txn_id: z.string(),
      date: z.string(),
      amount: z.number(),
      currency: z.string(),
      counterparty: z.string(),
      country: z.string(),
      category: z.string(),
      severity: SeveritySchema,
      reason: z.string(),
    }),
  ),
  /** Pre-screen hits the agent did not flag. Filled in by the pipeline, never by the agent. */
  unresolved_prescreen: z
    .array(z.object({ txn_id: z.string(), category: z.string(), reason: z.string() }))
    .default([]),
  /** Second review of would-be auto-approvals. Filled in by the pipeline, never by the agent. */
  judge: JudgeReviewSchema.optional(),
  reasoning: z.array(z.string()).min(1),
  agent: z.object({
    mode: z.enum(["mock", "live"]),
    model: z.string(),
    duration_ms: z.number(),
  }),
});
export type ScreeningResult = z.infer<typeof ScreeningResultSchema>;
/** What an agent returns: everything except the fields the pipeline fills in. */
export type AgentResult = Omit<ScreeningResult, "unresolved_prescreen" | "judge">;

// ---------------------------------------------------------------------------
// Audit trail
// ---------------------------------------------------------------------------

export type AuditEventType =
  | "REQUEST_CREATED"
  | "DOCUMENT_STAGED"
  | "STATE_TRANSITION"
  | "AGENT_STEP"
  | "JUDGE_REVIEW"
  | "ROUTING_DECISION"
  | "ANALYST_DECISION"
  | "ESCALATION"
  | "ERROR";

export interface AuditEvent {
  id: string;
  timestamp: string;
  actor: string; // "system" | "agent" | "judge" | "router" | "analyst:<name>"
  type: AuditEventType;
  message: string;
  from?: AccountState;
  to?: AccountState;
  data?: Record<string, unknown>;
}

export interface CustomerProfile {
  customerName: string;
  email: string;
  dateOfBirth: string;
  nationality: string;
  address: string;
}

export const CustomerProfileSchema = z.object({
  customerName: z.string().trim().min(2).max(120),
  email: z.string().trim().email(),
  dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD"),
  nationality: z.string().trim().min(2).max(60),
  address: z.string().trim().min(5).max(240),
});
