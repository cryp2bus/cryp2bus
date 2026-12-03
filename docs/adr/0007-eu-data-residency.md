# ADR 0007: EU data residency (Frankfurt)

- Status: Accepted (implemented)
- Context: EU corporate clients; GDPR; regulator expectations.
- Decision: A dedicated Supabase project in `eu-central-1` for Cryp2bus (separate from other products).
- Consequences: Data and backups in the EU; sub-processors must be reviewed for region (email, monitoring, vendors).
