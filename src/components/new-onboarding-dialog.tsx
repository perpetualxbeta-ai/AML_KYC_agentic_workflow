"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Dices, Loader2, Plus } from "lucide-react";
import { DocumentUpload } from "@/components/document-upload";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { AccountRequestDTO } from "@/lib/dto";
import type { CustomerProfile } from "@/lib/types";

const EMPTY: CustomerProfile = { customerName: "", email: "", dateOfBirth: "", nationality: "", address: "" };

export function NewOnboardingDialog() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [profile, setProfile] = useState<CustomerProfile>(EMPTY);
  const [created, setCreated] = useState<AccountRequestDTO | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function randomize() {
    const res = await fetch("/api/sample-customer");
    setProfile(await res.json());
  }

  async function create(useSampleDocuments: boolean) {
    setBusy(true);
    setError(null);
    const res = await fetch("/api/requests", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ profile, useSampleDocuments }),
    });
    const body = await res.json();
    setBusy(false);
    if (!res.ok) return setError(body.issues?.join("; ") ?? body.error ?? "Failed");
    router.refresh();
    if (useSampleDocuments) return close();
    setCreated(body);
  }

  function close() {
    setOpen(false);
    setTimeout(() => {
      setProfile(EMPTY);
      setCreated(null);
      setError(null);
    }, 200);
  }

  const field = (k: keyof CustomerProfile, label: string, props: React.ComponentProps<typeof Input> = {}) => (
    <div className="space-y-1.5">
      <Label htmlFor={k}>{label}</Label>
      <Input id={k} value={profile[k]} onChange={(e) => setProfile((p) => ({ ...p, [k]: e.target.value }))} {...props} />
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? setOpen(true) : close())}>
      <DialogTrigger asChild>
        <Button size="sm">
          <Plus /> New onboarding
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{created ? `Stage documents · ${created.reference}` : "Initiate client onboarding"}</DialogTitle>
          <DialogDescription>
            {created
              ? "Upload the four required documents. Once all four are staged the request moves to AI agentic screening automatically."
              : "Entry criterion for DATA_INGESTION: the client starts onboarding. Use synthetic data only."}
          </DialogDescription>
        </DialogHeader>

        {!created ? (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              {field("customerName", "Full legal name", { placeholder: "Amelia Tan" })}
              {field("email", "Email", { type: "email", placeholder: "amelia@example.com" })}
              {field("dateOfBirth", "Date of birth", { type: "date" })}
              {field("nationality", "Nationality", { placeholder: "Singapore" })}
            </div>
            {field("address", "Residential address", { placeholder: "10 Orchard Road, Singapore 238800" })}
            {error && <p className="rounded-md bg-red-50 p-2 text-xs text-red-700 dark:bg-red-950 dark:text-red-300">{error}</p>}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <Button variant="ghost" size="sm" onClick={randomize}>
                <Dices /> Random dummy customer
              </Button>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" disabled={busy} onClick={() => create(false)}>
                  Continue to upload
                </Button>
                <Button size="sm" disabled={busy} onClick={() => create(true)}>
                  {busy && <Loader2 className="animate-spin" />} Create with sample docs
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <DocumentUpload requestId={created.id} staged={created.documents} onDone={close} />
        )}
      </DialogContent>
    </Dialog>
  );
}
