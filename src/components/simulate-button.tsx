"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Loader2, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";

export function SimulateButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <>
    {error && <span className="self-center text-xs text-red-600 dark:text-red-400">{error}</span>}
    <Button
      size="sm"
      variant="outline"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        const res = await fetch("/api/demo", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ count: 5 }) });
        setBusy(false);
        setError(res.ok ? null : ((await res.json()).error ?? "Failed"));
        router.refresh();
      }}
    >
      {busy ? <Loader2 className="animate-spin" /> : <Zap />} Simulate 5 customers
    </Button>
    </>
  );
}
