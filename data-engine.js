/* FileSure data engine: pure transformations; original records are never mutated. */
(function (root) {
  'use strict';

  const UNIT_TO_INR = Object.freeze({
    rupees: 1, rupee: 1, inr: 1,
    lakhs: 100000, lakh: 100000,
    crores: 10000000, crore: 10000000
  });

  function money(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value !== 'string' || value.trim() === '') return null;
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : null;
  }

  function makeUtcDate(year, month, day) {
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
    return date;
  }

  function parseDate(value) {
    if (typeof value !== 'string' && typeof value !== 'number') return null;
    const text = String(value).trim();
    let match = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (match) return makeUtcDate(+match[3], +match[2], +match[1]);
    match = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (match) return makeUtcDate(+match[1], +match[2], +match[3]);
    return null;
  }

  const isoDate = date => date ? date.toISOString().slice(0, 10) : null;

  function stableValue(value) {
    if (Array.isArray(value)) return value.map(stableValue);
    if (value && typeof value === 'object') {
      return Object.keys(value).sort().reduce((result, key) => {
        result[key] = stableValue(value[key]);
        return result;
      }, {});
    }
    return value;
  }

  function canonicalRecord(record) {
    const copy = { ...record, filed: isoDate(parseDate(record.filed)) || record.filed || null };
    return JSON.stringify(stableValue(copy));
  }

  function financialYearStart(year) {
    const match = String(year || '').match(/^(\d{4})-(\d{2})$/);
    if (!match) return null;
    const start = Number(match[1]);
    const end = Number(match[2]);
    return end === (start + 1) % 100 ? start : null;
  }

  function normalizeRecord(record, index) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      throw new Error(`Filing at position ${index + 1} must be a JSON object.`);
    }

    const filedDate = parseDate(record.filed);
    const unitRaw = record.unit ?? null;
    const unitKey = unitRaw === null ? null : String(unitRaw).toLowerCase().trim();
    const factor = unitKey ? UNIT_TO_INR[unitKey] ?? null : null;
    const hasRevenue = record.revenue !== undefined && record.revenue !== null;
    const hasProfit = record.profit !== undefined && record.profit !== null;
    const revenueValue = hasRevenue ? money(record.revenue) : null;
    const profitValue = hasProfit ? money(record.profit) : null;
    const yearStart = financialYearStart(record.financial_year);
    const isAccounts = String(record.form || '').toLowerCase() === 'accounts';
    const isRevised = /revis/i.test(String(record.note || '')) || /revis/i.test(String(record.status || ''));
    const revenueInr = revenueValue !== null && factor !== null
      ? Math.round(revenueValue * factor * 100) / 100 : null;
    const profitInr = profitValue !== null && factor !== null
      ? Math.round(profitValue * factor * 100) / 100 : null;

    return {
      ...record,
      _index: index,
      _filedDate: filedDate,
      _filedISO: isoDate(filedDate),
      _unitFactor: factor,
      _unitKnown: factor !== null,
      _revenueInr: revenueInr,
      _profitInr: profitInr,
      _revenueValid: revenueValue !== null,
      _profitValid: profitValue !== null,
      _financialYearStart: yearStart,
      _isAccounts: isAccounts,
      _isRevised: isRevised,
      // A chartable account must have a parseable filing date, valid FY, known unit,
      // and finite revenue and profit values. Invalid records remain in the register.
      _accountValid: isAccounts && filedDate !== null && yearStart !== null && factor !== null &&
        revenueValue !== null && profitValue !== null
    };
  }

  function buildFinancialSelection(year, group, exactDuplicateIndexes) {
    const validCandidates = group.filter(record =>
      record._accountValid && !exactDuplicateIndexes.has(record._index)
    );
    const revisedCandidates = validCandidates.filter(record => record._isRevised);
    let selected = null;
    let selectionStatus = 'unavailable';
    let selectionReason = 'No valid account filing has a parseable date, valid financial year, known unit, revenue and profit.';
    let conflictIndexes = [];

    if (revisedCandidates.length === 1) {
      selected = revisedCandidates[0];
      selectionStatus = 'selected-revised';
      selectionReason = 'The unique explicitly revised filing is valid and is preferred over earlier account versions.';
    } else if (revisedCandidates.length > 1) {
      selectionStatus = 'conflict';
      selectionReason = 'Multiple valid filings are explicitly marked as revised. No version has been selected; review the original records.';
      conflictIndexes = revisedCandidates.map(record => record._index);
    } else if (validCandidates.length === 1) {
      selected = validCandidates[0];
      selectionStatus = 'selected-original';
      selectionReason = 'One valid, non-duplicate account filing is available for this financial year.';
    } else if (validCandidates.length > 1) {
      selectionStatus = 'conflict';
      selectionReason = 'Multiple valid account filings exist and none is explicitly marked as revised. No version has been selected; review the original records.';
      conflictIndexes = validCandidates.map(record => record._index);
    }

    const selectedIndex = selected ? selected._index : null;
    return {
      year,
      filings: group,
      selected,
      selectedIndex,
      validCandidates,
      versions: validCandidates,
      hasRevision: group.some(record => record._isRevised) || validCandidates.length > 1,
      selectionStatus,
      selectionReason,
      conflictIndexes
    };
  }

  function buildFinancialTimeline(financials) {
    const byYear = new Map(financials.map(item => [item.year, item]));
    const starts = financials.map(item => financialYearStart(item.year)).filter(value => value !== null);
    if (!starts.length) return [];

    const min = Math.min(...starts);
    const max = Math.max(...starts);
    const rows = [];
    for (let start = min; start <= max; start += 1) {
      const year = `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
      const item = byYear.get(year);
      if (!item) {
        rows.push({
          year, start, filings: [], selected: null, selectedIndex: null,
          revenue: null, profit: null, originalUnit: null,
          selectionStatus: 'missing-year',
          selectionReason: 'No accounts filing for this financial year exists in the supplied dataset.',
          missing: true
        });
        continue;
      }

      rows.push({
        year,
        start,
        filings: item.filings,
        selected: item.selected,
        selectedIndex: item.selectedIndex,
        revenue: item.selected ? item.selected._revenueInr : null,
        profit: item.selected ? item.selected._profitInr : null,
        originalUnit: item.selected ? item.selected.unit : null,
        selectionStatus: item.selectionStatus,
        selectionReason: item.selectionReason,
        missing: false
      });
    }
    return rows;
  }

  function analyze(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input) || !Array.isArray(input.filings)) {
      throw new Error('The JSON must contain a filings array.');
    }
    if (input.filings.length === 0) throw new Error('The filings array is empty. Add at least one filing record.');

    const records = input.filings.map(normalizeRecord);
    const idGroups = new Map();
    records.forEach(record => {
      if (record.id == null) return;
      const key = String(record.id);
      if (!idGroups.has(key)) idGroups.set(key, []);
      idGroups.get(key).push(record);
    });

    const exactDuplicateIndexes = new Set();
    const duplicateGroups = [];
    for (const [id, group] of idGroups) {
      if (group.length < 2) continue;
      const fingerprints = new Map();
      group.forEach(record => {
        const fingerprint = canonicalRecord(input.filings[record._index]);
        if (!fingerprints.has(fingerprint)) fingerprints.set(fingerprint, []);
        fingerprints.get(fingerprint).push(record);
      });
      for (const same of fingerprints.values()) {
        if (same.length < 2) continue;
        same.slice(1).forEach(record => exactDuplicateIndexes.add(record._index));
        duplicateGroups.push({
          id,
          indexes: same.map(record => record._index),
          exact: true,
          description: 'Same filing reference and equivalent record content; date formatting has been normalized.'
        });
      }
      if (fingerprints.size > 1) {
        duplicateGroups.push({
          id,
          indexes: group.map(record => record._index),
          exact: false,
          description: 'Filing reference is reused for records with different content. Review the original documents.'
        });
      }
    }

    const accounts = records.filter(record => record._isAccounts && record.financial_year);
    const byYear = new Map();
    accounts.forEach(record => {
      if (!byYear.has(record.financial_year)) byYear.set(record.financial_year, []);
      byYear.get(record.financial_year).push(record);
    });

    const financials = [...byYear.entries()]
      .map(([year, group]) => buildFinancialSelection(year, group, exactDuplicateIndexes))
      .sort((a, b) => a.year.localeCompare(b.year, undefined, { numeric: true }));
    const financialTimeline = buildFinancialTimeline(financials);

    const quality = [];
    if (exactDuplicateIndexes.size) {
      quality.push({
        severity: 'info',
        title: 'Duplicate filing record',
        detail: `${exactDuplicateIndexes.size} repeated record(s) detected. All original records remain in filing history; only the repeated copy is excluded from financial selection.`,
        refs: [...exactDuplicateIndexes].map(index => input.filings[index].id).filter(Boolean)
      });
    }
    duplicateGroups.filter(group => !group.exact).forEach(group => quality.push({
      severity: 'warning', title: 'Reused filing reference', detail: group.description, refs: [group.id]
    }));

    records.forEach(record => {
      if (!record._isAccounts) return;
      if (!record._unitKnown) {
        quality.push({
          severity: 'warning', title: 'Unknown or missing financial unit',
          detail: `${record.id || 'Unreferenced filing'} cannot be normalized because its unit is ${record.unit ? `“${record.unit}”` : 'missing'}. The value is not used in financial calculations.`,
          refs: [record.id].filter(Boolean)
        });
      }
      if (record.revenue !== undefined && record.revenue !== null && !record._revenueValid) {
        quality.push({ severity: 'warning', title: 'Invalid revenue value', detail: `Revenue in ${record.id || 'an unreferenced filing'} is not a finite number. It is not included in financial calculations.`, refs: [record.id].filter(Boolean) });
      }
      if (record.profit !== undefined && record.profit !== null && !record._profitValid) {
        quality.push({ severity: 'warning', title: 'Invalid profit value', detail: `Profit in ${record.id || 'an unreferenced filing'} is not a finite number. It is not included in financial calculations.`, refs: [record.id].filter(Boolean) });
      }
      if (!record._filedDate) {
        quality.push({ severity: 'warning', title: 'Unrecognized filing date', detail: `The filing date “${record.filed ?? ''}” could not be parsed as YYYY-MM-DD or DD/MM/YYYY.`, refs: [record.id].filter(Boolean) });
      }
      if (record._financialYearStart === null) {
        quality.push({ severity: 'warning', title: 'Invalid financial year', detail: `The financial year “${record.financial_year ?? ''}” is not in a valid YYYY-YY format. This record is retained but not selected for financial analysis.`, refs: [record.id].filter(Boolean) });
      }
    });

    financials.filter(item => item.selectionStatus === 'conflict').forEach(item => {
      quality.push({
        severity: 'warning', title: 'Conflicting account filings',
        detail: `${item.year}: ${item.selectionReason}`,
        refs: item.conflictIndexes.map(index => records[index].id).filter(Boolean)
      });
    });

    const selectedRows = financials.filter(item => item.selected).map(item => ({
      year: item.year,
      record: item.selected,
      revenue: item.selected._revenueInr,
      profit: item.selected._profitInr
    }));

    const yearsWithValidStart = financials
      .map(item => ({ year: item.year, start: financialYearStart(item.year) }))
      .filter(item => item.start !== null)
      .sort((a, b) => a.start - b.start);

    for (let index = 1; index < yearsWithValidStart.length; index++) {
      const previous = yearsWithValidStart[index - 1];
      const current = yearsWithValidStart[index];
      if (current.start - previous.start <= 1) continue;
      const missing = Array.from({ length: current.start - previous.start - 1 }, (_, offset) => {
        const year = previous.start + offset + 1;
        return `${year}-${String((year + 1) % 100).padStart(2, '0')}`;
      });
      quality.push({
        severity: 'info', title: 'Financial-year coverage gap',
        detail: `No accounts filing is present in this dataset for ${missing.join(', ')} between ${previous.year} and ${current.year}. This indicates missing coverage in the supplied records, not necessarily a missed statutory filing.`,
        refs: []
      });
    }

    selectedRows.forEach((row, index) => {
      const previous = selectedRows[index - 1];
      if (!previous || previous.revenue === null || row.revenue === null || previous.revenue === 0) return;
      const previousStart = financialYearStart(previous.year);
      const currentStart = financialYearStart(row.year);
      // Do not call a comparison year-on-year when one or more financial years are missing.
      if (previousStart === null || currentStart === null || currentStart - previousStart !== 1) return;
      const change = (row.revenue - previous.revenue) / Math.abs(previous.revenue) * 100;
      if (change < -50 || change > 100) {
        quality.push({
          severity: 'warning', title: 'Unusual year-on-year revenue movement',
          detail: `Revenue changed ${change > 0 ? 'up' : 'down'} ${Math.abs(change).toFixed(1)}% from ${previous.year} to ${row.year}. This is a review flag, not a correction.`,
          refs: [previous.record.id, row.record.id].filter(Boolean)
        });
      }
    });

    const loanRegistrations = records.filter(record => /loan registered/i.test(record.form || ''));
    records.filter(record => /loan repaid/i.test(record.form || '')).forEach(repayment => {
      const registration = loanRegistrations.find(record =>
        String(record.lender || '') === String(repayment.lender || '') &&
        money(record.amount_inr) === money(repayment.amount_inr)
      );
      if (registration && repayment._filedDate && registration._filedDate && repayment._filedDate < registration._filedDate) {
        quality.push({
          severity: 'warning', title: 'Loan filing date order needs review',
          detail: `Repayment filing ${repayment.id} is dated ${repayment._filedISO}, earlier than registration filing ${registration.id} (${registration._filedISO}). Filing dates alone do not establish when the underlying loan events occurred; both records are preserved.`,
          refs: [repayment.id, registration.id]
        });
      }
    });

    const validRows = selectedRows.filter(row => row.revenue !== null);
    const first = validRows[0];
    const last = validRows.at(-1);

    return {
      company: input.company || 'Unnamed company',
      note: input.note || null,
      records,
      financials,
      financialTimeline,
      selectedRows,
      duplicateGroups,
      exactDuplicateIndexes,
      quality,
      summary: {
        totalRecords: records.length,
        accountsCount: accounts.length,
        financialYears: financials.length,
        chartFinancialYears: financialTimeline.length,
        firstYear: first?.year || null,
        lastYear: last?.year || null,
        latestRevenue: last?.revenue ?? null,
        latestProfit: last?.profit ?? null,
        revenueChange: first && last && first.revenue !== 0 ? (last.revenue - first.revenue) / Math.abs(first.revenue) * 100 : null,
        latestRecord: last?.record || null
      },
      events: records.filter(record => !record._isAccounts).sort((a, b) =>
        (a._filedDate?.getTime() ?? 0) - (b._filedDate?.getTime() ?? 0) || a._index - b._index
      ),
      original: input
    };
  }

  function formatINR(value, compact = false) {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
    const amount = Number(value);
    if (compact) {
      if (Math.abs(amount) >= 1e7) return `₹${(amount / 1e7).toFixed(2)} Cr`;
      if (Math.abs(amount) >= 1e5) return `₹${(amount / 1e5).toFixed(2)} L`;
    }
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(amount);
  }

  root.CompanyEngine = { analyze, parseDate, formatINR, UNIT_TO_INR, financialYearStart };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.CompanyEngine;
})(typeof globalThis !== 'undefined' ? globalThis : window);
