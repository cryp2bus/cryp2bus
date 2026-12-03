# ADR 0019: Drop demo content and Google login

- Status: Proposed
- Context: Prototype carries testimonials, demo statistics, a random order book and a localStorage wallet list. Google login conflicts with corporate MFA-first policy.
- Decision: Do not port these. No unverifiable social proof or fake activity on a regulated product. SSO may be reconsidered later.
- Consequences: Fewer screens to build; the landing stays honest.
