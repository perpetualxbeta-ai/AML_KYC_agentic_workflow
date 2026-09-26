import type { Metadata } from "next";
import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Sentinel KYC · Agentic AML onboarding",
  description: "LLM-driven AML/KYC onboarding pipeline with a state machine and human-in-the-loop audit trail.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen font-sans">
        <header className="sticky top-0 z-40 border-b bg-background/90 backdrop-blur">
          <div className="mx-auto flex h-12 max-w-[1800px] items-center gap-6 px-4">
            <Link href="/" className="flex items-center gap-2 text-sm font-semibold">
              <ShieldCheck className="h-4 w-4" /> Sentinel KYC
              <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">agentic AML</span>
            </Link>
            <nav className="flex gap-4 text-xs text-muted-foreground">
              <Link href="/" className="hover:text-foreground">Pipeline</Link>
              <Link href="/state-machine" className="hover:text-foreground">State machine</Link>
            </nav>
            <div className="ml-auto text-[11px] text-muted-foreground">
              Agent mode: <span className="font-mono">{process.env.AGENT_MODE === "live" ? "live (Genkit + Gemini)" : "mock"}</span>
            </div>
          </div>
        </header>
        <main className="mx-auto max-w-[1800px] px-4 py-5">{children}</main>
      </body>
    </html>
  );
}
