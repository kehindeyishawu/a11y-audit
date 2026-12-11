"use server";

import { enqueueScan, InvalidUrlError, SubmissionLimitError } from "@a11y-audit/db";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { getSubmissionSettings, SUBMISSIONS_OFF_MESSAGE } from "@/lib/submissions";
import { clientIp, visitorKey } from "@/lib/visitor";
import { wakeWorker } from "@/lib/worker";

// Server Actions: functions that run on the server when a form is submitted.
// The form works even before (or without) JavaScript in the browser, because
// it's an ordinary HTML form post underneath.

export interface SubmitState {
  error?: string;
  /** True when the error is about what was typed (marks the field invalid). A
   *  refusal by a limit or the off switch isn't: the address itself is fine. */
  invalidUrl?: boolean;
  /** What the user typed, so the field keeps it after an error. */
  url?: string;
}

// Visitors who submit a page that finished scanning less than this long ago
// get that result (and its link) instead of a new scan: instant for them, no
// work for the worker. "Scan again now" skips it.
const REUSE_RESULT_WITHIN_MS = 10 * 60_000;

export async function submitScan(_previous: SubmitState, formData: FormData): Promise<SubmitState> {
  let url = String(formData.get("url") ?? "").trim();
  const settings = getSubmissionSettings();
  // Checked here too, not only by hiding the form: anyone can post to this
  // action directly, without the page.
  if (!settings.submissionsEnabled) return { error: SUBMISSIONS_OFF_MESSAGE, url };

  if (!url) return { error: "Enter the address of a page to scan.", invalidUrl: true, url };
  // People often type "example.com"; assume https rather than rejecting it.
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) url = `https://${url}`;

  const ip = clientIp(await headers(), settings.ipSource);
  // Sent by the "Scan again now" button: the visitor wants a new result.
  const fresh = formData.get("fresh") === "1";
  const limits = {
    visitorKey: visitorKey(ip, settings.secret),
    perVisitorPerHour: settings.perVisitorPerHour,
    perDay: settings.perDay,
    maxQueued: settings.maxQueued,
  };

  let scanId: string;
  try {
    ({ scanId } = await enqueueScan(getDb(), url, {
      source: "visitor",
      limits,
      reuseResultWithinMs: fresh ? undefined : REUSE_RESULT_WITHIN_MS,
    }));
  } catch (error) {
    if (error instanceof InvalidUrlError) return { error: error.message, invalidUrl: true, url };
    if (error instanceof SubmissionLimitError) {
      // Logged without the address or key: enough to spot abuse patterns.
      console.warn(JSON.stringify({ level: "warn", msg: "submission refused", reason: error.reason }));
      return { error: error.message, url };
    }
    throw error; // unexpected: let Next.js show the error page and log it
  }

  await wakeWorker();
  // redirect() works by throwing, so it must stay outside the try/catch above.
  redirect(`/scans/${scanId}`);
}
