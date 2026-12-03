# ADR 0017: Invoice data extraction through a managed provider

- Status: Proposed (vendor choice by quote)
- Context: The prototype uses a Base44 integration that is not available outside Base44.
- Decision: Adapter `extract(file)` with a managed invoice-extraction API with EU processing. Candidates: Mindee, Azure Document Intelligence (prebuilt invoice), AWS Textract AnalyzeExpense (eu-central-1). Pick the cheapest per page that signs a DPA. Output is only a suggestion; client confirms fields; beneficiary bank details still go through account review and KYT.
- Consequences: Per-page cost; no model hosting; adapter keeps the vendor replaceable.
