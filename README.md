# n8n-ap-invoice-validation-guard

Zero-dependency, fail-closed duplicate vendor-invoice guard in pure CommonJS JavaScript — designed for n8n `Code` nodes and Node.js accounts-payable pre-draft checks.

*Commercial disclosure (FTC / GitHub AUP Section 10): This repository is free and runnable standalone with zero paid dependencies. At the end of this README, there are optional links to my published $29 Gumroad n8n Blueprint Pack (`v1.2`) (`https://apexstore77.gumroad.com/l/n8n-invoice-exception-pack`) and my fixed-scope 7-Day Invoice Exception-Handling Pilot (`https://invoice-exception-pilot.mobilebugle9.chatgpt.site/`). No affiliate links appear in this repository.*

*License: MIT (see [LICENSE](LICENSE)). Copyright (c) 2026 Robert Finch.*

## Why separator-safe canonical keys matter

Naive `"vendor|invoice_number"` string concatenation fails in two subtle ways in AP automation:
1. **Pipe-delimiter collisions:** `"A|B"` + `"C"` collides with `"A"` + `"B|C"` when joined with `"|"`.
2. **Blank-identifier ledger pollution:** Indexing missing or whitespace-only `vendor` / `invoice_number` values into a `seen` set causes later unrelated malformed bills to be flagged as duplicates instead of failing closed for human review.

This module normalizes each identifier part with `.trim().replace(/\s+/g, ' ').toUpperCase()`, returns `null` when either part is missing or non-string (failing closed to `NEEDS_REVIEW` without touching the `seen` set), and builds collision-safe keys with `JSON.stringify([v, n])`.

## Implemented & tested API (`src/duplicate-guard.js`)

All four exported functions are pure, in-memory CommonJS functions with zero external dependencies, zero I/O, and zero mutation of caller inputs or ledgers:

- `normKeyPart(val)` — returns `''` for non-strings; trims, collapses internal whitespace (`/\s+/g` → `' '`), and uppercases strings.
- `makeCanonicalKey(vendor, invoiceNumber)` — returns `null` if either normalized part is empty; otherwise returns `JSON.stringify([v, n])`.
- `loadPriorLedger(entries)` — returns a new `Set` built from `{ vendor, invoice_number }` objects or legacy `"VENDOR|INV"` strings (split on the first `'|'`), ignoring `null`, non-string/non-object, malformed, or blank entries.
- `checkBatchDuplicates(invoices, options = {})` — pure evaluator supporting both `options.priorSeenLedger` and per-invoice `inv.prior_seen_ledger`. Routes each record to:
  - `UNIQUE` (`duplicate_blocked: false`, `reason_codes: []`)
  - `BLOCKED_DUPLICATE` (`duplicate_blocked: true`, `reason_codes: ['DUPLICATE_VENDOR_INVOICE']`)
  - `NEEDS_REVIEW` (`duplicate_blocked: false`, `reason_codes` containing `'MISSING_VENDOR'` and/or `'MISSING_INVOICE_NUMBER'`; never added to `seen`)

Each returned object includes `id`, `vendor`, `invoice_number`, `canonical_dedupe_key`, `duplicate_blocked`, `status`, `reason_codes`, `reasons`, plus informational audit markers (`draft_only: true`, `auto_pay: false`, `unapproved_posts: 0`, `emails_sent: 0`, `human_approval_required: true`).

## Local quickstart

Requires Node.js `>=20.0.0` (verified locally on **Node.js `v26.13.1`** with zero npm dependencies).

Run the built-in test suite from the repository root:

```bash
node --test
```

Use the module directly in Node.js:

```javascript
const {
  normKeyPart,
  makeCanonicalKey,
  loadPriorLedger,
  checkBatchDuplicates,
} = require('./src/duplicate-guard');

const priorSeenLedger = loadPriorLedger([
  { vendor: 'Redwood Commercial Controls Inc.', invoice_number: 'INV-77319' },
  'BlueRidge Duct & Sheet Metal Co.|INV-55014',
]);

const results = checkBatchDuplicates(
  [
    { id: 'SYN-01', vendor: 'Summit HVAC Supply LLC', invoice_number: 'INV-20931' },
    { id: 'SYN-02', vendor: '  summit   hvac supply llc ', invoice_number: ' inv-20931 ' },
    { id: 'SYN-03', vendor: 'A|B', invoice_number: 'C' },
    { id: 'SYN-04', vendor: 'A', invoice_number: 'B|C' },
  ],
  { priorSeenLedger }
);

console.log(results.map(({ id, status, canonical_dedupe_key }) => ({ id, status, canonical_dedupe_key })));
```

## What the test suite verifies (`test/duplicate-guard.test.js`)

- `normKeyPart` & `makeCanonicalKey` whitespace/case normalization and `null` returns on blank or non-string inputs.
- Delimiter collision safety (`"A|B"` + `"C"` vs. `"A"` + `"B|C"` both stay `UNIQUE` with distinct keys).
- Case- and whitespace-insensitive intra-batch duplicate blocking (`BLOCKED_DUPLICATE` + `DUPLICATE_VENDOR_INVOICE`).
- `prior_seen_ledger` object and legacy `"VENDOR|INV"` string matching (both via `options.priorSeenLedger` and per-invoice `inv.prior_seen_ledger`) while ignoring malformed/blank entries.
- Fail-closed handling of missing, blank, or non-string `vendor` and `invoice_number` (`NEEDS_REVIEW` + `MISSING_VENDOR` / `MISSING_INVOICE_NUMBER`), confirming consecutive blank-vendor records do not false-flag as duplicates.
- Deep `Object.freeze` immutability verification ensuring zero input or ledger mutation and zero thrown `TypeError`.
- Static source purity verification confirming `src/duplicate-guard.js` contains zero external module imports or I/O primitives.
- Full `fixtures/sample-synthetic-invoices.json` execution (`11` synthetic RFC 2606 `.example` records: `4 UNIQUE`, `3 BLOCKED_DUPLICATE`, `4 NEEDS_REVIEW`) checking exact statuses, canonical keys, reason codes, and informational safety flags.

## Engineering note: `n8n 2.x` local child publication

When placing duplicate-guard logic inside an `Execute Workflow Trigger` subworkflow in `n8n 2.x`, publish the child workflow locally inside your staging n8n instance first and grant parent-workflow call permission. In `n8n 2.x`, invoking an unpublished local child fails until local instance publication is active (local publication is not a public marketplace listing).

## Honest scope & limitations

- **Pure duplicate-guard scope in this repo:** This free repository implements and tests vendor+invoice duplicate detection and missing-identifier fail-closed checks only. It does not perform invoice line-item arithmetic, tax validation, PO-variance checks, or OCR extraction.
- **Zero live QBO/Xero OAuth included:** Neither this repository nor the optional commercial pack ships live QuickBooks Online, Xero, email, or payment credentials/nodes. You attach your own human-approval gate and accounting draft adapter only after sandbox validation.
- **Output flags are informational only:** Fields such as `draft_only: true`, `auto_pay: false`, `unapproved_posts: 0`, `emails_sent: 0`, and `human_approval_required: true` are audit markers only and do not enforce behavior on downstream nodes you add.
- **Web-editor canvas not visually tested:** Runtime verification of the separate commercial `v1.2` n8n pack ran via isolated local CLI on official `n8n 2.50.20` / `Node 24.24.0` (`WF01: 9/1`, `WF02: 9/0/1`, `WF03: 7 DRAFT_READY / 2 NEEDS_REVIEW / 1 BLOCKED_DUPLICATE`, plus upstream parent→child verification after local child publication); always inspect and test against your installed n8n version before staging use.
- **Synthetic `.example` data only:** All bundled fixture records use synthetic RFC 2606 `.example` addresses. No production accounting writes, customer results, cost savings, or ROI guarantees are claimed.

## Optional importable n8n Blueprint Pack (`v1.2`) & fixed-scope pilot

- **$29 n8n Invoice-Exception Blueprint Pack (`v1.2` ZIP — 5 files):** Ready-to-import dual-trigger `.n8n.json` workflows (`01` math/tax validator, `02` duplicate guard, `03` 4-check PO-variance router), a 10-invoice synthetic acceptance batch with a 10-bill `answerKey` (`7` fields per bill = `70` total fields: `id`, `vendor`, `invoice_number`, `po_number`, `total`, `expected_status`, `expected_reason_codes`), and `README-BUYER-GUIDE.md`: https://apexstore77.gumroad.com/l/n8n-invoice-exception-pack
- **Fixed-Scope 7-Day Invoice Exception-Handling Pilot (`$250` Stage 1 / `+$250` Stage 2 / `$500` total - Apex AI Systems):** $250 fixed stage one / +$250 on separate written go-ahead / $500 total for one layout, up to 10 redacted one-page selectable-text invoices, no live accounting integration (turnaround contingent on written agreement, authorized redacted inputs, named reviewer, and funded milestone): https://invoice-exception-pilot.mobilebugle9.chatgpt.site/
