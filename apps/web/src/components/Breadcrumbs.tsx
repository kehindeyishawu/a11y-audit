// Where am I? A back link to the page one level up, then the full trail.
//
// The back link goes to the PARENT page (e.g. from a scan to its page's
// history), not to the browser's previous page: someone who opened a scan
// from a shared link has no previous page on this site, and a "back" that
// leaves the site would be surprising.
//
// Breadcrumb markup follows the usual accessible pattern: a <nav> labelled
// "Breadcrumb", an ordered list, and aria-current="page" on the last item,
// which is plain text because it's where you already are.

export interface Crumb {
  label: string;
  /** Leave out for the current page (the last crumb). */
  href?: string;
}

export function Breadcrumbs({ trail }: { trail: Crumb[] }) {
  const parent = trail.at(-2);
  return (
    <div className="page-nav">
      {parent?.href && (
        <a className="back-link" href={parent.href}>
          <span aria-hidden="true">← </span>Back to {parent.label}
        </a>
      )}
      <nav aria-label="Breadcrumb">
        <ol className="breadcrumbs">
          {trail.map((crumb, index) =>
            crumb.href && index < trail.length - 1 ? (
              <li key={crumb.label}>
                <a href={crumb.href}>{crumb.label}</a>
              </li>
            ) : (
              <li key={crumb.label} aria-current="page">
                {crumb.label}
              </li>
            ),
          )}
        </ol>
      </nav>
    </div>
  );
}
