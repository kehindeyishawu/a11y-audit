import { getScan, isUuid, VISITOR_RESULT_RETENTION_DAYS } from "@a11y-audit/db";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Breadcrumbs, type Crumb } from "@/components/Breadcrumbs";
import { IssueList } from "@/components/IssueList";
import { RescanButton } from "@/components/RescanButton";
import { ScoreBadge } from "@/components/ScoreBadge";
import { StatusPoller } from "@/components/StatusPoller";
import { getDb } from "@/lib/db";
import { displayUrl, formatDate, formatDateTime, IMPACT_LABEL, STATUS_LABEL, timeAgo } from "@/lib/format";
import { getSubmissionSettings } from "@/lib/submissions";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }> };

async function loadScan(id: string) {
  // Ids come from the address bar: check the format before asking the database.
  return isUuid(id) ? getScan(getDb(), id) : null;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const scan = await loadScan((await params).id);
  return {
    title: scan ? `Scan of ${scan.url}` : "Scan not found",
    // Results are private behind their link: ask search engines not to list
    // them, even if a link ends up somewhere public.
    robots: { index: false, follow: false },
  };
}

export default async function ScanPage({ params }: Props) {
  const scan = await loadScan((await params).id);
  if (!scan) notFound();

  const inProgress = scan.status === "queued" || scan.status === "running";
  const suggestionCount = scan.issues.filter((issue) => issue.kind === "best-practice").length;

  // Showcased pages have a public history to go back to. A visitor's own scan
  // has no public page above it, only the home page.
  const trail: Crumb[] = scan.showcased
    ? [
        { label: "Home", href: "/" },
        { label: `History of ${displayUrl(scan.url)}`, href: `/pages/${scan.pageId}` },
        { label: `Scan of ${formatDateTime(scan.queuedAt)}` },
      ]
    : [{ label: "Home", href: "/" }, { label: "Scan result" }];

  return (
    <>
      <StatusPoller active={inProgress} />
      <Breadcrumbs trail={trail} />
      <h1>Scan of {scan.url}</h1>

      {/* A live region: when this text changes, screen readers announce it. */}
      <p role="status" className="status-banner">
        Status: {STATUS_LABEL[scan.status]}
        {inProgress && " (this page updates by itself)"}
      </p>

      {scan.status === "failed" && <p className="error-text">{scan.error}</p>}

      {scan.status === "done" && scan.score !== null && (
        <>
          {/* How fresh is this? Results may be shared for 10 minutes. */}
          {scan.finishedAt && (
            <div className="result-freshness">
              <p className="result-age">
                Result from {timeAgo(scan.finishedAt)} ({formatDateTime(scan.finishedAt)}).
              </p>
              {getSubmissionSettings().submissionsEnabled && <RescanButton url={scan.url} />}
            </div>
          )}

          <div className="summary-grid">
            <div className="card">
              <h2 style={{ marginTop: 0, fontSize: "1rem" }}>Score</h2>
              <ScoreBadge score={scan.score} size="large" />
              {/* The best-practice mark: separate from the score on purpose, so
                  the number always means "WCAG failures found" (see journal). */}
              <p style={{ margin: "0.5rem 0 0" }}>
                {suggestionCount === 0 ? (
                  <strong>Best practices: all followed</strong>
                ) : (
                  <>
                    Best practices:{" "}
                    <a href="#suggestions">
                      {suggestionCount} {suggestionCount === 1 ? "suggestion" : "suggestions"}
                    </a>
                  </>
                )}
              </p>
              <p className="muted" style={{ marginBottom: 0 }}>
                <a href="#about-score">How the score works</a>
              </p>
            </div>
            <div className="card">
              <h2 style={{ marginTop: 0, fontSize: "1rem" }}>Failed WCAG rules by impact</h2>
              <ul className="impact-counts">
                {(["critical", "serious", "moderate", "minor"] as const).map((impact) => (
                  <li key={impact} className={`impact-label impact-${impact}`}>
                    {IMPACT_LABEL[impact]}: {scan[`${impact}Count`] ?? 0}
                  </li>
                ))}
              </ul>
            </div>
            <div className="card">
              <h2 style={{ marginTop: 0, fontSize: "1rem" }}>Details</h2>
              <p style={{ margin: 0 }}>
                {scan.passedRuleCount} rules passed
                <br />
                {scan.needsReviewRuleCount} need a person to check
                <br />

                <span className="muted">
                  {scan.finishedAt && formatDateTime(scan.finishedAt)} · {((scan.durationMs ?? 0) / 1000).toFixed(1)} s · axe-core{" "}
                  {scan.axeVersion}
                </span>
              </p>
              {scan.finalUrl && scan.finalUrl !== scan.url && (
                <p className="muted" style={{ marginBottom: 0, overflowWrap: "anywhere" }}>
                  Redirected to {scan.finalUrl}
                </p>
              )}
            </div>
          </div>

          <h2>Problems found</h2>
          <p className="muted">Failed WCAG rules. These lower the score.</p>
          <IssueList
            issues={scan.issues.filter((issue) => issue.kind === "wcag")}
            idPrefix="problem"
            emptyText="No automatically detectable WCAG problems were found."
          />

          <h2 id="suggestions">Suggestions</h2>
          <p className="muted">
            Best-practice advice from axe-core that goes beyond WCAG. Worth fixing, but it does not lower the score.
          </p>
          <IssueList
            issues={scan.issues.filter((issue) => issue.kind === "best-practice")}
            idPrefix="suggestion"
            emptyText="No suggestions."
          />

          <h2 id="about-score">How the score works</h2>
          <p>
            The score starts at 100 and loses points for each WCAG rule the page fails: 10 for critical, 7 for
            serious, 3 for moderate and 1 for minor, down to 0. It counts rules, not elements: 40 images missing
            text alternatives are one problem to fix. It is this tool&apos;s own measure for tracking change over time,
            not an official rating. Best-practice rules are shown next to the score instead: &quot;all followed&quot;, or the number of suggestions.
          </p>
        </>
      )}

      <p className="muted">
        Submitted {formatDateTime(scan.queuedAt)}.
        {/* Owner scans are the public history and are kept; visitors' expire. */}
        {scan.source === "visitor" &&
          ` This result will be deleted on ${formatDate(
            new Date(scan.queuedAt.getTime() + VISITOR_RESULT_RETENTION_DAYS * 24 * 60 * 60_000),
          )}.`}
      </p>
    </>
  );
}
