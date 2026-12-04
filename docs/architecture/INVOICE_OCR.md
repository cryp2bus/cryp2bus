# Invoice OCR adapter

Status: built on TEST (4 Dec 2026), feature flag `invoice_ocr` (default **off** in migrations, **on** in TEST).
Provider choice: mock by default. A paid provider is **not** signed up.

## What it does
1. In the client request form ("Pay a supplier invoice") the client attaches the invoice (PDF, PNG or JPG, up to 10 MB) as before.
2. While the flag `invoice_ocr` is on, a button **Read invoice automatically** appears under the attachment.
3. The edge function `c2b-invoice-ocr` (JWT on) checks the flag and that the file is in the client's own company folder
   (`c2b_invoice_ocr_start`), downloads the file with the client's rights (Storage RLS), runs the provider adapter and stores
   the normalised suggestion in `public.c2b_invoice_extractions` (`c2b_invoice_ocr_finish`).
4. The form shows the suggestion (amount, currency, supplier, IBAN / wallet, invoice number and date). If the IBAN or wallet
   matches an approved beneficiary, that beneficiary is pre-selected. The client presses **Use these values**, checks them
   and sends the request as usual. Nothing is submitted automatically.

## Adapters (`supabase/functions/_shared/invoice_ocr.ts`)
| Provider | How | Cost |
| --- | --- | --- |
| `mock` (default) | Reads the text layer of digital PDFs inside the edge function (FlateDecode streams inflated with the platform `DecompressionStream`) and applies invoice heuristics: labelled totals, "Invoice No", dates, IBAN (checksum-validated), BIC, crypto addresses. Scanned PDFs and photos return an empty suggestion with a note to fill in manually. | free |
| `azure` | Azure AI Document Intelligence, prebuilt **invoice** model (`prebuilt-invoice`, API 2024-11-30). Reads scans and photos too. Selected when the function secret `C2B_OCR_PROVIDER=azure` and `AZURE_DOCINTEL_ENDPOINT` + `AZURE_DOCINTEL_KEY` are set. | pay per page |

To switch provider no code change is needed: set the three function secrets on the project. If `C2B_OCR_PROVIDER=azure` but a key
is missing, the mock is used.

## Pricing (list prices read 4 Dec 2026; re-check before signing up)
| Service | Price | Free allowance | Notes |
| --- | --- | --- | --- |
| **Azure AI Document Intelligence, prebuilt invoice** (chosen) | $10 per 1,000 pages = **$0.01 / page** (S0, pay as you go) | 500 pages / month on the free F0 tier | True pay-per-page, no subscription. Data can stay in an EU region (e.g. West Europe / Sweden Central); data residency to be confirmed by counsel. |
| AWS Textract AnalyzeExpense | $10 per 1,000 pages = $0.01 / page | 100 pages / month for 3 months | Similar price, AWS account needed. |
| Mindee invoice | Starter €44 / month (annual billing) incl. 6,000 credits / year, 1 credit = 1 page (≈ €0.007 / page inside the plan); overage €0.044 / credit | 14-day trial | Subscription, not pure pay-per-document. |
| Google Document AI Invoice Parser | $0.10 per document (up to 10 pages) | none for this processor | More expensive for short invoices. |
| Veryfi | $0.16 per invoice, $500 / month minimum | 100 documents / month | Too expensive for our volume. |

At a few hundred invoices a month Azure stays within or near the free tier; 1,000 one-page invoices ≈ $10.
Whether sending invoice data to a cloud OCR vendor is acceptable (processor agreement, data location) is **to be confirmed by counsel**.

## Switches
- Flag `invoice_ocr` (two-admin change in the back office, Marketplace queue → Feature flags).
- Provider: function secrets `C2B_OCR_PROVIDER`, `AZURE_DOCINTEL_ENDPOINT`, `AZURE_DOCINTEL_KEY`.
