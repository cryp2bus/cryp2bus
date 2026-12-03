# ADR 0011: Marketplace as a manual-settlement workflow behind a feature flag

- Status: Proposed (needs owner approval; escrow model TBC by counsel)
- Context: The prototype's marketplace has offers, trades and an "escrow" that is only a status. A real escrow means someone controls the crypto leg.
- Decision: Build the marketplace as a workflow. Fiat moves bank to bank between the parties. The crypto leg is executed by staff with maker-checker (ADR 0005), from operator-controlled wallets, with every step recorded. Feature flag `marketplace_enabled`: on in TEST, off in PROD until counsel confirms the model.
- Consequences: No custody code or smart contracts; throughput depends on staff; compliance review can pause any trade. If counsel rejects platform control of the crypto leg, the flag stays off and the desk remains the product. Alternative (client-to-client direct transfers with the platform only matching) is the fallback.
