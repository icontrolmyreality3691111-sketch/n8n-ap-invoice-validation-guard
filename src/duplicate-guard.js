'use strict';

/**
 * Pure, zero-dependency duplicate vendor-invoice guard.
 * Evaluates in memory only; never mutates caller inputs or ledgers.
 * Output audit flags are informational markers only and do not enforce
 * behavior on downstream systems or workflow nodes.
 */

function parseRequiredString(val) {
  if (typeof val !== 'string') return '';
  return val.trim();
}

function normKeyPart(val) {
  if (typeof val !== 'string') return '';
  return val.trim().replace(/\s+/g, ' ').toUpperCase();
}

function makeCanonicalKey(vendor, invoiceNumber) {
  const v = normKeyPart(vendor);
  const n = normKeyPart(invoiceNumber);
  if (!v || !n) return null;
  return JSON.stringify([v, n]);
}

function parseLedgerEntry(entry) {
  if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
    return makeCanonicalKey(entry.vendor, entry.invoice_number);
  }
  if (typeof entry === 'string') {
    const trimmed = entry.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed) && parsed.length === 2) {
          return makeCanonicalKey(parsed[0], parsed[1]);
        }
      } catch {
        // Fall through to legacy pipe-delimited parsing.
      }
    }
    const sepIdx = entry.indexOf('|');
    if (sepIdx > 0) {
      return makeCanonicalKey(entry.slice(0, sepIdx), entry.slice(sepIdx + 1));
    }
  }
  return null;
}

function loadPriorLedger(entries) {
  const seen = new Set();
  if (!entries) return seen;
  if (!Array.isArray(entries) && !(entries instanceof Set)) return seen;

  for (const entry of entries) {
    const key = parseLedgerEntry(entry);
    if (key !== null) {
      seen.add(key);
    }
  }
  return seen;
}

function checkBatchDuplicates(invoices, options = {}) {
  if (!Array.isArray(invoices) || invoices.length === 0) return [];

  const opts = options && typeof options === 'object' ? options : {};
  const seen = loadPriorLedger(opts.priorSeenLedger);

  for (const raw of invoices) {
    const inv = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    if (Array.isArray(inv.prior_seen_ledger) || inv.prior_seen_ledger instanceof Set) {
      for (const key of loadPriorLedger(inv.prior_seen_ledger)) {
        seen.add(key);
      }
    }
  }

  return invoices.map((raw) => {
    const inv = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const id = parseRequiredString(inv.id);
    const vendor = parseRequiredString(inv.vendor);
    const invoiceNumber = parseRequiredString(inv.invoice_number);
    const reasonCodes = [];
    const reasons = [];

    if (!vendor) {
      reasonCodes.push('MISSING_VENDOR');
      reasons.push(
        'Missing or blank vendor name; fail-closed to human review and excluded from duplicate-key ledger.'
      );
    }
    if (!invoiceNumber) {
      reasonCodes.push('MISSING_INVOICE_NUMBER');
      reasons.push(
        'Missing or blank invoice_number; fail-closed to human review and excluded from duplicate-key ledger.'
      );
    }

    const canonicalKey = makeCanonicalKey(vendor, invoiceNumber);
    let isDuplicate = false;

    if (canonicalKey !== null) {
      if (seen.has(canonicalKey)) {
        isDuplicate = true;
        reasonCodes.push('DUPLICATE_VENDOR_INVOICE');
        reasons.push(
          `Duplicate bill blocked: canonical key ${canonicalKey} already exists in prior_seen_ledger or earlier in this batch.`
        );
      } else {
        seen.add(canonicalKey);
      }
    }

    let status = 'UNIQUE';
    if (isDuplicate) {
      status = 'BLOCKED_DUPLICATE';
    } else if (reasonCodes.length > 0) {
      status = 'NEEDS_REVIEW';
    }

    return {
      id,
      vendor,
      invoice_number: invoiceNumber,
      canonical_dedupe_key: canonicalKey,
      duplicate_blocked: isDuplicate,
      status,
      reason_codes: reasonCodes,
      reasons,
      draft_only: true,
      auto_pay: false,
      unapproved_posts: 0,
      emails_sent: 0,
      human_approval_required: true,
    };
  });
}

module.exports = {
  normKeyPart,
  makeCanonicalKey,
  loadPriorLedger,
  checkBatchDuplicates,
};
