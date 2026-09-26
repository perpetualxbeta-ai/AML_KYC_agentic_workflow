-- CreateEnum
CREATE TYPE "AccountState" AS ENUM ('DATA_INGESTION', 'AI_AGENTIC_SCREENING', 'DYNAMIC_RISK_ROUTING', 'EDD_QUEUE', 'HUMAN_IN_THE_LOOP', 'ACTIVE', 'REJECTED');

-- CreateEnum
CREATE TYPE "RiskLevel" AS ENUM ('UNASSESSED', 'LOW', 'MEDIUM', 'HIGH');

-- CreateTable
CREATE TABLE "account_requests" (
    "id" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "customer_name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "date_of_birth" TEXT NOT NULL,
    "nationality" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "state" "AccountState" NOT NULL DEFAULT 'DATA_INGESTION',
    "risk_level" "RiskLevel" NOT NULL DEFAULT 'UNASSESSED',
    "documents" JSONB NOT NULL DEFAULT '{}',
    "screening_result" JSONB,
    "ai_audit_trail" JSONB NOT NULL DEFAULT '[]',
    "analyst_decision" TEXT,
    "analyst_justification" TEXT,
    "analyst_name" TEXT,
    "decided_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "account_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "account_requests_reference_key" ON "account_requests"("reference");

-- CreateIndex
CREATE INDEX "account_requests_state_idx" ON "account_requests"("state");
