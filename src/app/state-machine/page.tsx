import { ArrowRight } from "lucide-react";
import { StateBadge } from "@/components/badges";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FACE_MATCH_AUTO_APPROVE_THRESHOLD } from "@/lib/risk-router";
import { STATE_DEFINITIONS, TRANSITIONS } from "@/lib/state-machine";
import { ACCOUNT_STATES } from "@/lib/types";

export default function StateMachinePage() {
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div>
        <h1 className="text-lg font-semibold tracking-tight">State machine</h1>
        <p className="text-xs text-muted-foreground">
          Every transition is enforced server-side inside a row-locked transaction. Exit criteria are re-checked before commit, and each change appends an immutable audit event.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Dynamic risk routing rules</CardTitle>
          <CardDescription>Deterministic code, not an LLM. Rules are evaluated in order.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-1.5 font-mono text-xs">
          <p><span className="text-red-600">R1</span> sanctions_hits &gt; 0 OR flagged_transactions &gt; 0 OR aml_hit_count &gt; 0 → HUMAN_IN_THE_LOOP (HIGH)</p>
          <p><span className="text-amber-600">R2</span> discrepancies &gt; 0 OR face_match ≤ {FACE_MATCH_AUTO_APPROVE_THRESHOLD}% OR liveness failed OR unflagged pre-screen hit OR enforced judge objection → EDD_QUEUE (MEDIUM)</p>
          <p><span className="text-red-600">RJ</span> enforced judge review gave no usable verdict → HUMAN_IN_THE_LOOP (HIGH)</p>
          <p><span className="text-emerald-600">R3</span> face_match &gt; {FACE_MATCH_AUTO_APPROVE_THRESHOLD}% AND aml_hit_count == 0 → ACTIVE (LOW, auto-approve)</p>
          <p className="pt-1 text-muted-foreground">Fail-safe: agent error in AI_AGENTIC_SCREENING → HUMAN_IN_THE_LOOP</p>
        </CardContent>
      </Card>

      <div className="grid gap-3 md:grid-cols-2">
        {ACCOUNT_STATES.map((s) => {
          const d = STATE_DEFINITIONS[s];
          return (
            <Card key={s}>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <CardTitle className="font-mono text-xs">{s}</CardTitle>
                  <StateBadge state={s} />
                </div>
                <CardDescription>{d.description}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-2 text-xs">
                <div><span className="font-semibold">Entry:</span> {d.entry}</div>
                <div><span className="font-semibold">Exit:</span> {d.exit}</div>
                {TRANSITIONS[s].length > 0 && (
                  <div className="flex flex-wrap items-center gap-1 pt-1">
                    <ArrowRight className="h-3 w-3 text-muted-foreground" />
                    {TRANSITIONS[s].map((t) => (
                      <span key={t} className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px]">{t}</span>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
