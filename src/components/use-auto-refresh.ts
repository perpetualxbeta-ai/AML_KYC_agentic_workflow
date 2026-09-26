"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Re-render the server component tree on an interval (lightweight polling). */
export function useAutoRefresh(intervalMs: number | null) {
  const router = useRouter();
  useEffect(() => {
    if (!intervalMs) return;
    const t = setInterval(() => router.refresh(), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs, router]);
}
