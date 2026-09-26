import type { AccountRequest } from "@/generated/prisma/client";
import type { AccountState, AuditEvent, DocumentMap, RiskLevel, ScreeningResult } from "./types";

/** Serializable shape passed from server to client components. */
export interface AccountRequestDTO {
  id: string;
  reference: string;
  customerName: string;
  email: string;
  dateOfBirth: string;
  nationality: string;
  address: string;
  state: AccountState;
  riskLevel: RiskLevel;
  documents: DocumentMap;
  screeningResult: ScreeningResult | null;
  aiAuditTrail: AuditEvent[];
  analystDecision: string | null;
  analystJustification: string | null;
  analystName: string | null;
  decidedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export function toDTO(r: AccountRequest): AccountRequestDTO {
  return {
    ...r,
    state: r.state as AccountState,
    riskLevel: r.riskLevel as RiskLevel,
    documents: (r.documents ?? {}) as DocumentMap,
    screeningResult: (r.screeningResult ?? null) as ScreeningResult | null,
    aiAuditTrail: (r.aiAuditTrail ?? []) as unknown as AuditEvent[],
    decidedAt: r.decidedAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}
