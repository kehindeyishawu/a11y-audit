# The AWS Free plan and its limits

Checked 2026-12-09 against AWS's documentation (links below). Re-check in the console: the account's own billing page is the source of truth.

## How it works (since July 2025)

- New accounts choose a **Free plan** or a **Paid plan**.
- The Free plan gives **$100 in credits at sign-up**, plus up to **$100 more** for completing activities.
- It lasts **6 months or until the credits are used, whichever comes first.**
- While on the Free plan, the account **is not charged**. A card may be requested for identity verification (possibly a temporary small hold).
- Some expensive services are blocked on the Free plan.
- Some actions **automatically upgrade** the account to the Paid plan. Joining AWS Organizations is one of them, which rules out IAM Identity Center.

## When it ends

- The account **closes automatically**, and its resources stop and become inaccessible.
- AWS keeps the content for **90 days**. Upgrading to the Paid plan in that window restores access; after that, everything is deleted.
- Upgrading means normal pay-as-you-go billing. Remaining credits still apply.

## How this project is prepared for it

- **Code** is in GitHub and **data** is in Neon, so neither depends on the AWS account.
- **Budget alerts** are set even on the Free plan, because running out of credits early would also close the account early.
- **The case study** has screenshots, an architecture diagram and a demo video, so it stands without a live link.
- **Terraform (M7)** can recreate the whole AWS setup in minutes, or remove it completely.
- When the plan ends, the choice is: let the account close and keep the case study, or decide then whether to pay to keep the server live.

Rough running cost at normal prices, paid from the credits: one small instance, its disk and a public IPv4 address come to roughly $10–15 a month. Confirm in the console during M1.

## Sources

- [Choosing a plan – AWS Billing](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/free-tier-plans.html)
- [Explore AWS services with AWS Free Tier](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/free-tier.html)
- [Upgrade your account – AWS Account Management](https://docs.aws.amazon.com/accounts/latest/reference/upgrade-account.html)
- [AWS Free Tier FAQs](https://aws.amazon.com/free/free-tier-faqs/)
