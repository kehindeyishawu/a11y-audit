import { getPageHistory, isUuid } from "@a11y-audit/db";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ScoreHistoryChart } from "@/components/ScoreHistoryChart";
import { StatusPoller } from "@/components/StatusPoller";
import { SubmitForm } from "@/components/SubmitForm";
import { getDb } from "@/lib/db";
import { getSubmissionSettings, SUBMISSIONS_OFF_MESSAGE } from "@/lib/submissions";
import { formatDateTime, STATUS_LABEL } from "@/lib/format";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }> };

async function loadPage(id: string) {
  return isUuid(id) ? getPageHistory(getDb(), id) : null;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const page = await loadPage((await params).id);
  return { title: page ? `History of ${page.url}` : "Page not found" };
}

export default async function PageHistoryPage({ params }: Props) {
  const page = await loadPage((await params).id);
  if (!page) notFound();

  const done = page.scans.filter((s) => s.status === "done" && s.score !== null && s.finishedAt);
  const points = done.map((s) => ({ scanId: s.id, date: s.finishedAt!.toISOString(), score: s.score! }));
  const inProgress = page.scans.some((s) => s.status === "queued" || s.status === "running");

  const latest = done[0];
  const oldest = done[done.length - 1];
  const summary =
    latest && oldest
      ? done.length === 1
        ? `One successful scan so far, scoring ${latest.score} out of 100.`
        : `Score over ${done.length} scans, from ${oldest.score} on ${formatDateTime(oldest.finishedAt!)} to ${latest.score} on ${formatDateTime(latest.finishedAt!)}. Full data in the table below.`
      : "";

  return (
    <>
      <StatusPoller active={inProgress} />
      <h1>History of {page.url}</h1>
      <p className="lede">
        <a href={page.url} target="_blank" rel="noreferrer">
          Open the page<span className="visually-hidden"> (opens in a new tab)</span>
        </a>
      </p>

      <section aria-labelledby="rescan-heading" className="card">
        <h2 id="rescan-heading" style={{ marginTop: 0, fontSize: "1rem" }}>
          Scan this page again
        </h2>
        {getSubmissionSettings().submissionsEnabled ? (
          <SubmitForm defaultUrl={page.url} buttonLabel="Scan again" />
        ) : (
          <p>{SUBMISSIONS_OFF_MESSAGE}</p>
        )}
      </section>

      <section aria-labelledby="chart-heading">
        <h2 id="chart-heading">Score over time</h2>
        {points.length === 0 ? (
          <p className="muted">No successful scans yet.</p>
        ) : (
          <ScoreHistoryChart points={points} summary={summary} />
        )}
      </section>

      <section aria-labelledby="scans-heading">
        <h2 id="scans-heading">All scans</h2>
        <div className="table-wrap">
          <table>
            <caption className="visually-hidden">Every scan of this page, newest first</caption>
            <thead>
              <tr>
                <th scope="col">Submitted</th>
                <th scope="col">Status</th>
                <th scope="col" className="num">Score</th>
                <th scope="col" className="num">Critical</th>
                <th scope="col" className="num">Serious</th>
                <th scope="col" className="num">Moderate</th>
                <th scope="col" className="num">Minor</th>
                <th scope="col" className="num">Suggestions</th>
              </tr>
            </thead>
            <tbody>
              {page.scans.map((scan) => (
                <tr key={scan.id}>
                  <td>
                    <a href={`/scans/${scan.id}`}>{formatDateTime(scan.queuedAt)}</a>
                  </td>
                  <td>{STATUS_LABEL[scan.status]}</td>
                  <td className="num">{scan.score ?? "–"}</td>
                  <td className="num">{scan.criticalCount ?? "–"}</td>
                  <td className="num">{scan.seriousCount ?? "–"}</td>
                  <td className="num">{scan.moderateCount ?? "–"}</td>
                  <td className="num">{scan.minorCount ?? "–"}</td>
                  <td className="num">{scan.suggestionCount ?? "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
