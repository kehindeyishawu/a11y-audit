import { VISITOR_RESULT_RETENTION_DAYS } from "@a11y-audit/db";
import type { Metadata } from "next";
import { Breadcrumbs } from "@/components/Breadcrumbs";

// The privacy notice. GDPR requires telling people what is collected, why, on
// what legal basis, for how long, and what their rights are, in plain words.
//
// KEEP THIS TRUE: every statement here describes what the code or the
// deployment actually does. If one changes (a new log, a new provider, a new
// retention period), change this page in the same commit. Where each fact
// comes from is noted next to it.

export const metadata: Metadata = { title: "Privacy" };

// The owner's public contact section on their portfolio site: no email
// address is published in this repository.
const CONTACT_URL = "https://kehinde.yishawu.workers.dev/#contact";
const LAST_UPDATED = "12 December 2026";

export default function PrivacyPage() {
  return (
    <>
      <Breadcrumbs trail={[{ label: "Home", href: "/" }, { label: "Privacy" }]} />
      <h1>Privacy</h1>
      <p className="lede">
        In short: no accounts, no cookies, no tracking. Your IP address is used only to stop the scanner being overused,
        and only a scrambled form of it is kept, for one day.
      </p>

      <section aria-labelledby="who">
        <h2 id="who">Who runs this site</h2>
        <p>
          This accessibility scanner is a portfolio project run by Kehinde Yishawu, who decides how the information
          below is used (the &quot;controller&quot; in data-protection terms). You can get in touch through the{" "}
          <a href={CONTACT_URL}>contact section of the developer&apos;s website</a>.
        </p>
      </section>

      <section aria-labelledby="scans">
        <h2 id="scans">The pages you scan</h2>
        <ul>
          {/* enqueueScan in packages/db/src/queue.ts: scans store no visitor data. */}
          <li>
            When you submit an address, the site stores that address and the scan&apos;s results. Nothing about you is
            stored with them: no name, no account, no IP address.
          </li>
          {/* /scans/[id] page: noindex; not listed anywhere (listShowcasedPages). */}
          <li>
            Your result is not listed anywhere on the site. Anyone who has its link can open it, so share the link only
            with people you want to see it. Search engines are asked not to index results.
          </li>
          {/* REUSE_RESULT_WITHIN_MS in apps/web/src/app/actions.ts */}
          <li>
            If someone else submits the same address within 10 minutes of your scan, they are shown the same result.
            They cannot tell who else scanned it.
          </li>
          {/* deleteExpiredData in packages/db/src/queue.ts, run daily by the worker. */}
          <li>
            Results are deleted automatically after {VISITOR_RESULT_RETENTION_DAYS} days. The result page shows the
            date.
          </li>
        </ul>
      </section>

      <section aria-labelledby="ip">
        <h2 id="ip">Your IP address</h2>
        <p>
          Every request to a website includes the IP address it came from. This site uses it for one purpose: limiting
          how many new scans one visitor can start (5 per hour), so the free scanner stays available to everyone.
        </p>
        {/* apps/web/src/lib/visitor.ts */}
        <ul>
          <li>
            The address itself is never stored. It is turned into a scrambled code with a secret key (a keyed hash), so
            the code cannot be turned back into the address. For IPv6 addresses, only the first half (the part that
            identifies a home or network) is used.
          </li>
          <li>
            The code is stored with the time of the submission, separately from all scans, so it cannot show which
            pages anyone scanned. It is deleted after one day.
          </li>
          <li>Logs record only that a submission was refused and why, never the address or the code.</li>
        </ul>
        <p>
          The legal basis is legitimate interest (Article 6(1)(f) of the GDPR): preventing abuse of a free public
          service, using as little information as possible, kept for as short a time as possible.
        </p>
      </section>

      <section aria-labelledby="cookies">
        <h2 id="cookies">Cookies and tracking</h2>
        <p>
          This site sets no cookies and stores nothing in your browser. It has no analytics, no advertising and no
          third-party scripts.
        </p>
      </section>

      <section aria-labelledby="hosting">
        <h2 id="hosting">Where the data is kept</h2>
        <ul>
          <li>The application runs on Amazon Web Services (AWS) in Stockholm, Sweden.</li>
          <li>The database is hosted by Neon in Frankfurt, Germany.</li>
          <li>
            Pages are delivered through Amazon CloudFront, a content delivery network that serves visitors from a
            location near them. Its access logs, which would include IP addresses, are turned off.
          </li>
        </ul>
        <p>These providers process the data only to run this site, under their own data-protection terms.</p>
      </section>

      <section aria-labelledby="rights">
        <h2 id="rights">Your rights</h2>
        <p>
          You can ask for information about your data, ask for it to be deleted, or object to its use. To have a scan
          deleted before the {VISITOR_RESULT_RETENTION_DAYS} days are up, send its link through the contact section
          above. Because only a scrambled code of your IP address is kept, and only for a day, it usually cannot be
          matched to you, but you can still ask. You also have the right to complain to the data-protection authority
          in your country.
        </p>
      </section>

      <p className="muted">Last updated {LAST_UPDATED}.</p>
    </>
  );
}
