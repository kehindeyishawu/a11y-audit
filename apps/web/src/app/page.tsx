import { listPages } from "@a11y-audit/db";
import { SubmitForm } from "@/components/SubmitForm";
import { getDb } from "@/lib/db";
import { getSubmissionSettings, SUBMISSIONS_OFF_MESSAGE } from "@/lib/submissions";
import { formatDateTime, STATUS_LABEL } from "@/lib/format";

// Always render on request: the list changes whenever a scan finishes.
export const dynamic = "force-dynamic";

export default async function HomePage() {
  const pages = await listPages(getDb());

  return (
    <>
      <h1>Accessibility audit</h1>
      <p className="lede">
        Scan a web page for accessibility problems and track how its score changes over time.
      </p>

      <section aria-labelledby="scan-heading" className="card">
        <h2 id="scan-heading" className="visually-hidden">
          Scan a page
        </h2>
        {getSubmissionSettings().submissionsEnabled ? <SubmitForm /> : <p>{SUBMISSIONS_OFF_MESSAGE}</p>}
      </section>

      <section aria-labelledby="pages-heading">
        <h2 id="pages-heading">Scanned pages</h2>
        {pages.length === 0 ? (
          <p className="muted">No pages scanned yet. Submit one above.</p>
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
                <div className="score" aria-label={page.lastScore === null ? "No score yet" : `Score ${page.lastScore} out of 100`}>
                  {page.lastScore ?? "–"}
                  {page.lastScore !== null && <small>/100</small>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
