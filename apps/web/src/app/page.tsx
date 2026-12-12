import { listShowcasedPages } from "@a11y-audit/db";
import { ScoreBadge } from "@/components/ScoreBadge";
import { SubmitForm } from "@/components/SubmitForm";
import { getDb } from "@/lib/db";
import { getSubmissionSettings, SUBMISSIONS_OFF_MESSAGE } from "@/lib/submissions";
import { formatDateTime, STATUS_LABEL } from "@/lib/format";

// Always render on request: the list changes whenever a scan finishes.
export const dynamic = "force-dynamic";

export default async function HomePage() {
  // Only pages the owner chose to showcase. Visitors' scans are never listed:
  // each is reachable only through its own link.
  const pages = await listShowcasedPages(getDb());

  return (
    <>
      <h1>Accessibility audit</h1>
      <p className="lede">
        Scan a web page for accessibility problems. Your result is private: only people you share its link with can
        see it. No accounts, no cookies (<a href="/privacy">privacy</a>).
      </p>

      <section aria-labelledby="scan-heading" className="card">
        <h2 id="scan-heading" className="visually-hidden">
          Scan a page
        </h2>
        {getSubmissionSettings().submissionsEnabled ? <SubmitForm /> : <p>{SUBMISSIONS_OFF_MESSAGE}</p>}
      </section>

      <section aria-labelledby="pages-heading">
        <h2 id="pages-heading">Tracked pages</h2>
        <p className="muted">Selected pages, rescanned from time to time to show how their score changes.</p>
        {pages.length === 0 ? (
          <p className="muted">No pages are tracked yet.</p>
        ) : (
          <ul className="page-list">
            {pages.map((page) => (
              <li key={page.pageId} className="card">
                <div>
                  <a href={`/pages/${page.pageId}`}>{page.url}</a>
                  <div className="muted">
                    {page.lastScannedAt ? `Last scanned ${formatDateTime(page.lastScannedAt)}` : "Not scanned successfully yet"}
                    {page.latestStatus === "queued" || page.latestStatus === "running"
                      ? ` · ${STATUS_LABEL[page.latestStatus]}`
                      : page.latestStatus === "failed"
                        ? " · Latest scan failed"
                        : ""}
                  </div>
                </div>
                {page.lastScore === null ? <span className="muted">No score yet</span> : <ScoreBadge score={page.lastScore} />}
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
