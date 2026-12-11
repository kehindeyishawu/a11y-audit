// Small display helpers shared by the pages.

const dateTime = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

/** e.g. "10 Dec 2026, 14:22 UTC" (one fixed time zone, so server and browser agree). */
export function formatDateTime(date: Date): string {
  return `${dateTime.format(date)} UTC`;
}

const dateOnly = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" });

/** e.g. "10 January 2027". */
export function formatDate(date: Date): string {
  return dateOnly.format(date);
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

/**
 * Score bands for the soft colours. The thresholds are this tool's own (like
 * the score itself): 90+ means at most one serious problem, under 50 means
 * several critical ones. Always shown with the word, never colour alone.
 */
export type ScoreBand = "good" | "fair" | "poor";
export const SCORE_BAND_LABEL: Record<ScoreBand, string> = { good: "Good", fair: "Needs work", poor: "Poor" };

export function scoreBand(score: number): ScoreBand {
  if (score >= 90) return "good";
  if (score >= 50) return "fair";
  return "poor";
}

/** "just now", "4 minutes ago", "3 hours ago", "2 days ago": for how fresh a result is. */
export function timeAgo(date: Date, now = new Date()): string {
  const minutes = Math.floor((now.getTime() - date.getTime()) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} ${minutes === 1 ? "minute" : "minutes"} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  const days = Math.floor(hours / 24);
  return `${days} ${days === 1 ? "day" : "days"} ago`;
}

/** "https://www.gov.uk/" -> "www.gov.uk": shorter labels for breadcrumbs. */
export function displayUrl(url: string): string {
  return url.replace(/^https?:\/\//, "").replace(/\/$/, "");
}
