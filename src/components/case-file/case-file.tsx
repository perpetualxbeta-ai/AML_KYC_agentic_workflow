"use client";

import Link from "next/link";
import { useState } from "react";
import {
  AlertTriangle, ArrowLeft, Bot, CheckCircle2, ChevronRight, FileText, Fingerprint, Loader2, RefreshCw,
  Scale, ScanFace, ShieldAlert, ShieldCheck, Sparkles,
} from "lucide-react";
import { RiskBadge, SeverityBadge, StateBadge } from "@/components/badges";
import { AuditTrail } from "@/components/case-file/audit-trail";
import { DecisionPanel } from "@/components/case-file/decision-panel";
import { DocumentUpload } from "@/components/document-upload";
import { useAutoRefresh } from "@/components/use-auto-refresh";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { AccountRequestDTO } from "@/lib/dto";
import { FACE_MATCH_AUTO_APPROVE_THRESHOLD } from "@/lib/risk-router";
import { STATE_DEFINITIONS } from "@/lib/state-machine";
import { DOCUMENT_KINDS, DOCUMENT_REQUIREMENTS, type AccountState, type Transaction } from "@/lib/types";
import { cn, formatTimestamp } from "@/lib/utils";

const LIVE: AccountState[] = ["AI_AGENTIC_SCREENING", "DYNAMIC_RISK_ROUTING"];

export function CaseFile({ request: r, transactions, analystName }: { request: AccountRequestDTO; transactions: Transaction[]; analystName: string | null }) {
  useAutoRefresh(LIVE.includes(r.state) ? 800 : null);
  const sr = r.screeningResult;
  const routing = [...r.aiAuditTrail].reverse().find((e) => e.type === "ROUTING_DECISION");
  const agentError = [...r.aiAuditTrail].reverse().find((e) => e.type === "ERROR");

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href="/" className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-3 w-3" /> Pipeline
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight">{r.customerName}</h1>
            <StateBadge state={r.state} />
            <RiskBadge risk={r.riskLevel} />
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            <span className="font-mono">{r.reference}</span> · Auto-generated case file · opened {formatTimestamp(r.createdAt)}
          </p>
        </div>
        {sr && (
          <div className="text-right text-[11px] text-muted-foreground">
            <div className="flex items-center justify-end gap-1"><Bot className="h-3 w-3" /> {sr.agent.model}</div>
            <div>{sr.agent.mode === "mock" ? "Simulated agent" : "Live Genkit agent"} · {(sr.agent.duration_ms / 1000).toFixed(1)}s</div>
          </div>
        )}
      </div>

      <PipelinePath request={r} />

      {r.state === "DATA_INGESTION" && (
        <Card>
          <CardHeader>
            <CardTitle>Data ingestion</CardTitle>
            <CardDescription>{STATE_DEFINITIONS.DATA_INGESTION.exit}</CardDescription>
          </CardHeader>
          <CardContent>
            <DocumentUpload requestId={r.id} staged={r.documents} />
          </CardContent>
        </Card>
      )}

      {LIVE.includes(r.state) && <AgentWorking request={r} />}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          {agentError && (
            <Card className="border-red-300 bg-red-50/60 dark:border-red-900 dark:bg-red-950/30">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-red-700 dark:text-red-300"><ShieldAlert className="h-4 w-4" /> Agent failure: routed to a human (fail-safe)</CardTitle>
                <CardDescription>{agentError.message}</CardDescription>
              </CardHeader>
            </Card>
          )}

          {sr && (
            <>
              {/* Verdict */}
              <Card className={cn("border-l-4", r.riskLevel === "HIGH" ? "border-l-red-500" : r.riskLevel === "MEDIUM" ? "border-l-amber-500" : "border-l-emerald-500")}>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Sparkles className="h-4 w-4" /> AI assessment and routing rationale
                  </CardTitle>
                  {routing && <CardDescription className="font-mono">{routing.message}</CardDescription>}
                </CardHeader>
                <CardContent className="space-y-3">
                  <p className="text-sm leading-relaxed">{sr.audit_summary}</p>
                  {routing?.data?.reasons ? (
                    <ul className="space-y-1">
                      {(routing.data.reasons as string[]).map((reason) => (
                        <li key={reason} className="flex items-start gap-2 text-xs">
                          <ChevronRight className="mt-0.5 h-3 w-3 shrink-0 text-muted-foreground" /> {reason}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <Stat label="Confidence score" value={`${sr.confidence_score.toFixed(1)}%`} />
                    <Stat label="AML hit count" value={String(sr.aml_hit_count)} tone={sr.aml_hit_count > 0 ? "bad" : "good"} />
                    <Stat label="Face match" value={`${sr.biometric.face_match_score.toFixed(1)}%`} tone={sr.biometric.face_match_score > FACE_MATCH_AUTO_APPROVE_THRESHOLD ? "good" : "warn"} sub={`threshold > ${FACE_MATCH_AUTO_APPROVE_THRESHOLD}%`} />
                    <Stat label="Discrepancies" value={String(sr.discrepancies.length)} tone={sr.discrepancies.length ? "warn" : "good"} />
                  </div>
                </CardContent>
              </Card>

              {/* Reasoning chain */}
              <Card>
                <CardHeader>
                  <CardTitle>Why the agent reached this conclusion</CardTitle>
                  <CardDescription>The agent&apos;s step-by-step reasoning, as emitted in its structured output</CardDescription>
                </CardHeader>
                <CardContent>
                  <ol className="space-y-2">
                    {sr.reasoning.map((step, i) => (
                      <li key={i} className="flex gap-3 text-xs leading-relaxed">
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-muted font-mono text-[10px] font-semibold">{i + 1}</span>
                        <span className="pt-0.5">{step}</span>
                      </li>
                    ))}
                  </ol>
                </CardContent>
              </Card>

              {sr.judge && <JudgeCard judge={sr.judge} />}
              <TransactionsCard flagged={sr.flagged_transactions} unresolved={sr.unresolved_prescreen ?? []} all={transactions} />
              <IdentityCard request={r} />
            </>
          )}

          <SourceDocuments request={r} />
        </div>

        <div className="space-y-4">
          <div className="lg:sticky lg:top-4 space-y-4">
            <DecisionPanel request={r} analystName={analystName} />
            <AuditTrail events={r.aiAuditTrail} reference={r.reference} />
          </div>
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value, tone, sub }: { label: string; value: string; tone?: "good" | "warn" | "bad"; sub?: string }) {
  return (
    <div className="rounded-md border bg-muted/30 p-2.5">
      <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className={cn("text-lg font-semibold tabular-nums", tone === "bad" && "text-red-600 dark:text-red-400", tone === "warn" && "text-amber-600 dark:text-amber-400", tone === "good" && "text-emerald-700 dark:text-emerald-400")}>{value}</div>
      {sub && <div className="text-[10px] text-muted-foreground">{sub}</div>}
    </div>
  );
}

function PipelinePath({ request: r }: { request: AccountRequestDTO }) {
  const visited = new Set<AccountState>(r.aiAuditTrail.filter((e) => e.type === "STATE_TRANSITION" && e.to).map((e) => e.to!));
  const branch: AccountState[] = visited.has("EDD_QUEUE") && visited.has("HUMAN_IN_THE_LOOP")
    ? ["EDD_QUEUE", "HUMAN_IN_THE_LOOP"]
    : visited.has("EDD_QUEUE") ? ["EDD_QUEUE"] : visited.has("HUMAN_IN_THE_LOOP") ? ["HUMAN_IN_THE_LOOP"] : [];
  const terminal: AccountState = r.state === "REJECTED" ? "REJECTED" : "ACTIVE";
  const path: AccountState[] = ["DATA_INGESTION", "AI_AGENTIC_SCREENING", "DYNAMIC_RISK_ROUTING", ...branch, terminal];

  return (
    <div className="flex flex-wrap items-center gap-1 rounded-lg border bg-card p-2">
      {path.map((s, i) => {
        const current = s === r.state;
        const done = visited.has(s) && !current;
        return (
          <div key={s} className="flex items-center gap-1">
            {i > 0 && <ChevronRight className="h-3 w-3 text-muted-foreground" />}
            <span
              className={cn(
                "flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium",
                current && "bg-primary text-primary-foreground",
                done && "text-foreground",
                !current && !done && "text-muted-foreground/60",
              )}
            >
              {done && <CheckCircle2 className="h-3 w-3 text-emerald-600" />}
              {current && LIVE.includes(s) && <Loader2 className="h-3 w-3 animate-spin" />}
              {STATE_DEFINITIONS[s].short}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function AgentWorking({ request: r }: { request: AccountRequestDTO }) {
  const steps = r.aiAuditTrail.filter((e) => e.type === "AGENT_STEP" || e.type === "JUDGE_REVIEW");
  const stale = Date.now() - new Date(r.updatedAt).getTime() > 60_000;
  const [retrying, setRetrying] = useState(false);
  return (
    <Card className="border-violet-300 dark:border-violet-900">
      <CardHeader className="flex-row items-center justify-between space-y-0">
        <div className="space-y-1">
          <CardTitle className="flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin text-violet-600" /> {STATE_DEFINITIONS[r.state].label} in progress</CardTitle>
          <CardDescription>{STATE_DEFINITIONS[r.state].exit}</CardDescription>
        </div>
        {stale && (
          <Button size="sm" variant="outline" disabled={retrying} onClick={async () => { setRetrying(true); await fetch(`/api/requests/${r.id}/screen`, { method: "POST" }); }}>
            <RefreshCw className={cn(retrying && "animate-spin")} /> {r.state === "AI_AGENTIC_SCREENING" ? "Retry agent" : "Resume routing"}
          </Button>
        )}
      </CardHeader>
      <CardContent>
        <ul className="space-y-1">
          {steps.map((s) => (
            <li key={s.id} className="flex items-center gap-2 text-xs"><CheckCircle2 className="h-3 w-3 text-emerald-600" /> {s.message}</li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

type Screening = NonNullable<AccountRequestDTO["screeningResult"]>;

const CHECK_LABELS: Record<NonNullable<Screening["judge"]>["objections"][number]["check"], string> = {
  missed_activity: "Missed activity",
  unsound_dismissal: "Unsound dismissal",
  unsupported_summary: "Unsupported summary",
  embedded_instructions: "Embedded instructions",
};

function JudgeCard({ judge: j }: { judge: NonNullable<Screening["judge"]> }) {
  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between space-y-0">
        <div className="space-y-1">
          <CardTitle className="flex items-center gap-2"><Scale className="h-4 w-4" /> Second review</CardTitle>
          <CardDescription>{j.model} checked the agent&apos;s work before auto-approval{j.enforced ? "" : ". Shadow mode: this did not affect routing"}</CardDescription>
        </div>
        <Badge variant={j.enforced ? "secondary" : "outline"}>{j.enforced ? "Enforced" : "Shadow"}</Badge>
      </CardHeader>
      <CardContent className="space-y-2">
        {j.status === "pass" && (
          <p className="flex items-center gap-2 rounded-md bg-emerald-50 p-3 text-xs text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
            <ShieldCheck className="h-4 w-4 shrink-0" /> No objections.
          </p>
        )}
        {j.status === "unavailable" && (
          <p className="flex items-center gap-2 rounded-md bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0" /> No usable verdict: {j.error}
          </p>
        )}
        {j.objections.map((o, i) => (
          <div key={i} className="rounded-md border border-l-4 border-l-amber-400 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold">{CHECK_LABELS[o.check]}</span>
              {o.citations.map((c) => <Badge key={c} variant="outline" className="font-mono">{c}</Badge>)}
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{o.explanation}</p>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function TransactionsCard({ flagged, unresolved, all }: { flagged: Screening["flagged_transactions"]; unresolved: Screening["unresolved_prescreen"]; all: Transaction[] }) {
  const [showAll, setShowAll] = useState(false);
  const flaggedIds = new Set(flagged.map((f) => f.txn_id));
  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between space-y-0">
        <div className="space-y-1">
          <CardTitle className="flex items-center gap-2"><Fingerprint className="h-4 w-4" /> Suspicious transactions</CardTitle>
          <CardDescription>{flagged.length} of {all.length} transactions flagged by the agent, with the typology and reason for each</CardDescription>
        </div>
        {all.length > 0 && (
          <Button variant="ghost" size="sm" onClick={() => setShowAll((s) => !s)}>{showAll ? "Flagged only" : `Full ledger (${all.length})`}</Button>
        )}
      </CardHeader>
      <CardContent>
        {unresolved.length > 0 && (
          <p className="mb-2 flex items-center gap-2 rounded-md bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0" /> Not flagged by the agent, but matched the pre-screen: {unresolved.map((u) => `${u.txn_id} (${u.category})`).join(", ")}. Check these before deciding.
          </p>
        )}
        {!showAll && flagged.length === 0 && unresolved.length === 0 && (
          <p className="flex items-center gap-2 rounded-md bg-emerald-50 p-3 text-xs text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
            <ShieldCheck className="h-4 w-4" /> No transactions matched an AML typology.
          </p>
        )}
        {!showAll && flagged.length > 0 && (
          <div className="space-y-2">
            {flagged.map((f) => (
              <div key={f.txn_id} className="rounded-md border border-l-4 border-l-red-400 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px] text-muted-foreground">{f.txn_id}</span>
                    <span className="text-xs font-semibold">{f.counterparty}</span>
                    <Badge variant="outline" className="font-mono">{f.country}</Badge>
                    <Badge variant="secondary">{f.category}</Badge>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-semibold tabular-nums">{f.currency} {f.amount.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                    <SeverityBadge severity={f.severity} />
                  </div>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground"><span className="font-mono">{f.date}</span> · {f.reason}</p>
              </div>
            ))}
          </div>
        )}
        {showAll && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>ID</TableHead><TableHead>Date</TableHead><TableHead>Description</TableHead><TableHead>Counterparty</TableHead><TableHead>Ctry</TableHead><TableHead className="text-right">Amount</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {all.map((t) => (
                <TableRow key={t.txn_id} className={cn(flaggedIds.has(t.txn_id) && "bg-red-50 hover:bg-red-100/70 dark:bg-red-950/30")}>
                  <TableCell className="font-mono">{t.txn_id}{flaggedIds.has(t.txn_id) && <AlertTriangle className="ml-1 inline h-3 w-3 text-red-600" />}</TableCell>
                  <TableCell className="font-mono">{t.date}</TableCell>
                  <TableCell>{t.description}</TableCell>
                  <TableCell>{t.counterparty}</TableCell>
                  <TableCell className="font-mono">{t.country}</TableCell>
                  <TableCell className={cn("text-right font-mono tabular-nums", t.direction === "IN" && "text-emerald-700 dark:text-emerald-400")}>{t.direction === "OUT" ? "−" : "+"}{t.amount.toLocaleString(undefined, { minimumFractionDigits: 2 })}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function IdentityCard({ request: r }: { request: AccountRequestDTO }) {
  const sr = r.screeningResult!;
  const rows: Array<[string, string, string]> = [
    ["Full name", r.customerName, sr.ocr.full_name],
    ["Date of birth", r.dateOfBirth, sr.ocr.date_of_birth],
    ["Nationality", r.nationality, sr.ocr.nationality],
  ];
  const norm = (s: string) => s.normalize("NFD").replace(/[^a-z0-9]/gi, "").toUpperCase();
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><ScanFace className="h-4 w-4" /> Identity verification</CardTitle>
        <CardDescription>Passport OCR ({sr.ocr.extraction_confidence.toFixed(1)}% confidence) · document {sr.ocr.document_number} · expires {sr.ocr.expiry_date}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <Table>
          <TableHeader>
            <TableRow><TableHead>Field</TableHead><TableHead>Declared</TableHead><TableHead>Passport OCR</TableHead><TableHead className="w-16 text-right">Match</TableHead></TableRow>
          </TableHeader>
          <TableBody>
            {rows.map(([f, d, o]) => (
              <TableRow key={f}>
                <TableCell className="text-muted-foreground">{f}</TableCell>
                <TableCell>{d}</TableCell>
                <TableCell className="font-mono">{o}</TableCell>
                <TableCell className="text-right">{norm(d) === norm(o) ? <CheckCircle2 className="ml-auto h-3.5 w-3.5 text-emerald-600" /> : <AlertTriangle className="ml-auto h-3.5 w-3.5 text-amber-600" />}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>

        <div>
          <div className="mb-1 flex items-center justify-between text-xs">
            <span>Biometric face match (selfie vs passport photo)</span>
            <span className="font-mono font-semibold">{sr.biometric.face_match_score.toFixed(1)}% · liveness {sr.biometric.liveness_passed ? "passed" : "failed"}</span>
          </div>
          <div className="relative h-2 rounded bg-muted">
            <div className={cn("h-2 rounded", sr.biometric.face_match_score > FACE_MATCH_AUTO_APPROVE_THRESHOLD ? "bg-emerald-500" : "bg-amber-500")} style={{ width: `${sr.biometric.face_match_score}%` }} />
            <div className="absolute top-[-3px] h-3.5 w-px bg-foreground" style={{ left: `${FACE_MATCH_AUTO_APPROVE_THRESHOLD}%` }} title="Auto-approve threshold" />
          </div>
        </div>

        {sr.discrepancies.length > 0 && (
          <div className="space-y-2">
            <h4 className="text-xs font-semibold">Discrepancies</h4>
            {sr.discrepancies.map((d, i) => (
              <div key={i} className="rounded-md border border-l-4 border-l-amber-400 p-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold">{d.field} · {d.source}</span>
                  <SeverityBadge severity={d.severity} />
                </div>
                <div className="mt-1 font-mono text-[11px]">declared “{d.declared}” vs observed “{d.observed}”</div>
                <p className="mt-1 text-muted-foreground">{d.explanation}</p>
              </div>
            ))}
          </div>
        )}

        {sr.sanctions_hits.length > 0 && (
          <div className="space-y-2">
            <h4 className="text-xs font-semibold">Sanctions / PEP screening</h4>
            {sr.sanctions_hits.map((s, i) => (
              <div key={i} className="rounded-md border border-l-4 border-l-red-500 p-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold">{s.list}</span>
                  <span className="font-mono">{s.match_score.toFixed(1)}% match</span>
                </div>
                <div className="mt-1 font-mono text-[11px]">{s.matched_name}</div>
                <p className="mt-1 text-muted-foreground">{s.details}</p>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function SourceDocuments({ request: r }: { request: AccountRequestDTO }) {
  const staged = DOCUMENT_KINDS.filter((k) => r.documents[k]);
  if (!staged.length) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><FileText className="h-4 w-4" /> Source evidence (staged)</CardTitle>
        <CardDescription>Originals are kept for reference. Each is hashed at ingestion to prove it has not been changed.</CardDescription>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow><TableHead>Document</TableHead><TableHead>File</TableHead><TableHead>Size</TableHead><TableHead>SHA-256</TableHead><TableHead>Staged</TableHead></TableRow>
          </TableHeader>
          <TableBody>
            {staged.map((k) => {
              const d = r.documents[k]!;
              return (
                <TableRow key={k}>
                  <TableCell>{DOCUMENT_REQUIREMENTS[k].label} <span className="text-muted-foreground">({DOCUMENT_REQUIREMENTS[k].format})</span></TableCell>
                  <TableCell className="max-w-[160px] truncate font-mono">{d.fileName}</TableCell>
                  <TableCell className="tabular-nums">{(d.sizeBytes / 1024).toFixed(1)} KB</TableCell>
                  <TableCell className="font-mono text-muted-foreground" title={d.sha256}>{d.sha256.slice(0, 12)}…</TableCell>
                  <TableCell className="font-mono text-muted-foreground">{formatTimestamp(d.stagedAt)}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
