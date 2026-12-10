import "server-only";
import { submissionSettingsFromEnv, type SubmissionSettings } from "./visitor";

// The submission settings, read from the environment once per server start.
// A mistake (e.g. a missing secret in production) fails the first request
// with a clear message instead of quietly running without limits.
// Changing a setting, including SUBMISSIONS_ENABLED, needs a restart of the
// web app (not a rebuild or redeploy).
let settings: SubmissionSettings | undefined;

export function getSubmissionSettings(): SubmissionSettings {
  settings ??= submissionSettingsFromEnv(process.env);
  return settings;
}

export const SUBMISSIONS_OFF_MESSAGE = "Scanning new pages is switched off at the moment. Existing results can still be viewed.";
