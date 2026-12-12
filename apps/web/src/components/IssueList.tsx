import { IMPACT_LABEL } from "@/lib/format";

type Impact = keyof typeof IMPACT_LABEL;

interface IssueRow {
  id: string;
  ruleId: string;
  impact: Impact;
  help: string;
  description: string;
  helpUrl: string;
  elementCount: number;
  examples: { selector: string; html: string }[];
}

// Failed rules, grouped under one heading per impact level (most serious
// first), so the page's heading structure doubles as a table of contents for
// screen-reader users. Used twice on a results page (WCAG problems, then
// suggestions), so `idPrefix` keeps the heading ids unique.
export function IssueList({ issues, idPrefix, emptyText }: { issues: IssueRow[]; idPrefix: string; emptyText: string }) {
  const groups = (Object.keys(IMPACT_LABEL) as Impact[])
    .map((impact) => ({ impact, items: issues.filter((issue) => issue.impact === impact) }))
    .filter((group) => group.items.length > 0);

  if (groups.length === 0) {
    return <p>{emptyText}</p>;
  }

  return groups.map(({ impact, items }) => (
    <section key={impact} aria-labelledby={`${idPrefix}-${impact}`}>
      <h3 id={`${idPrefix}-${impact}`} className={`impact-label impact-${impact}`} style={{ margin: "1.5rem 0 0.75rem" }}>
        {IMPACT_LABEL[impact]} ({items.length} {items.length === 1 ? "rule" : "rules"})
      </h3>
      {items.map((issue) => (
        <article key={issue.id} className="card issue">
          {/* h4: one level below its impact group, so headings never skip a level. */}
          <h4 style={{ margin: "0 0 0.25rem" }}>{issue.help}</h4>
          <p className="issue-meta">
            Rule <code>{issue.ruleId}</code> · {issue.elementCount} {issue.elementCount === 1 ? "element" : "elements"}
          </p>
          <p style={{ margin: 0 }}>{issue.description}</p>
          <p style={{ margin: "0.5rem 0 0" }}>
            <a href={issue.helpUrl} target="_blank" rel="noreferrer">
              How to fix: {issue.ruleId}
              <span className="visually-hidden"> (opens in a new tab)</span>
            </a>
          </p>
          {issue.examples.length > 0 && (
            <details>
              <summary>
                Show affected elements
                {issue.elementCount > issue.examples.length ? ` (first ${issue.examples.length} of ${issue.elementCount})` : ""}
              </summary>
              {issue.examples.map((example, index) => (
                // Index as key is safe here: the examples are a fixed list
                // that never reorders, and selectors aren't guaranteed unique.
                // biome-ignore lint/suspicious/noArrayIndexKey: static list, never reordered
                <div key={index}>
                  <p className="issue-meta" style={{ margin: "0.5rem 0 0.25rem" }}>
                    Selector: <code>{example.selector}</code>
                  </p>
                  {/* React escapes this text, so page HTML is shown, never run. */}
                  <pre>{example.html}</pre>
                </div>
              ))}
            </details>
          )}
        </article>
      ))}
    </section>
  ));
}
