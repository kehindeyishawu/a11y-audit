# Terraform, and how it differs from Docker Compose

## Terraform

**Core idea:** infrastructure as code (IaC). Instead of clicking through a cloud console, you describe what should exist in text files ("one server of this size, this firewall, this role"). Terraform compares the description with what actually exists and makes the changes needed to match. Infrastructure becomes reviewable, repeatable and version-controlled.

| Term | Meaning |
|---|---|
| Declarative | You describe the end state, not the steps |
| Provider | A plugin that talks to a platform's API (AWS, Cloudflare, Neon, GitHub…) |
| Resource | One managed thing, e.g. `aws_instance` |
| State | Terraform's record of what it created and the IDs assigned. Can contain secrets, so it's never committed |
| Plan / apply / destroy | Preview the changes / carry them out / delete everything Terraform created |
| Variables / outputs | Inputs (region, size) / results (an address) |
| Module | A reusable bundle of resources |
| Drift | Reality changed by hand, so it no longer matches the code; `plan` shows it |

```hcl
resource "aws_instance" "app" {
  ami           = var.ubuntu_ami
  instance_type = "t4g.micro"

  metadata_options {
    http_tokens = "required"   # IMDSv2 only
  }
}
```

**Workflow:** write `.tf` files, run `terraform plan` and review it, then `terraform apply`. To change something, edit the file and plan again (only the difference is shown). To finish, `terraform destroy` removes everything, so nothing is left running.

**Alternatives:** CloudFormation (AWS only), AWS CDK and Pulumi (infrastructure in TypeScript or Python), OpenTofu (an open-source fork created after Terraform's 2023 licence change, almost identical to use).

## Docker Compose versus Terraform

They work at **different layers**, and a typical project uses both.

| | Dockerfile | Docker Compose | Terraform |
|---|---|---|---|
| Describes | How to build **one image** | Which **containers** run together on **one machine**: images, environment, ports, container networks, volumes | The **infrastructure** itself: servers, firewalls, IAM roles, CDNs, DNS, alarms, managed databases |
| Talks to | The Docker build engine | The Docker engine on a machine that **already exists** | Cloud providers' APIs, which create and delete real resources |
| Scope | One image | One host | Any number of resources across any number of platforms |
| Remembers what it made | No | Only the running containers | Yes, in its state file |
| Typical commands | `docker build` | `docker compose up` / `down` | `terraform plan` / `apply` / `destroy` |

**Analogy:** Terraform builds the building (the land, walls, locks, power, address). Docker Compose arranges what runs inside one flat of that building. A Dockerfile is the recipe for one piece of furniture.

- Compose cannot create an EC2 instance, a security group or an IAM role. It needs a machine with Docker already running.
- Terraform *can* manage Docker containers (there is a Docker provider), but it's rarely used that way. Containers change with every deploy, and that's the job of Compose, a pipeline or an orchestrator.
- Orchestrators (Kubernetes, Amazon ECS) run containers across **many** machines, with restarts and scaling. Compose is the single-machine version.

## How this project uses them

```
Terraform (M7)   → creates: EC2 instance, security group, IAM roles, CloudFront, CloudWatch alarms
Server set-up    → installs Docker on the instance
GitHub Actions   → builds images, pushes them to a registry, then on the server runs:
Docker Compose   → web + worker containers, their settings and ports
Neon             → the database (outside AWS, managed by Neon)
```

- Docker Compose is used from M2 (locally) and on the server from M3.
- The AWS resources are first created by hand (M1, M3) to learn what each one is, then described in Terraform at M7, so the whole setup can be recreated, or fully removed with `destroy`, in minutes. That matters because the AWS Free plan ends after 6 months (see [aws-free-plan.md](aws-free-plan.md)).
