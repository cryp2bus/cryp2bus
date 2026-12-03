# ADR 0013: Settlement and escrow semantics

- Status: Proposed (TBC by counsel)
- Context: Prototype fields escrow_reserve and buyer_net_settlement are numbers; nothing verifies funds.
- Decision: Define states by evidence. escrow_funded needs a staff-confirmed crypto receipt (tx reference). payment_confirmed needs the payee's confirmation or staff verification of bank evidence. release needs a prepared and a confirmed movement by two different staff. Keep prototype formulas: escrow_reserve = amount + seller fee; buyer_net_settlement = amount − buyer fee; fees in the traded asset.
- Consequences: Slower than automation; safe and reviewable. Automation of any step requires a new ADR and counsel approval.
