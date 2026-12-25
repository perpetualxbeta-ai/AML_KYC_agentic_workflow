"use client";

import { ArrowRight, Bot, Download, FileUp, Gavel, Route, Scale, ShieldAlert, User, Workflow } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { AuditEvent } from "@/lib/types";
import { cn, formatTimestamp } from "@/lib/utils";

const ICONS: Record<AuditEvent["type"], React.ComponentType<{ className?: string }>> = {
  REQUEST_CREATED: User,
  DOCUMENT_STAGED: FileUp,
  STATE_TRANSITION: Workflow,
  AGENT_STEP: Bot,
  JUDGE_REVIEW: Scale,
  ROUTING_DECISION: Route,
  ANALYST_DECISION: Gavel,
  ESCALATION: ShieldAlert,
  ERROR: ShieldAlert,
};

const TONE: Partial<Record<AuditEvent["type"], string>> = {
  STATE_TRANSITION: "bg-slate-800 text-white dark:bg-slate-200 dark:text-slate-900",
  AGENT_STEP: "bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300",
  JUDGE_REVIEW: "bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300",
  ROUTING_DECISION: "bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300",
  ANALYST_DECISION: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300",
  ESCALATION: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  ERROR: "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300",
};

export function AuditTrail({ events, reference }: { events: AuditEvent[]; reference: string }) {
  function exportJson() {
    const blob = new Blob([JSON.stringify({ reference, exported_at: new Date().toISOString(), events }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${reference}-audit-trail.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between space-y-0">
        <div className="space-y-1">
          <CardTitle>Audit trail</CardTitle>
          <CardDescription>{events.length} append-only events, timestamped (SGT)</CardDescription>
        </div>
        <Button variant="outline" size="sm" onClick={exportJson}>
          <Download /> JSON
        </Button>
      </CardHeader>
      <CardContent>
        <ol className="relative space-y-3 border-l pl-4">
          {events.map((e) => {
            const Icon = ICONS[e.type] ?? Workflow;
            return (
              <li key={e.id} className="relative">
                <span className={cn("absolute -left-[25px] flex h-[18px] w-[18px] items-center justify-center rounded-full border bg-background", TONE[e.type])}>
                  <Icon className="h-2.5 w-2.5" />
                </span>
                <div className="flex flex-wrap items-center gap-x-2 text-[10px] text-muted-foreground">
                  <time className="font-mono">{formatTimestamp(e.timestamp)}</time>
                  <span className="font-mono">{e.actor}</span>
                  <span className="uppercase tracking-wide">{e.type.replace(/_/g, " ")}</span>
                </div>
                {e.type === "STATE_TRANSITION" && e.to ? (
                  <div className="mt-0.5 text-xs">
                    <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold">
                      {e.from ?? "∅"} <ArrowRight className="h-3 w-3" /> {e.to}
                    </span>
                    <p className="text-muted-foreground">{e.message.split(": ").slice(1).join(": ") || e.message}</p>
                  </div>
                ) : (
                  <p className="mt-0.5 text-xs">{e.message}</p>
                )}
                {e.data && Object.keys(e.data).length > 0 && (
                  <details className="mt-1">
                    <summary className="cursor-pointer text-[10px] text-muted-foreground hover:text-foreground">payload</summary>
                    <pre className="mt-1 overflow-x-auto rounded bg-muted p-2 font-mono text-[10px] leading-relaxed">{JSON.stringify(e.data, null, 2)}</pre>
                  </details>
                )}
              </li>
            );
          })}
        </ol>
      </CardContent>
    </Card>
  );
}
