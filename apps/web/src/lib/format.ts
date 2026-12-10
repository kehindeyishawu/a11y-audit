// Small display helpers shared by the pages.

const dateTime = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

/** e.g. "10 Dec 2026, 14:22 UTC" (one fixed time zone, so server and browser agree). */
export function formatDateTime(date: Date): string {
  return `${dateTime.format(date)} UTC`;
}

export const STATUS_LABEL = {
  queued: "Waiting in queue",
  running: "Scanning now",
  done: "Finished",
  failed: "Failed",
} as const;

export const IMPACT_LABEL = {
  critical: "Critical",
  serious: "Serious",
  moderate: "Moderate",
  minor: "Minor",
} as const;
