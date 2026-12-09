# Certificates, HTTPS and proxies

**Core idea:** HTTPS gives three guarantees: **privacy** (nobody in between can read the traffic), **integrity** (nobody can change it in transit) and **identity** (you are really talking to `example.com`). Encryption provides the first two. The **certificate** provides identity, which is what makes the encryption worth anything: perfectly encrypting a password for an impostor protects nothing.

## Vocabulary

| Term | Meaning |
|---|---|
| TLS | The protocol behind HTTPS ("SSL" is the old name, still used loosely) |
| Key pair | A private key (secret, stays on the server) and a public key (shared). What one locks, only the other unlocks |
| Certificate | A signed statement: "this public key belongs to `example.com`, valid from X to Y" |
| CA | Certificate Authority, an organisation browsers trust to sign certificates (Let's Encrypt, DigiCert, …) |
| Chain of trust | Browsers and operating systems ship with trusted root CAs. A root signs an intermediate, the intermediate signs the site's certificate, and the browser follows the chain back to a root |
| ACME | The automated protocol for requesting certificates and proving control of a domain (created by Let's Encrypt) |
| TLS termination | Where the encrypted connection is decrypted. Whoever does it holds the certificate and private key |

## What happens when a page is opened (simplified)

1. The browser connects to port 443 and asks for `example.com`.
2. The server sends its certificate.
3. The browser checks the name, the dates and the signature chain. If any check fails, it shows a full-page warning.
4. Using the public key, both sides agree on a fresh session key without ever sending it in the clear.
5. Everything after that is encrypted with the session key.

## How a CA checks you control a domain (ACME challenges)

- **HTTP-01:** serve a given token at `http://<domain>/.well-known/acme-challenge/…`. Needs port 80 open.
- **DNS-01:** create a given DNS TXT record. Works for servers that aren't public, and is the only way to get wildcard certificates.
- **TLS-ALPN-01:** a similar check done over port 443.

Certificates are issued for names, which is why a server normally needs a domain name, not just an IP address.

## Why certificates expire, and renewal

Certificates are deliberately short-lived (Let's Encrypt: about 90 days, and the industry is moving shorter). If a private key leaks, the certificate is only useful until it expires, and cancelling certificates early (revocation) works poorly in practice. Short lifetimes mean renewal must be automatic: an ACME client checks expiry dates and repeats the challenge in time. **Certbot** runs separately on a schedule; **Caddy** has it built in.

Hosting platforms (Vercel, Netlify, Cloudflare and others) do all of this for their customers, which is why it often feels automatic. A bare server has to do it itself.

## Proxies

- A **forward proxy** acts for clients (for example, a company network's outgoing proxy).
- A **reverse proxy** acts for servers: it's the public front door, and the application sits behind it. Nginx, Caddy, CloudFront and Cloudflare all work as reverse proxies. The front door usually terminates TLS and forwards the request inward.

```
A) Proxy on the server
Browser ──HTTPS──▶ Caddy (Let's Encrypt certificate) ──HTTP, inside the server──▶ app

B) CDN in front
Browser ──HTTPS──▶ CloudFront (AWS's certificate) ──▶ server ──▶ app
```

After termination, traffic may travel unencrypted only along a path that's private, such as within one machine. If it crosses the internet, that path needs protecting.

## Questions to ask about any setup

1. Who terminates TLS and holds the private key?
2. How is domain control proven, and how does renewal happen without a person?
3. What travels unencrypted after termination, and is that path private?
4. Which ports must be open, and to whom?

## How this project uses it

- **Leading option: CloudFront in front of the EC2 server.** Visitors connect to a free `*.cloudfront.net` address over HTTPS with AWS's certificate. There's no certificate on the server and nothing to renew.
- The hop from CloudFront to the server is plain HTTP. To keep that path closed to everyone else, the server's security group will accept web traffic only from CloudFront's published address list (an AWS managed prefix list), so nobody can bypass CloudFront and reach the server directly.
- The alternative considered was Caddy on the server, with a free dynamic-DNS subdomain and Let's Encrypt. It was set aside because it needs a third-party subdomain, ports 80 and 443 open to everyone, and extra memory on a small server. The final choice is confirmed at M3.
