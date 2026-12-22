"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowUpRight, Check, Gavel, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { AccountRequestDTO } from "@/lib/dto";
import { checkTransition, MIN_JUSTIFICATION_LENGTH } from "@/lib/state-machine";
import { cn, formatTimestamp } from "@/lib/utils";

export function DecisionPanel({ request, analystName }: { request: AccountRequestDTO; analystName: string | null }) {
  const router = useRouter();
  const [justification, setJustification] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (request.state === "ACTIVE" || request.state === "REJECTED") {
    const auto = !request.analystDecision;
    return (
      <Card className={cn("border-l-4", request.state === "ACTIVE" ? "border-l-emerald-500" : "border-l-zinc-500")}>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Gavel className="h-4 w-4" /> Final decision: {request.state === "ACTIVE" ? "Account opened" : "Rejected"}
          </CardTitle>
          <CardDescription>
            {auto ? "Auto-approved by the deterministic router (low risk). No human action was required." : `Decided by ${request.analystName} · ${formatTimestamp(request.decidedAt!)}`}
          </CardDescription>
        </CardHeader>
        {request.analystJustification && (
          <CardContent>
            <blockquote className="border-l-2 pl-3 text-xs italic text-muted-foreground">{request.analystJustification}</blockquote>
          </CardContent>
        )}
      </Card>
    );
  }

  if (request.state !== "HUMAN_IN_THE_LOOP" && request.state !== "EDD_QUEUE") return null;
  if (!analystName) return <SignInCard />;

  const approveCheck = checkTransition(request.state, "ACTIVE", { analystName, justification });
  const escalateCheck = checkTransition("EDD_QUEUE", "HUMAN_IN_THE_LOOP", { analystName, justification });

  async function submit(action: "APPROVE" | "REJECT" | "ESCALATE") {
    setBusy(action);
    setError(null);
    const url = action === "ESCALATE" ? `/api/requests/${request.id}/escalate` : `/api/requests/${request.id}/decision`;
    const payload = action === "ESCALATE" ? { reason: justification } : { decision: action, justification };
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
    const body = await res.json();
    setBusy(null);
    if (res.status === 401) router.refresh(); // session expired: show the sign-in form again
    if (!res.ok) return setError(body.unmet?.join("; ") ?? body.error ?? "Failed");
    setJustification("");
    router.refresh();
  }

  const len = justification.trim().length;

  return (
    <Card className="border-l-4 border-l-red-500">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Gavel className="h-4 w-4" /> Analyst decision
        </CardTitle>
        <CardDescription>
          Exit criterion: a final decision with written justification. It is recorded permanently in the audit trail under your name.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex items-center justify-between text-xs">
          <span>Signed in as <span className="font-medium">{analystName}</span></span>
          <Button variant="ghost" size="sm" onClick={async () => { await fetch("/api/session", { method: "DELETE" }); router.refresh(); }}>Sign out</Button>
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <Label htmlFor="justification">Justification</Label>
            <span className={cn("text-[10px] tabular-nums", len < MIN_JUSTIFICATION_LENGTH ? "text-muted-foreground" : "text-emerald-600")}>
              {len}/{MIN_JUSTIFICATION_LENGTH} min
            </span>
          </div>
          <Textarea
            id="justification"
            rows={5}
            value={justification}
            onChange={(e) => setJustification(e.target.value)}
            placeholder="Explain your decision with reference to the evidence: which flags you cleared or confirmed, any supporting documents obtained, and the rationale."
            className="text-xs"
          />
        </div>
        {error && <p className="rounded-md bg-red-50 p-2 text-xs text-red-700 dark:bg-red-950 dark:text-red-300">{error}</p>}
        <div className="grid grid-cols-2 gap-2">
          <Button variant="success" size="sm" disabled={!approveCheck.allowed || !!busy} onClick={() => submit("APPROVE")}>
            {busy === "APPROVE" ? <Loader2 className="animate-spin" /> : <Check />} Approve → Active
          </Button>
          <Button variant="destructive" size="sm" disabled={!approveCheck.allowed || !!busy} onClick={() => submit("REJECT")}>
            {busy === "REJECT" ? <Loader2 className="animate-spin" /> : <X />} Reject
          </Button>
        </div>
        {request.state === "EDD_QUEUE" && (
          <Button variant="outline" size="sm" className="w-full" disabled={!escalateCheck.allowed || !!busy} onClick={() => submit("ESCALATE")}>
            {busy === "ESCALATE" ? <Loader2 className="animate-spin" /> : <ArrowUpRight />} Escalate to Human-in-the-Loop
          </Button>
        )}
        {!approveCheck.allowed && (
          <ul className="list-inside list-disc text-[11px] text-muted-foreground">
            {approveCheck.unmet.map((u) => (
              <li key={u}>{u}</li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function SignInCard() {
  const router = useRouter();
  const [analystId, setAnalystId] = useState("");
  const [accessCode, setAccessCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function signIn(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await fetch("/api/session", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ analystId, accessCode }) });
    setBusy(false);
    if (!res.ok) return setError((await res.json()).error ?? "Failed");
    router.refresh();
  }

  return (
    <Card className="border-l-4 border-l-red-500">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Gavel className="h-4 w-4" /> Analyst decision
        </CardTitle>
        <CardDescription>Sign in to decide this case. Your identity is recorded in the audit trail.</CardDescription>
      </CardHeader>
      <CardContent>
        <form className="space-y-3" onSubmit={signIn}>
          <div className="space-y-1.5">
            <Label htmlFor="analystId">Analyst ID</Label>
            <Input id="analystId" autoComplete="username" value={analystId} onChange={(e) => setAnalystId(e.target.value)} placeholder="AML-042" className="h-8" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="accessCode">Access code</Label>
            <Input id="accessCode" type="password" autoComplete="current-password" value={accessCode} onChange={(e) => setAccessCode(e.target.value)} className="h-8" />
          </div>
          {error && <p className="rounded-md bg-red-50 p-2 text-xs text-red-700 dark:bg-red-950 dark:text-red-300">{error}</p>}
          <Button size="sm" type="submit" disabled={busy || !analystId || !accessCode}>
            {busy && <Loader2 className="animate-spin" />} Sign in
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
