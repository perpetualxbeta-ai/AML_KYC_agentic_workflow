"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { CheckCircle2, FileUp, Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DOCUMENT_KINDS, DOCUMENT_REQUIREMENTS, type DocumentKind, type DocumentMap } from "@/lib/types";

export function DocumentUpload({ requestId, staged, onDone }: { requestId: string; staged: DocumentMap; onDone?: () => void }) {
  const router = useRouter();
  const [files, setFiles] = useState<Partial<Record<DocumentKind, File>>>({});
  const [busy, setBusy] = useState<"upload" | "sample" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit(sample: boolean) {
    setBusy(sample ? "sample" : "upload");
    setError(null);
    const fd = new FormData();
    if (sample) fd.set("sample", "true");
    else for (const [k, f] of Object.entries(files)) if (f) fd.set(k, f);
    const res = await fetch(`/api/requests/${requestId}/documents`, { method: "POST", body: fd });
    const body = await res.json();
    setBusy(null);
    if (!res.ok) return setError(body.error ?? "Upload failed");
    setFiles({});
    router.refresh();
    onDone?.();
  }

  const pending = Object.values(files).filter(Boolean).length;

  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-2">
        {DOCUMENT_KINDS.map((kind) => {
          const req = DOCUMENT_REQUIREMENTS[kind];
          const done = staged[kind];
          return (
            <div key={kind} className="rounded-md border p-2.5">
              <Label htmlFor={`f-${kind}`} className="flex items-center justify-between">
                <span>
                  {req.label} <span className="font-mono text-muted-foreground">({req.format})</span>
                </span>
                {done && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />}
              </Label>
              {done ? (
                <p className="mt-2 truncate text-[11px] text-muted-foreground">{done.fileName}</p>
              ) : (
                <Input
                  id={`f-${kind}`}
                  type="file"
                  accept={[...req.extensions, ...req.mime].join(",")}
                  className="mt-2 h-8 text-xs"
                  onChange={(e) => setFiles((s) => ({ ...s, [kind]: e.target.files?.[0] }))}
                />
              )}
            </div>
          );
        })}
      </div>
      {error && <p className="rounded-md bg-red-50 p-2 text-xs text-red-700 dark:bg-red-950 dark:text-red-300">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={!pending || !!busy} onClick={() => submit(false)}>
          {busy === "upload" ? <Loader2 className="animate-spin" /> : <FileUp />} Stage {pending || ""} file{pending === 1 ? "" : "s"}
        </Button>
        <Button size="sm" variant="outline" disabled={!!busy} onClick={() => submit(true)}>
          {busy === "sample" ? <Loader2 className="animate-spin" /> : <Sparkles />} Fill missing with sample documents
        </Button>
      </div>
    </div>
  );
}
