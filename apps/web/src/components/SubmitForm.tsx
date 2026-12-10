"use client";

import { useActionState } from "react";
import { submitScan, type SubmitState } from "@/app/actions";

// The "scan a page" form. useActionState gives back the action's result (an
// error message, if any) and whether it's still running.
export function SubmitForm({ defaultUrl = "", buttonLabel = "Scan page" }: { defaultUrl?: string; buttonLabel?: string }) {
  const [state, formAction, pending] = useActionState<SubmitState, FormData>(submitScan, { url: defaultUrl });
  const hasError = Boolean(state.error);

  return (
    <form action={formAction} className="scan-form" noValidate>
      <label htmlFor="url">Page address</label>
      <p id="url-hint" className="hint">
        For example https://example.com/about. Only public websites can be scanned.
      </p>
      <div className="row">
        <input
          id="url"
          name="url"
          type="text"
          inputMode="url"
          autoComplete="url"
          spellCheck={false}
          defaultValue={state.url}
          key={state.url} /* re-fill the field with what was typed after an error */
          aria-invalid={Boolean(state.invalidUrl)}
          aria-describedby={hasError ? "url-hint url-error" : "url-hint"}
        />
        {/* aria-disabled rather than disabled: the button stays focusable and announced while busy. */}
        <button type="submit" aria-disabled={pending} onClick={(e) => pending && e.preventDefault()}>
          {pending ? "Queuing…" : buttonLabel}
        </button>
      </div>
      {/* role="alert": screen readers announce the error as soon as it appears. */}
      <p id="url-error" className="field-error" role="alert" hidden={!hasError}>
        {state.error}
      </p>
    </form>
  );
}
