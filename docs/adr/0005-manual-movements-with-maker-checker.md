# ADR 0005: Manual fund movements with maker-checker

- Status: Accepted (implemented)
- Context: The operator is a regulated VASP; the platform must not move funds automatically. Counsel has not approved automated flows.
- Decision: Client creates a request (pending); staff quote; client accepts; maker prepares execution; a different staff member confirms with a transaction reference; all steps audited. Staff cannot act on their own company. Fees cannot go below the configured minimum; fee changes need two staff.
- Consequences: Low technical risk and no custody code; throughput depends on staff; manual error risk mitigated by checker and later by KYT checks. No ledger or balances today. Any move toward automation or client balances: to be confirmed by counsel.
