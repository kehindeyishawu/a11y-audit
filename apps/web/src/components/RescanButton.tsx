"use client";

import { useActionState } from "react";
import { submitScan, type SubmitState } from "@/app/actions";

// "Scan again now": asks for a brand-new scan of the same page, skipping the
// 10-minute shared result. Counts against the visitor's limit like any new scan.
export function RescanButton({ url }: { url: string }) {
  const [state, formAction, pending] = useActionState<SubmitState, FormData>(submitScan, {});
  return (
    <form action={formAction} className="rescan-form">
      <input type="hidden" name="url" value={url} />
      <input type="hidden" name="fresh" value="1" />
      <button type="submit" className="button-secondary" aria-disabled={pending} onClick={(e) => pending && e.preventDefault()}>
        {pending ? "Queuing…" : "Scan again now"}
      </button>
      <p className="field-error" role="alert" hidden={!state.error}>
        {state.error}
      </p>
    </form>
  );
}
