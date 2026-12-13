#!/usr/bin/env node
/**
 * Weekly auto-updater for data/seattle_events.js using the Antigravity CLI (agy)
 * in headless stream-json mode with a rolling 4-week Puget Sound window.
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
  daysBetween,
  normalizeDomain,
  uniqueValidDomains,
  normalizeName,
  callAgy,
} from './lib/agy_client.mjs';

export const DEFAULT_WINDOW_DAYS = 28;
export const MAX_NEW_EVENTS_PER_RUN = 15;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ROOT = path.resolve(__dirname, '..');

// -------------------- Helpers --------------------

export function isValidIsoDate(s) {
  if (!s || typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map((n) => Number.parseInt(n, 10));
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function addDaysIso(iso, days) {
  const [y, m, d] = iso.split('-').map((n) => Number.parseInt(n, 10));
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function parseArgs(argv) {
  const opts = {
    dryRun: false,
    windowDays: DEFAULT_WINDOW_DAYS,
    skipVerify: false,
    noCommit: false,
    model: DEFAULT_MODEL,
    agyBin: DEFAULT_AGY_BIN,
    printTimeout: '5m',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--skip-verify') opts.skipVerify = true;
    else if (arg === '--skip-discovery') {
      // Flag intended for weekly_update.mjs; ignored cleanly in combined runs.
    } else if (arg === '--no-commit') opts.noCommit = true;
    else if (arg === '--window-days' && argv[i + 1]) {
      const n = Number.parseInt(argv[++i], 10);
      if (Number.isFinite(n) && n >= 7 && n <= 90) opts.windowDays = n;
    } else if ((arg === '--limit' || arg === '--batch-size') && argv[i + 1]) {
      i += 1; // Consumed cleanly in combined runs.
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

export function loadEventsFile(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const commentMatch = raw.match(/^(\/\*[\s\S]*?\*\/)\s*/);
  const headerComment = commentMatch ? commentMatch[1] : '';

  const context = { window: {} };
  vm.runInNewContext(raw, context, { filename: filePath, timeout: 2000 });
  const data = context.window?.SEATTLE_EVENTS_DATA;

  if (!data || !Array.isArray(data.events)) {
    throw new Error(`Invalid SEATTLE_EVENTS_DATA structure in ${filePath}`);
  }
  return { data, headerComment };
}

export function serializeEventsFile(data, headerComment) {
  const dated = data.events
    .filter((e) => e.kind === 'dated')
    .sort(
      (a, b) =>
        (a.startDate || '').localeCompare(b.startDate || '') ||
        a.title.localeCompare(b.title)
    );
  const seasonal = data.events
    .filter((e) => e.kind !== 'dated')
    .sort(
      (a, b) =>
        (a.endDate || '').localeCompare(b.endDate || '') ||
        a.title.localeCompare(b.title)
    );

  let body = '';
  if (dated.length) {
    body += '\n    // ---------- Dated Events ----------\n';
    body += dated.map((e) => `    ${JSON.stringify(e)},`).join('\n') + '\n';
  }
  if (seasonal.length) {
    body += '\n    // ---------- Seasonal & Ongoing ----------\n';
    body += seasonal.map((e) => `    ${JSON.stringify(e)},`).join('\n') + '\n';
  }

  const header = headerComment ? `${headerComment}\n` : '';
  return `${header}window.SEATTLE_EVENTS_DATA = {
  lastUpdated: '${data.lastUpdated}',
  windowStart: '${data.windowStart}',
  windowEnd: '${data.windowEnd}',

  events: [${body}  ],
};
`;
}

export function isValidEventUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const u = new URL(rawUrl.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    if (u.hostname.toLowerCase() === 'vertexaisearch.cloud.google.com') return false;
    return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(u.hostname);
  } catch {
    return false;
  }
}

export function pruneExpiredEvents(events, todayIso) {
  const kept = [];
  const expired = [];
  for (const ev of events) {
    if (ev.endDate && isValidIsoDate(ev.endDate) && ev.endDate < todayIso) {
      expired.push(ev);
    } else {
      kept.push(ev);
    }
  }
  return { kept, expired };
}

export function isDuplicateEvent(candidate, existingEvents) {
  const candNorm = normalizeName(candidate?.title);
  const candCompact = candNorm.replace(/\s+/g, '');
  if (!candCompact) return false;

  for (const ex of existingEvents) {
    const exNorm = normalizeName(ex.title);
    const exCompact = exNorm.replace(/\s+/g, '');
    if (!exCompact) continue;

    let titleMatches = candCompact === exCompact;
    if (!titleMatches) {
      const shorter = candNorm.length <= exNorm.length ? candNorm : exNorm;
      const longer = candNorm.length <= exNorm.length ? exNorm : candNorm;
      const shorterCompact = shorter.replace(/\s+/g, '');
      if (shorterCompact.length >= 6 && longer.startsWith(`${shorter} `)) {
        titleMatches = true;
      }
    }
    if (!titleMatches) continue;

    if (ex.kind === 'seasonal' || candidate.kind === 'seasonal') {
      return true;
    }

    if (
      isValidIsoDate(candidate.startDate) &&
      isValidIsoDate(candidate.endDate) &&
      isValidIsoDate(ex.startDate) &&
      isValidIsoDate(ex.endDate)
    ) {
      // Overlap or within 3 days
      const gapA = daysBetween(ex.endDate, candidate.startDate);
      const gapB = daysBetween(candidate.endDate, ex.startDate);
      if (gapA <= 3 && gapB <= 3) return true;
    } else {
      return true;
    }
  }
  return false;
}

// -------------------- Step A: Verify Surviving Events --------------------

export const VERIFY_EVENTS_SCHEMA = {
  type: 'object',
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          status: { type: 'string', enum: ['active', 'canceled', 'unknown'] },
          startDate: { type: 'string' },
          endDate: { type: 'string' },
          dateDisplay: { type: 'string' },
          location: { type: 'string' },
          costAndParking: { type: 'string' },
          url: { type: 'string' },
          note: { type: 'string' },
          evidenceDomains: { type: 'array', items: { type: 'string' } },
          confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
        },
        required: [
          'title',
          'status',
          'startDate',
          'endDate',
          'dateDisplay',
          'location',
          'costAndParking',
          'url',
          'note',
          'evidenceDomains',
          'confidence',
        ],
      },
    },
  },
  required: ['results'],
};

export function buildVerifyEventsPrompt(events, todayIso) {
  const input = events.map((e) => ({
    title: e.title,
    kind: e.kind,
    startDate: e.startDate,
    endDate: e.endDate,
    dateDisplay: e.dateDisplay,
    location: e.location,
    url: e.url,
  }));

  return `Today is ${todayIso}. Use your web search tool (search_web) to verify whether these upcoming Greater Seattle / Puget Sound events are still scheduled as listed, or if any were canceled, postponed, or changed dates/venue/URL.

Important constraints:
- Do NOT edit any files or run any shell commands — only use web search and return JSON matching the schema.
- Return one entry in "results" with the exact "title" for each event.
- Set status to:
  * "active" if still scheduled/open.
  * "canceled" ONLY if live search confirms the event was canceled or permanently ended early.
  * "unknown" if you cannot confirm.
- Never guess URLs or dates — return "" for any field you cannot verify or that is unchanged.
- Include only real source domains in "evidenceDomains" (never "vertexaisearch.cloud.google.com").

Events to verify:
${JSON.stringify(input, null, 2)}`;
}

function appendNote(existing, addition) {
  const add = String(addition || '').trim();
  if (!add) return existing || '';
  if (!existing) return add;
  if (existing.toLowerCase().includes(add.toLowerCase())) return existing;
  return `${existing} ${add}`.trim();
}

function mergeSources(existingSources, newDomains) {
  const parts = String(existingSources || '')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
  const seen = new Set(parts.map((p) => normalizeDomain(p) || p.toLowerCase()));
  for (const d of newDomains) {
    if (!seen.has(d)) {
      seen.add(d);
      parts.push(d);
    }
  }
  return parts.join('; ');
}

export function applyEventVerifications({ data, apiResult, todayIso }) {
  const report = { canceled: [], updated: [], warnings: [] };

  if (!apiResult?.groundingQueries || apiResult.groundingQueries.length === 0) {
    report.warnings.push('Skipped event verification: Antigravity CLI did not execute live web search.');
    return report;
  }

  const results = Array.isArray(apiResult?.parsed?.results) ? apiResult.parsed.results : [];
  const byTitle = new Map(results.map((r) => [String(r.title || '').toLowerCase(), r]));

  for (let i = data.events.length - 1; i >= 0; i -= 1) {
    const ev = data.events[i];
    const item = byTitle.get(ev.title.toLowerCase());
    if (!item) continue;

    const domains = uniqueValidDomains(item.evidenceDomains || []);
    const canEdit = item.confidence === 'high' && domains.length >= 1;
    const canCancel = item.confidence === 'high' && domains.length >= 2;

    if (item.status === 'canceled') {
      if (canCancel) {
        data.events.splice(i, 1);
        report.canceled.push({ title: ev.title, domains });
      } else {
        ev.verified = false;
        const warn = '⚠ Possible cancellation — verify before attending.';
        const nextNote = appendNote(ev.note, warn);
        if (nextNote !== ev.note) {
          ev.note = nextNote;
          report.updated.push({ title: ev.title, changes: [warn], domains });
        }
      }
      continue;
    }

    if (item.status === 'active') {
      ev.lastChecked = todayIso;
      const changes = [];
      if (canEdit) {
        const nextDateDisplay = String(item.dateDisplay || '').trim();
        const nextLocation = String(item.location || '').trim();
        const nextCost = String(item.costAndParking || '').trim();
        const nextUrl = String(item.url || '').trim();
        const nextStart = String(item.startDate || '').trim();
        const nextEnd = String(item.endDate || '').trim();

        if (nextDateDisplay && nextDateDisplay !== ev.dateDisplay) {
          changes.push(`dateDisplay updated`);
          ev.dateDisplay = nextDateDisplay;
        }
        if (nextLocation && nextLocation !== ev.location) {
          changes.push(`location updated`);
          ev.location = nextLocation;
        }
        if (nextCost && nextCost !== ev.costAndParking) {
          changes.push(`cost/parking updated`);
          ev.costAndParking = nextCost;
        }
        if (isValidEventUrl(nextUrl) && nextUrl !== ev.url) {
          changes.push(`url updated`);
          ev.url = nextUrl;
        }
        if (
          isValidIsoDate(nextStart) &&
          isValidIsoDate(nextEnd) &&
          nextEnd >= nextStart &&
          (nextStart !== ev.startDate || nextEnd !== ev.endDate)
        ) {
          changes.push(`dates: ${ev.startDate}..${ev.endDate} -> ${nextStart}..${nextEnd}`);
          ev.startDate = nextStart;
          ev.endDate = nextEnd;
        }
        if (domains.length > 0) {
          ev.sources = mergeSources(ev.sources, domains);
        }
      }
      if (changes.length > 0) {
        report.updated.push({ title: ev.title, changes, domains });
      }
    }
  }

  return report;
}

// -------------------- Step B: Discover Upcoming Events --------------------

export const DISCOVER_EVENTS_SCHEMA = {
  type: 'object',
  properties: {
    newEvents: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          kind: { type: 'string', enum: ['dated', 'seasonal'] },
          startDate: { type: 'string' },
          endDate: { type: 'string' },
          dateDisplay: { type: 'string' },
          location: { type: 'string' },
          region: { type: 'string', enum: ['seattle', 'eastside', 'north', 'south'] },
          admission: { type: 'string', enum: ['free', 'paid', 'mixed'] },
          priceBadge: { type: 'string' },
          categories: { type: 'array', items: { type: 'string' } },
          description: { type: 'string' },
          costAndParking: { type: 'string' },
          url: { type: 'string' },
          linkLabel: { type: 'string' },
          evidenceDomains: { type: 'array', items: { type: 'string' } },
          confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
        },
        required: [
          'title',
          'kind',
          'startDate',
          'endDate',
          'dateDisplay',
          'location',
          'region',
          'admission',
          'priceBadge',
          'categories',
          'description',
          'costAndParking',
          'url',
          'linkLabel',
          'evidenceDomains',
          'confidence',
        ],
      },
    },
  },
  required: ['newEvents'],
};

export function buildDiscoverEventsPrompt({ data, todayIso, windowEndIso }) {
  const existingTitles = data.events.map((e) => `${e.title} (${e.startDate}..${e.endDate})`);

  return `Today is ${todayIso}. Use your web search tool (search_web) to curate upcoming fun events in the broader Greater Seattle / Puget Sound region for the next 4 weeks (${todayIso} through ${windowEndIso}).

Important constraints:
- Do NOT edit any files or run any shell commands — only use web search and return JSON matching the schema.
- Geographic scope (broader Puget Sound):
  * Seattle (all neighborhoods) — region: "seattle"
  * Eastside (Bellevue, Kirkland, Redmond, Bothell, Kenmore, Issaquah, Woodinville, Renton) — region: "eastside"
  * North / Snohomish County (Lynnwood, Edmonds, Everett, Stanwood, Mukilteo, Snohomish) — region: "north"
  * South / West Puget Sound (Tukwila, Kent, Auburn, Tacoma, Puyallup, Bainbridge) — region: "south"
- Aim for up to 12 new events across the 4-week window, balancing:
  * Dated one-off/weekend events (kind: "dated") AND ongoing pop-ups/exhibits/festivals (kind: "seasonal")
  * Free events (admission: "free") AND reasonably priced ticketed events (admission: "paid" or "mixed")
  * Seattle AND Eastside / North / South regional picks
  * Variety of categories: seasonal/holiday or cultural festivals, live music, comedy, sports, art/museum exhibits, food & markets, family, outdoor/nature.
- Every event MUST have real verified YYYY-MM-DD "startDate" and "endDate" (with endDate >= ${todayIso} and startDate <= ${windowEndIso}), an accurate "url" from search results (never "vertexaisearch.cloud.google.com"), and real "evidenceDomains".
- Do NOT repeat any event already listed in existingEvents.

existingEvents:
${JSON.stringify(existingTitles, null, 2)}`;
}

export function applyDiscoveredEvents({ data, apiResult, todayIso, windowEndIso }) {
  const result = { added: [], warnings: [] };

  if (!apiResult?.groundingQueries || apiResult.groundingQueries.length === 0) {
    result.warnings.push('Skipped event discovery: Antigravity CLI did not execute live web search.');
    return result;
  }

  const candidates = Array.isArray(apiResult?.parsed?.newEvents)
    ? apiResult.parsed.newEvents.slice(0, MAX_NEW_EVENTS_PER_RUN)
    : [];

  for (const cand of candidates) {
    const domains = uniqueValidDomains(cand.evidenceDomains || []);
    if (cand.confidence !== 'high' || domains.length < 1) continue;

    const title = String(cand.title || '').trim();
    const dateDisplay = String(cand.dateDisplay || '').trim();
    const location = String(cand.location || '').trim();
    const description = String(cand.description || '').trim();
    if (!title || !dateDisplay || !location || !description) continue;

    const startDate = String(cand.startDate || '').trim();
    const endDate = String(cand.endDate || '').trim();
    if (!isValidIsoDate(startDate) || !isValidIsoDate(endDate)) continue;
    if (endDate < todayIso || endDate < startDate || startDate > windowEndIso) continue;

    const url = String(cand.url || '').trim();
    if (!isValidEventUrl(url)) continue;

    const kind = cand.kind === 'seasonal' ? 'seasonal' : 'dated';
    const candidateObj = {
      title,
      kind,
      startDate,
      endDate,
    };
    if (isDuplicateEvent(candidateObj, data.events)) continue;

    const region = ['seattle', 'eastside', 'north', 'south'].includes(cand.region)
      ? cand.region
      : 'eastside';
    const admission = ['free', 'paid', 'mixed'].includes(cand.admission)
      ? cand.admission
      : 'paid';
    const categories = (Array.isArray(cand.categories) ? cand.categories : [])
      .map((c) => String(c || '').trim())
      .filter(Boolean)
      .slice(0, 2);

    const entry = {
      title,
      kind,
      startDate,
      endDate,
      dateDisplay,
      location,
      region,
      admission,
      priceBadge:
        String(cand.priceBadge || '').trim() ||
        (admission === 'free' ? 'Free' : 'Ticketed'),
      categories: categories.length ? categories : ['Local Event'],
      description,
      costAndParking: String(cand.costAndParking || '').trim() || 'See official event page for details.',
      url,
      linkLabel: String(cand.linkLabel || '').trim() || 'Event Details',
      sources: domains.join('; '),
      verified: true,
      note: '',
      lastChecked: todayIso,
    };

    data.events.push(entry);
    result.added.push({ title: entry.title, kind: entry.kind, startDate, endDate, domains });
  }

  return result;
}

// -------------------- Changelog & Orchestrator --------------------

export function prependEventsChangelog(existingMd, todayIso, report) {
  const bullets = [];
  if (report.expired.length > 0) {
    bullets.push(
      `- **Expired (pruned):** ${report.expired.map((e) => e.title).join(', ')}`
    );
  }
  for (const c of report.canceled) {
    bullets.push(
      `- **Canceled (removed):** ${c.title} (sources: ${c.domains.join(', ')})`
    );
  }
  for (const u of report.updated) {
    bullets.push(
      `- **Updated:** ${u.title} — ${u.changes.join('; ')} (sources: ${u.domains.join(', ') || 'search'})`
    );
  }
  for (const a of report.added) {
    bullets.push(
      `- **Added (${a.kind}):** ${a.title} (${a.startDate}..${a.endDate}; sources: ${a.domains.join(', ')})`
    );
  }
  if (bullets.length === 0) {
    bullets.push(`- **Verified:** Checked upcoming events; no changes needed.`);
  }

  const blockBody = `### Seattle Events\n${bullets.join('\n')}`;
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

export async function main(argv = process.argv.slice(2), rootDir = DEFAULT_ROOT) {
  const opts = parseArgs(argv);
  const todayIso = getTodayIso();
  const windowEndIso = addDaysIso(todayIso, opts.windowDays);
  const timestamp = getTimestamp();

  const dataPath = path.join(rootDir, 'data', 'seattle_events.js');
  const changelogPath = path.join(rootDir, 'CHANGELOG.md');
  const backupDir = path.join(rootDir, 'data', 'backups');
  const logsDir = path.join(rootDir, 'logs');

  const agyBin = opts.agyBin || DEFAULT_AGY_BIN;
  try {
    fs.accessSync(agyBin, fs.constants.X_OK);
  } catch {
    throw new Error(`Antigravity CLI (agy) binary not executable at: ${agyBin}`);
  }

  const { data: originalData, headerComment } = loadEventsFile(dataPath);
  const workingData = structuredClone(originalData);

  const pruned = pruneExpiredEvents(workingData.events, todayIso);
  workingData.events = pruned.kept;

  const aggregate = {
    expired: pruned.expired.map((e) => ({ title: e.title, endDate: e.endDate })),
    canceled: [],
    updated: [],
    added: [],
    warnings: [],
  };

  console.log(
    `[${timestamp}] Events update (${todayIso}..${windowEndIso}, kept=${workingData.events.length}, expired=${aggregate.expired.length}, dryRun=${opts.dryRun})`
  );

  if (!opts.skipVerify && workingData.events.length > 0) {
    try {
      const verifyResult = await callAgy({
        agyBin,
        model: opts.model,
        prompt: buildVerifyEventsPrompt(workingData.events, todayIso),
        jsonSchema: VERIFY_EVENTS_SCHEMA,
        printTimeout: opts.printTimeout,
      });
      const res = applyEventVerifications({
        data: workingData,
        apiResult: verifyResult,
        todayIso,
      });
      aggregate.canceled.push(...res.canceled);
      aggregate.updated.push(...res.updated);
      aggregate.warnings.push(...res.warnings);
    } catch (err) {
      if (err.isAuthError) {
        console.error(`ERROR: ${err.message}`);
        console.log('AUTH_REQUIRED=1');
        process.exitCode = 3;
        return aggregate;
      }
      const msg = `Event verification failed (${err.message}); skipping.`;
      console.warn(msg);
      aggregate.warnings.push(msg);
    }
  }

  try {
    const discResult = await callAgy({
      agyBin,
      model: opts.model,
      prompt: buildDiscoverEventsPrompt({ data: workingData, todayIso, windowEndIso }),
      jsonSchema: DISCOVER_EVENTS_SCHEMA,
      printTimeout: opts.printTimeout,
    });
    const res = applyDiscoveredEvents({
      data: workingData,
      apiResult: discResult,
      todayIso,
      windowEndIso,
    });
    aggregate.added.push(...res.added);
    aggregate.warnings.push(...res.warnings);
  } catch (err) {
    if (err.isAuthError) {
      console.error(`ERROR: ${err.message}`);
      console.log('AUTH_REQUIRED=1');
      process.exitCode = 3;
      return aggregate;
    }
    const msg = `Event discovery failed (${err.message}); skipping.`;
    console.warn(msg);
    aggregate.warnings.push(msg);
  }

  for (const w of aggregate.warnings) {
    console.warn(`WARN: ${w}`);
  }

  if (workingData.events.length === 0) {
    if (!opts.dryRun) {
      fs.mkdirSync(logsDir, { recursive: true });
      const proposalPath = path.join(logsDir, `events-proposal-${timestamp}.json`);
      fs.writeFileSync(
        proposalPath,
        `${JSON.stringify({ timestamp, todayIso, windowEndIso, ...aggregate }, null, 2)}\n`,
        'utf8'
      );
      console.log(`Saved empty-events proposal to ${proposalPath}`);
    }
    const notice = `Events review needed: 0 events remaining (see logs/events-proposal-${timestamp}.json)`;
    console.log(`SUMMARY_NOTIFICATION=${notice}`);
    process.exitCode = 2;
    return aggregate;
  }

  const summaryStr = `+${aggregate.added.length} -${aggregate.expired.length} expired -${aggregate.canceled.length} canceled ~${aggregate.updated.length}`;

  if (opts.dryRun) {
    console.log(JSON.stringify(aggregate, null, 2));
    console.log(
      `SUMMARY_NOTIFICATION=Events dry run (${summaryStr}, total ${workingData.events.length})`
    );
    return aggregate;
  }

  workingData.lastUpdated = todayIso;
  workingData.windowStart = todayIso;
  workingData.windowEnd = windowEndIso;

  fs.mkdirSync(backupDir, { recursive: true });
  const backupPath = path.join(backupDir, `seattle_events.${timestamp}.js`);
  fs.copyFileSync(dataPath, backupPath);

  const tmpPath = `${dataPath}.tmp`;
  const serialized = serializeEventsFile(workingData, headerComment);
  fs.writeFileSync(tmpPath, serialized, 'utf8');
  try {
    loadEventsFile(tmpPath);
  } catch (err) {
    fs.rmSync(tmpPath, { force: true });
    throw new Error(`Validation failed after serialize; original untouched: ${err.message}`);
  }
  fs.renameSync(tmpPath, dataPath);

  const existingMd = fs.existsSync(changelogPath)
    ? fs.readFileSync(changelogPath, 'utf8')
    : '# Changelog\n\nAll notable changes to the hello_web data pages. Newest first.\n';
  const nextMd = prependEventsChangelog(existingMd, todayIso, aggregate);
  fs.writeFileSync(changelogPath, nextMd, 'utf8');

  if (!opts.noCommit) {
    const status = execFileSync(
      'git',
      ['-C', rootDir, 'status', '--porcelain', '--', 'data/seattle_events.js', 'CHANGELOG.md'],
      { encoding: 'utf8' }
    ).trim();
    if (status) {
      execFileSync(
        'git',
        ['-C', rootDir, 'add', 'data/seattle_events.js', 'CHANGELOG.md'],
        { stdio: 'inherit' }
      );
      execFileSync(
        'git',
        ['-C', rootDir, 'commit', '-m', `Weekly events update ${todayIso}: ${summaryStr}`],
        { stdio: 'inherit' }
      );
    }
  }

  console.log(
    `SUMMARY_NOTIFICATION=Events updated (${summaryStr}, total ${workingData.events.length})`
  );
  return aggregate;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch((err) => {
    console.error(`ERROR: ${err.stack || err.message}`);
    process.exit(1);
  });
}
