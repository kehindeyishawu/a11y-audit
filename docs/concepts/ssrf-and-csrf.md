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

- **SSRF is the central risk.** Fetching user-supplied URLs is the whole purpose of a scanner, so the scanner has to be built defensively:
  - resolve each address and refuse private, loopback, link-local and metadata ranges;
  - repeat the check on every redirect and on the browser's own requests;
  - hard time and size limits;
  - IMDSv2 and a server role with almost no permissions, so even a leak exposes little.
- **CSRF matters for the admin side.** Admin actions (submitting scans before M3.5, choosing which sites to showcase) use a login cookie. Defences: `SameSite=Lax` or `Strict` session cookies, `Origin` checks on every state-changing request, and no data changes on `GET`.
