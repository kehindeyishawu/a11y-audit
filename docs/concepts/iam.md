# IAM (Identity and Access Management)

**Core idea:** IAM decides **who** can do **what** to **which** resources in an AWS account. Every request (a console click, a CLI command, a program calling an API) is checked against it. By default everything is denied, and you grant only what's needed: **least privilege**.

## Vocabulary

| Term | Meaning |
|---|---|
| Root user | The sign-up email. Can do everything, including closing the account; no policy can restrict it |
| IAM user | A named identity with its own password and/or access keys and only the permissions it is given |
| IAM group | Users sharing a set of permissions |
| IAM role | Permissions with no permanent password or keys. Something *assumes* it and receives temporary credentials that expire. Used by servers, pipelines and AWS services |
| Policy | A JSON document of allowed or denied actions on resources |
| ARN | Amazon Resource Name, the unique address of a resource |
| MFA | A second factor (an authenticator app code) on top of the password |
| Access keys | Long-lived key ID and secret for the CLI or programs. Risky if leaked; temporary credentials are preferred |

## A policy

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Action": ["logs:CreateLogStream", "logs:PutLogEvents"],
    "Resource": "arn:aws:logs:eu-central-1:123456789012:log-group:a11y-audit*"
  }]
}
```

Evaluation rule: an explicit **Deny** always wins, then an explicit **Allow**, and anything not mentioned is denied.

## Questions to ask about any permission

1. Who or what needs it, and can it be a role with temporary credentials instead of stored keys?
2. What is the smallest set of actions and resources that works?
3. Does every human login use MFA?
4. If these credentials leaked tomorrow, what could someone do?

## How this project uses it

- **Root user:** MFA on, never used day to day, no access keys.
- **One admin IAM user with MFA** for daily work. AWS recommends IAM Identity Center for people, but that requires AWS Organizations, and joining Organizations automatically moves a Free-plan account onto the paid plan. An IAM user with MFA keeps the account on the Free plan.
- **A role for the EC2 server** (attached through an instance profile), allowed only what the server needs, such as writing its logs. No keys are stored on the server.
- **A role for GitHub Actions (M4)**, assumed through OIDC: GitHub proves its identity with a short-lived token, so no AWS keys are stored in GitHub at all.
- The server role's minimal permissions plus IMDSv2 limit the damage if the scanner were ever tricked into reading the metadata service (see [ssrf-and-csrf.md](ssrf-and-csrf.md)).
