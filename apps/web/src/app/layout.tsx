import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Accessibility audit", template: "%s | Accessibility audit" },
  description: "Scan web pages for accessibility problems with axe-core and track their score over time.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <a className="skip-link" href="#main">
          Skip to main content
        </a>
        <header className="site-header">
          <a href="/">Accessibility audit</a>
        </header>
        <main id="main" tabIndex={-1}>
          {children}
        </main>
        <footer className="site-footer">
          <p>
            Automated checks (axe-core) find only part of the accessibility problems on a page. A high score is a good
            sign, not proof that a page is accessible.
          </p>
          <p>
            <a href="/privacy">Privacy</a>
          </p>
        </footer>
      </body>
    </html>
  );
}
