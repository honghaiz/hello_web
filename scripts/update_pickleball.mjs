#!/usr/bin/env node
/**
 * Weekly auto-updater for Pickleball courts & drop-in play times from Time for Pickleball:
 * - https://www.timeforpickleball.com/Locations.html -> data/pickleball_courts.json
 * - https://www.timeforpickleball.com/Calendar.html  -> data/pickleball_schedule.json (Mon–Sun only; excludes Any Day)
 * - Combined browser wrapper                         -> data/pickleball_data.js
 *
 * Pure deterministic HTML parsing + coordinate extraction (Google Maps URLs + cached Nominatim fallback)
 * to compute Haversine distance from ZIP 98011 (Bothell, WA).
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getTodayIso } from './lib/agy_client.mjs';

export const LOCATIONS_URL = 'https://www.timeforpickleball.com/Locations.html';
export const CALENDAR_URL = 'https://www.timeforpickleball.com/Calendar.html';

// Origin: ZIP 98011 (Bothell, WA)
export const ORIGIN_ZIP = '98011';
export const ORIGIN_LAT = 47.7623;
export const ORIGIN_LNG = -122.2054;
export const HOME_CONFIG_FILENAME = '.home_location.json';
export const OSRM_TABLE_BASE = 'https://router.project-osrm.org/table/v1/driving';

export function loadHomeCoords(rootDir = DEFAULT_ROOT) {
  const cfgPath = path.join(rootDir, HOME_CONFIG_FILENAME);
  if (fs.existsSync(cfgPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      const lat = Number(parsed?.lat);
      const lng = Number(parsed?.lng);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        return { lat, lng, fromLocalConfig: true };
      }
    } catch {
      // Ignore malformed local config and fall back to ZIP centroid
    }
  }
  return { lat: ORIGIN_LAT, lng: ORIGIN_LNG, fromLocalConfig: false };
}

export const DAYS_OF_WEEK = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];

export const MIN_COURTS_GUARD = 50;
export const MIN_SESSIONS_GUARD = 50;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ROOT = path.resolve(__dirname, '..');

// -------------------- Helpers --------------------

export function decodeEntities(str) {
  return String(str || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x2011;|&#8209;/gi, '-')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/[\u200B-\u200D\uFEFF]/g, '');
}

export function stripHtmlComments(html) {
  return String(html || '').replace(/<!--[\s\S]*?-->/g, '');
}

export function stripTags(html) {
  return decodeEntities(
    String(html || '')
      .replace(/<br\s*\/?>/gi, ' | ')
      .replace(/<\/p>/gi, ' | ')
      .replace(/<wbr\s*\/?>/gi, '')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s*\|\s*(\|\s*)+/g, ' | ')
    .replace(/^\s*\|\s*|\s*\|\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractFirstHref(html) {
  const m = String(html || '').match(/<a\b[^>]*href=["']([^"']+)["']/i);
  return m ? decodeEntities(m[1]).trim() : '';
}

export function extractCoordsFromMapsUrl(url) {
  const s = String(url || '');
  // Prefer exact pin coords (!3d<lat>!4d<lng>) over viewport center (@<lat>,<lng>)
  const pinMatch = s.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
  if (pinMatch) {
    const lat = Number(pinMatch[1]);
    const lng = Number(pinMatch[2]);
    if (Number.isFinite(lat) && Number.isFinite(lng) && lat > 40 && lat < 52 && lng < -115 && lng > -126) {
      return { lat, lng };
    }
  }
  const atMatch = s.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
  if (atMatch) {
    const lat = Number(atMatch[1]);
    const lng = Number(atMatch[2]);
    if (Number.isFinite(lat) && Number.isFinite(lng) && lat > 40 && lat < 52 && lng < -115 && lng > -126) {
      return { lat, lng };
    }
  }
  const qMatch = s.match(/[?&](?:q|ll|query)=(-?\d+\.\d+)[,%2C]+(-?\d+\.\d+)/i);
  if (qMatch) {
    const lat = Number(qMatch[1]);
    const lng = Number(qMatch[2]);
    if (Number.isFinite(lat) && Number.isFinite(lng) && lat > 40 && lat < 52 && lng < -115 && lng > -126) {
      return { lat, lng };
    }
  }
  return null;
}

export function haversineMiles(lat1, lng1, lat2, lng2) {
  if (![lat1, lng1, lat2, lng2].every((n) => Number.isFinite(Number(n)))) return null;
  const R = 3958.7613; // Earth radius in miles
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 10) / 10;
}

export function normalizeSetting(raw) {
  const s = String(raw || '').toLowerCase();
  const hasIn = /\bindoor\b/.test(s);
  const hasOut = /\boutdoor\b/.test(s);
  if (hasIn && hasOut) return 'Both';
  if (hasIn) return 'Indoor';
  if (hasOut) return 'Outdoor';
  return 'Unknown';
}

export function normalizePriceTier(raw) {
  const s = String(raw || '').trim();
  if (!s) return 'Other';
  const low = s.toLowerCase();

  // Explicit symbol tiers like "$$$", "$$", "$"
  if (/\$\$\$/.test(s)) return '$$$';
  if (/\$\$/.test(s)) return '$$';

  // Purely free / no fee / donation (without non-member dollar fee)
  const hasDollarNumber = /\$\s*\d+/.test(s);
  const hasExplicitFee =
    hasDollarNumber ||
    /(?:^|\s)\$(?:\s|:|$|\()/.test(s) ||
    /\b(?:daily fee|session fee|drop-in fee|admission|membership|members only|rental)\b/i.test(low);

  if (/\b(?:free|no fee|no cost|donation)\b/i.test(low) && !hasExplicitFee) {
    return 'Free';
  }
  if (/^free\b/i.test(low) && /free if not reserved/i.test(low)) {
    return 'Free';
  }

  // Numeric dollar amounts: parse lowest drop-in / per-session amount
  const nums = [...s.matchAll(/\$\s*(\d+(?:\.\d+)?)/g)].map((m) => Number(m[1]));
  if (nums.length > 0) {
    const minFee = Math.min(...nums);
    if (minFee === 0) return 'Free';
    if (minFee <= 10) return '$';
    if (minFee <= 25) return '$$';
    return '$$$';
  }

  if (/(?:^|\s)\$(?:\s|:|$|\()/.test(s) || /\b(?:daily fee|session fee|drop-in fee)\b/i.test(low)) {
    return '$';
  }
  if (/\bmembers\s+and\s+guests\s+only\b|\bmembership\b/i.test(low)) {
    return '$$';
  }
  if (/\bfree\b/i.test(low)) return 'Free';
  return 'Other';
}

export function parseCourtCount(raw) {
  const s = String(raw || '');
  const nums = [...s.matchAll(/\b(\d+)\b/g)].map((m) => Number(m[1]));
  if (nums.length === 0) return null;
  // If multiple numbers (e.g. "3 outdoor, 3 indoor"), sum when joined with + / and / comma
  if (nums.length > 1 && /(?:and|,|\+|indoor.*outdoor|outdoor.*indoor)/i.test(s)) {
    return nums.reduce((a, b) => a + b, 0);
  }
  return nums[0];
}

export function parseStartMinutes(timeText) {
  const s = String(timeText || '').toLowerCase().trim();
  if (!s) return 24 * 60;
  if (/^noon\b/.test(s)) return 12 * 60;
  if (/^midnight\b/.test(s)) return 0;

  const m = s.match(/(\d{1,2})(?::(\d{2}))?\s*(a\.?\s*m\.?|p\.?\s*m\.?)?/i);
  if (!m) return 24 * 60;
  let hour = Number(m[1]);
  const min = Number(m[2] || 0);
  let ampm = (m[3] || '').replace(/[\s.]/g, '');

  // If AM/PM omitted on start time (e.g. "9 - 11 a.m." or "6 - 8 p.m."), infer from end time
  if (!ampm) {
    const endMatch = s.match(/[-–—to]+\s*\d{1,2}(?::\d{2})?\s*(a\.?\s*m\.?|p\.?\s*m\.?)/i);
    if (endMatch) {
      ampm = endMatch[1].replace(/[\s.]/g, '');
      // Handle "10 - 2 p.m." -> 10 a.m.
      const endHourMatch = s.match(/[-–—to]+\s*(\d{1,2})/);
      if (ampm === 'pm' && endHourMatch && hour > Number(endHourMatch[1]) && hour < 12) {
        ampm = 'am';
      }
    } else if (/noon/.test(s)) {
      ampm = 'am';
    }
  }

  if (ampm === 'pm' && hour < 12) hour += 12;
  if (ampm === 'am' && hour === 12) hour = 0;
  return hour * 60 + min;
}

// -------------------- HTML Parsers --------------------

export function parseLocationsHtml(rawHtml) {
  const html = stripHtmlComments(rawHtml);
  const cards = [...html.matchAll(/<wa-card[^>]*class=["'][^"']*\blocationTable2\b[^"']*["'][^>]*>([\s\S]*?)<\/wa-card>/gi)];
  const courts = [];
  const seenIds = new Set();

  for (const match of cards) {
    const block = match[1];
    const h4Match = block.match(/<h4([^>]*)>([\s\S]*?)<\/h4>/i);
    if (!h4Match) continue;

    const idAttr = (h4Match[1].match(/\bid=["']([^"']+)["']/i) || [])[1] || '';
    const rawHeading = stripTags(h4Match[2]);
    if (!rawHeading) continue;

    // Extract "Name (City)" from heading
    let name = rawHeading;
    let city = '';
    const cityMatch = rawHeading.match(/^(.+?)\s*\(([^()]+)\)\s*$/);
    if (cityMatch) {
      name = cityMatch[1].trim();
      city = cityMatch[2].trim();
    }

    const id =
      idAttr.trim() ||
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
    if (seenIds.has(id)) continue;
    seenIds.add(id);

    let website = '';
    let phone = '';
    let address = '';
    let mapsUrl = '';
    let settingRaw = '';
    let courtsRaw = '';
    let priceDetail = '';
    let priceUrl = '';
    const extraNotes = [];

    const rows = [...block.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];
    for (const r of rows) {
      const tds = [...r[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((x) => x[1]);
      if (tds.length < 2) continue;
      const iconCell = tds[0];
      const valCell = tds[1];
      const valText = stripTags(valCell);
      const href = extractFirstHref(valCell);

      if (/fa-globe|Web Site/i.test(iconCell)) {
        if (!website) website = href || (valText.startsWith('http') ? valText : '');
      } else if (/fa-phone|Phone Number/i.test(iconCell)) {
        if (!phone) phone = valText;
      } else if (/fa-map-marker|aria-label=["']Map["']/i.test(iconCell)) {
        address = valText;
        mapsUrl = href;
      } else if (/fa-people-roof|fa-cloud-sun|Indoor or Outdoor/i.test(iconCell)) {
        settingRaw = settingRaw ? `${settingRaw} / ${valText}` : valText;
      } else if (/fa-hashtag/i.test(iconCell)) {
        courtsRaw = valText;
      } else if (/fa-usd|fa-dollar|Estimated Cost/i.test(iconCell)) {
        priceDetail = valText;
        priceUrl = href;
      } else if (/fa-facebook/i.test(iconCell)) {
        // Ignore social link for main card clutter unless needed
      } else if (valText) {
        extraNotes.push(valText);
      }
    }

    const coords = extractCoordsFromMapsUrl(mapsUrl);
    const lat = coords ? coords.lat : null;
    const lng = coords ? coords.lng : null;
    const distanceMiles =
      lat !== null && lng !== null ? haversineMiles(ORIGIN_LAT, ORIGIN_LNG, lat, lng) : null;

    // Infer city from address if missing from heading
    if (!city && address) {
      const addrCity = address.match(/,\s*([^,]+),\s*WA\b/i);
      if (addrCity) city = addrCity[1].trim();
    }

    courts.push({
      id,
      name,
      city,
      address,
      mapsUrl,
      lat,
      lng,
      distanceMiles,
      setting: normalizeSetting(settingRaw),
      settingRaw,
      courts: courtsRaw,
      courtCount: parseCourtCount(courtsRaw),
      priceTier: normalizePriceTier(priceDetail),
      priceDetail,
      priceUrl,
      phone,
      website,
      notes: extraNotes.join(' | '),
      driveMinutes: null,
      driveMiles: null,
    });
  }

  return courts;
}

function normCourtKey(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function parseCalendarHtml(rawHtml, courtsById = new Map()) {
  const html = stripHtmlComments(rawHtml);
  const sessions = [];
  const courtsByName = new Map();
  for (const c of courtsById.values()) {
    if (c && c.name) {
      const nk = normCourtKey(c.name);
      if (nk && !courtsByName.has(nk)) courtsByName.set(nk, c);
    }
  }

  for (let i = 0; i < DAYS_OF_WEEK.length; i += 1) {
    const day = DAYS_OF_WEEK[i];
    const startMarker = `id="accordion${day}"`;
    const startIdx = html.indexOf(startMarker);
    if (startIdx === -1) continue;

    // Slice strictly up to the earliest subsequent accordion section (next day or accordionAnyDay)
    const remainingMarkers = [
      ...DAYS_OF_WEEK.slice(i + 1).map((d) => `id="accordion${d}"`),
      'id="accordionAnyDay"',
    ];
    let endIdx = -1;
    for (const marker of remainingMarkers) {
      const idx = html.indexOf(marker, startIdx + startMarker.length);
      if (idx !== -1 && (endIdx === -1 || idx < endIdx)) endIdx = idx;
    }
    const section = endIdx !== -1 ? html.slice(startIdx, endIdx) : html.slice(startIdx);

    const rows = [...section.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];
    for (const r of rows) {
      const tds = [...r[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((x) => x[1]);
      if (tds.length < 2) continue;

      const timeCell = tds[0];
      const infoCell = tds[1];
      const timeText = stripTags(timeCell);
      if (!timeText) continue;
      const scheduleUrl = extractFirstHref(timeCell);

      // Setting from icon
      let setting = 'Unknown';
      if (/fa-people-roof/i.test(infoCell) && /fa-cloud-sun/i.test(infoCell)) setting = 'Both';
      else if (/fa-people-roof/i.test(infoCell)) setting = 'Indoor';
      else if (/fa-cloud-sun/i.test(infoCell)) setting = 'Outdoor';

      // Extract court link: Locations.html#<courtId>
      const locLinkMatch = infoCell.match(
        /<a\b[^>]*href=["'](?:https?:\/\/[^"']*\/)?Locations\.html#([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i
      );
      const courtId = locLinkMatch ? decodeEntities(locLinkMatch[1]).trim() : '';
      let courtName = locLinkMatch ? stripTags(locLinkMatch[2]) : '';
      let city = '';

      if (courtName) {
        const cm = courtName.match(/^(.+?)\s*\(([^()]+)\)\s*$/);
        if (cm) {
          courtName = cm[1].trim();
          city = cm[2].trim();
        }
      }

      // Extract notes after the location link (usually inside <font> or after first <br>)
      let notesHtml = infoCell;
      if (locLinkMatch) {
        const afterIdx = infoCell.indexOf(locLinkMatch[0]) + locLinkMatch[0].length;
        notesHtml = infoCell.slice(afterIdx);
      } else {
        // Remove hidden Indoor/Outdoor span
        notesHtml = infoCell.replace(/<span[^>]*display\s*:\s*none[^>]*>[\s\S]*?<\/span>/gi, '');
      }
      const notes = stripTags(notesHtml);

      // Join with court metadata from Locations.html (by ID, then by normalized name)
      const court =
        (courtId && courtsById.get(courtId)) ||
        (courtId && courtsById.get(courtId.toLowerCase())) ||
        (courtName && courtsByName.get(normCourtKey(courtName))) ||
        null;

      if (!courtName && court) courtName = court.name;
      if (!courtName) {
        // Fallback: use first segment of text before notes
        const cleaned = stripTags(
          infoCell.replace(/<span[^>]*display\s*:\s*none[^>]*>[\s\S]*?<\/span>/gi, '')
        );
        courtName = cleaned.split(' | ')[0] || cleaned;
      }
      if (!city && court) city = court.city;
      if (setting === 'Unknown' && court && court.setting !== 'Unknown') setting = court.setting;

      // Determine price tier: prefer court's priceTier, fallback to notes
      let priceTier = court?.priceTier || 'Other';
      if (priceTier === 'Other' && notes) {
        const inferred = normalizePriceTier(notes);
        if (inferred !== 'Other') priceTier = inferred;
      }

      sessions.push({
        day,
        timeText,
        startMinutes: parseStartMinutes(timeText),
        scheduleUrl,
        setting,
        courtId: court?.id || courtId,
        courtName,
        city,
        address: court?.address || '',
        mapsUrl: court?.mapsUrl || '',
        distanceMiles: court?.distanceMiles ?? null,
        driveMinutes: court?.driveMinutes ?? null,
        driveMiles: court?.driveMiles ?? null,
        priceTier,
        priceDetail: court?.priceDetail || '',
        notes,
      });
    }
  }

  return sessions;
}

// -------------------- Geocoding Fallback (Cached) --------------------

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function resolveShortMapsRedirect(url, fetchImpl = fetch) {
  if (!/goo\.gl|maps\.app\.goo\.gl/i.test(String(url || ''))) return null;
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      redirect: 'follow',
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; hello_web/1.0)' },
    });
    const finalUrl = res.url || '';
    return extractCoordsFromMapsUrl(finalUrl);
  } catch {
    return null;
  }
}

async function geocodeNominatim(query, fetchImpl = fetch) {
  try {
    const u = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(query)}`;
    const res = await fetchImpl(u, {
      headers: { 'User-Agent': 'hello_web-pickleball-updater/1.0 (local personal app)' },
    });
    if (!res.ok) return null;
    const arr = await res.json();
    if (Array.isArray(arr) && arr.length > 0) {
      const lat = Number(arr[0].lat);
      const lng = Number(arr[0].lon);
      if (Number.isFinite(lat) && Number.isFinite(lng) && lat > 40 && lat < 52 && lng < -115 && lng > -126) {
        return { lat, lng };
      }
    }
  } catch {
    // Ignore transient geocoding error
  }
  return null;
}

export async function enrichMissingCoordinates(courts, geocachePath, { skipGeocode = false } = {}) {
  let cache = {};
  if (geocachePath && fs.existsSync(geocachePath)) {
    try {
      cache = JSON.parse(fs.readFileSync(geocachePath, 'utf8')) || {};
    } catch {
      cache = {};
    }
  }

  let resolvedFromCache = 0;
  let resolvedFromRedirect = 0;
  let resolvedFromNominatim = 0;
  let cacheDirty = false;

  for (const c of courts) {
    if (c.lat !== null && c.lng !== null) continue;
    const key = (c.address || `${c.name}, ${c.city}, WA`).trim();
    if (!key) continue;

    if (cache[key] && Number.isFinite(cache[key].lat) && Number.isFinite(cache[key].lng)) {
      c.lat = cache[key].lat;
      c.lng = cache[key].lng;
      c.distanceMiles = haversineMiles(ORIGIN_LAT, ORIGIN_LNG, c.lat, c.lng);
      resolvedFromCache += 1;
      continue;
    }

    if (skipGeocode) continue;

    // 1) Try resolving short Google Maps URL redirect first (fast, exact)
    let coords = await resolveShortMapsRedirect(c.mapsUrl);
    if (coords) {
      resolvedFromRedirect += 1;
    } else {
      // 2) Fallback to OpenStreetMap Nominatim (polite 1.05s rate limit)
      const q = c.address
        ? /\bWA\b/i.test(c.address)
          ? c.address
          : `${c.address}, WA`
        : `${c.name}, ${c.city || 'Seattle'}, WA`;
      coords = await geocodeNominatim(q);
      if (!coords && c.city) {
        await sleep(1050);
        coords = await geocodeNominatim(`${c.name}, ${c.city}, WA`);
      }
      if (coords) resolvedFromNominatim += 1;
      await sleep(1050);
    }

    if (coords) {
      c.lat = coords.lat;
      c.lng = coords.lng;
      c.distanceMiles = haversineMiles(ORIGIN_LAT, ORIGIN_LNG, c.lat, c.lng);
      cache[key] = coords;
      cacheDirty = true;
    }
  }

  if (cacheDirty && geocachePath) {
    fs.mkdirSync(path.dirname(geocachePath), { recursive: true });
    fs.writeFileSync(geocachePath, `${JSON.stringify(cache, null, 2)}\n`, 'utf8');
  }

  return { resolvedFromCache, resolvedFromRedirect, resolvedFromNominatim };
}

export async function enrichDrivingTimes(
  courts,
  geocachePath,
  {
    skipRouting = false,
    fetchImpl = fetch,
    homeLat = ORIGIN_LAT,
    homeLng = ORIGIN_LNG,
  } = {}
) {
  let cache = {};
  if (geocachePath && fs.existsSync(geocachePath)) {
    try {
      cache = JSON.parse(fs.readFileSync(geocachePath, 'utf8')) || {};
    } catch {
      cache = {};
    }
  }
  // Hash origin coordinates so exact home lat/lng are never stored in tracked geocache
  const originHash = crypto
    .createHash('sha256')
    .update(`${homeLat.toFixed(5)},${homeLng.toFixed(5)}`)
    .digest('hex')
    .slice(0, 12);
  const driveBucketKey = `_driving_${originHash}`;
  // Clean up any older unhashed _driving_lat,lng keys
  let cacheDirty = false;
  for (const k of Object.keys(cache)) {
    if (k.startsWith('_driving_') && k !== driveBucketKey) {
      delete cache[k];
      cacheDirty = true;
    }
  }
  const driveCache =
    cache[driveBucketKey] && typeof cache[driveBucketKey] === 'object' ? cache[driveBucketKey] : {};

  let fromCache = 0;
  let fromOsrm = 0;
  const toQuery = [];

  for (const c of courts) {
    if (c.lat === null || c.lng === null) continue;
    const destKey = `${Number(c.lat).toFixed(5)},${Number(c.lng).toFixed(5)}`;
    const hit = driveCache[destKey];
    if (hit && Number.isFinite(hit.driveMinutes)) {
      c.driveMinutes = hit.driveMinutes;
      c.driveMiles = hit.driveMiles ?? null;
      fromCache += 1;
    } else if (!skipRouting) {
      toQuery.push({ court: c, destKey });
    }
  }

  const BATCH_SIZE = 75;
  for (let i = 0; i < toQuery.length; i += BATCH_SIZE) {
    const chunk = toQuery.slice(i, i + BATCH_SIZE);
    const coordsStr = [
      `${homeLng},${homeLat}`,
      ...chunk.map((item) => `${item.court.lng},${item.court.lat}`),
    ].join(';');
    const url = `${OSRM_TABLE_BASE}/${coordsStr}?sources=0&annotations=duration,distance`;
    try {
      const res = await fetchImpl(url, {
        headers: { 'User-Agent': 'hello_web-pickleball-updater/1.0 (local personal app)' },
      });
      if (!res.ok) continue;
      const json = await res.json();
      const durations = json?.durations?.[0];
      const distances = json?.distances?.[0];
      if (!Array.isArray(durations)) continue;

      for (let j = 0; j < chunk.length; j += 1) {
        const durSec = durations[j + 1];
        const distMeters = Array.isArray(distances) ? distances[j + 1] : null;
        if (Number.isFinite(durSec) && durSec >= 0) {
          const driveMinutes = Math.max(1, Math.round(durSec / 60));
          const driveMiles =
            Number.isFinite(distMeters) && distMeters >= 0
              ? Math.round((distMeters / 1609.344) * 10) / 10
              : null;
          chunk[j].court.driveMinutes = driveMinutes;
          chunk[j].court.driveMiles = driveMiles;
          driveCache[chunk[j].destKey] = { driveMinutes, driveMiles };
          fromOsrm += 1;
          cacheDirty = true;
        }
      }
    } catch {
      // Ignore transient OSRM network failure; fallback to cached values on next run
    }
  }

  if (cacheDirty && geocachePath) {
    cache[driveBucketKey] = driveCache;
    fs.mkdirSync(path.dirname(geocachePath), { recursive: true });
    fs.writeFileSync(geocachePath, `${JSON.stringify(cache, null, 2)}\n`, 'utf8');
  }

  return { fromCache, fromOsrm };
}

// -------------------- Changelog & Serialization --------------------

export function serializePickleballJs(payload) {
  return `/*
 * Data wrapper for pickleball.html — Greater Seattle Pickleball Courts & Play Times.
 * Canonical JSON tables live in data/pickleball_courts.json and data/pickleball_schedule.json.
 * Auto-updated weekly (Wednesdays 5:00 PM) via scripts/update_pickleball.mjs.
 */
window.PICKLEBALL_DATA = ${JSON.stringify(payload, null, 2)};
`;
}

export function prependPickleballChangelog(existingMd, dateIso, summary) {
  const lines = ['### Pickleball'];
  lines.push(
    `- **Synced from Time for Pickleball:** ${summary.courtCount} courts (${summary.withDistanceCount} with distance from ${ORIGIN_ZIP}), ${summary.sessionCount} Mon–Sun play-time sessions.`
  );
  const sectionBlock = `${lines.join('\n')}\n`;

  const todayHeading = `## ${dateIso}`;
  const headingIdx = existingMd.indexOf(todayHeading);
  if (headingIdx !== -1) {
    const afterHeading = headingIdx + todayHeading.length;
    const nextSection = existingMd.indexOf('\n## ', afterHeading);
    const insertAt = nextSection === -1 ? existingMd.length : nextSection;
    const before = existingMd.slice(0, insertAt).replace(/\s*$/, '');
    const after = existingMd.slice(insertAt);
    return `${before}\n\n${sectionBlock}${after}`;
  }

  const firstEntryMatch = existingMd.match(/^## \d{4}-\d{2}-\d{2}/m);
  if (firstEntryMatch) {
    const idx = firstEntryMatch.index;
    return `${existingMd.slice(0, idx)}${todayHeading}\n\n${sectionBlock}\n${existingMd.slice(idx)}`;
  }

  return `${existingMd.replace(/\s*$/, '')}\n\n${todayHeading}\n\n${sectionBlock}`;
}

export function parseArgs(argv) {
  const opts = {
    dryRun: false,
    noCommit: false,
    skipGeocode: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--no-commit') opts.noCommit = true;
    else if (arg === '--skip-geocode') opts.skipGeocode = true;
  }
  return opts;
}

// -------------------- Main --------------------

export async function main(argv = process.argv.slice(2), overrides = {}) {
  const opts = parseArgs(argv);
  const rootDir = overrides.rootDir || DEFAULT_ROOT;
  const todayIso = overrides.todayIso || getTodayIso();
  const courtsJsonPath = path.join(rootDir, 'data', 'pickleball_courts.json');
  const scheduleJsonPath = path.join(rootDir, 'data', 'pickleball_schedule.json');
  const wrapperJsPath = path.join(rootDir, 'data', 'pickleball_data.js');
  const geocachePath = path.join(rootDir, 'data', 'pickleball_geocache.json');
  const changelogPath = path.join(rootDir, 'CHANGELOG.md');
  const fetchImpl = overrides.fetchImpl || fetch;

  console.log(`Fetching ${LOCATIONS_URL} and ${CALENDAR_URL}...`);
  const [locRes, calRes] = await Promise.all([
    fetchImpl(LOCATIONS_URL, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; hello_web/1.0)' } }),
    fetchImpl(CALENDAR_URL, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; hello_web/1.0)' } }),
  ]);

  if (!locRes.ok) throw new Error(`Failed to fetch Locations.html: HTTP ${locRes.status}`);
  if (!calRes.ok) throw new Error(`Failed to fetch Calendar.html: HTTP ${calRes.status}`);

  const [locHtml, calHtml] = await Promise.all([locRes.text(), calRes.text()]);

  const homeCoords = loadHomeCoords(rootDir);
  const courts = parseLocationsHtml(locHtml);
  const geoStats = await enrichMissingCoordinates(courts, geocachePath, {
    skipGeocode: opts.skipGeocode,
  });
  const driveStats = await enrichDrivingTimes(courts, geocachePath, {
    skipRouting: opts.skipGeocode,
    fetchImpl,
    homeLat: homeCoords.lat,
    homeLng: homeCoords.lng,
  });

  // Sort courts by distance from 98011 ascending (nulls last), then name
  courts.sort((a, b) => {
    const da = a.distanceMiles ?? Infinity;
    const db = b.distanceMiles ?? Infinity;
    if (da !== db) return da - db;
    return a.name.localeCompare(b.name);
  });

  const courtsById = new Map();
  for (const c of courts) {
    courtsById.set(c.id, c);
    courtsById.set(c.id.toLowerCase(), c);
  }

  const schedule = parseCalendarHtml(calHtml, courtsById);

  // Attach scheduled days summary onto each court
  const daysByCourtId = new Map();
  for (const s of schedule) {
    if (!s.courtId) continue;
    if (!daysByCourtId.has(s.courtId)) daysByCourtId.set(s.courtId, new Set());
    daysByCourtId.get(s.courtId).add(s.day);
  }
  for (const c of courts) {
    const set = daysByCourtId.get(c.id);
    c.scheduledDays = set ? DAYS_OF_WEEK.filter((d) => set.has(d)) : [];
  }

  const withDistanceCount = courts.filter((c) => c.distanceMiles !== null).length;
  const withDriveCount = courts.filter((c) => c.driveMinutes !== null).length;
  console.log(
    `Parsed ${courts.length} courts (${withDistanceCount} with distance from ${ORIGIN_ZIP}, ${withDriveCount} with driving time from home [cache=${driveStats.fromCache}, osrm=${driveStats.fromOsrm}]; ` +
      `geo cache=${geoStats.resolvedFromCache}, redirect=${geoStats.resolvedFromRedirect}, nominatim=${geoStats.resolvedFromNominatim}) ` +
      `and ${schedule.length} Mon–Sun play-time sessions.`
  );

  // Safety guard against upstream layout breakage
  if (courts.length < MIN_COURTS_GUARD || schedule.length < MIN_SESSIONS_GUARD) {
    console.error(
      `Safety halt: parsed ${courts.length} courts (<${MIN_COURTS_GUARD}) or ${schedule.length} sessions (<${MIN_SESSIONS_GUARD}). Keeping existing files untouched.`
    );
    console.log(
      `SUMMARY_NOTIFICATION=Pickleball review needed: only ${courts.length} courts / ${schedule.length} sessions parsed`
    );
    process.exitCode = 2;
    return { courts, schedule };
  }

  const courtsPayload = {
    lastUpdated: todayIso,
    sourceUrl: LOCATIONS_URL,
    originZip: ORIGIN_ZIP,
    originCoords: { lat: ORIGIN_LAT, lng: ORIGIN_LNG },
    totalCourts: courts.length,
    courts,
  };

  const schedulePayload = {
    lastUpdated: todayIso,
    sourceUrl: CALENDAR_URL,
    originZip: ORIGIN_ZIP,
    days: DAYS_OF_WEEK,
    totalSessions: schedule.length,
    sessions: schedule,
  };

  const combinedPayload = {
    lastUpdated: todayIso,
    originZip: ORIGIN_ZIP,
    sources: { locations: LOCATIONS_URL, calendar: CALENDAR_URL },
    courts,
    sessions: schedule,
  };

  if (opts.dryRun) {
    console.log(
      `DRY-RUN: would write ${courts.length} courts and ${schedule.length} sessions (no files modified).`
    );
    console.log(
      `SUMMARY_NOTIFICATION=Pickleball dry-run (${courts.length} courts, ${schedule.length} sessions)`
    );
    return { courts, schedule };
  }

  fs.mkdirSync(path.join(rootDir, 'data'), { recursive: true });
  fs.writeFileSync(courtsJsonPath, `${JSON.stringify(courtsPayload, null, 2)}\n`, 'utf8');
  fs.writeFileSync(scheduleJsonPath, `${JSON.stringify(schedulePayload, null, 2)}\n`, 'utf8');
  fs.writeFileSync(wrapperJsPath, serializePickleballJs(combinedPayload), 'utf8');

  if (fs.existsSync(changelogPath)) {
    const prevMd = fs.readFileSync(changelogPath, 'utf8');
    const nextMd = prependPickleballChangelog(prevMd, todayIso, {
      courtCount: courts.length,
      withDistanceCount,
      sessionCount: schedule.length,
    });
    fs.writeFileSync(changelogPath, nextMd, 'utf8');
  }

  if (!opts.noCommit) {
    try {
      const filesToAdd = [
        'data/pickleball_courts.json',
        'data/pickleball_schedule.json',
        'data/pickleball_data.js',
      ];
      if (fs.existsSync(geocachePath)) filesToAdd.push('data/pickleball_geocache.json');
      if (fs.existsSync(changelogPath)) filesToAdd.push('CHANGELOG.md');
      execFileSync('git', ['-C', rootDir, 'add', ...filesToAdd], { stdio: 'pipe' });
      const status = execFileSync('git', ['-C', rootDir, 'status', '--porcelain', ...filesToAdd], {
        encoding: 'utf8',
      }).trim();
      if (status) {
        execFileSync(
          'git',
          [
            '-C',
            rootDir,
            'commit',
            '-m',
            `Weekly pickleball update ${todayIso}: ${courts.length} courts, ${schedule.length} sessions`,
          ],
          { stdio: 'pipe' }
        );
      }
    } catch (err) {
      console.warn(`WARN: git commit skipped: ${err.message}`);
    }
  }

  console.log(
    `SUMMARY_NOTIFICATION=Pickleball updated (${courts.length} courts, ${schedule.length} sessions)`
  );
  return { courts, schedule };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch((err) => {
    console.error(`FATAL: ${err.message}`);
    process.exit(1);
  });
}
