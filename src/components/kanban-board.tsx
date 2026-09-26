"use client";

import Link from "next/link";
import { AlertTriangle, Bot, CheckCircle2, FileStack, Fingerprint, Loader2, ScanFace, ShieldAlert, Split, XCircle } from "lucide-react";
import { StateBadge, RiskBadge, STATE_STYLES } from "@/components/badges";
import { useAutoRefresh } from "@/components/use-auto-refresh";
import type { AccountRequestDTO } from "@/lib/dto";
import { STATE_DEFINITIONS } from "@/lib/state-machine";
import { ACCOUNT_STATES, DOCUMENT_KINDS, type AccountState } from "@/lib/types";
import { cn, timeAgo } from "@/lib/utils";

const COLUMN_ICONS: Record<AccountState, React.ComponentType<{ className?: string }>> = {
  DATA_INGESTION: FileStack,
  AI_AGENTIC_SCREENING: Bot,
  DYNAMIC_RISK_ROUTING: Split,
  EDD_QUEUE: AlertTriangle,
  HUMAN_IN_THE_LOOP: ShieldAlert,
  ACTIVE: CheckCircle2,
  REJECTED: XCircle,
};

const LIVE_STATES: AccountState[] = ["AI_AGENTIC_SCREENING", "DYNAMIC_RISK_ROUTING"];

export function KanbanBoard({ requests }: { requests: AccountRequestDTO[] }) {
  const busy = requests.some((r) => LIVE_STATES.includes(r.state));
  useAutoRefresh(busy ? 1000 : 5000);

  const grouped = Object.fromEntries(ACCOUNT_STATES.map((s) => [s, [] as AccountRequestDTO[]])) as Record<AccountState, AccountRequestDTO[]>;
  for (const r of requests) grouped[r.state].push(r);

  return (
    <div className="flex gap-3 overflow-x-auto pb-4">
      {ACCOUNT_STATES.map((state) => {
        const Icon = COLUMN_ICONS[state];
        const def = STATE_DEFINITIONS[state];
        const items = grouped[state];
        return (
          <section key={state} className="flex w-[270px] shrink-0 flex-col rounded-lg border bg-muted/40">
            <header className="border-b px-3 py-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <span className={cn("h-2 w-2 rounded-full", STATE_STYLES[state].dot)} />
                  <Icon className="h-3.5 w-3.5 text-muted-foreground" />
                  {def.label}
                </div>
                <span className="rounded bg-background px-1.5 text-[11px] font-medium tabular-nums text-muted-foreground">{items.length}</span>
              </div>
              <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-muted-foreground">{def.description}</p>
            </header>
            <div className="flex max-h-[calc(100vh-290px)] min-h-[120px] flex-col gap-2 overflow-y-auto p-2">
              {items.length === 0 && <p className="py-6 text-center text-[11px] text-muted-foreground">No requests</p>}
              {items.map((r) => (
                <KanbanCard key={r.id} r={r} />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function KanbanCard({ r }: { r: AccountRequestDTO }) {
  const sr = r.screeningResult;
  const docsStaged = DOCUMENT_KINDS.filter((k) => r.documents[k]).length;
  const live = LIVE_STATES.includes(r.state);
  return (
    <Link
      href={`/cases/${r.id}`}
      className="group rounded-md border bg-card p-2.5 shadow-sm transition hover:border-foreground/30 hover:shadow"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-mono text-[10px] text-muted-foreground">{r.reference}</div>
          <div className="truncate text-[13px] font-semibold group-hover:underline">{r.customerName}</div>
          <div className="truncate text-[11px] text-muted-foreground">{r.nationality}</div>
        </div>
        {r.riskLevel !== "UNASSESSED" && <RiskBadge risk={r.riskLevel} />}
      </div>

      {r.state === "DATA_INGESTION" && (
        <div className="mt-2">
          <div className="flex justify-between text-[11px] text-muted-foreground">
            <span>Documents staged</span>
            <span className="tabular-nums">{docsStaged}/4</span>
          </div>
          <div className="mt-1 h-1 rounded bg-muted">
            <div className="h-1 rounded bg-slate-500" style={{ width: `${(docsStaged / 4) * 100}%` }} />
          </div>
        </div>
      )}

      {live && (
        <div className="mt-2 flex items-center gap-1.5 text-[11px] text-violet-700 dark:text-violet-300">
          <Loader2 className="h-3 w-3 animate-spin" />
          {r.state === "AI_AGENTIC_SCREENING" ? (r.aiAuditTrail.filter((e) => e.type === "AGENT_STEP").at(-1)?.message ?? "Agent starting…") : "Router triaging…"}
        </div>
      )}

      {sr && (
        <div className="mt-2 grid grid-cols-3 gap-1 border-t pt-2 text-center">
          <Metric label="Conf." value={`${sr.confidence_score.toFixed(0)}%`} />
          <Metric label="AML hits" value={String(sr.aml_hit_count)} alert={sr.aml_hit_count > 0} />
          <Metric label="Face" value={`${sr.biometric.face_match_score.toFixed(1)}%`} alert={sr.biometric.face_match_score <= 95} />
        </div>
      )}

      <div className="mt-2 flex items-center justify-between text-[10px] text-muted-foreground">
        <span className="flex items-center gap-1">
          {sr?.discrepancies.length ? <><ScanFace className="h-3 w-3" />{sr.discrepancies.length} discrepancy</> : null}
          {sr?.flagged_transactions.length ? <><Fingerprint className="h-3 w-3" />{sr.flagged_transactions.length} flagged</> : null}
          {r.analystName && <>by {r.analystName}</>}
        </span>
        <span>{timeAgo(r.updatedAt)}</span>
      </div>
    </Link>
  );
}

function Metric({ label, value, alert }: { label: string; value: string; alert?: boolean }) {
  return (
    <div>
      <div className={cn("text-[12px] font-semibold tabular-nums", alert && "text-red-600 dark:text-red-400")}>{value}</div>
      <div className="text-[9px] uppercase tracking-wide text-muted-foreground">{label}</div>
    </div>
  );
}

export { StateBadge };
