"use server";

import { enqueueScan, InvalidUrlError } from "@a11y-audit/db";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { wakeWorker } from "@/lib/worker";

// Server Actions: functions that run on the server when a form is submitted.
// The form works even before (or without) JavaScript in the browser, because
// it's an ordinary HTML form post underneath.

export interface SubmitState {
  error?: string;
  /** What the user typed, so the field keeps it after an error. */
  url?: string;
}

export async function submitScan(_previous: SubmitState, formData: FormData): Promise<SubmitState> {
  let url = String(formData.get("url") ?? "").trim();
  if (!url) return { error: "Enter the address of a page to scan.", url };
  // People often type "example.com"; assume https rather than rejecting it.
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) url = `https://${url}`;

  let scanId: string;
  try {
    ({ scanId } = await enqueueScan(getDb(), url));
  } catch (error) {
    if (error instanceof InvalidUrlError) return { error: error.message, url };
    throw error; // unexpected: let Next.js show the error page and log it
  }

  await wakeWorker();
  // redirect() works by throwing, so it must stay outside the try/catch above.
  redirect(`/scans/${scanId}`);
}
