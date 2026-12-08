# ADR 0008 — Money representation and GST calculation

- **Status:** Accepted (GST logic subject to professional compliance review)
- **Date:** 2026-12-07

## Context

Elqyra issues invoices for Indian businesses first (GST), and later for other countries. Floating
point errors in money are unacceptable; JSON numbers lose precision in JavaScript for large values.
Users must not confuse invoiced revenue, collected cash and expenses.

## Decision

### Money
- Store money as **`NUMERIC(14,2)`** (`Decimal(14,2)` in Prisma); quantities `NUMERIC(12,3)`; rates
  and percentages `NUMERIC(5,2)`.
- Calculate with decimal arithmetic (Prisma `Decimal` / integer paise), never JS floats.
- **Serialize money as decimal strings** (`"118000.00"`) with an explicit `currency`; accept number or
  string input (`moneySchema`, max 2 decimals, non-negative).
- Currency per record (default from company profile `currency`, `INR`); no implicit FX conversion —
  multi-currency reporting groups by currency (FX conversion Planned).

### GST
- Tax mode per invoice (`TaxMode`), defaulted from seller (`company_profiles.state_code`) vs buyer
  place of supply (`clients.state_code` / `place_of_supply_state_code`), user-overridable:
  - `INTRA_STATE` → **CGST = SGST = rate / 2** each.
  - `INTER_STATE` → **IGST = rate**.
  - `EXPORT` / `NO_TAX` → **0** GST (export under LUT assumed; IGST-paid exports not modelled yet).
- Per line: `taxable = round(qty × unitPrice × (1 − discount%/100), 2)`; tax per component computed
  per line and rounded to 2 decimals (half-up); invoice totals are sums of line values:
  `subtotal`, `discountTotal`, `taxableAmount`, `cgstTotal`, `sgstTotal`, `igstTotal`,
  `taxTotal`, `total`, `balanceDue = total − amountPaid`.
- Each line stores `hsn_sac` and `tax_rate` (default 18%).
- **Invoice numbering** per tenant: `{invoice_prefix}/{fiscal year}/{seq:4}` (e.g. `INV/2026-27/0001`,
  fiscal year from `company_profiles.fiscal_year_start_month`), allocated on **issue** by atomically
  incrementing `company_profiles.invoice_next_number` (`UNIQUE(tenant_id, number)`), so drafts
  (`DRAFT-…`) don't consume numbers. Quotations use the same scheme with `quote_prefix` /
  `quote_next_number` (e.g. `QT/2026-27/0001`) and the same GST engine.
- Issued invoices are immutable (corrections via cancel or credit notes — Planned); seller/buyer
  details snapshotted at issue (`seller_snapshot`, `buyer_snapshot`).
- Payments update `amount_paid`/`balance_due`/status (`PARTIALLY_PAID`/`PAID`) in the same transaction.

### Reporting honesty
- Dashboards and reports always separate **invoiced revenue** (issued invoices), **collected
  payments** (succeeded payments) and **expenses**, each with its period.
- Derived figures (e.g. "estimated profit") are labelled **estimates, not audited accounting
  figures**.
- The UI states that GST output must be reviewed by a qualified professional; e-invoicing (IRN),
  TDS, reverse charge, cess, rounding-off line and composition schemes are **not** implemented.

## Consequences

- ✅ Exact arithmetic; no JS precision loss; clear, auditable totals.
- ⚠️ Clients must treat money as strings (web uses a decimal-safe formatter).
- ⚠️ Line-level rounding may differ by a paisa from invoice-level rounding used by some tools —
  documented; confirm during compliance review.
- ⚠️ Non-Indian tax regimes need a pluggable `TaxEngine` (Planned) — `NO_TAX` is used meanwhile.

## Alternatives considered

| Alternative | Why not |
|---|---|
| Floats / JSON numbers | Precision errors. |
| Integer minor units (paise) in DB | Viable; NUMERIC chosen for readability in SQL/reporting and multi-currency with 2 decimals. Minor units remain an option internally. |
| Third-party invoicing/tax API | Cost, dependency, offline numbering; may integrate for e-invoicing later. |
