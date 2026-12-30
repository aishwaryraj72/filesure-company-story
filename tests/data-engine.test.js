const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Engine = require('../data-engine.js');

const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'filings.json'), 'utf8'));
const before = JSON.stringify(raw);
const analysis = Engine.analyze(raw);

assert.equal(analysis.summary.totalRecords, 19, 'all source rows retained');
assert.equal(analysis.summary.accountsCount, 10, 'all account filings counted, including duplicate/revised versions');
assert.equal(analysis.summary.financialYears, 8, 'distinct account financial years');
assert.equal(analysis.company, 'Tarangini Packaging Private Limited');
assert.equal(analysis.note, 'This company and every figure are made up.');
assert.equal(analysis.records.length, 19);
assert.equal(analysis.records[1]._revenueInr, 1840000, 'rupees normalization');
assert.equal(analysis.records[3]._revenueInr, 9640000, 'lakhs normalization');
assert.equal(analysis.records[15]._revenueInr, 63800000, 'crores normalization');
assert.equal(analysis.exactDuplicateIndexes.size, 1, 'second S1081 row detected as exact duplicate');

const fy1819 = analysis.financials.find(item => item.year === '2018-19');
assert.equal(fy1819.hasRevision, false, 'an exact duplicate is not treated as a second financial version');
assert.equal(fy1819.selected.id, 'S1081');
const fy2122 = analysis.financials.find(item => item.year === '2021-22');
assert.ok(fy2122 && fy2122.hasRevision, 'revised accounts group identified');
assert.equal(fy2122.selected.id, 'S1171', 'latest revised version selected');
assert.equal(fy2122.selected._revenueInr, 41290000);
assert.equal(fy2122.selected._profitInr, 2980000);

const revenueFlags = analysis.quality.filter(item => item.title === 'Unusual year-on-year revenue movement');
assert.equal(revenueFlags.length, 4, 'only adjacent financial years are compared');
assert.ok(revenueFlags.some(item => item.detail.includes('down 98.6%') && item.refs.includes('S1239')));
assert.ok(revenueFlags.some(item => item.detail.includes('up 12521.8%') && item.refs.includes('S1266')));
assert.ok(!revenueFlags.some(item => item.detail.includes('2019-20') && item.detail.includes('2021-22')), 'no year-on-year claim across missing FY 2020-21');
assert.ok(analysis.quality.some(item => item.title.includes('chronology') || item.title.includes('filing date order')));
assert.ok(analysis.quality.some(item => item.title.includes('coverage gap') && item.detail.includes('2020-21')));
assert.equal(analysis.summary.latestRevenue, 112460000);
assert.equal(analysis.summary.latestProfit, 10230000);
assert.equal(JSON.stringify(raw), before, 'input dataset remains unchanged');

assert.equal(Engine.parseDate('29/10/2019').toISOString(), '2019-10-29T00:00:00.000Z');
assert.equal(Engine.parseDate('2019-10-29').toISOString(), '2019-10-29T00:00:00.000Z');
assert.equal(Engine.parseDate('31/02/2019'), null, 'invalid calendar dates are rejected');
assert.equal(Engine.formatINR(1000000, true), '₹10.00 L');
assert.throws(() => Engine.analyze({ company: 'Bad', filings: {} }), /filings array/);
assert.throws(() => Engine.analyze({ filings: [null] }), /must be a JSON object/);

const malformed = Engine.analyze({ filings: [{ id: 'BAD', form: 'Accounts', financial_year: '2024-25', filed: '2025-01-01', unit: 'lakhs', revenue: 'not a number', profit: '' }] });
assert.equal(malformed.records[0]._revenueInr, null, 'invalid revenue is not silently converted to zero');
assert.equal(malformed.records[0]._profitInr, null, 'blank profit is not silently converted to zero');
assert.ok(malformed.quality.some(item => item.title === 'Invalid revenue value'));
assert.ok(malformed.quality.some(item => item.title === 'Invalid profit value'));


// Fiscal-year chart/table domain includes unavailable periods instead of bridging them.
assert.equal(analysis.financialTimeline.length, 9, 'continuous FY span includes the missing year');
const missingFY = analysis.financialTimeline.find(item => item.year === '2020-21');
assert.ok(missingFY, 'FY 2020-21 exists explicitly in the financial timeline');
assert.equal(missingFY.missing, true);
assert.equal(missingFY.selectionStatus, 'missing-year');
assert.equal(missingFY.revenue, null, 'missing revenue stays null, not zero');
assert.equal(missingFY.profit, null, 'missing profit stays null, not zero');
assert.equal(analysis.financialTimeline.find(item => item.year === '2019-20').revenue, 19830000);
assert.equal(analysis.financialTimeline.find(item => item.year === '2021-22').selected.id, 'S1171');

// A unique valid explicitly revised filing wins even if an unrevised filing is dated later.
const revisedPreferred = Engine.analyze({ filings: [
  { id: 'R1', form: 'Accounts', filed: '2024-10-01', financial_year: '2023-24', unit: 'lakhs', revenue: 20, profit: 2, note: 'Revised' },
  { id: 'O1', form: 'Accounts', filed: '2024-12-01', financial_year: '2023-24', unit: 'lakhs', revenue: 25, profit: 3 }
] });
assert.equal(revisedPreferred.financials[0].selected.id, 'R1');
assert.equal(revisedPreferred.financials[0].selectionStatus, 'selected-revised');

// Competing valid originals or multiple valid revised accounts must not be silently resolved.
const competingOriginals = Engine.analyze({ filings: [
  { id: 'A1', form: 'Accounts', filed: '2024-10-01', financial_year: '2023-24', unit: 'lakhs', revenue: 20, profit: 2 },
  { id: 'A2', form: 'Accounts', filed: '2024-11-01', financial_year: '2023-24', unit: 'lakhs', revenue: 21, profit: 2.1 }
] });
assert.equal(competingOriginals.financials[0].selected, null);
assert.equal(competingOriginals.financials[0].selectionStatus, 'conflict');
assert.ok(competingOriginals.quality.some(item => item.title === 'Conflicting account filings'));

const competingRevisions = Engine.analyze({ filings: [
  { id: 'V1', form: 'Accounts', filed: '2024-10-01', financial_year: '2023-24', unit: 'lakhs', revenue: 20, profit: 2, note: 'Revised' },
  { id: 'V2', form: 'Accounts', filed: '2024-11-01', financial_year: '2023-24', unit: 'lakhs', revenue: 21, profit: 2.1, note: 'Revised' }
] });
assert.equal(competingRevisions.financials[0].selected, null);
assert.equal(competingRevisions.financials[0].selectionStatus, 'conflict');

// Invalid explicitly revised account cannot displace one valid original filing.
const invalidRevision = Engine.analyze({ filings: [
  { id: 'GOOD', form: 'Accounts', filed: '2024-10-01', financial_year: '2023-24', unit: 'lakhs', revenue: 20, profit: 2 },
  { id: 'BAD', form: 'Accounts', filed: '2024-11-01', financial_year: '2023-24', unit: 'lakhs', revenue: 'oops', profit: 2, note: 'Revised' }
] });
assert.equal(invalidRevision.financials[0].selected.id, 'GOOD');
assert.ok(invalidRevision.quality.some(item => item.title === 'Invalid revenue value'));

// UI wiring and deployment paths are checked without altering the app architecture.
const appSource = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const htmlSource = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
assert.match(appSource, /fetch\('\.\/filings\.json'\)/, 'default JSON is loaded from the project root');
assert.match(appSource, /financialTimeline/, 'charts and financial table use the continuous FY sequence');
assert.match(appSource, /x\.selected\?x\.year:`\$\{x\.year\} · Unavailable`/, 'chart axis labels unavailable periods explicitly');
assert.match(appSource, /spanGaps:false/, 'charts never bridge missing years');
assert.match(htmlSource, /href="styles\.css"/, 'stylesheet reference uses styles.css');
assert.ok(fs.existsSync(path.join(__dirname, '..', 'styles.css')), 'styles.css exists at project root');
assert.ok(fs.existsSync(path.join(__dirname, '..', 'filings.json')), 'filings.json exists at project root');
assert.match(htmlSource, /id="financial-chart-gaps"/, 'financial chart has a visible missing-period explanation');

// Company Timeline shows a duplicate filing only once while source copies remain in the register.
assert.match(appSource, /a\.events\.filter\(r=>!a\.exactDuplicateIndexes\.has\(r\._index\)\)/, 'duplicate non-account events are omitted from the timeline');
assert.match(appSource, /x\.filings\.filter\(r=>!a\.exactDuplicateIndexes\.has\(r\._index\)\)/, 'duplicate account copies are omitted from the timeline');
assert.equal(analysis.records.length, 19, 'duplicate source row is still retained for the filing register');
assert.equal(analysis.original.filings.filter(item => item.id === 'S1081').length, 2, 'both S1081 source rows remain unchanged');

// Timeline amounts are displayed from normalized INR values, while register values stay original.
assert.equal(analysis.records[1]._revenueInr, 1840000);
assert.match(appSource, /function formatTimelineINR\(value\)/, 'timeline has a dedicated normalized INR formatter');
assert.match(appSource, /toFixed\(2\)\} lakh/, 'timeline formats rupee values in lakh units');
assert.match(appSource, /timelineAmount\(r,'revenue'\)/, 'timeline revenue uses the normalized display formatter');
assert.match(appSource, /timelineAmount\(r,'profit'\)/, 'timeline profit uses the normalized display formatter');
const timelineFormatterMatch = appSource.match(/(function formatTimelineINR\(value\)\{[\s\S]*?\})\nfunction timelineAmount/);
assert.ok(timelineFormatterMatch, 'timeline INR formatter can be isolated for a direct behavior test');
const formatTimelineINR = new Function('CompanyEngine', `${timelineFormatterMatch[1]}; return formatTimelineINR;`)(Engine);
assert.equal(formatTimelineINR(1840000), '₹18.40 lakh', 'rupee-denominated revenue is human-readable in lakh');
assert.equal(formatTimelineINR(-310000), '-₹3.10 lakh', 'negative profit uses a readable sign placement');
const timelineAmountMatch = appSource.match(/(function timelineAmount\(record,field\)\{[\s\S]*?\})\nfunction eventDescription/);
assert.ok(timelineAmountMatch, 'timeline amount formatter can be isolated for a direct behavior test');
const timelineAmount = new Function('CompanyEngine', 'formatTimelineINR', `${timelineAmountMatch[1]}; return timelineAmount;`)(Engine, formatTimelineINR);
assert.equal(timelineAmount(analysis.records[1], 'revenue'), '₹18.40 lakh');
const timelineRenderMatch = appSource.match(/(function renderTimeline\(a\)\{[\s\S]*?\})\nfunction statusFor/);
assert.ok(timelineRenderMatch, 'timeline renderer can be isolated for an output test');
const timelineTarget = {};
const renderTimeline = new Function('$', 'esc', 'fmtDate', 'eventDescription', 'timelineAmount', `${timelineRenderMatch[1]}; return renderTimeline;`)(
  () => timelineTarget, value => String(value ?? '—'), value => String(value ?? 'Date unavailable'), () => '', timelineAmount
);
renderTimeline(analysis);
assert.equal((timelineTarget.innerHTML.match(/S1081/g) || []).length, 1, 'timeline renders the original S1081 event once');
assert.match(timelineTarget.innerHTML, /Reported revenue ₹18\.40 lakh and profit -₹3\.10 lakh/, 'timeline renders normalized readable financial values');
assert.equal(analysis.original.filings[1].revenue, 1840000, 'source revenue and original unit value remain unchanged');
assert.equal(analysis.original.filings[1].unit, 'rupees', 'source unit remains unchanged');

// The snapshot reports only capital directly present on the incorporation record.
const capitalAtIncorporation = analysis.records.filter(record => /incorporation/i.test(record.form || '') && record.capital_inr !== undefined);
assert.equal(capitalAtIncorporation.length, 1, 'one direct capital value is supplied on the incorporation record');
assert.equal(capitalAtIncorporation[0].capital_inr, 100000);
assert.equal(capitalAtIncorporation[0].id, 'S1001');
assert.equal(analysis.records.find(record => record.raised_inr !== undefined).raised_inr, 4500000, 'share allotment amount remains a separate source value');
assert.match(appSource, /const capRecord=a\.records\.find\(r=>\/incorporation\/i\.test\(r\.form\|\|'\'\)\&\&r\.capital_inr!==undefined\)/, 'snapshot capital is sourced only from an incorporation record');
assert.match(appSource, /Capital recorded at incorporation/, 'snapshot labels the source-supported figure cautiously');
assert.doesNotMatch(appSource, /Recorded share capital/, 'snapshot does not overstate the source field as verified share capital');

console.log('PASS: FileSure tests (19 source rows retained; INR normalization; exact duplicate handling; revised selection; ambiguous-version safeguards; 9-year chart timeline with FY 2020-21 null gap; consecutive-year anomaly checks; loan-date warning; strict date/number validation; root asset paths and chart gap configuration; duplicate-free company timeline; readable normalized timeline amounts; source-supported incorporation capital label).');