/**
 * Shared Antigravity CLI (agy) headless client, date helpers, and domain/text utilities.
 */

import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

export const DEFAULT_MODEL = process.env.AGY_MODEL || '';
export const DEFAULT_AGY_BIN =
  process.env.AGY_BIN || path.join(os.homedir(), '.local', 'bin', 'agy');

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

export function normalizeDomain(input) {
  if (!input || typeof input !== 'string') return '';
  let s = input.trim().toLowerCase();
  if (!s) return '';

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
        console.warn(`[agy] attempt ${attempt + 1} failed (${err.message}); retrying in 3s...`);
        await new Promise((r) => setTimeout(r, 3000));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}
