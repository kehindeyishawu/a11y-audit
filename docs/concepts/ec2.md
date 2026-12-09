# Amazon EC2

**Core idea:** EC2 (Elastic Compute Cloud) rents virtual servers. You choose the size, operating system, disk and network rules, start one in minutes, pay while it runs, and delete it when finished. You get full control of a Linux machine, and with it the responsibility for updates, security and the software on it.

## Vocabulary

| Term | Meaning |
|---|---|
| Instance | One virtual server |
| Instance type | Its size. `t3.micro` / `t4g.micro`: 2 virtual CPUs, 1 GB RAM. `t4g` runs on ARM (Graviton) processors |
| Burstable (t-family) | Earns CPU credits while idle and spends them in bursts. Good for mostly-quiet workloads; sustained load drains the credits and slows the instance |
| AMI | Amazon Machine Image, the starting disk image (Ubuntu, Amazon Linux…) |
| EBS volume | The instance's disk (network storage). Survives reboots and stops; deleted on termination by default |
| Region / Availability Zone | A geographic area (`eu-central-1`, Frankfurt) / a separate data centre inside it |
| Security group | A firewall around the instance: which ports, from which addresses. Closed by default |
| Key pair / Session Manager | SSH with a key, or AWS Systems Manager Session Manager (no open SSH port needed) |
| Public IPv4 / Elastic IP | The internet address. Each public IPv4 address has a small hourly charge |
| Instance profile | How an IAM role is attached to an instance |
| IMDS | Instance metadata service at `169.254.169.254`; IMDSv2 requires a session token |

## Lifecycle

- **Running:** compute is billed.
- **Stopped:** no compute charge; disk and reserved IP addresses still cost a little; data is kept.
- **Terminated:** deleted for good, along with its disk by default.

## Questions to ask when launching a server

1. What size is really needed, and what happens under load?
2. Which ports must be open, and to whom?
3. How will I log in, and can I avoid opening SSH to the whole internet?
4. What IAM role does it have, and is it the minimum?
5. If it were deleted now, could I recreate it, and would any data be lost?

## How this project uses it

- **One small instance** (`t3.micro` or `t4g.micro`, about 1 GB RAM) running the web app and the worker in Docker. One scan at a time, plus swap space for memory headroom.
- **Why not serverless (Lambda):** a scan runs a full browser for up to 30 seconds, which is awkward and costly there. One server keeps the setup understandable: Linux, ports, firewall, IP addresses, roles and logs.
- **Security group:** web traffic accepted only from CloudFront's address list. Shell access method (SSH or Session Manager) decided at M3.
- **IMDSv2 required** and a minimal instance role (see [iam.md](iam.md)).
- **No data lives only on the server:** the database is on Neon and the code is in GitHub, so the instance can be replaced at any time.
