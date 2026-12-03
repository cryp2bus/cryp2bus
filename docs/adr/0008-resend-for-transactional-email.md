# ADR 0008: Resend for transactional email

- Status: Accepted (live since 2 Dec 2026)
- Context: Need reliable, cheap sending from the brand domain and for Supabase Auth.
- Decision: Resend with verified domain cryp2bus.com; sender `b2b@cryp2bus.com`; also Auth SMTP. Inbound mail forwarding through ImprovMX.
- Consequences: Simple API; one key to rotate; behind an adapter inside `c2b-notify` so the provider can change.
