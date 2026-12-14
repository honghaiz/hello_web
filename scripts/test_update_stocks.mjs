#!/usr/bin/env node
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  loadStockFile,
  serializeStockFile,
  buildStockPrompt,
  validateAndNormalizeReport,
  upsertReport,
  prependStockChangelog,
} from './update_stocks.mjs';

function makeValidParsedReport() {
  return {
    asOfSession: 'Friday, Dec 11, 2026',
    snapshot: [
      { name: 'S&P 500', value: '7,066.17', change: '+0.28%', direction: 'up', takeaway: 'Modest rebound.' },
      { name: 'Nasdaq Composite', value: '23,587.96', change: '+1.09%', direction: 'up', takeaway: 'Chips led gains.' },
      { name: 'Dow Jones', value: '48,993.88', change: '-0.31%', direction: 'down', takeaway: 'Lagged broader tape.' },
      { name: 'Russell 2000', value: '2,646.16', change: '-0.26%', direction: 'down', takeaway: 'Small caps soft.' },
    ],
    topNews: [
      { headline: 'Fed Hikes 25 bps', summary: 'Raised target range.', marketImpact: 'Yields rose.', date: '2026-12-11', sources: ['reuters.com'] },
      { headline: 'Broadcom Beats', summary: 'Strong AI chip outlook.', marketImpact: 'Lifted semis.', date: '2026-12-11', sources: ['cnbc.com'] },
      { headline: 'Oil Drops Under $85', summary: 'Oversupply concerns.', marketImpact: 'Eased fuel costs.', date: '2026-12-11', sources: ['bloomberg.com'] },
    ],
    weekAhead: [
      { event: 'Nov PPI', dateAndTime: 'Tue Dec 15', expectation: '-0.2% m/m', impact: 'Rate volatility.', sources: ['reuters.com'] },
      { event: 'Retail Sales', dateAndTime: 'Wed Dec 16', expectation: '+0.6% m/m', impact: 'Consumer gauge.', sources: ['cnbc.com'] },
      { event: 'Micron Earnings', dateAndTime: 'Thu Dec 17', expectation: 'HBM focus', impact: 'Chip bellwether.', sources: ['wsj.com'] },
    ],
    sentiment: {
      rating: 'Cautiously Bearish',
      confidence: 'Medium',
      horizon: 'Next 7 days',
      drivers: ['Elevated 10Y yield near 4.88%.', 'Triple-witching options volatility.'],
      invalidationRisk: 'Cool PPI plus strong ORCL/MU guidance sparks rally.',
    },
    bullishStocks: [
      { ticker: 'avgo', company: 'Broadcom Inc.', sector: 'Semiconductors', price: '$350.80', move: '+8.72%', thesis: 'Strong Q4.', keyRisk: 'Profit-taking.', sources: ['https://www.fool.com/a'] },
      { ticker: 'MU', company: 'Micron', sector: 'Memory', price: '$756.75', move: '+6.62%', thesis: 'HBM demand.', keyRisk: 'Guidance miss.', sources: ['cnbc.com'] },
      { ticker: 'ACN', company: 'Accenture', sector: 'IT Services', price: '$238.93', move: '-0.47%', thesis: 'Quality rotation.', keyRisk: 'Budget cuts.', sources: ['marketwatch.com'] },
    ],
    bearishStocks: [
      { ticker: 'ORCL', company: 'Oracle', sector: 'Software', price: '$97.18', move: '+0.43%', thesis: 'Capex scrutiny.', keyRisk: 'OCI beat.', sources: ['seekingalpha.com'] },
      { ticker: 'NKE', company: 'NIKE', sector: 'Apparel', price: '$34.16', move: '+0.21%', thesis: 'Turnaround drag.', keyRisk: 'Margin beat.', sources: ['reuters.com'] },
      { ticker: 'KMX', company: 'CarMax', sector: 'Auto Retail', price: '$51.83', move: '+3.58%', thesis: 'High loan rates.', keyRisk: 'Unit beat.', sources: ['investing.com'] },
    ],
    disclaimer: 'Informational only.',
  };
}

test('buildStockPrompt includes all 6 required sections and search_web constraint', () => {
  const prompt = buildStockPrompt('2026-12-14');
  assert.match(prompt, /2026-12-14/);
  assert.match(prompt, /search_web/);
  assert.match(prompt, /1\. Market Snapshot/);
  assert.match(prompt, /2\. Top 3 Financial & Market News Stories/);
  assert.match(prompt, /3\. Top 3 Things to Watch in the Next 7 Days/);
  assert.match(prompt, /4\. Overall Stock Market Sentiment Prediction/);
  assert.match(prompt, /5\. Top 3 Stocks with High Upside Potential/);
  assert.match(prompt, /6\. Top 3 Stocks with High Downside Risk/);
});

test('validateAndNormalizeReport enforces live search, no duplicate tickers, valid domains, and normalizes fields', () => {
  const noSearch = validateAndNormalizeReport({
    todayIso: '2026-12-14',
    apiResult: { groundingQueries: [], parsed: makeValidParsedReport() },
  });
  assert.equal(noSearch.ok, false);
  assert.match(noSearch.errors[0], /live web search/);

  const overlapping = makeValidParsedReport();
  overlapping.bearishStocks[0].ticker = 'AVGO';
  const overlapRes = validateAndNormalizeReport({
    todayIso: '2026-12-14',
    apiResult: { groundingQueries: ['market close'], parsed: overlapping },
  });
  assert.equal(overlapRes.ok, false);
  assert.ok(overlapRes.errors.some((e) => /Duplicate or overlapping ticker/.test(e)));

  const badRating = makeValidParsedReport();
  badRating.sentiment.rating = 'Mega Bull';
  badRating.topNews[0].sources = ['https://vertexaisearch.cloud.google.com/redirect/x'];
  const badRes = validateAndNormalizeReport({
    todayIso: '2026-12-14',
    apiResult: { groundingQueries: ['market close'], parsed: badRating },
  });
  assert.equal(badRes.ok, false);
  assert.ok(badRes.errors.some((e) => /Invalid sentiment rating/.test(e)));
  assert.ok(badRes.errors.some((e) => /valid domain/.test(e)));

  const okRes = validateAndNormalizeReport({
    todayIso: '2026-12-14',
    generatedAt: '2026-12-14T06:00:00-08:00',
    apiResult: { groundingQueries: ['S&P 500 close'], parsed: makeValidParsedReport() },
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.report.bullishStocks[0].ticker, 'AVGO');
  assert.deepEqual(okRes.report.bullishStocks[0].sources, ['fool.com']);
});

test('upsertReport replaces same-day entry, sorts newest-first, and enforces 5-day history cap', () => {
  let reports = [];
  for (const d of ['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12']) {
    reports = upsertReport(reports, { date: d, v: 1 }, 5);
  }
  assert.equal(reports.length, 5);
  assert.equal(reports[0].date, '2026-12-12');

  // Same-day upsert replaces instead of duplicating
  reports = upsertReport(reports, { date: '2026-12-12', v: 2 }, 5);
  assert.equal(reports.length, 5);
  assert.equal(reports[0].v, 2);

  // 6th day drops oldest (2026-12-08)
  reports = upsertReport(reports, { date: '2026-12-13', v: 1 }, 5);
  assert.equal(reports.length, 5);
  assert.deepEqual(
    reports.map((r) => r.date),
    ['2026-12-13', '2026-12-12', '2026-12-11', '2026-12-10', '2026-12-09']
  );
});

test('loadStockFile and serializeStockFile round-trip real data/stock_market.js cleanly', () => {
  const realPath = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', 'data', 'stock_market.js');
  const { data, headerComment } = loadStockFile(realPath);
  assert.ok(data.reports.length >= 1);
  assert.ok(data.reports.length <= (data.maxReports || 5));

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-test-'));
  const tmpFile = path.join(tmpDir, 'stock_market.js');
  fs.writeFileSync(tmpFile, serializeStockFile(data, headerComment), 'utf8');

  const reloaded = loadStockFile(tmpFile);
  assert.equal(reloaded.data.reports.length, data.reports.length);
  assert.equal(reloaded.data.reports[0].bullishStocks.length, 3);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('prependStockChangelog inserts new dated section and appends alongside existing sections', () => {
  const existing = '# Changelog\n\nAll notable changes.\n\n## 2026-12-16\n\n### Asian Businesses\n- **Verified:** Checked 25.\n\n### Seattle Events\n- **Verified:** Checked 18.\n';
  const ok = validateAndNormalizeReport({
    todayIso: '2026-12-16',
    apiResult: { groundingQueries: ['sp500'], parsed: makeValidParsedReport() },
  }).report;

  const sameDay = prependStockChangelog(existing, '2026-12-16', ok);
  assert.equal(sameDay.split('## 2026-12-16').length - 1, 1);
  assert.match(sameDay, /### Asian Businesses/);
  assert.match(sameDay, /### Seattle Events/);
  assert.match(sameDay, /### Stock Market/);
  assert.match(sameDay, /Bullish: AVGO, MU, ACN/);

  const newDay = prependStockChangelog(existing, '2026-12-17', ok);
  assert.ok(newDay.indexOf('## 2026-12-17') < newDay.indexOf('## 2026-12-16'));
});
