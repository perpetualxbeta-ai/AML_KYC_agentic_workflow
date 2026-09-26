import { Badge } from "@/components/ui/badge";
import { STATE_DEFINITIONS } from "@/lib/state-machine";
import type { AccountState, RiskLevel } from "@/lib/types";
import { cn } from "@/lib/utils";

export const STATE_STYLES: Record<AccountState, { dot: string; badge: "secondary" | "info" | "warning" | "destructive" | "success" | "outline" }> = {
  DATA_INGESTION: { dot: "bg-slate-400", badge: "secondary" },
  AI_AGENTIC_SCREENING: { dot: "bg-violet-500", badge: "info" },
  DYNAMIC_RISK_ROUTING: { dot: "bg-sky-500", badge: "info" },
  EDD_QUEUE: { dot: "bg-amber-500", badge: "warning" },
  HUMAN_IN_THE_LOOP: { dot: "bg-red-500", badge: "destructive" },
  ACTIVE: { dot: "bg-emerald-500", badge: "success" },
  REJECTED: { dot: "bg-zinc-600", badge: "outline" },
};

export function StateBadge({ state, className }: { state: AccountState; className?: string }) {
  const s = STATE_STYLES[state];
  return (
    <Badge variant={s.badge} className={className}>
      <span className={cn("h-1.5 w-1.5 rounded-full", s.dot)} />
      {STATE_DEFINITIONS[state].short}
    </Badge>
  );
}

export function RiskBadge({ risk, className }: { risk: RiskLevel; className?: string }) {
  if (risk === "UNASSESSED") return <Badge variant="outline" className={cn("text-muted-foreground", className)}>Unassessed</Badge>;
  const v = risk === "LOW" ? "success" : risk === "MEDIUM" ? "warning" : "destructive";
  return <Badge variant={v} className={className}>{risk} risk</Badge>;
}

export function SeverityBadge({ severity }: { severity: "low" | "medium" | "high" | "minor" | "major" }) {
  const v = severity === "high" || severity === "major" ? "destructive" : severity === "medium" ? "warning" : "secondary";
  return <Badge variant={v} className="uppercase">{severity}</Badge>;
}
