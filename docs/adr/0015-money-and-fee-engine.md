# ADR 0015: Money types and the fee engine in SQL

- Status: Proposed
- Context: The prototype uses JS floats, rounds to 2 decimals for every asset (a 0.5% fee on 0.5 BTC rounds to 0.00) and hardcodes 0.005 in browser screens.
- Decision: numeric everywhere. One SQL function computes fees with per-asset decimals and rounding half away from zero. Rate resolution: client schedule, then global, then default 0.5%. The SPA only previews and is tested against SQL vectors. Fee changes keep four-eyes and floors.
- Consequences: Single source of truth; desk quotes and marketplace trades use the same function.
