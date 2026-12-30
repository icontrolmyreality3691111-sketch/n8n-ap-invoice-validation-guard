'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  normKeyPart,
  makeCanonicalKey,
  loadPriorLedger,
  checkBatchDuplicates,
} = require('../src/duplicate-guard');

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) {
      deepFreeze(value[key]);
    }
  }
  return value;
}

test('normKeyPart and makeCanonicalKey normalize whitespace/case and return null on blank or non-string inputs', () => {
  assert.equal(normKeyPart('  acme   supply\tllc  '), 'ACME SUPPLY LLC');
  assert.equal(normKeyPart(''), '');
  assert.equal(normKeyPart('   \n\t  '), '');
  assert.equal(normKeyPart(null), '');
  assert.equal(normKeyPart(undefined), '');
  assert.equal(normKeyPart(12345), '');
  assert.equal(normKeyPart(true), '');
  assert.equal(normKeyPart({}), '');
  assert.equal(normKeyPart(['ACME']), '');

  assert.equal(
    makeCanonicalKey('  Summit  HVAC ', ' inv-20931 '),
    '["SUMMIT HVAC","INV-20931"]'
  );
  assert.equal(makeCanonicalKey('', 'INV-1'), null);
  assert.equal(makeCanonicalKey('   ', 'INV-1'), null);
  assert.equal(makeCanonicalKey('ACME', ''), null);
  assert.equal(makeCanonicalKey('ACME', '   '), null);
  assert.equal(makeCanonicalKey(null, 'INV-1'), null);
  assert.equal(makeCanonicalKey('ACME', 1001), null);
});

test('delimiter collision pair ("A|B"+"C" vs "A"+"B|C") stays UNIQUE with distinct canonical keys', () => {
  const results = checkBatchDuplicates([
    { id: 'DELIM-1', vendor: 'A|B', invoice_number: 'C' },
    { id: 'DELIM-2', vendor: 'A', invoice_number: 'B|C' },
  ]);

  assert.equal(results.length, 2);
  assert.equal(results[0].status, 'UNIQUE');
  assert.equal(results[1].status, 'UNIQUE');
  assert.equal(results[0].duplicate_blocked, false);
  assert.equal(results[1].duplicate_blocked, false);
  assert.equal(results[0].canonical_dedupe_key, '["A|B","C"]');
  assert.equal(results[1].canonical_dedupe_key, '["A","B|C"]');
  assert.notEqual(results[0].canonical_dedupe_key, results[1].canonical_dedupe_key);
});

test('intra-batch duplicate with mixed case and extra whitespace is BLOCKED_DUPLICATE', () => {
  const results = checkBatchDuplicates([
    { id: 'B-1', vendor: 'Summit HVAC Supply LLC', invoice_number: 'INV-20931' },
    { id: 'B-2', vendor: '  summit   hvac supply llc ', invoice_number: ' inv-20931 ' },
  ]);

  assert.equal(results[0].status, 'UNIQUE');
  assert.deepEqual(results[0].reason_codes, []);

  assert.equal(results[1].status, 'BLOCKED_DUPLICATE');
  assert.equal(results[1].duplicate_blocked, true);
  assert.deepEqual(results[1].reason_codes, ['DUPLICATE_VENDOR_INVOICE']);
  assert.equal(results[1].canonical_dedupe_key, results[0].canonical_dedupe_key);
});

test('loadPriorLedger and checkBatchDuplicates support object and legacy VENDOR|INV entries while ignoring malformed entries', () => {
  const rawPrior = [
    { vendor: 'Redwood Commercial Controls Inc.', invoice_number: 'INV-77319' },
    'BlueRidge Duct & Sheet Metal Co.|INV-55014',
    null,
    undefined,
    '',
    '   ',
    '|MISSING-VENDOR',
    'MISSING-INV|',
    'NO-DELIMITER-AT-ALL',
    { vendor: '   ', invoice_number: 'INV-999' },
    { vendor: 'ACME', invoice_number: 999 },
    123,
    false,
  ];

  const ledger = loadPriorLedger(rawPrior);
  assert.equal(ledger.size, 2);
  assert.ok(ledger.has('["REDWOOD COMMERCIAL CONTROLS INC.","INV-77319"]'));
  assert.ok(ledger.has('["BLUERIDGE DUCT & SHEET METAL CO.","INV-55014"]'));

  const viaOptions = checkBatchDuplicates(
    [
      { id: 'OPT-1', vendor: 'redwood commercial controls inc.', invoice_number: ' inv-77319 ' },
      { id: 'OPT-2', vendor: 'BlueRidge Duct & Sheet Metal Co.', invoice_number: 'INV-55014' },
      { id: 'OPT-3', vendor: 'Fresh Vendor LLC', invoice_number: 'INV-0001' },
    ],
    { priorSeenLedger: ledger }
  );

  assert.equal(viaOptions[0].status, 'BLOCKED_DUPLICATE');
  assert.deepEqual(viaOptions[0].reason_codes, ['DUPLICATE_VENDOR_INVOICE']);
  assert.equal(viaOptions[1].status, 'BLOCKED_DUPLICATE');
  assert.deepEqual(viaOptions[1].reason_codes, ['DUPLICATE_VENDOR_INVOICE']);
  assert.equal(viaOptions[2].status, 'UNIQUE');
  assert.equal(ledger.size, 2, 'caller Set must not be mutated');

  const viaPerInvoice = checkBatchDuplicates([
    {
      id: 'INV-LEDGER-1',
      vendor: 'Keystone Parts Ltd.',
      invoice_number: 'INV-61982',
      prior_seen_ledger: ['Keystone Parts Ltd.|INV-61982', null, '|BAD'],
    },
    {
      id: 'INV-LEDGER-2',
      vendor: 'Pacific Valves Corp.',
      invoice_number: 'INV-90211',
      prior_seen_ledger: [{ vendor: 'Pacific Valves Corp.', invoice_number: 'INV-90211' }],
    },
  ]);

  assert.equal(viaPerInvoice[0].status, 'BLOCKED_DUPLICATE');
  assert.deepEqual(viaPerInvoice[0].reason_codes, ['DUPLICATE_VENDOR_INVOICE']);
  assert.equal(viaPerInvoice[1].status, 'BLOCKED_DUPLICATE');
  assert.deepEqual(viaPerInvoice[1].reason_codes, ['DUPLICATE_VENDOR_INVOICE']);
});

test('missing, blank, or non-string vendor/invoice_number fail closed to NEEDS_REVIEW without polluting seen', () => {
  const results = checkBatchDuplicates([
    { id: 'M-1', vendor: '   ', invoice_number: 'INV-90001' },
    { id: 'M-2', vendor: null, invoice_number: 'INV-90001' },
    { id: 'M-3', vendor: 'Northstar Parts Co.', invoice_number: 51409 },
    { id: 'M-4', vendor: '', invoice_number: null },
  ]);

  assert.equal(results[0].status, 'NEEDS_REVIEW');
  assert.equal(results[0].duplicate_blocked, false);
  assert.equal(results[0].canonical_dedupe_key, null);
  assert.deepEqual(results[0].reason_codes, ['MISSING_VENDOR']);

  assert.equal(results[1].status, 'NEEDS_REVIEW');
  assert.equal(results[1].duplicate_blocked, false);
  assert.equal(results[1].canonical_dedupe_key, null);
  assert.deepEqual(results[1].reason_codes, ['MISSING_VENDOR']);

  assert.equal(results[2].status, 'NEEDS_REVIEW');
  assert.equal(results[2].duplicate_blocked, false);
  assert.equal(results[2].canonical_dedupe_key, null);
  assert.deepEqual(results[2].reason_codes, ['MISSING_INVOICE_NUMBER']);

  assert.equal(results[3].status, 'NEEDS_REVIEW');
  assert.equal(results[3].duplicate_blocked, false);
  assert.equal(results[3].canonical_dedupe_key, null);
  assert.deepEqual(results[3].reason_codes, ['MISSING_VENDOR', 'MISSING_INVOICE_NUMBER']);
});

test('deep Object.freeze immutability check: inputs and prior ledger remain unchanged with zero TypeError', () => {
  const priorArray = deepFreeze([
    { vendor: 'Frozen Supply LLC', invoice_number: 'INV-100' },
    'Frozen Legacy Inc.|INV-200',
  ]);
  const frozenOptions = deepFreeze({ priorSeenLedger: priorArray });
  const frozenInvoices = deepFreeze([
    {
      id: 'FRZ-1',
      vendor: 'Frozen Supply LLC',
      invoice_number: 'INV-100',
      prior_seen_ledger: [{ vendor: 'Local Ledger LLC', invoice_number: 'INV-300' }],
    },
    {
      id: 'FRZ-2',
      vendor: 'New Clean Vendor LLC',
      invoice_number: 'INV-400',
    },
  ]);

  const priorSnapshot = JSON.stringify(priorArray);
  const invoicesSnapshot = JSON.stringify(frozenInvoices);

  let results;
  assert.doesNotThrow(() => {
    results = checkBatchDuplicates(frozenInvoices, frozenOptions);
  });

  assert.equal(results[0].status, 'BLOCKED_DUPLICATE');
  assert.equal(results[1].status, 'UNIQUE');
  assert.equal(JSON.stringify(priorArray), priorSnapshot);
  assert.equal(JSON.stringify(frozenInvoices), invoicesSnapshot);
});

test('static source purity check: src/duplicate-guard.js contains zero external I/O or module imports', () => {
  const srcPath = path.join(__dirname, '..', 'src', 'duplicate-guard.js');
  const source = fs.readFileSync(srcPath, 'utf8');

  const forbiddenPatterns = [
    { label: 'require(', regex: /\brequire\s*\(/ },
    { label: 'import ', regex: /\bimport\s+/ },
    { label: 'http', regex: /\bhttp\b/i },
    { label: 'https', regex: /\bhttps\b/i },
    { label: 'fetch', regex: /\bfetch\b/ },
    { label: 'fs', regex: /\bfs\b/ },
    { label: 'net', regex: /\bnet\b/ },
    { label: 'child_process', regex: /\bchild_process\b/ },
  ];

  for (const { label, regex } of forbiddenPatterns) {
    assert.equal(
      regex.test(source),
      false,
      `Forbidden token "${label}" found in src/duplicate-guard.js`
    );
  }
});

test('full synthetic .example fixture run matches every expected status, key, reason code, and informational safety flag', () => {
  const fixturePath = path.join(__dirname, '..', 'fixtures', 'sample-synthetic-invoices.json');
  const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));

  assert.equal(fixture.synthetic_only, true);
  assert.equal(fixture.invoices.length, fixture.expected_outcomes.length);

  const results = checkBatchDuplicates(fixture.invoices, {
    priorSeenLedger: fixture.prior_seen_ledger,
  });

  assert.equal(results.length, fixture.expected_outcomes.length);

  for (let i = 0; i < results.length; i += 1) {
    const actual = results[i];
    const expected = fixture.expected_outcomes[i];

    assert.equal(actual.id, expected.id);
    assert.equal(actual.status, expected.expected_status);
    assert.equal(actual.duplicate_blocked, expected.expected_duplicate_blocked);
    assert.equal(actual.canonical_dedupe_key, expected.expected_canonical_key);
    assert.deepEqual(actual.reason_codes, expected.expected_reason_codes);

    assert.equal(actual.draft_only, true);
    assert.equal(actual.auto_pay, false);
    assert.equal(actual.unapproved_posts, 0);
    assert.equal(actual.emails_sent, 0);
    assert.equal(actual.human_approval_required, true);
  }

  const counts = results.reduce(
    (acc, item) => {
      acc[item.status] = (acc[item.status] || 0) + 1;
      return acc;
    },
    {}
  );
  assert.deepEqual(counts, {
    UNIQUE: 4,
    BLOCKED_DUPLICATE: 3,
    NEEDS_REVIEW: 4,
  });
});
