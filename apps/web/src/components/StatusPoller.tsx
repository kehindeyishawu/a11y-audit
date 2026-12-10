"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

// While a scan is queued or running, asks the server for a fresh copy of the
// page every 2 seconds. router.refresh() re-renders the server components with
// new data but keeps the browser's place, focus and scroll; it doesn't reload
// the whole page.
//
// Stops after 10 minutes so a forgotten tab doesn't query the database for ever.
export function StatusPoller({ active }: { active: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const started = Date.now();
    const timer = setInterval(() => {
      if (Date.now() - started > 10 * 60_000) return clearInterval(timer);
      router.refresh();
    }, 2000);
    return () => clearInterval(timer);
  }, [active, router]);
  return null;
}
