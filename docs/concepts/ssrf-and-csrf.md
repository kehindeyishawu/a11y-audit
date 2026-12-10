# SSRF and CSRF

Both are "request forgery" attacks: an attacker gets someone else to send a request the attacker couldn't send directly. The difference is **who is tricked**.

| | SSRF (Server-Side Request Forgery) | CSRF (Cross-Site Request Forgery) |
|---|---|---|
| Who is tricked | **Your server** | **A user's browser** |
| How | The attacker gives your server an address to fetch (a URL to scan, an image to download, a webhook to call), and the server fetches it | The attacker's page makes the victim's browser send a request to a site where the victim is logged in; the browser attaches the victim's cookies automatically |
| What the attacker gains | Access to things only the server can reach: internal services, `localhost`, private networks, the cloud metadata service (`169.254.169.254`) and the credentials it hands out | An action performed as the victim: changing their email, deleting data, making a purchase |
| Typical defences | Validate the destination **after** resolving its DNS name and block private, loopback and link-local addresses; re-check after every redirect; restrict outgoing network traffic; IMDSv2 on AWS; minimal permissions on the server's role | `SameSite` cookies; anti-CSRF tokens; checking the `Origin` header; never changing data on `GET` requests |

Both are cases of the **confused deputy** problem: a trusted party (the server, or the logged-in browser) is tricked into using its own authority on an attacker's behalf.

## Examples

**SSRF:** a "preview this link" feature fetches `http://169.254.169.254/latest/meta-data/iam/security-credentials/…`. The page it gets back contains temporary cloud credentials, which are then shown to the attacker.

**CSRF:** you're logged in to your bank. You visit a malicious page containing a hidden form that posts to `bank.example/transfer`. Your browser sends your bank cookie with it, so the bank sees a genuine request from you.

## Questions to ask

- **SSRF:** does my server ever fetch an address that a user supplied, directly or indirectly (redirects, image URLs, webhooks)? What could it reach that the user can't?
- **CSRF:** does my site rely on cookies for login, and can any state-changing request be triggered from another site?

## How this project uses it

- **SSRF is the central risk.** Fetching user-supplied URLs is the whole purpose of a scanner, so it is defended in layers:
  - **URL guard:** before a scan, resolve the host and refuse private, loopback, link-local (metadata), reserved and other non-public ranges, plus non-standard ports and local host names.
  - **Egress proxy:** during the scan, every connection the browser makes (redirects included) passes through a proxy that repeats the check and connects only to the exact IP it checked. Checking inside the browser alone missed redirects; see the 2026-12-10 entry in [../journal.md](../journal.md). Connecting to the checked IP also defeats DNS rebinding.
  - **On the server (M3):** IMDSv2, a role with almost no permissions, and network-level egress rules, so a mistake in one layer is caught by another.
- **CSRF barely applies here, by design.** There are no logins or accounts, so there is no session cookie for another site to abuse: owner tasks are commands, not web pages. The one form (submit a URL) needs no login, and the real defences against misuse of it are rate limits and caps. If a login is ever added, it needs `SameSite` session cookies, `Origin` checks on every state-changing request, and no data changes on `GET`.
