# Decision log (ADR index)

Status values: Accepted (implemented), Proposed (waiting for owner approval), TBC (needs counsel). Full text in `adr/`.

| ADR | Title | Status |
| --- | --- | --- |
| 0001 | [Static SPA on GitHub Pages with Supabase as backend](../adr/0001-static-spa-on-github-pages-with-supabase.md) | Accepted (implemented) |
| 0002 | [Business rules in Postgres (RLS + security definer functions)](../adr/0002-business-rules-in-postgres.md) | Accepted (implemented) |
| 0003 | [Edge functions for public intake and integrations](../adr/0003-edge-functions-for-public-intake-and-integrations.md) | Accepted (implemented) |
| 0004 | [Notification outbox with cron retry](../adr/0004-notification-outbox-and-cron.md) | Accepted (implemented) |
| 0005 | [Manual fund movements with maker-checker](../adr/0005-manual-movements-with-maker-checker.md) | Accepted (implemented) |
| 0006 | [Third-party providers for KYC/KYB and KYT](../adr/0006-third-party-compliance-providers.md) | Accepted (principle); vendor choice proposed (Sumsub for KYC/KYB, Chainalysis or Elliptic for KYT) |
| 0007 | [EU data residency (Frankfurt)](../adr/0007-eu-data-residency.md) | Accepted (implemented) |
| 0008 | [Resend for transactional email](../adr/0008-resend-for-transactional-email.md) | Accepted (live since 2 Dec 2026) |
| 0009 | [Lead pipeline statuses](../adr/0009-lead-pipeline-statuses-and-conversion.md) | Proposed |
| 0010 | [Staff role separation (ops, compliance, admin)](../adr/0010-staff-role-separation.md) | Proposed; implemented on TEST (PR #12), existing admins keep all roles |
| 0011 | [Marketplace as a manual-settlement workflow behind a feature flag](../adr/0011-marketplace-as-manual-settlement-workflow.md) | Proposed (needs owner approval; escrow model TBC by counsel) |
| 0012 | [Stay on Supabase, do not move the product to Base44](../adr/0012-stay-on-supabase-not-base44.md) | Proposed |
| 0013 | [Settlement and escrow semantics](../adr/0013-settlement-and-escrow-semantics.md) | Proposed (TBC by counsel) |
| 0014 | [TEST and PROD environments](../adr/0014-test-and-prod-environments.md) | Accepted (owner approved 3 Dec 2026); TEST project and TEST site live |
| 0015 | [Money types and the fee engine in SQL](../adr/0015-money-and-fee-engine.md) | Proposed; implemented on TEST (PR #12) |
| 0016 | [State changes only through guarded database functions](../adr/0016-guarded-state-machines-and-locking.md) | Proposed; transition table and status guard implemented on TEST (PR #12) |
| 0017 | [Invoice data extraction through a managed provider](../adr/0017-invoice-ocr-provider.md) | Proposed (vendor choice by quote) |
| 0018 | [Identity by user id, roles split between clients and staff](../adr/0018-identity-and-roles.md) | Proposed (extends ADR 0010); staff roles implemented on TEST (PR #12) |
| 0019 | [Drop demo content and Google login](../adr/0019-drop-demo-content-and-google-login.md) | Proposed |

## Decisions that need the owner now
1. Approve ADR 0011–0019 as the working basis (everything marked Proposed). Nothing is implemented from them yet.
2. ~~Approve creating the TEST Supabase project and the separate TEST site repository~~ Approved and done on 3 Dec 2026.
3. Approve vendor shortlists: Sumsub for KYC/KYB; request quotes from Chainalysis and Elliptic; one OCR vendor.

## Questions for counsel (do not invent answers)
1. May the operator control the crypto leg of a client-to-client trade (escrow), and under which licence and white-label terms?
2. Who is the contracting entity for KYC/KYB and KYT providers?
3. Required sanctions/PEP/KYT checks, thresholds and retention periods.
4. Travel-rule and reporting duties for the transfers executed by staff.
5. Terms and disclosures for fees "from 0.5%", per-client schedules and refunds.
