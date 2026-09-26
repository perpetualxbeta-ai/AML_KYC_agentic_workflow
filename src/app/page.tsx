import { KanbanBoard } from "@/components/kanban-board";
import { NewOnboardingDialog } from "@/components/new-onboarding-dialog";
import { SimulateButton } from "@/components/simulate-button";
import { prisma } from "@/lib/db";
import { toDTO } from "@/lib/dto";

export const dynamic = "force-dynamic";

export default async function PipelinePage() {
  const rows = await prisma.accountRequest.findMany({ orderBy: { updatedAt: "desc" }, take: 500 });
  const requests = rows.map(toDTO);

  const count = (fn: (r: (typeof requests)[number]) => boolean) => requests.filter(fn).length;
  const decided = count((r) => r.state === "ACTIVE" || r.state === "REJECTED");
  const autoApproved = count((r) => r.state === "ACTIVE" && !r.analystDecision);
  const kpis = [
    { label: "Total requests", value: requests.length },
    { label: "In automated pipeline", value: count((r) => ["DATA_INGESTION", "AI_AGENTIC_SCREENING", "DYNAMIC_RISK_ROUTING"].includes(r.state)) },
    { label: "Awaiting analyst", value: count((r) => r.state === "EDD_QUEUE" || r.state === "HUMAN_IN_THE_LOOP"), alert: true },
    { label: "Straight-through rate", value: decided ? `${Math.round((autoApproved / decided) * 100)}%` : "–" },
    { label: "Rejected", value: count((r) => r.state === "REJECTED") },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">Onboarding pipeline</h1>
          <p className="text-xs text-muted-foreground">Account-opening requests grouped by state. The board refreshes automatically while the agent is working.</p>
        </div>
        <div className="flex gap-2">
          <SimulateButton />
          <NewOnboardingDialog />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {kpis.map((k) => (
          <div key={k.label} className="rounded-lg border bg-card px-3 py-2">
            <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{k.label}</div>
            <div className={`text-xl font-semibold tabular-nums ${k.alert && Number(k.value) > 0 ? "text-red-600 dark:text-red-400" : ""}`}>{k.value}</div>
          </div>
        ))}
      </div>

      <KanbanBoard requests={requests} />
    </div>
  );
}
