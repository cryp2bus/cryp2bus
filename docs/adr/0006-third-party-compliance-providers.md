# ADR 0006: Third-party providers for KYC/KYB and KYT

- Status: Accepted (principle); vendor choice proposed (Sumsub for KYC/KYB, Chainalysis or Elliptic for KYT)
- Context: Building identity verification or blockchain analytics is expensive and a regulatory liability.
- Decision: Buy. Integrate through adapters and signed webhooks; store verdict, status and references only. Human compliance decision remains mandatory for approval.
- Consequences: Per-use vendor cost; dependency on vendor uptime; smaller GDPR footprint; vendor acceptability to regulator **TBC by counsel**.
