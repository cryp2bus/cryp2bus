# ADR 0018: Identity by user id, roles split between clients and staff

- Status: Proposed (extends ADR 0010)
- Context: Prototype identifies parties by e-mail strings and has one admin role.
- Decision: Parties are companies (company_id); users belong through c2b_members (admin, trader, viewer). Staff roles ops, compliance, admin live in a separate table; staff cannot be client members. Maker = ops, checker = admin or compliance; KYB decisions = compliance; fee changes need two staff.
- Consequences: Migration of the prototype's e-mail-keyed data is not needed (no real users).
