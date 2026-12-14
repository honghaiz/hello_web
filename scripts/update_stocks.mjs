#!/usr/bin/env node
/**
 * Daily post-close U.S. stock market updater for data/stock_market.js
 * using the Antigravity CLI (agy) in headless stream-json mode.
 * Keeps up to 5 rolling days of history.
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_MODEL,
  DEFAULT_AGY_BIN,
  getTodayIso,
  getTimestamp,
  uniqueValidDomains,
  callAgy,
} from './lib/agy_client.mjs';

export const MAX_REPORTS = 5;
export const VALID_RATINGS = [
  'Bullish',
  'Cautiously Bullish',
  'Neutral',
  'Cautiously Bearish',
  'Bearish',
];
export const VALID_CONFIDENCE = ['High', 'Medium', 'Low'];

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ROOT = path.resolve(__dirname, '..');

// -------------------- Helpers --------------------

export function parseArgs(argv) {
  const opts = {
    dryRun: false,
    noCommit: false,
    maxReports: MAX_REPORTS,
    model: DEFAULT_MODEL,
    agyBin: DEFAULT_AGY_BIN,
    printTimeout: '5m',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--no-commit') opts.noCommit = true;
    else if (arg === '--max-reports' && argv[i + 1]) {
      const n = Number.parseInt(argv[++i], 10);
      if (Number.isFinite(n) && n >= 1 && n <= 30) opts.maxReports = n;
    } else if (arg === '--model' && argv[i + 1]) {
      opts.model = argv[++i];
    } else if (arg === '--agy-bin' && argv[i + 1]) {
      opts.agyBin = argv[++i];
    } else if (arg === '--print-timeout' && argv[i + 1]) {
      opts.printTimeout = argv[++i];
    }
  }
  return opts;
}

export function loadStockFile(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const commentMatch = raw.match(/^(\/\*[\s\S]*?\*\/)\s*/);
  const headerComment = commentMatch ? commentMatch[1] : '';

  const context = { window: {} };
  vm.runInNewContext(raw, context, { filename: filePath, timeout: 2000 });
  const data = context.window?.STOCK_MARKET_DATA;

  if (!data || !Array.isArray(data.reports)) {
    throw new Error(`Invalid STOCK_MARKET_DATA structure in ${filePath}`);
  }
  return { data, headerComment };
}

export function serializeStockFile(data, headerComment) {
  const header = headerComment ? `${headerComment}\n` : '';
  const reportsJson = JSON.stringify(data.reports, null, 2)
    .split('\n')
    .map((line, idx) => (idx === 0 ? line : `  ${line}`))
    .join('\n');

  return `${header}window.STOCK_MARKET_DATA = {
  lastUpdated: '${data.lastUpdated}',
  maxReports: ${data.maxReports || MAX_REPORTS},

  reports: ${reportsJson},
};
`;
}

// -------------------- Schema & Prompt --------------------

export const STOCK_REPORT_SCHEMA = {
  type: 'object',
  properties: {
    asOfSession: { type: 'string' },
    snapshot: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          value: { type: 'string' },
          change: { type: 'string' },
          direction: { type: 'string', enum: ['up', 'down', 'flat'] },
          takeaway: { type: 'string' },
        },
        required: ['name', 'value', 'change', 'direction', 'takeaway'],
      },
    },
    topNews: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          headline: { type: 'string' },
          summary: { type: 'string' },
          marketImpact: { type: 'string' },
          date: { type: 'string' },
          sources: { type: 'array', items: { type: 'string' } },
        },
        required: ['headline', 'summary', 'marketImpact', 'date', 'sources'],
      },
    },
    weekAhead: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          event: { type: 'string' },
          dateAndTime: { type: 'string' },
          expectation: { type: 'string' },
          impact: { type: 'string' },
          sources: { type: 'array', items: { type: 'string' } },
        },
        required: ['event', 'dateAndTime', 'expectation', 'impact', 'sources'],
      },
    },
    sentiment: {
      type: 'object',
      properties: {
        rating: { type: 'string', enum: VALID_RATINGS },
        confidence: { type: 'string', enum: VALID_CONFIDENCE },
        horizon: { type: 'string' },
        drivers: { type: 'array', items: { type: 'string' } },
        invalidationRisk: { type: 'string' },
      },
      required: ['rating', 'confidence', 'horizon', 'drivers', 'invalidationRisk'],
    },
    bullishStocks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          ticker: { type: 'string' },
          company: { type: 'string' },
          sector: { type: 'string' },
          price: { type: 'string' },
          move: { type: 'string' },
          thesis: { type: 'string' },
          keyRisk: { type: 'string' },
          sources: { type: 'array', items: { type: 'string' } },
        },
        required: ['ticker', 'company', 'sector', 'price', 'move', 'thesis', 'keyRisk', 'sources'],
      },
    },
    bearishStocks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          ticker: { type: 'string' },
          company: { type: 'string' },
          sector: { type: 'string' },
          price: { type: 'string' },
          move: { type: 'string' },
          thesis: { type: 'string' },
          keyRisk: { type: 'string' },
          sources: { type: 'array', items: { type: 'string' } },
        },
        required: ['ticker', 'company', 'sector', 'price', 'move', 'thesis', 'keyRisk', 'sources'],
      },
    },
    disclaimer: { type: 'string' },
  },
  required: [
    'asOfSession',
    'snapshot',
    'topNews',
    'weekAhead',
    'sentiment',
    'bullishStocks',
    'bearishStocks',
    'disclaimer',
  ],
};

export function buildStockPrompt(todayIso) {
  return `Create a daily U.S. stock market summary for ${todayIso} (generated after the U.S. market close around 2:00 PM PT / 5:00 PM ET). Use your web search tool (search_web) to verify every figure, date, headline, and catalyst. Do NOT edit any files or run any shell commands — only use web search and return JSON matching the schema. Do not guess prices, earnings dates, or economic release numbers — if a detail cannot be confirmed, write "unverified".

1. Market Snapshot (Latest Close) — "snapshot" & "asOfSession"
- Summarize the latest completed U.S. trading session for: S&P 500, Nasdaq Composite, Dow Jones, Russell 2000, 10-Year U.S. Treasury yield, and CBOE VIX (close value, % or bps change, direction "up"|"down"|"flat", and one-sentence takeaway).
- Set "asOfSession" clearly (e.g., "Friday, Dec 11, 2026"; on trading days cite today's completed U.S. session close, and on weekends/holidays cite the last completed trading session).

2. Top 3 Financial & Market News Stories — "topNews" (exactly 3)
- Pick the 3 highest-impact stories moving markets right now (macro, Fed, earnings, M&A, sector shifts, geopolitics).
- Include headline, 2–3 sentence summary, marketImpact ("why it matters"), date, and real source domains.

3. Top 3 Things to Watch in the Next 7 Days — "weekAhead" (exactly 3)
- List the 3 most important scheduled catalysts over the coming 7 days (CPI/PPI/PCE, FOMC/Fed speakers, jobs/retail sales, major earnings, Treasury auctions, options expiration).
- Include event, exact date (and time ET if known), expectation/consensus, potential impact, and source domains.

4. Overall Stock Market Sentiment Prediction in the Next 7 Days — "sentiment"
- Rating: one of ${JSON.stringify(VALID_RATINGS)}
- Confidence: one of ${JSON.stringify(VALID_CONFIDENCE)}
- Horizon: "Next 7 days"
- Give 3–4 concrete drivers (rates/macro, earnings, breadth, volatility/positioning) and 1 key invalidationRisk that would prove the outlook wrong.

5. Top 3 Stocks with High Upside Potential (Bullish Watchlist) — "bullishStocks" (exactly 3)
- Identify 3 liquid U.S.-listed stocks with strong near-term upside catalysts or momentum.
- For each: ticker (uppercase symbol only), company, sector, latest verified closing price, recent move (e.g. "+6.62%"), 2-sentence thesis & upcoming catalyst, keyRisk, and real source domains.

6. Top 3 Stocks with High Downside Risk (Bearish Watchlist) — "bearishStocks" (exactly 3)
- Identify 3 liquid U.S.-listed stocks facing near-term headwinds, valuation pressure, guidance risk, or negative catalysts.
- For each: ticker, company, sector, latest verified closing price, recent move, 2-sentence bearish thesis & catalyst, keyRisk (upside risk that could prove the call wrong), and real source domains.

Rules:
- Cite real news/data domains (e.g., "reuters.com", "cnbc.com", "bloomberg.com", "marketwatch.com", "wsj.com", "sec.gov") in every "sources" array — NEVER include "vertexaisearch.cloud.google.com".
- Ensure no ticker appears in both bullishStocks and bearishStocks.
- Keep the tone objective, concise, and data-driven, and include a one-line informational-only disclaimer.`;
}

// -------------------- Validation & History Management --------------------

export function validateAndNormalizeReport({
  apiResult,
  todayIso,
  generatedAt = new Date().toISOString(),
}) {
  const errors = [];

  if (!apiResult?.groundingQueries || apiResult.groundingQueries.length === 0) {
    return {
      ok: false,
      errors: ['Antigravity CLI did not execute live web search (groundingQueries empty).'],
    };
  }

  const raw = apiResult?.parsed;
  if (!raw || typeof raw !== 'object') {
    return { ok: false, errors: ['Missing parsed JSON report.'] };
  }

  const asOfSession = String(raw.asOfSession || '').trim();
  if (!asOfSession) errors.push('Missing asOfSession.');

  const snapshot = Array.isArray(raw.snapshot)
    ? raw.snapshot
        .map((m) => ({
          name: String(m?.name || '').trim(),
          value: String(m?.value || '').trim(),
          change: String(m?.change || '').trim(),
          direction: ['up', 'down', 'flat'].includes(m?.direction) ? m.direction : 'flat',
          takeaway: String(m?.takeaway || '').trim(),
        }))
        .filter((m) => m.name && m.value && m.takeaway)
    : [];
  if (snapshot.length < 4) {
    errors.push(`Expected at least 4 snapshot items, got ${snapshot.length}.`);
  }

  const topNews = Array.isArray(raw.topNews)
    ? raw.topNews.map((n) => ({
        headline: String(n?.headline || '').trim(),
        summary: String(n?.summary || '').trim(),
        marketImpact: String(n?.marketImpact || '').trim(),
        date: String(n?.date || '').trim() || todayIso,
        sources: uniqueValidDomains(n?.sources || []),
      }))
    : [];
  if (topNews.length !== 3) {
    errors.push(`Expected 3 topNews items, got ${topNews.length}.`);
  } else if (topNews.some((n) => !n.headline || !n.summary || !n.marketImpact || n.sources.length < 1)) {
    errors.push('Every topNews item must have headline, summary, marketImpact, and >= 1 valid domain.');
  }

  const weekAhead = Array.isArray(raw.weekAhead)
    ? raw.weekAhead.map((w) => ({
        event: String(w?.event || '').trim(),
        dateAndTime: String(w?.dateAndTime || '').trim(),
        expectation: String(w?.expectation || '').trim(),
        impact: String(w?.impact || '').trim(),
        sources: uniqueValidDomains(w?.sources || []),
      }))
    : [];
  if (weekAhead.length !== 3) {
    errors.push(`Expected 3 weekAhead items, got ${weekAhead.length}.`);
  } else if (weekAhead.some((w) => !w.event || !w.dateAndTime || !w.expectation || !w.impact)) {
    errors.push('Every weekAhead item must have event, dateAndTime, expectation, and impact.');
  }

  const sent = raw.sentiment || {};
  const rating = String(sent.rating || '').trim();
  const confidence = String(sent.confidence || '').trim();
  const drivers = Array.isArray(sent.drivers)
    ? sent.drivers.map((d) => String(d || '').trim()).filter(Boolean)
    : [];
  const invalidationRisk = String(sent.invalidationRisk || '').trim();
  if (!VALID_RATINGS.includes(rating)) errors.push(`Invalid sentiment rating: "${rating}".`);
  if (!VALID_CONFIDENCE.includes(confidence)) errors.push(`Invalid confidence: "${confidence}".`);
  if (drivers.length < 2) errors.push(`Expected >= 2 sentiment drivers, got ${drivers.length}.`);
  if (!invalidationRisk) errors.push('Missing sentiment.invalidationRisk.');

  const normalizeStocks = (list, label) => {
    const out = [];
    for (const s of Array.isArray(list) ? list : []) {
      const ticker = String(s?.ticker || '').toUpperCase().trim();
      const item = {
        ticker,
        company: String(s?.company || '').trim(),
        sector: String(s?.sector || '').trim() || 'Equities',
        price: String(s?.price || '').trim(),
        move: String(s?.move || '').trim(),
        thesis: String(s?.thesis || '').trim(),
        keyRisk: String(s?.keyRisk || '').trim(),
        sources: uniqueValidDomains(s?.sources || []),
      };
      if (!/^[A-Z0-9.\-]{1,6}$/.test(ticker)) {
        errors.push(`Invalid ticker "${ticker}" in ${label}.`);
      }
      if (!item.company || !item.price || !item.thesis || !item.keyRisk || item.sources.length < 1) {
        errors.push(`Incomplete ${label} entry for "${ticker || 'unknown'}" or missing source domain.`);
      }
      out.push(item);
    }
    if (out.length !== 3) {
      errors.push(`Expected 3 ${label} entries, got ${out.length}.`);
    }
    return out;
  };

  const bullishStocks = normalizeStocks(raw.bullishStocks, 'bullishStocks');
  const bearishStocks = normalizeStocks(raw.bearishStocks, 'bearishStocks');

  const allTickers = [...bullishStocks, ...bearishStocks].map((s) => s.ticker).filter(Boolean);
  if (new Set(allTickers).size !== allTickers.length) {
    errors.push('Duplicate or overlapping ticker found across bullishStocks and bearishStocks.');
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    report: {
      date: todayIso,
      asOfSession,
      generatedAt,
      snapshot,
      topNews,
      weekAhead,
      sentiment: {
        rating,
        confidence,
        horizon: String(sent.horizon || '').trim() || 'Next 7 days',
        drivers,
        invalidationRisk,
      },
      bullishStocks,
      bearishStocks,
      disclaimer:
        String(raw.disclaimer || '').trim() ||
        'This summary is automated market research and commentary for informational purposes only and is not personalized financial or investment advice.',
    },
  };
}

export function upsertReport(reports, newReport, maxReports = MAX_REPORTS) {
  const filtered = (reports || []).filter((r) => r.date !== newReport.date);
  filtered.push(newReport);
  filtered.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  return filtered.slice(0, maxReports);
}

export function prependStockChangelog(existingMd, todayIso, report) {
  const bull = report.bullishStocks.map((s) => s.ticker).join(', ');
  const bear = report.bearishStocks.map((s) => s.ticker).join(', ');
  const bullets = [
    `- **Daily report (${report.asOfSession}):** Sentiment **${report.sentiment.rating}** (${report.sentiment.confidence} confidence) | Bullish: ${bull} | Bearish: ${bear}`,
  ];
  const blockBody = `### Stock Market\n${bullets.join('\n')}`;
  const heading = `## ${todayIso}`;

  if (existingMd.includes(heading)) {
    const idx = existingMd.indexOf(heading);
    const afterHeading = idx + heading.length;
    const nextSection = existingMd.indexOf('\n## ', afterHeading);
    const insertAt = nextSection === -1 ? existingMd.length : nextSection;
    const before = existingMd.slice(0, insertAt).replace(/\s*$/, '');
    const after = existingMd.slice(insertAt);
    return `${before}\n\n${blockBody}\n${after}`;
  }

  const firstSectionIdx = existingMd.indexOf('\n## ');
  const section = `${heading}\n\n${blockBody}\n`;
  if (firstSectionIdx === -1) {
    return `${existingMd.replace(/\s*$/, '')}\n\n${section}`;
  }
  const head = existingMd.slice(0, firstSectionIdx).replace(/\s*$/, '');
  const tail = existingMd.slice(firstSectionIdx + 1);
  return `${head}\n\n${section}\n${tail}`;
}

// -------------------- Main Orchestrator --------------------

export async function main(argv = process.argv.slice(2), rootDir = DEFAULT_ROOT) {
  const opts = parseArgs(argv);
  const todayIso = getTodayIso();
  const timestamp = getTimestamp();

  const dataPath = path.join(rootDir, 'data', 'stock_market.js');
  const changelogPath = path.join(rootDir, 'CHANGELOG.md');
  const backupDir = path.join(rootDir, 'data', 'backups');
  const logsDir = path.join(rootDir, 'logs');

  const agyBin = opts.agyBin || DEFAULT_AGY_BIN;
  try {
    fs.accessSync(agyBin, fs.constants.X_OK);
  } catch {
    throw new Error(`Antigravity CLI (agy) binary not executable at: ${agyBin}`);
  }

  const { data: originalData, headerComment } = loadStockFile(dataPath);
  const workingData = structuredClone(originalData);

  console.log(
    `[${timestamp}] Generating daily stock market summary (${todayIso}, maxReports=${opts.maxReports}, dryRun=${opts.dryRun})`
  );

  let apiResult;
  try {
    apiResult = await callAgy({
      agyBin,
      model: opts.model,
      prompt: buildStockPrompt(todayIso),
      jsonSchema: STOCK_REPORT_SCHEMA,
      printTimeout: opts.printTimeout,
    });
  } catch (err) {
    if (err.isAuthError) {
      console.error(`ERROR: ${err.message}`);
      console.log('AUTH_REQUIRED=1');
      process.exitCode = 3;
      return null;
    }
    throw err;
  }

  const validation = validateAndNormalizeReport({
    apiResult,
    todayIso,
    generatedAt: new Date().toISOString(),
  });

  if (!validation.ok) {
    if (!opts.dryRun) {
      fs.mkdirSync(logsDir, { recursive: true });
      const proposalPath = path.join(logsDir, `stocks-proposal-${timestamp}.json`);
      fs.writeFileSync(
        proposalPath,
        `${JSON.stringify({ timestamp, todayIso, errors: validation.errors, raw: apiResult?.parsed }, null, 2)}\n`,
        'utf8'
      );
      console.error(`Saved invalid report proposal to ${proposalPath}`);
    }
    const notice = `Stock Market review needed: ${validation.errors[0]}`;
    console.error(`VALIDATION ERRORS: ${validation.errors.join(' | ')}`);
    console.log(`SUMMARY_NOTIFICATION=${notice}`);
    process.exitCode = 2;
    return null;
  }

  const report = validation.report;
  const bullTickers = report.bullishStocks.map((s) => s.ticker).join(',');
  const bearTickers = report.bearishStocks.map((s) => s.ticker).join(',');

  if (opts.dryRun) {
    console.log(JSON.stringify(report, null, 2));
    console.log(
      `SUMMARY_NOTIFICATION=Stock Market dry run (${report.sentiment.rating} | +${bullTickers} -${bearTickers})`
    );
    return report;
  }

  workingData.lastUpdated = todayIso;
  workingData.maxReports = opts.maxReports;
  workingData.reports = upsertReport(workingData.reports, report, opts.maxReports);

  fs.mkdirSync(backupDir, { recursive: true });
  const backupPath = path.join(backupDir, `stock_market.${timestamp}.js`);
  fs.copyFileSync(dataPath, backupPath);

  const tmpPath = `${dataPath}.tmp`;
  fs.writeFileSync(tmpPath, serializeStockFile(workingData, headerComment), 'utf8');
  try {
    loadStockFile(tmpPath);
  } catch (err) {
    fs.rmSync(tmpPath, { force: true });
    throw new Error(`Validation failed after serialize; original untouched: ${err.message}`);
  }
  fs.renameSync(tmpPath, dataPath);

  const existingMd = fs.existsSync(changelogPath)
    ? fs.readFileSync(changelogPath, 'utf8')
    : '# Changelog\n\nAll notable changes to the hello_web data pages. Newest first.\n';
  fs.writeFileSync(changelogPath, prependStockChangelog(existingMd, todayIso, report), 'utf8');

  if (!opts.noCommit) {
    const status = execFileSync(
      'git',
      ['-C', rootDir, 'status', '--porcelain', '--', 'data/stock_market.js', 'CHANGELOG.md'],
      { encoding: 'utf8' }
    ).trim();
    if (status) {
      execFileSync(
        'git',
        ['-C', rootDir, 'add', 'data/stock_market.js', 'CHANGELOG.md'],
        { stdio: 'inherit' }
      );
      execFileSync(
        'git',
        ['-C', rootDir, 'commit', '-m', `Daily stock market summary ${todayIso}: ${report.sentiment.rating}`],
        { stdio: 'inherit' }
      );
    }
  }

  console.log(
    `SUMMARY_NOTIFICATION=Stock Market (${todayIso}): ${report.sentiment.rating} | +${bullTickers} -${bearTickers}`
  );
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch((err) => {
    console.error(`ERROR: ${err.stack || err.message}`);
    process.exit(1);
  });
}
