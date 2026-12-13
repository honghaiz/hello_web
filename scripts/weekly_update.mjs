#!/usr/bin/env node
/**
 * Weekly auto-updater for data/asian_businesses.js using the Antigravity CLI (agy)
 * in headless stream-json mode with live web search and strict safety checks.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const ALLOWED_CITIES = [
  'Seattle',
  'Bellevue',
  'Kirkland',
  'Bothell',
  'Kenmore',
  'Redmond',
  'Lynnwood',
  'Renton',
];

export const MAX_AUTO_REMOVALS = 3;
export const UNKNOWN_COOLDOWN_DAYS = 14;
export const DEFAULT_MODEL = process.env.AGY_MODEL || '';
export const DEFAULT_AGY_BIN =
  process.env.AGY_BIN || path.join(os.homedir(), '.local', 'bin', 'agy');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ROOT = path.resolve(__dirname, '..');

// -------------------- Helpers --------------------

export function getTodayIso(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getTimestamp(now = new Date()) {
  const d = getTodayIso(now);
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');
  return `${d}_${hh}${mm}${ss}`;
}

export function daysBetween(isoA, isoB) {
  if (!isoA || !isoB) return Infinity;
  const a = Date.parse(`${isoA}T00:00:00Z`);
  const b = Date.parse(`${isoB}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return Infinity;
  return Math.floor((b - a) / 86_400_000);
}

export function parseArgs(argv) {
  const opts = {
    dryRun: false,
    limit: 25,
    batchSize: 5,
    skipDiscovery: false,
    noCommit: false,
    model: DEFAULT_MODEL,
    agyBin: DEFAULT_AGY_BIN,
    printTimeout: '5m',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--skip-discovery') opts.skipDiscovery = true;
    else if (arg === '--no-commit') opts.noCommit = true;
    else if (arg === '--limit' && argv[i + 1]) {
      const n = Number.parseInt(argv[++i], 10);
      if (Number.isFinite(n) && n >= 0) opts.limit = n;
    } else if (arg === '--batch-size' && argv[i + 1]) {
      const n = Number.parseInt(argv[++i], 10);
      if (Number.isFinite(n) && n >= 1) opts.batchSize = n;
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

export function loadDataFile(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const commentMatch = raw.match(/^(\/\*[\s\S]*?\*\/)\s*/);
  const headerComment = commentMatch ? commentMatch[1] : '';

  const context = { window: {} };
  vm.runInNewContext(raw, context, { filename: filePath, timeout: 2000 });
  const data = context.window?.ASIAN_BUSINESSES_DATA;

  if (
    !data ||
    !Array.isArray(data.categories) ||
    !Array.isArray(data.businesses) ||
    !Array.isArray(data.excluded)
  ) {
    throw new Error(`Invalid ASIAN_BUSINESSES_DATA structure in ${filePath}`);
  }
  return { data, headerComment };
}

export function serializeDataFile(data, headerComment) {
  const catOrder = new Map(data.categories.map((c, idx) => [c, idx]));
  const sorted = [...data.businesses].sort((a, b) => {
    const ca = catOrder.has(a.category) ? catOrder.get(a.category) : 999;
    const cb = catOrder.has(b.category) ? catOrder.get(b.category) : 999;
    return ca - cb || a.name.localeCompare(b.name);
  });

  let bizBody = '';
  let lastCat = null;
  for (const b of sorted) {
    if (b.category !== lastCat) {
      bizBody += `\n    // ---------- ${b.category} ----------\n`;
      lastCat = b.category;
    }
    bizBody += `    ${JSON.stringify(b)},\n`;
  }

  const catsJson = JSON.stringify(data.categories, null, 4).replace(/\n\]$/, '\n  ]');
  const excludedLines = data.excluded.map((e) => `    ${JSON.stringify(e)},`).join('\n');
  const header = headerComment ? `${headerComment}\n` : '';

  return `${header}window.ASIAN_BUSINESSES_DATA = {
  lastUpdated: '${data.lastUpdated}',

  categories: ${catsJson},

  businesses: [${bizBody}  ],

  excluded: [
${excludedLines}
  ],
};
`;
}

export function normalizeDomain(input) {
  if (!input || typeof input !== 'string') return '';
  let s = input.trim().toLowerCase();
  if (!s) return '';

  // Extract hostname if a URL was passed, or strip path/port from bare host strings.
  try {
    if (/^https?:\/\//.test(s)) {
      s = new URL(s).hostname.toLowerCase();
    } else if (s.includes('/') || s.includes(':')) {
      s = new URL(`https://${s}`).hostname.toLowerCase();
    }
  } catch {
    return '';
  }

  s = s.replace(/^www\./, '').replace(/\.$/, '');
  if (!s || s === 'vertexaisearch.cloud.google.com' || s === 'google.com') return '';
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(s)) return '';
  return s;
}

export function uniqueValidDomains(list) {
  const seen = new Set();
  for (const item of list || []) {
    const d = normalizeDomain(item);
    if (d) seen.add(d);
  }
  return [...seen];
}

export function normalizeName(name) {
  return String(name || '')
    .replace(/\([^)]*\)/g, ' ')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isDuplicateName(candidateName, existingNames) {
  const candNorm = normalizeName(candidateName);
  const candCompact = candNorm.replace(/\s+/g, '');
  if (!candCompact) return false;

  for (const existing of existingNames) {
    const exNorm = normalizeName(existing);
    const exCompact = exNorm.replace(/\s+/g, '');
    if (!exCompact) continue;
    if (candCompact === exCompact) return true;

    const shorter = candNorm.length <= exNorm.length ? candNorm : exNorm;
    const longer = candNorm.length <= exNorm.length ? exNorm : candNorm;
    const shorterCompact = shorter.replace(/\s+/g, '');
    if (shorterCompact.length >= 6 && longer.startsWith(`${shorter} `)) {
      return true;
    }
  }
  return false;
}

export function extractAllowedCity(address) {
  if (!address || typeof address !== 'string') return null;
  const parts = address
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length < 2) return null;

  let candidateCity = null;
  const waIdx = parts.findIndex((p) => /^WA(?:\s+\d{5}(?:-\d{4})?)?$/i.test(p));
  if (waIdx >= 1) {
    candidateCity = parts[waIdx - 1];
  } else {
    candidateCity = parts[parts.length - 1].replace(/\s+WA(?:\s+\d{5}(?:-\d{4})?)?$/i, '').trim();
  }

  const matched = ALLOWED_CITIES.find(
    (c) => c.toLowerCase() === candidateCity.toLowerCase()
  );
  return matched || null;
}

export function isIndianOrSouthAsian(item) {
  const text = [item?.culture, item?.subcategory, item?.name, item?.knownFor]
    .filter(Boolean)
    .join(' ');
  return /\b(indian|india|south\s+asian|hindu|sikh|punjabi|biryani|tandoori|dosa|chaat)\b/i.test(
    text
  );
}

export function isChineseOrTaiwanese(item) {
  const text = [item?.culture, item?.subcategory, item?.name].filter(Boolean).join(' ');
  return /\b(chinese|taiwanese|hong\s+kong|sichuan|szechuan|cantonese|hunan|shaanxi|shanghainese|dongbei|dim\s+sum)\b/i.test(
    text
  );
}

export function resolveCategory(rawCategory, categories) {
  const trimmed = String(rawCategory || '').trim();
  if (!trimmed) return null;

  const normalizeCat = (s) =>
    s
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();

  const target = normalizeCat(trimmed);
  const existing = (categories || []).find((c) => normalizeCat(c) === target);
  if (existing) return existing;

  if (
    trimmed.length >= 2 &&
    trimmed.length <= 40 &&
    /^[\p{L}\p{N} &,'’\/\-]+$/u.test(trimmed)
  ) {
    categories.push(trimmed);
    return trimmed;
  }
  return null;
}

export function isSeasonalOrEvent(business) {
  const text = [business?.note, business?.subcategory].filter(Boolean).join(' ');
  return /\b(seasonal|annual|recurring|event|varies)\b/i.test(text);
}

// -------------------- Check State & Rotation --------------------

export function loadCheckState(statePath) {
  try {
    const raw = fs.readFileSync(statePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.attempts) {
      return parsed;
    }
  } catch {
    // First run or unreadable state; start fresh.
  }
  return { attempts: {} };
}

export function saveCheckState(statePath, state) {
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  const tmp = `${statePath}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, statePath);
}

export function selectBatchCandidates(businesses, state, todayIso, limit) {
  if (limit <= 0) return [];
  const attempts = state?.attempts || {};
  const eligible = [];
  const cooldown = [];

  for (const b of businesses) {
    const rec = attempts[b.name];
    const inCooldown =
      rec?.lastOutcome === 'unknown' &&
      daysBetween(rec.lastAttempted, todayIso) < UNKNOWN_COOLDOWN_DAYS;
    if (inCooldown) cooldown.push(b);
    else eligible.push(b);
  }

  const sortKey = (b) => attempts[b.name]?.lastAttempted || b.lastChecked || '0000-00-00';
  const cmp = (a, b) =>
    sortKey(a).localeCompare(sortKey(b)) ||
    (a.lastChecked || '').localeCompare(b.lastChecked || '') ||
    a.name.localeCompare(b.name);

  eligible.sort(cmp);
  cooldown.sort(cmp);

  const selected = eligible.slice(0, limit);
  if (selected.length < limit) {
    selected.push(...cooldown.slice(0, limit - selected.length));
  }
  return selected;
}

// -------------------- Antigravity CLI (agy) Client --------------------

export function parseAgyStreamJson(ndjsonText) {
  const groundingQueries = [];
  let resultEvent = null;

  for (const line of String(ndjsonText || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let ev;
    try {
      ev = JSON.parse(trimmed);
    } catch {
      continue;
    }

    if (ev.event === 'step_update' && ev.step_update?.step_type === 'tool') {
      const toolName = String(ev.step_update.tool_name || '');
      if (/(search_web|web_search|google_search)/i.test(toolName)) {
        const params = ev.step_update.tool_info?.parameters || {};
        const q = params.query || params.Query || toolName;
        groundingQueries.push(String(q));
      }
    } else if (ev.event === 'result' && ev.result) {
      resultEvent = ev.result;
    }
  }

  if (!resultEvent) {
    throw new Error('No terminal result event in agy stream-json output');
  }

  if (resultEvent.status !== 'SUCCESS') {
    const msg = resultEvent.error || `agy exited with status ${resultEvent.status}`;
    const err = new Error(msg);
    err.isAuthError = /authentication required/i.test(msg);
    err.noRetry = err.isAuthError || /invalid model/i.test(msg);
    throw err;
  }

  let parsed = resultEvent.structured_output;
  if (parsed === undefined || parsed === null) {
    if (!resultEvent.response) {
      throw new Error('Empty agy result response');
    }
    parsed = JSON.parse(resultEvent.response);
  }

  return {
    parsed,
    groundingQueries,
    groundingDomains: [],
    conversationId: resultEvent.conversation_id || '',
  };
}

function runAgyOnce({ agyBin, model, prompt, jsonSchema, printTimeout }) {
  return new Promise((resolve, reject) => {
    const args = [
      '-p',
      prompt,
      '--output-format',
      'stream-json',
      '--json-schema',
      JSON.stringify(jsonSchema),
      '--print-timeout',
      printTimeout,
      '--disable-slash-commands',
    ];
    if (model) {
      args.push('--model', model);
    }

    const child = spawn(agyBin, args, {
      cwd: os.tmpdir(),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, 360_000);

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      err.noRetry = err.code === 'ENOENT' || err.code === 'EACCES';
      reject(err);
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) {
        return reject(new Error('agy process timed out after 360s'));
      }
      try {
        const parsed = parseAgyStreamJson(stdout);
        if (code !== 0) {
          const err = new Error(`agy exited with code ${code}: ${stderr.trim().slice(0, 300)}`);
          err.isAuthError = /authentication required/i.test(stderr);
          err.noRetry = err.isAuthError || /invalid model/i.test(stderr);
          return reject(err);
        }
        return resolve(parsed);
      } catch (err) {
        const combined = `${err.message} ${stderr}`.trim();
        if (/authentication required/i.test(combined)) {
          err.isAuthError = true;
          err.noRetry = true;
        } else if (/invalid model/i.test(combined)) {
          err.noRetry = true;
        }
        if (stderr.trim() && !err.message.includes(stderr.trim().slice(0, 60))) {
          err.message = `${err.message} (stderr: ${stderr.trim().slice(0, 250)})`;
        }
        return reject(err);
      }
    });
  });
}

export async function callAgy({
  agyBin = DEFAULT_AGY_BIN,
  model = DEFAULT_MODEL,
  prompt,
  jsonSchema,
  printTimeout = '5m',
  retries = 1,
}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await runAgyOnce({ agyBin, model, prompt, jsonSchema, printTimeout });
    } catch (err) {
      lastErr = err;
      if (!err.noRetry && attempt < retries) {
        await new Promise((r) => setTimeout(r, 3000));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

// -------------------- Step A: Batch Verification --------------------

export const VERIFY_SCHEMA = {
  type: 'object',
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          website: { type: 'string' },
          locations: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                locationIndex: { type: 'integer' },
                status: {
                  type: 'string',
                  enum: ['open', 'closed', 'temporarily_closed', 'unknown'],
                },
                address: { type: 'string' },
                phone: { type: 'string' },
                note: { type: 'string' },
              },
              required: ['locationIndex', 'status', 'address', 'phone', 'note'],
            },
          },
          newLocations: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                area: { type: 'string' },
                neighborhood: { type: 'string' },
                address: { type: 'string' },
                phone: { type: 'string' },
              },
              required: ['area', 'neighborhood', 'address', 'phone'],
            },
          },
          evidenceDomains: {
            type: 'array',
            items: { type: 'string' },
          },
          evidenceSummary: { type: 'string' },
          confidence: {
            type: 'string',
            enum: ['high', 'medium', 'low'],
          },
        },
        required: [
          'name',
          'website',
          'locations',
          'newLocations',
          'evidenceDomains',
          'evidenceSummary',
          'confidence',
        ],
      },
    },
  },
  required: ['results'],
};

export function buildVerifyPrompt(batch, todayIso) {
  const input = batch.map((b) => ({
    name: b.name,
    category: b.category,
    website: b.website,
    note: b.note,
    locations: b.locations.map((l, idx) => ({
      locationIndex: idx,
      area: l.area,
      neighborhood: l.neighborhood,
      address: l.address,
      phone: l.phone,
    })),
  }));

  return `Today is ${todayIso}. Use your web search tool (search_web) to verify whether each Greater Seattle Asian business and EACH of its listed locations is currently operating, and whether address, phone, or website has changed.

Important constraints:
- Do NOT edit any files or run any shell commands — only use web search and return JSON matching the required schema.
- Return one object per business in "results" with the exact "name" from input.
- For each location in "locations", check it individually and return its "locationIndex".
- Set status to:
  * "open" if clearly operating (NOTE: seasonal sites closed in winter like Seattle Japanese Garden, or annual/varying-venue night markets, are "open" — never mark seasonal or recurring events as permanently "closed").
  * "closed" ONLY if you found live evidence of permanent closure.
  * "temporarily_closed" if temporarily closed / relocating.
  * "unknown" if you cannot confirm status.
- Never guess an address, phone, or website. Return "" for any unconfirmed or unchanged-blank field.
- Include only valid domains (e.g., "uwajimaya.com", "seattletimes.com") you actually saw in search results inside "evidenceDomains" — do NOT include "vertexaisearch.cloud.google.com".
- If a chain opened a new branch inside ${ALLOWED_CITIES.join(', ')}, include it in "newLocations"; otherwise return [].
- Set "confidence" to "high" only when corroborated by official site or reliable recent sources.

Businesses to verify:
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

export function applyVerificationResults({ data, batch, apiResult, todayIso, state }) {
  const report = {
    updated: [],
    removed: [],
    checkedCount: 0,
    warnings: [],
  };

  if (!apiResult?.groundingQueries || apiResult.groundingQueries.length === 0) {
    report.warnings.push(
      `Skipped batch (${batch.map((b) => b.name).join(', ')}): Antigravity CLI did not execute live web search.`
    );
    return report;
  }

  const results = Array.isArray(apiResult?.parsed?.results) ? apiResult.parsed.results : [];
  const byName = new Map(results.map((r) => [String(r.name || '').toLowerCase(), r]));

  for (const business of batch) {
    const item = byName.get(business.name.toLowerCase());
    if (!item) {
      report.warnings.push(`No verification result returned for "${business.name}".`);
      continue;
    }

    const domains = uniqueValidDomains(item.evidenceDomains || []);
    const canEdit = item.confidence === 'high' && domains.length >= 1;
    const seasonal = isSeasonalOrEvent(business);
    const canClose = item.confidence === 'high' && domains.length >= 2 && !seasonal;

    const locResults = Array.isArray(item.locations) ? item.locations : [];
    const locByIdx = new Map(locResults.map((l) => [l.locationIndex, l]));

    const removedIndices = new Set();
    const fieldChanges = [];
    let anyVerifiedOpenOrTemp = false;
    let anyTempClosed = false;
    let anyUnknown = false;

    for (let idx = 0; idx < business.locations.length; idx += 1) {
      const loc = business.locations[idx];
      const resLoc = locByIdx.get(idx);
      if (!resLoc) {
        anyUnknown = true;
        continue;
      }

      if (resLoc.status === 'open') {
        anyVerifiedOpenOrTemp = true;
        if (canEdit) {
          const nextAd = String(resLoc.address || '').trim();
          const nextPh = String(resLoc.phone || '').trim();
          if (nextAd && nextAd !== loc.address) {
            fieldChanges.push(`address (${loc.area}): "${loc.address || 'unverified'}" -> "${nextAd}"`);
            loc.address = nextAd;
          }
          if (nextPh && nextPh !== loc.phone) {
            fieldChanges.push(`phone (${loc.area}): "${loc.phone || 'unverified'}" -> "${nextPh}"`);
            loc.phone = nextPh;
          }
        }
      } else if (resLoc.status === 'temporarily_closed') {
        anyVerifiedOpenOrTemp = true;
        anyTempClosed = true;
        const tempMsg = resLoc.note
          ? `Temporarily closed: ${String(resLoc.note).trim()}`
          : 'Reported temporarily closed — confirm before visiting.';
        const nextNote = appendNote(business.note, tempMsg);
        if (nextNote !== business.note) {
          business.note = nextNote;
          fieldChanges.push(`note: ${tempMsg}`);
        }
      } else if (resLoc.status === 'closed') {
        if (canClose) {
          removedIndices.add(idx);
        } else {
          business.verified = false;
          const warnMsg = seasonal
            ? '⚠ Seasonal/event schedule — confirm hours before visiting.'
            : '⚠ Possible closure reported (unconfirmed) — verify.';
          const nextNote = appendNote(business.note, warnMsg);
          if (nextNote !== business.note) {
            business.note = nextNote;
            fieldChanges.push(warnMsg);
          }
        }
      } else {
        anyUnknown = true;
      }
    }

    // Business-level website update (never overwrite populated website with blank)
    const nextWeb = String(item.website || '').trim();
    if (canEdit && /^https?:\/\//i.test(nextWeb) && nextWeb !== business.website) {
      fieldChanges.push(`website: "${business.website || 'unverified'}" -> "${nextWeb}"`);
      business.website = nextWeb;
    }

    // New locations for an existing business
    if (canEdit && Array.isArray(item.newLocations)) {
      const existingAds = new Set(
        business.locations.map((l) => normalizeName(l.address)).filter(Boolean)
      );
      for (const nl of item.newLocations) {
        const nextAd = String(nl.address || '').trim();
        const city = extractAllowedCity(nextAd);
        if (!nextAd || !city) continue;
        if (existingAds.has(normalizeName(nextAd))) continue;
        existingAds.add(normalizeName(nextAd));
        business.locations.push({
          area: String(nl.area || city).trim() || city,
          neighborhood: String(nl.neighborhood || city).trim() || city,
          address: nextAd,
          phone: String(nl.phone || '').trim(),
        });
        fieldChanges.push(`added branch: ${nextAd}`);
      }
    }

    // Apply removals (all locations vs single branch)
    if (removedIndices.size > 0 && removedIndices.size >= business.locations.length) {
      const idxInData = data.businesses.indexOf(business);
      if (idxInData !== -1) data.businesses.splice(idxInData, 1);
      data.excluded.push({
        name: business.name,
        reason: 'closed',
        detail: `Confirmed closed (${todayIso}): ${item.evidenceSummary || 'verified via search'}.`,
      });
      report.removed.push({
        name: business.name,
        type: 'business',
        count: 1,
        domains,
        summary: item.evidenceSummary || 'Confirmed closed',
      });
      state.attempts[business.name] = { lastAttempted: todayIso, lastOutcome: 'closed' };
      continue;
    }

    if (removedIndices.size > 0) {
      const kept = [];
      for (let idx = 0; idx < business.locations.length; idx += 1) {
        const loc = business.locations[idx];
        if (removedIndices.has(idx)) {
          data.excluded.push({
            name: `${business.name} (${loc.neighborhood})`,
            reason: 'closed',
            detail: `Branch confirmed closed (${todayIso}): ${item.evidenceSummary || 'verified via search'}.`,
          });
          report.removed.push({
            name: `${business.name} (${loc.neighborhood})`,
            type: 'branch',
            count: 1,
            domains,
            summary: item.evidenceSummary || 'Branch confirmed closed',
          });
        } else {
          kept.push(loc);
        }
      }
      business.locations = kept;
    }

    if (anyVerifiedOpenOrTemp) {
      business.lastChecked = todayIso;
      report.checkedCount += 1;
      if (domains.length > 0 && (fieldChanges.length > 0 || canEdit)) {
        business.sources = mergeSources(business.sources, domains);
      }
    }

    if (fieldChanges.length > 0) {
      report.updated.push({
        name: business.name,
        changes: fieldChanges,
        domains,
      });
    }

    const lastOutcome = anyTempClosed
      ? 'temporarily_closed'
      : anyVerifiedOpenOrTemp
        ? 'open'
        : anyUnknown
          ? 'unknown'
          : 'unknown';
    state.attempts[business.name] = { lastAttempted: todayIso, lastOutcome };
  }

  return report;
}

// -------------------- Step B: Discovery & Reopenings --------------------

export const DISCOVERY_SCHEMA = {
  type: 'object',
  properties: {
    reopenedChecks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          status: { type: 'string', enum: ['reopened', 'still_closed', 'unknown'] },
          evidenceDomains: { type: 'array', items: { type: 'string' } },
          evidenceSummary: { type: 'string' },
          confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
        },
        required: ['name', 'status', 'evidenceDomains', 'evidenceSummary', 'confidence'],
      },
    },
    newOpenings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          category: { type: 'string' },
          subcategory: { type: 'string' },
          culture: { type: 'string' },
          knownFor: { type: 'string' },
          price: { type: 'string' },
          website: { type: 'string' },
          area: { type: 'string' },
          neighborhood: { type: 'string' },
          address: { type: 'string' },
          phone: { type: 'string' },
          evidenceDomains: { type: 'array', items: { type: 'string' } },
          confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
        },
        required: [
          'name',
          'category',
          'subcategory',
          'culture',
          'knownFor',
          'price',
          'website',
          'area',
          'neighborhood',
          'address',
          'phone',
          'evidenceDomains',
          'confidence',
        ],
      },
    },
  },
  required: ['reopenedChecks', 'newOpenings'],
};

export function buildDiscoveryPrompt({ data, recheckExcluded, todayIso }) {
  const existingNames = data.businesses.map((b) => b.name);
  const excludedNames = data.excluded.map((e) => e.name);
  const restaurants = data.businesses.filter((b) => b.category === 'Restaurants & Cafés');
  const ctRestaurants = restaurants.filter(isChineseOrTaiwanese).length;
  const totalRestaurants = restaurants.length;

  return `Today is ${todayIso}. Use your web search tool (search_web) for two tasks. Do NOT edit any files or run any shell commands — only return JSON matching the schema.

Task 1 (reopenedChecks): Check whether any of these temporarily closed or relocating Greater Seattle Asian businesses have reopened at a confirmed address:
${JSON.stringify(recheckExcluded, null, 2)}

Task 2 (newOpenings): Find Asian-owned or Asian-focused businesses in [Seattle, WA — including the International District, Capitol Hill, Beacon Hill, Bellevue, Kirkland, Bothell, Kenmore, Redmond, Lynnwood, and Renton], and group them by category (return up to 5 new additions not already listed).

Scope:
- Include businesses connected to any Asian culture: Chinese, Japanese, Korean, Vietnamese, Thai, Filipino, Taiwanese, Malaysian, Indonesian, etc.
- Do NOT include Indian or South Asian businesses.
- Keep at least half of the entries in "Restaurants & Cafés" to be Chinese or Taiwanese businesses (currently ${ctRestaurants} of ${totalRestaurants} are Chinese or Taiwanese; prioritize Chinese or Taiwanese restaurants/cafés whenever needed to stay >= 50%).
- Only include businesses that are open now. Leave out any that are closed or that you can't confirm still exist.

Categories (use these exact names when applicable; add others if you find businesses that don't fit):
1. Restaurants & Cafés (by type: dim sum, ramen, pho, Korean BBQ, sushi, boba/tea, bakeries, etc.)
2. Grocery & Markets (supermarkets, specialty food, butchers, seafood)
3. Hair Salons & Barbershops
4. Nail, Beauty & Spa (nail salons, skincare, massage, K-beauty shops)
5. Health & Wellness (acupuncture, herbal medicine, Asian-language doctors and dentists)
6. Retail & Shopping (gifts, home goods, books, stationery, clothing)
7. Services (tax/accounting, real estate, insurance, travel agencies, translation, legal)
8. Education & Culture (language schools, tutoring, martial arts, cultural centers, temples)
9. Entertainment (karaoke, arcades, bookstores, event venues)

Strict rules for newOpenings:
- Must be inside one of: ${ALLOWED_CITIES.join(', ')} (with full street address including city and WA).
- Do NOT include any business already in existingNames or excludedNames (and do not add another branch of an existing chain here).
- Do NOT guess addresses, phones, or websites — use "" if unconfirmed.
- Only include businesses you can verify as currently open with real "evidenceDomains" (no "vertexaisearch.cloud.google.com").

existingNames: ${JSON.stringify(existingNames)}
excludedNames: ${JSON.stringify(excludedNames)}`;
}

export function filterNewOpenings({ data, apiResult, todayIso }) {
  const result = { added: [], reopenedFlags: [], warnings: [] };

  if (!apiResult?.groundingQueries || apiResult.groundingQueries.length === 0) {
    result.warnings.push('Skipped discovery/reopened checks: Antigravity CLI did not execute live web search.');
    return result;
  }

  const reopened = Array.isArray(apiResult?.parsed?.reopenedChecks)
    ? apiResult.parsed.reopenedChecks
    : [];
  for (const r of reopened) {
    const domains = uniqueValidDomains(r.evidenceDomains || []);
    if (r.status === 'reopened' && r.confidence === 'high' && domains.length >= 1) {
      result.reopenedFlags.push({
        name: r.name,
        summary: r.evidenceSummary || 'Reported reopened',
        domains,
      });
    }
  }

  const allKnownNames = [
    ...data.businesses.map((b) => b.name),
    ...data.excluded.map((e) => e.name),
  ];
  const rawCandidates = Array.isArray(apiResult?.parsed?.newOpenings)
    ? apiResult.parsed.newOpenings.slice(0, 5)
    : [];
  const candidates = [...rawCandidates].sort((a, b) => {
    const aIsCtRest =
      resolveCategory(a.category, [...data.categories]) === 'Restaurants & Cafés' &&
      isChineseOrTaiwanese(a)
        ? 0
        : 1;
    const bIsCtRest =
      resolveCategory(b.category, [...data.categories]) === 'Restaurants & Cafés' &&
      isChineseOrTaiwanese(b)
        ? 0
        : 1;
    return aIsCtRest - bIsCtRest;
  });

  for (const cand of candidates) {
    const domains = uniqueValidDomains(cand.evidenceDomains || []);
    if (cand.confidence !== 'high' || domains.length < 1) continue;
    const resolvedCategory = resolveCategory(cand.category, [...data.categories]);
    if (!resolvedCategory) continue;
    if (isIndianOrSouthAsian(cand)) continue;
    if (isDuplicateName(cand.name, allKnownNames)) continue;

    const address = String(cand.address || '').trim();
    const city = extractAllowedCity(address);
    if (!address || !city) continue;

    if (resolvedCategory === 'Restaurants & Cafés' && !isChineseOrTaiwanese(cand)) {
      const restaurants = data.businesses.filter((b) => b.category === 'Restaurants & Cafés');
      const ctCount = restaurants.filter(isChineseOrTaiwanese).length;
      if (ctCount * 2 < restaurants.length + 1) {
        result.warnings.push(
          `Skipped "${cand.name}" (${cand.culture}): adding non-Chinese/Taiwanese restaurant would drop Restaurants & Cafés below 50% Chinese/Taiwanese.`
        );
        continue;
      }
    }

    if (!data.categories.includes(resolvedCategory)) {
      data.categories.push(resolvedCategory);
    }

    const website = /^https?:\/\//i.test(String(cand.website || '').trim())
      ? String(cand.website).trim()
      : '';
    const entry = {
      name: String(cand.name).trim(),
      category: resolvedCategory,
      subcategory: String(cand.subcategory || '').trim() || resolvedCategory,
      culture: String(cand.culture || '').trim() || 'Pan-Asian',
      knownFor: String(cand.knownFor || '').trim(),
      price: ['$', '$$', '$$$', '$$$$'].includes(cand.price) ? cand.price : '',
      website,
      locations: [
        {
          area: String(cand.area || city).trim() || city,
          neighborhood: String(cand.neighborhood || city).trim() || city,
          address,
          phone: String(cand.phone || '').trim(),
        },
      ],
      sources: domains.join('; '),
      verified: true,
      note: '',
      lastChecked: todayIso,
    };

    data.businesses.push(entry);
    allKnownNames.push(entry.name);
    result.added.push({ name: entry.name, category: entry.category, address, domains });
  }

  return result;
}

// -------------------- Changelog & Persistence --------------------

export function prependChangelog(existingMd, todayIso, report) {
  const bullets = [];
  for (const a of report.added) {
    bullets.push(
      `- **Added (${a.category}):** ${a.name} — ${a.address} (sources: ${a.domains.join(', ')})`
    );
  }
  for (const r of report.removed) {
    bullets.push(
      `- **Removed (${r.type}):** ${r.name} — ${r.summary} (sources: ${r.domains.join(', ')})`
    );
  }
  for (const u of report.updated) {
    bullets.push(
      `- **Updated:** ${u.name} — ${u.changes.join('; ')} (sources: ${u.domains.join(', ') || 'search'})`
    );
  }
  for (const rf of report.reopenedFlags) {
    bullets.push(
      `- **Reopened check (for review):** ${rf.name} — ${rf.summary} (sources: ${rf.domains.join(', ')})`
    );
  }
  if (bullets.length === 0) {
    bullets.push(
      `- **Verified:** Re-checked ${report.checkedCount} entries via Antigravity CLI (agy); no address, phone, or status changes needed.`
    );
  }

  const blockBody = `### Asian Businesses\n${bullets.join('\n')}`;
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

  const dataPath = path.join(rootDir, 'data', 'asian_businesses.js');
  const changelogPath = path.join(rootDir, 'CHANGELOG.md');
  const statePath = path.join(rootDir, 'logs', 'check_state.json');
  const backupDir = path.join(rootDir, 'data', 'backups');
  const logsDir = path.join(rootDir, 'logs');

  const agyBin = opts.agyBin || DEFAULT_AGY_BIN;
  try {
    fs.accessSync(agyBin, fs.constants.X_OK);
  } catch {
    throw new Error(`Antigravity CLI (agy) binary not executable at: ${agyBin}`);
  }

  const { data: originalData, headerComment } = loadDataFile(dataPath);
  const workingData = structuredClone(originalData);
  const state = loadCheckState(statePath);
  const workingState = structuredClone(state);

  const candidates = selectBatchCandidates(
    workingData.businesses,
    workingState,
    todayIso,
    opts.limit
  );

  console.log(
    `[${timestamp}] Checking ${candidates.length} entries (agy=${agyBin}, model=${opts.model || 'default'}, dryRun=${opts.dryRun})`
  );

  const aggregate = {
    updated: [],
    removed: [],
    added: [],
    reopenedFlags: [],
    checkedCount: 0,
    warnings: [],
  };

  for (let i = 0; i < candidates.length; i += opts.batchSize) {
    const batch = candidates.slice(i, i + opts.batchSize);
    const batchNum = Math.floor(i / opts.batchSize) + 1;
    console.log(`Batch ${batchNum}: ${batch.map((b) => b.name).join(', ')}`);
    try {
      const apiResult = await callAgy({
        agyBin,
        model: opts.model,
        prompt: buildVerifyPrompt(batch, todayIso),
        jsonSchema: VERIFY_SCHEMA,
        printTimeout: opts.printTimeout,
      });
      const res = applyVerificationResults({
        data: workingData,
        batch,
        apiResult,
        todayIso,
        state: workingState,
      });
      aggregate.updated.push(...res.updated);
      aggregate.removed.push(...res.removed);
      aggregate.checkedCount += res.checkedCount;
      aggregate.warnings.push(...res.warnings);
    } catch (err) {
      if (err.isAuthError) {
        console.error(`ERROR: ${err.message}`);
        console.log('AUTH_REQUIRED=1');
        process.exitCode = 3;
        return aggregate;
      }
      const msg = `Batch ${batchNum} failed (${err.message}); skipping.`;
      console.warn(msg);
      aggregate.warnings.push(msg);
    }
  }

  if (!opts.skipDiscovery) {
    const recheckExcluded = workingData.excluded.filter((e) =>
      /temporar|relocat/i.test(e.detail || '')
    );
    try {
      const discResult = await callAgy({
        agyBin,
        model: opts.model,
        prompt: buildDiscoveryPrompt({ data: workingData, recheckExcluded, todayIso }),
        jsonSchema: DISCOVERY_SCHEMA,
        printTimeout: opts.printTimeout,
      });
      const res = filterNewOpenings({
        data: workingData,
        apiResult: discResult,
        todayIso,
      });
      aggregate.added.push(...res.added);
      aggregate.reopenedFlags.push(...res.reopenedFlags);
      aggregate.warnings.push(...res.warnings);
    } catch (err) {
      if (err.isAuthError) {
        console.error(`ERROR: ${err.message}`);
        console.log('AUTH_REQUIRED=1');
        process.exitCode = 3;
        return aggregate;
      }
      const msg = `Discovery step failed (${err.message}); skipping.`;
      console.warn(msg);
      aggregate.warnings.push(msg);
    }
  }

  for (const w of aggregate.warnings) {
    console.warn(`WARN: ${w}`);
  }

  const totalRemovals = aggregate.removed.reduce((sum, r) => sum + (r.count || 1), 0);
  if (totalRemovals > MAX_AUTO_REMOVALS) {
    if (!opts.dryRun) {
      fs.mkdirSync(logsDir, { recursive: true });
      const proposalPath = path.join(logsDir, `proposal-${timestamp}.json`);
      fs.writeFileSync(
        proposalPath,
        `${JSON.stringify({ timestamp, todayIso, totalRemovals, ...aggregate }, null, 2)}\n`,
        'utf8'
      );
      console.log(`Saved over-threshold proposal to ${proposalPath}`);
    }
    const notice = `Review needed: ${totalRemovals} removals proposed (see logs/proposal-${timestamp}.json)`;
    console.log(`SUMMARY_NOTIFICATION=${notice}`);
    process.exitCode = 2;
    return aggregate;
  }

  const summaryCounts = `+${aggregate.added.length} -${totalRemovals} ~${aggregate.updated.length}`;
  if (opts.dryRun) {
    console.log(JSON.stringify(aggregate, null, 2));
    console.log(
      `SUMMARY_NOTIFICATION=Dry run (${summaryCounts}, checked ${aggregate.checkedCount})`
    );
    return aggregate;
  }

  const anyDataMutations =
    aggregate.added.length > 0 ||
    totalRemovals > 0 ||
    aggregate.updated.length > 0 ||
    aggregate.checkedCount > 0;

  if (anyDataMutations) {
    workingData.lastUpdated = todayIso;
    fs.mkdirSync(backupDir, { recursive: true });
    const backupPath = path.join(backupDir, `asian_businesses.${timestamp}.js`);
    fs.copyFileSync(dataPath, backupPath);

    const tmpPath = `${dataPath}.tmp`;
    const serialized = serializeDataFile(workingData, headerComment);
    fs.writeFileSync(tmpPath, serialized, 'utf8');
    try {
      loadDataFile(tmpPath);
    } catch (err) {
      fs.rmSync(tmpPath, { force: true });
      throw new Error(`Validation failed after serialize; original untouched: ${err.message}`);
    }
    fs.renameSync(tmpPath, dataPath);

    const existingMd = fs.existsSync(changelogPath)
      ? fs.readFileSync(changelogPath, 'utf8')
      : '# Changelog\n\nAll notable changes to the hello_web data pages. Newest first.\n';
    const nextMd = prependChangelog(existingMd, todayIso, aggregate);
    fs.writeFileSync(changelogPath, nextMd, 'utf8');
  }

  saveCheckState(statePath, workingState);

  if (!opts.noCommit && anyDataMutations) {
    const status = execFileSync(
      'git',
      ['-C', rootDir, 'status', '--porcelain', '--', 'data/asian_businesses.js', 'CHANGELOG.md'],
      { encoding: 'utf8' }
    ).trim();
    if (status) {
      execFileSync(
        'git',
        ['-C', rootDir, 'add', 'data/asian_businesses.js', 'CHANGELOG.md'],
        { stdio: 'inherit' }
      );
      execFileSync(
        'git',
        ['-C', rootDir, 'commit', '-m', `Weekly update ${todayIso}: ${summaryCounts}`],
        { stdio: 'inherit' }
      );
    }
  }

  console.log(
    `SUMMARY_NOTIFICATION=Updated (${summaryCounts}, checked ${aggregate.checkedCount})`
  );
  return aggregate;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch((err) => {
    console.error(`ERROR: ${err.stack || err.message}`);
    process.exit(1);
  });
}
