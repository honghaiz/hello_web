#!/usr/bin/env node
/**
 * Weekly auto-updater & initial seeder for data/movies.js using:
 * - Option A deterministic YouTube verification (public Atom RSS + oEmbed + watch-page metadata)
 * - Antigravity CLI (agy) in headless stream-json mode for discovery, movie filtering & AI-origin tagging
 * Strictly enforces lengthSeconds >= 3000 (>= 50 minutes) and labels every movie as Human-Made,
 * AI-Generated, or AI-Remastered.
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
  uniqueValidDomains,
  normalizeName,
  callAgy,
} from './lib/agy_client.mjs';
import {
  MIN_MOVIE_SECONDS,
  extractVideoId,
  fetchChannelFeed,
  verifyYouTubeVideo,
  checkOembed,
  mapWithConcurrency,
} from './lib/youtube_verifier.mjs';

export const MIN_DURATION_MIN = 50;
export const DEFAULT_MAX_MOVIES = 500;
export const DEFAULT_SEED_TARGET = 200;
export const DEFAULT_VERIFY_BATCH = 25;
export const DEFAULT_CLASSIFY_BATCH = 25;
export const MAX_NEW_PER_WEEKLY_RUN = 15;
export const MAX_REMOVAL_RATIO = 0.25;

export const VALID_COLLECTIONS = ['asian', 'english_classic', 'ai_cinema'];
export const VALID_AI_STATUS = ['human', 'ai_generated', 'ai_assisted', 'unknown'];
export const VALID_GENRES = [
  'Drama',
  'Action',
  'Martial Arts',
  'Thriller',
  'Noir',
  'Sci-Fi',
  'Comedy',
  'Romance',
  'Historical',
  'Horror',
  'Mystery',
  'Documentary',
  'Animation',
  'Fantasy',
];

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ROOT = path.resolve(__dirname, '..');

// -------------------- CLI & File I/O --------------------

export function parseArgs(argv) {
  const opts = {
    seed: false,
    dryRun: false,
    skipVerify: false,
    skipDiscovery: false,
    noCommit: false,
    targetCountSpecified: false,
    targetCount: DEFAULT_SEED_TARGET,
    maxMovies: DEFAULT_MAX_MOVIES,
    batchSize: DEFAULT_CLASSIFY_BATCH,
    verifyLimit: DEFAULT_VERIFY_BATCH,
    model: DEFAULT_MODEL,
    agyBin: DEFAULT_AGY_BIN,
    printTimeout: '5m',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--seed') opts.seed = true;
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--skip-verify') opts.skipVerify = true;
    else if (arg === '--skip-discovery') opts.skipDiscovery = true;
    else if (arg === '--no-commit') opts.noCommit = true;
    else if (arg === '--target-count' && argv[i + 1]) {
      const n = Number.parseInt(argv[++i], 10);
      if (Number.isFinite(n) && n >= 10 && n <= 1000) {
        opts.targetCount = n;
        opts.targetCountSpecified = true;
      }
    } else if (arg === '--max-movies' && argv[i + 1]) {
      const n = Number.parseInt(argv[++i], 10);
      if (Number.isFinite(n) && n >= 10 && n <= 1000) opts.maxMovies = n;
    } else if ((arg === '--batch-size' || arg === '--limit') && argv[i + 1]) {
      const n = Number.parseInt(argv[++i], 10);
      if (Number.isFinite(n) && n >= 1 && n <= 100) opts.batchSize = n;
    } else if (arg === '--window-days' && argv[i + 1]) {
      i += 1; // Accepted for combined run_weekly.sh invocations.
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

export function createEmptyMoviesData(todayIso = getTodayIso()) {
  return {
    lastUpdated: todayIso,
    maxMovies: DEFAULT_MAX_MOVIES,
    minDurationMin: MIN_DURATION_MIN,
    collections: [
      { id: 'asian', label: 'Asian Cinema' },
      { id: 'english_classic', label: 'English Classics' },
      { id: 'ai_cinema', label: 'AI Cinema' },
    ],
    genres: [...VALID_GENRES],
    movies: [],
    removed: [],
  };
}

export const DEFAULT_MOVIES_HEADER = `/*
 * Data for movies.html — Curated Full-Length YouTube Movies (>= 50 minutes).
 *
 * EDIT THIS FILE (or run scripts/update_movies.mjs), not the HTML.
 * Updated every Wednesday at 5:00 PM via scripts/run_weekly.sh.
 * Every movie is verified live and strictly >= 50 minutes long (Option A: no API key),
 * with an explicit AI-origin label (human, ai_generated, or ai_assisted).
 */`;

export function loadMoviesFile(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const commentMatch = raw.match(/^(\/\*[\s\S]*?\*\/)\s*/);
  const headerComment = commentMatch ? commentMatch[1] : DEFAULT_MOVIES_HEADER;

  const context = { window: {} };
  vm.runInNewContext(raw, context, { filename: filePath, timeout: 2000 });
  const data = context.window?.MOVIES_DATA;

  if (!data || !Array.isArray(data.movies)) {
    throw new Error(`Invalid MOVIES_DATA structure in ${filePath}`);
  }
  return { data, headerComment };
}

export function serializeMoviesFile(data, headerComment = DEFAULT_MOVIES_HEADER) {
  const header = headerComment ? `${headerComment}\n` : '';
  const indentArray = (arr) =>
    JSON.stringify(arr, null, 2)
      .split('\n')
      .map((line, idx) => (idx === 0 ? line : `  ${line}`))
      .join('\n');

  const collections = Array.isArray(data.collections)
    ? data.collections
    : createEmptyMoviesData(data.lastUpdated).collections;
  const genres = Array.isArray(data.genres) ? data.genres : VALID_GENRES;

  return `${header}window.MOVIES_DATA = {
  lastUpdated: '${data.lastUpdated}',
  maxMovies: ${data.maxMovies || DEFAULT_MAX_MOVIES},
  minDurationMin: ${data.minDurationMin || MIN_DURATION_MIN},
  collections: ${indentArray(collections)},
  genres: ${indentArray(genres)},

  movies: ${indentArray(data.movies || [])},

  removed: ${indentArray(data.removed || [])},
};
`;
}

// -------------------- Normalization Helpers --------------------

export function normalizeCollection(col, fallback = 'english_classic') {
  const s = String(col || '').trim().toLowerCase();
  if (VALID_COLLECTIONS.includes(s)) return s;
  if (/asian|korean|chinese|taiwan|hong kong|japanese|martial|wuxia/.test(s)) return 'asian';
  if (/ai/.test(s)) return 'ai_cinema';
  if (/english|classic/.test(s)) return 'english_classic';
  return VALID_COLLECTIONS.includes(fallback) ? fallback : 'english_classic';
}

export function normalizeGenres(genres) {
  const out = [];
  for (const raw of genres || []) {
    const clean = String(raw || '').trim();
    if (!clean) continue;
    const match = VALID_GENRES.find((g) => g.toLowerCase() === clean.toLowerCase());
    const chosen = match || clean;
    if (!out.includes(chosen)) out.push(chosen);
    if (out.length >= 3) break;
  }
  return out.length > 0 ? out : ['Drama'];
}

export function enforceAiOriginGuardrail({ proposedStatus, proposedReason, verified }) {
  let aiStatus = VALID_AI_STATUS.includes(proposedStatus) ? proposedStatus : 'unknown';
  let aiReason = String(proposedReason || '').trim();

  if (verified?.youtubeSyntheticDisclosure) {
    if (aiStatus === 'human' || aiStatus === 'unknown') {
      aiStatus = verified.keywordAiSignal?.signal === 'ai_assisted' ? 'ai_assisted' : 'ai_generated';
    }
    if (!/synthetic|altered|disclosure/i.test(aiReason)) {
      aiReason = aiReason
        ? `${aiReason} (YouTube synthetic-content disclosure detected.)`
        : 'YouTube watch page carries an Altered or Synthetic Content disclosure.';
    }
  } else if (verified?.keywordAiSignal?.signal === 'ai_generated' && aiStatus === 'unknown') {
    aiStatus = 'ai_generated';
    if (!aiReason) {
      aiReason = `Title/description explicitly identifies generative AI (${verified.keywordAiSignal.matchedTerm}).`;
    }
  } else if (verified?.keywordAiSignal?.signal === 'ai_assisted' && aiStatus === 'unknown') {
    aiStatus = 'ai_assisted';
    if (!aiReason) {
      aiReason = `Title/description indicates AI restoration or upscaling (${verified.keywordAiSignal.matchedTerm}).`;
    }
  }

  if (!aiReason) {
    if (aiStatus === 'human') {
      aiReason = 'Human-directed film released through a verified film archive or studio distribution channel.';
    } else if (aiStatus === 'ai_generated') {
      aiReason = 'Feature-length AI-generated cinema project produced with generative AI tools.';
    } else if (aiStatus === 'ai_assisted') {
      aiReason = 'Human-made film digitally restored, upscaled, or enhanced using AI tools.';
    } else {
      aiReason = 'Production origin could not be definitively confirmed from public credits or disclosures.';
    }
  }

  return { aiStatus, aiReason };
}

export function movieDedupKey(title, releaseYear) {
  const norm = normalizeName(title);
  if (!norm) return '';
  return releaseYear ? `${norm}::${releaseYear}` : norm;
}

// -------------------- JSON Schemas & Prompts --------------------

export const DISCOVER_MOVIES_SCHEMA = {
  type: 'object',
  properties: {
    movies: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          videoId: { type: 'string' },
          title: { type: 'string' },
          releaseYear: { type: ['integer', 'null'] },
          collection: { type: 'string', enum: VALID_COLLECTIONS },
          genres: { type: 'array', items: { type: 'string' } },
          language: { type: 'string' },
          subtitles: { type: 'string' },
          director: { type: 'string' },
          synopsis: { type: 'string' },
          whyRecommended: { type: 'string' },
          aiStatus: { type: 'string', enum: VALID_AI_STATUS },
          aiReason: { type: 'string' },
          sources: { type: 'array', items: { type: 'string' } },
        },
        required: [
          'videoId',
          'title',
          'releaseYear',
          'collection',
          'genres',
          'language',
          'subtitles',
          'director',
          'synopsis',
          'whyRecommended',
          'aiStatus',
          'aiReason',
          'sources',
        ],
      },
    },
  },
  required: ['movies'],
};

export const CLASSIFY_MOVIES_SCHEMA = {
  type: 'object',
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          videoId: { type: 'string' },
          isMovie: { type: 'boolean' },
          title: { type: 'string' },
          releaseYear: { type: ['integer', 'null'] },
          collection: { type: 'string', enum: VALID_COLLECTIONS },
          genres: { type: 'array', items: { type: 'string' } },
          language: { type: 'string' },
          subtitles: { type: 'string' },
          director: { type: 'string' },
          synopsis: { type: 'string' },
          whyRecommended: { type: 'string' },
          aiStatus: { type: 'string', enum: VALID_AI_STATUS },
          aiReason: { type: 'string' },
          sources: { type: 'array', items: { type: 'string' } },
        },
        required: [
          'videoId',
          'isMovie',
          'title',
          'releaseYear',
          'collection',
          'genres',
          'language',
          'subtitles',
          'director',
          'synopsis',
          'whyRecommended',
          'aiStatus',
          'aiReason',
          'sources',
        ],
      },
    },
  },
  required: ['results'],
};

export function buildDiscoveryPrompt({
  todayIso,
  existingIds = [],
  removedIds = [],
  focus = 'all',
  targetCount = 25,
}) {
  const focusBlock =
    focus === 'ai_cinema'
      ? `Focus exclusively on FULL-LENGTH AI-GENERATED MOVIES on YouTube (each MUST be at least 50 minutes long, uploaded recently in 2024–2026, openly made with Sora, Veo, Kling, Runway, Hailuo, Pika, Seedance, Luma, LongStories.ai, etc.). Find up to ${targetCount} verified videoIds.`
      : focus === 'asian'
        ? `Focus on FULL-LENGTH ASIAN CINEMA movies on YouTube (Chinese, Taiwanese, Hong Kong, Korean, Japanese — each MUST be at least 50 minutes long, strongly preferring 2024–2026 uploads/restorations from official studio/archive channels like KOFA, iQIYI, YOUKU, Tencent, MGTV, Wu Tang Collection, AsianCrush, etc.). Find up to ${targetCount} verified videoIds.`
        : `Aim for a balanced mix across Asian Cinema (~45%), English Classics (~40%), and full-length AI-Generated Movies (~15%), returning up to ${targetCount} verified videoIds.`;

  return `Find real, currently available FULL-LENGTH movies on YouTube (each MUST be at least 50 minutes long) for a curated movie catalog updated on ${todayIso}.

Use your web search tool (search_web) to verify every YouTube video URL/ID, channel, and film detail. Do NOT edit any files or run any shell commands — only use web search and return JSON matching the schema. Never invent or guess YouTube video IDs; every videoId must be the exact 11-character ID from a verified youtube.com/watch?v=... or youtu.be/... URL found via search.

Target focus & preferences:
1. Recency preference: Strongly prioritize videos uploaded or restored on YouTube recently (2024–2026 uploads first, especially newly released official streams, recent 4K restorations, and recent AI-generated feature films).
2. Taste & focus:
   ${focusBlock}
3. Strict exclusions:
   - NO trailers, teasers, movie recaps/summaries ("explained in 15 minutes"), clips, or short films under 50 minutes.
   - NO livestreams, 24/7 loops, podcasts, video essays, audiobooks, or gameplay videos.
   - Do NOT return any videoId already listed in these sets:
     existing: ${JSON.stringify(existingIds.slice(0, 140))}
     removed: ${JSON.stringify(removedIds.slice(0, 80))}

AI-origin labeling rules (required for every movie):
- "human": Real human-made movie with verified film credits/studio/archive provenance.
- "ai_generated": Movie whose visuals/scenes are primarily generated by AI video tools.
- "ai_assisted": Real human-made classic enhanced by AI (e.g., 4K AI upscaling, AI colorization/restoration) or hybrid AI-assisted indie film.
- "unknown": Only if origin genuinely cannot be confirmed.
Always provide a concise 1-sentence "aiReason" citing the concrete evidence.`;
}

export function buildClassificationPrompt({ todayIso, candidates }) {
  const payload = candidates.map((c) => ({
    videoId: c.videoId,
    rawTitle: c.title,
    channel: c.channel,
    durationMin: c.durationMin,
    uploadDate: c.uploadDate,
    defaultCollection: c.defaultCollection || '',
    defaultLanguage: c.defaultLanguage || '',
    defaultAiHint: c.defaultAiHint || '',
    youtubeSyntheticDisclosure: Boolean(c.youtubeSyntheticDisclosure),
    keywordAiSignal: c.keywordAiSignal || { signal: 'none', matchedTerm: '' },
    descriptionSnippet: String(c.description || '').slice(0, 500),
  }));

  return `Review the following batch of ${payload.length} verified YouTube videos for ${todayIso}. Every video has ALREADY been confirmed live and strictly >= 50 minutes long by YouTube metadata. Use web search (search_web) as needed to verify film provenance, release year, director, and whether each video is a real movie and whether it is AI-generated. Do NOT edit files or run shell commands.

For every videoId in the input, decide:
1. isMovie (boolean):
   - true ONLY if it is an actual full-length movie, feature documentary, or feature-length AI-generated film/anthology.
   - false for podcasts, livestreams, interviews, commentary-only talks, video essays, movie recaps, reaction videos, lectures, gameplay walkthroughs, or music/ambient streams.
2. Clean metadata:
   - Strip clickbait noise from title (e.g. remove "FULL MOVIE | FREE | 4K | ENG SUB"). Keep clean title.
   - collection: "asian" (Chinese/Taiwanese/HK/Korean/Japanese), "english_classic" (English-language classic/indie/vault cinema), or "ai_cinema" (if primarily AI-generated).
   - genres: 1–3 from ${JSON.stringify(VALID_GENRES)}.
   - language & subtitles (e.g., "English subs" or "Native English" or "Unverified"), releaseYear (integer or null), director (string or "" if unknown), synopsis (1–2 sentences), whyRecommended (1 sentence), sources (real domains).
3. AI-origin classification (strictly required):
   - Check youtubeSyntheticDisclosure, keywordAiSignal, descriptionSnippet, channel, and real-world film credits.
   - Label "ai_generated" if visuals/story are generated primarily with AI video tools.
   - Label "ai_assisted" if a human-made classic film is explicitly AI-upscaled, AI-restored, or AI-colorized.
   - Label "human" if verified as a real human-made studio/indie/archive movie.
   - Label "unknown" only if uncertain.
   - Provide a concrete 1-sentence "aiReason".

Do not guess unverified directors or release years; leave director as "" or releaseYear as null if not confirmed. Return JSON matching the schema.

Candidates:
${JSON.stringify(payload, null, 2)}`;
}

// -------------------- State Mutations & Guards --------------------

export function selectLinkRotBatch(movies, limit = DEFAULT_VERIFY_BATCH) {
  return [...(movies || [])]
    .sort((a, b) => (a.lastChecked || '').localeCompare(b.lastChecked || ''))
    .slice(0, limit);
}

export function applyLinkRotChecks({ data, checkResults, todayIso }) {
  const resultMap = new Map(checkResults.map((r) => [r.videoId, r]));
  const removed = [];
  const checked = [];
  const transientSkipped = [];

  const nextMovies = [];
  for (const movie of data.movies) {
    const res = resultMap.get(movie.videoId);
    if (!res) {
      nextMovies.push(movie);
      continue;
    }

    if (res.transientError || res.exists === null) {
      transientSkipped.push(movie.videoId);
      nextMovies.push(movie);
      continue;
    }

    if (res.exists === false) {
      removed.push({
        videoId: movie.videoId,
        title: movie.title,
        reason: res.reason || 'unavailable_or_deleted',
        removedAt: todayIso,
      });
      continue;
    }

    checked.push(movie.videoId);
    nextMovies.push({
      ...movie,
      embeddable: res.embeddable !== null && res.embeddable !== undefined ? Boolean(res.embeddable) : movie.embeddable,
      lastChecked: todayIso,
    });
  }

  data.movies = nextMovies;
  const removedIds = new Set((data.removed || []).map((r) => r.videoId));
  data.removed = [...(data.removed || [])];
  for (const r of removed) {
    if (!removedIds.has(r.videoId)) {
      data.removed.push(r);
      removedIds.add(r.videoId);
    }
  }

  return { removed, checked, transientSkipped };
}

export function applyClassifiedMovies({
  data,
  verifiedById,
  classifiedResults,
  todayIso,
  maxAdd = Infinity,
}) {
  const existingIds = new Set((data.movies || []).map((m) => m.videoId));
  const removedIds = new Set((data.removed || []).map((r) => r.videoId));
  const existingTitleKeys = new Set(
    (data.movies || []).map((m) => movieDedupKey(m.title, m.releaseYear)).filter(Boolean)
  );

  const added = [];
  const rejected = [];

  for (const item of classifiedResults || []) {
    if (added.length >= maxAdd) break;
    const vid = extractVideoId(item.videoId);
    if (!vid) {
      rejected.push({ videoId: item.videoId, reason: 'invalid_video_id' });
      continue;
    }
    if (existingIds.has(vid) || removedIds.has(vid)) {
      rejected.push({ videoId: vid, reason: 'duplicate_or_removed' });
      continue;
    }

    const verified = verifiedById.get(vid);
    if (!verified || !verified.passesDurationGate) {
      rejected.push({
        videoId: vid,
        reason: verified?.reason || 'failed_deterministic_verification',
      });
      continue;
    }

    if (item.isMovie === false) {
      rejected.push({ videoId: vid, reason: 'not_a_movie' });
      continue;
    }

    const cleanTitle = String(item.title || verified.title || '').trim();
    if (!cleanTitle) {
      rejected.push({ videoId: vid, reason: 'empty_title' });
      continue;
    }

    const releaseYear =
      Number.isInteger(item.releaseYear) && item.releaseYear >= 1895 && item.releaseYear <= 2030
        ? item.releaseYear
        : null;
    const titleKey = movieDedupKey(cleanTitle, releaseYear);
    if (titleKey && existingTitleKeys.has(titleKey)) {
      rejected.push({ videoId: vid, reason: `duplicate_title_year:${titleKey}` });
      continue;
    }

    const { aiStatus, aiReason } = enforceAiOriginGuardrail({
      proposedStatus: item.aiStatus,
      proposedReason: item.aiReason,
      verified,
    });

    let collection = normalizeCollection(item.collection, verified.defaultCollection);
    if (aiStatus === 'ai_generated' && collection !== 'ai_cinema') {
      collection = 'ai_cinema';
    }

    const domains = uniqueValidDomains([...(item.sources || []), 'youtube.com']);

    const entry = {
      videoId: vid,
      title: cleanTitle,
      releaseYear,
      durationMin: verified.durationMin,
      lengthSeconds: verified.lengthSeconds,
      collection,
      genres: normalizeGenres(item.genres),
      language: String(item.language || verified.defaultLanguage || 'English').trim() || 'English',
      subtitles: String(item.subtitles || 'Unverified').trim() || 'Unverified',
      director: String(item.director || '').trim(),
      channel: verified.channel || '',
      channelId: verified.channelId || '',
      uploadDate: verified.uploadDate || todayIso,
      embeddable: Boolean(verified.embeddable),
      synopsis: String(item.synopsis || '').trim() || cleanTitle,
      whyRecommended:
        String(item.whyRecommended || '').trim() ||
        `Verified full-length film (${verified.durationMin} min) from ${verified.channel || 'YouTube'}.`,
      aiStatus,
      aiReason,
      youtubeSyntheticDisclosure: Boolean(verified.youtubeSyntheticDisclosure),
      addedAt: todayIso,
      lastChecked: todayIso,
      sources: domains,
    };

    data.movies.push(entry);
    existingIds.add(vid);
    if (titleKey) existingTitleKeys.add(titleKey);
    added.push(entry);
  }

  return { added, rejected };
}

export function selectTopMovies(movies, targetCount = DEFAULT_MAX_MOVIES, desiredMix = null) {
  const sorted = [...(movies || [])].sort((a, b) => {
    const uCmp = (b.uploadDate || '').localeCompare(a.uploadDate || '');
    if (uCmp !== 0) return uCmp;
    return (b.addedAt || '').localeCompare(a.addedAt || '');
  });

  if (sorted.length <= targetCount) return sorted;

  const mix = desiredMix || {
    ai_cinema: Math.round(targetCount * 0.15),
    asian: Math.round(targetCount * 0.45),
    english_classic: Math.round(targetCount * 0.40),
  };

  const selected = [];
  const selectedIds = new Set();

  // First ensure every AI-generated film up to its generous quota gets included
  for (const col of ['ai_cinema', 'asian', 'english_classic']) {
    const quota = mix[col] || 0;
    let count = 0;
    for (const m of sorted) {
      if (count >= quota || selected.length >= targetCount) break;
      if (m.collection === col && !selectedIds.has(m.videoId)) {
        selected.push(m);
        selectedIds.add(m.videoId);
        count += 1;
      }
    }
  }

  // Backfill remaining slots with newest uploads overall
  for (const m of sorted) {
    if (selected.length >= targetCount) break;
    if (!selectedIds.has(m.videoId)) {
      selected.push(m);
      selectedIds.add(m.videoId);
    }
  }

  return selected.sort((a, b) => (b.uploadDate || '').localeCompare(a.uploadDate || ''));
}

export function prependMoviesChangelog(existingMd, dateIso, summary) {
  const lines = ['### Movies'];
  if (summary.added.length) {
    const preview = summary.added
      .slice(0, 8)
      .map((m) => `${m.title} [${m.aiStatus === 'ai_generated' ? 'AI' : 'Human'}, ${m.durationMin}m]`)
      .join(', ');
    const more = summary.added.length > 8 ? ` (+${summary.added.length - 8} more)` : '';
    lines.push(`- **Added (${summary.added.length}):** ${preview}${more}`);
  }
  if (summary.removed.length) {
    for (const r of summary.removed.slice(0, 10)) {
      lines.push(`- **Removed:** ${r.title} (${r.videoId} — ${r.reason})`);
    }
  }
  if (!summary.added.length && !summary.removed.length) {
    lines.push(
      `- **Routine weekly check:** verified ${summary.checked.length} movies; 0 removed, 0 added (total ${summary.totalCount}).`
    );
  }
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

// -------------------- Candidate Pipeline & Main --------------------

async function classifyBatches({
  verifiedCandidates,
  batchSize,
  todayIso,
  agyBin,
  model,
  printTimeout,
  data,
  maxAdd,
  warnings,
}) {
  const added = [];
  const rejected = [];
  const verifiedById = new Map(verifiedCandidates.map((v) => [v.videoId, v]));

  for (let i = 0; i < verifiedCandidates.length; i += batchSize) {
    if (added.length >= maxAdd) break;
    const batch = verifiedCandidates.slice(i, i + batchSize);
    const prompt = buildClassificationPrompt({ todayIso, candidates: batch });
    const res = await callAgy({
      agyBin,
      model,
      prompt,
      jsonSchema: CLASSIFY_MOVIES_SCHEMA,
      printTimeout,
    });
    const applied = applyClassifiedMovies({
      data,
      verifiedById,
      classifiedResults: res.parsed?.results || [],
      todayIso,
      maxAdd: maxAdd - added.length,
    });
    added.push(...applied.added);
    rejected.push(...applied.rejected);
  }

  if (verifiedCandidates.length > 0 && added.length === 0 && warnings) {
    warnings.push('Classification batches produced 0 accepted movies.');
  }
  return { added, rejected };
}

export async function main(argv = process.argv.slice(2), overrides = {}) {
  const opts = parseArgs(argv);
  const rootDir = overrides.rootDir || DEFAULT_ROOT;
  const dataPath = path.join(rootDir, 'data', 'movies.js');
  const channelsPath = path.join(rootDir, 'data', 'movie_channels.json');
  const changelogPath = path.join(rootDir, 'CHANGELOG.md');
  const backupDir = path.join(rootDir, 'data', 'backups');
  const logsDir = path.join(rootDir, 'logs');
  const agyBin = overrides.agyBin || opts.agyBin;

  const todayIso = overrides.todayIso || getTodayIso();
  const timestamp = overrides.timestamp || getTimestamp();

  let workingData;
  let headerComment = DEFAULT_MOVIES_HEADER;
  if (fs.existsSync(dataPath)) {
    const loaded = loadMoviesFile(dataPath);
    workingData = JSON.parse(JSON.stringify(loaded.data));
    headerComment = loaded.headerComment;
  } else {
    workingData = createEmptyMoviesData(todayIso);
  }

  const startCount = workingData.movies.length;
  const aggregate = {
    checked: [],
    removed: [],
    transientSkipped: [],
    added: [],
    rejected: [],
    warnings: [],
    totalCount: startCount,
  };

  // Step 1: Link-rot verification on existing movies
  if (!opts.skipVerify && workingData.movies.length > 0) {
    const batch = selectLinkRotBatch(workingData.movies, opts.verifyLimit);
    const checkResults = await mapWithConcurrency(
      batch,
      5,
      async (movie) => {
        const res = await checkOembed(movie.videoId);
        return {
          videoId: movie.videoId,
          exists: res.exists,
          embeddable: res.embeddable,
          transientError: res.transientError,
          reason: res.exists === false ? `oembed_http_${res.status}` : '',
        };
      },
      100
    );
    const rotRes = applyLinkRotChecks({ data: workingData, checkResults, todayIso });
    aggregate.checked.push(...rotRes.checked);
    aggregate.removed.push(...rotRes.removed);
    aggregate.transientSkipped.push(...rotRes.transientSkipped);
  }

  // Safety check on automated removals before adding new movies
  const removalRatio = startCount > 0 ? aggregate.removed.length / startCount : 0;
  if (startCount >= 10 && (removalRatio > MAX_REMOVAL_RATIO || workingData.movies.length < 10)) {
    if (!opts.dryRun) {
      fs.mkdirSync(logsDir, { recursive: true });
      const proposalPath = path.join(logsDir, `movies-proposal-${timestamp}.json`);
      fs.writeFileSync(
        proposalPath,
        `${JSON.stringify({ timestamp, todayIso, startCount, ...aggregate }, null, 2)}\n`,
        'utf8'
      );
      console.log(`Saved safety-halt proposal to ${proposalPath}`);
    }
    const notice = `Movies review needed: ${aggregate.removed.length}/${startCount} failed check`;
    console.log(`SUMMARY_NOTIFICATION=${notice}`);
    process.exitCode = 2;
    return aggregate;
  }

  const existingIds = new Set(workingData.movies.map((m) => m.videoId));
  const removedIds = new Set((workingData.removed || []).map((r) => r.videoId));

  // Step 2: Poll verified RSS feeds for newest uploads
  const rssCandidates = [];
  if (fs.existsSync(channelsPath)) {
    const registry = JSON.parse(fs.readFileSync(channelsPath, 'utf8'));
    const feeds = await mapWithConcurrency(
      registry.channels || [],
      5,
      (ch) => fetchChannelFeed(ch),
      100
    );
    for (const feed of feeds) {
      for (const entry of feed.entries) {
        if (!existingIds.has(entry.videoId) && !removedIds.has(entry.videoId)) {
          rssCandidates.push(entry);
        }
      }
    }
  }

  // Deduplicate RSS candidates by videoId, preferring newest publishedAt
  const uniqueRssMap = new Map();
  for (const c of rssCandidates) {
    if (!uniqueRssMap.has(c.videoId)) uniqueRssMap.set(c.videoId, c);
  }
  const uniqueRss = [...uniqueRssMap.values()].sort((a, b) =>
    (b.publishedAt || '').localeCompare(a.publishedAt || '')
  );

  // Deterministically verify RSS candidates BEFORE calling agy (>= 50 min hard gate)
  const verifiedRssAll = await mapWithConcurrency(
    uniqueRss,
    4,
    (c) => verifyYouTubeVideo(c.videoId, c),
    120
  );
  const passedRssRaw = verifiedRssAll.filter((v) => v.passesDurationGate);
  // Balance RSS pool by collection (prioritizing newest uploads in each collection)
  // so classification sees all collections instead of stalling if one channel publishes daily.
  const byCol = { ai_cinema: [], asian: [], english_classic: [] };
  for (const v of passedRssRaw) {
    const col = normalizeCollection(v.defaultCollection);
    byCol[col].push(v);
  }
  for (const arr of Object.values(byCol)) {
    arr.sort((a, b) => (b.uploadDate || '').localeCompare(a.uploadDate || ''));
  }
  const perColCap = opts.seed
    ? { ai_cinema: 100, asian: 200, english_classic: 200 }
    : { ai_cinema: 20, asian: 25, english_classic: 25 };
  const passedRss = [];
  let idx = 0;
  while (true) {
    let addedAny = false;
    for (const col of ['ai_cinema', 'asian', 'english_classic']) {
      if (idx < Math.min(byCol[col].length, perColCap[col])) {
        passedRss.push(byCol[col][idx]);
        addedAny = true;
      }
    }
    if (!addedAny) break;
    idx += 1;
  }

  console.log(
    `RSS pool: ${uniqueRss.length} unseen entries -> ${passedRssRaw.length} verified >= ${MIN_DURATION_MIN} min (selected ${passedRss.length} for classification)`
  );

  // Step 3: Classify RSS pool via agy in batches
  const effectiveCap =
    opts.seed && opts.targetCountSpecified ? opts.targetCount : opts.maxMovies;
  const maxAdd = opts.seed
    ? Math.max(effectiveCap - workingData.movies.length, 0)
    : MAX_NEW_PER_WEEKLY_RUN;

  if (passedRss.length > 0 && workingData.movies.length < effectiveCap) {
    try {
      const clsRes = await classifyBatches({
        verifiedCandidates: passedRss,
        batchSize: opts.batchSize,
        todayIso,
        agyBin,
        model: opts.model,
        printTimeout: opts.printTimeout,
        data: workingData,
        maxAdd,
        warnings: aggregate.warnings,
      });
      aggregate.added.push(...clsRes.added);
      aggregate.rejected.push(...clsRes.rejected);
    } catch (err) {
      if (err.isAuthError) {
        console.error(`ERROR: ${err.message}`);
        console.log('AUTH_REQUIRED=1');
        process.exitCode = 3;
        return aggregate;
      }
      aggregate.warnings.push(`RSS classification failed: ${err.message}`);
    }
  }

  // Step 4: Targeted agy discovery for AI-generated features & gap-filling
  if (!opts.skipDiscovery) {
    const aiCount = workingData.movies.filter((m) => m.collection === 'ai_cinema').length;
    const asianCount = workingData.movies.filter((m) => m.collection === 'asian').length;
    const passesNeeded = opts.seed
      ? [
          ...(aiCount < 12 ? [{ focus: 'ai_cinema', targetCount: 10 }] : []),
          ...(workingData.movies.length < opts.targetCount
            ? [{ focus: asianCount < 45 ? 'asian' : 'all', targetCount: Math.min(20, opts.targetCount - workingData.movies.length + 10) }]
            : []),
        ]
      : [{ focus: aiCount < 12 ? 'ai_cinema' : 'all', targetCount: 8 }];

    for (const pass of passesNeeded) {
      if (!opts.seed && aggregate.added.length >= MAX_NEW_PER_WEEKLY_RUN) break;
      try {
        const discRes = await callAgy({
          agyBin,
          model: opts.model,
          prompt: buildDiscoveryPrompt({
            todayIso,
            existingIds: workingData.movies.map((m) => m.videoId),
            removedIds: (workingData.removed || []).map((r) => r.videoId),
            focus: pass.focus,
            targetCount: pass.targetCount,
          }),
          jsonSchema: DISCOVER_MOVIES_SCHEMA,
          printTimeout: opts.printTimeout,
        });

        const rawFound = discRes.parsed?.movies || [];
        const currentIds = new Set(workingData.movies.map((m) => m.videoId));
        const toVerify = [];
        for (const item of rawFound) {
          const vid = extractVideoId(item.videoId);
          if (!vid || currentIds.has(vid) || removedIds.has(vid)) continue;
          currentIds.add(vid);
          toVerify.push({ ...item, videoId: vid, isMovie: true });
        }

        const verifiedDisc = await mapWithConcurrency(
          toVerify,
          6,
          (item) =>
            verifyYouTubeVideo(item.videoId, {
              title: item.title,
              defaultCollection: item.collection,
              defaultLanguage: item.language,
              defaultAiHint: item.aiStatus,
            }),
          80
        );
        const verifiedMap = new Map(verifiedDisc.map((v) => [v.videoId, v]));
        const applied = applyClassifiedMovies({
          data: workingData,
          verifiedById: verifiedMap,
          classifiedResults: toVerify,
          todayIso,
          maxAdd: opts.seed ? 200 : MAX_NEW_PER_WEEKLY_RUN - aggregate.added.length,
        });
        aggregate.added.push(...applied.added);
        aggregate.rejected.push(...applied.rejected);
      } catch (err) {
        if (err.isAuthError) {
          console.error(`ERROR: ${err.message}`);
          console.log('AUTH_REQUIRED=1');
          process.exitCode = 3;
          return aggregate;
        }
        aggregate.warnings.push(`Discovery pass (${pass.focus}) failed: ${err.message}`);
      }
    }
  }

  // Step 5: Keep movies sorted by recency & balance up to effectiveCap
  const cap = effectiveCap;
  workingData.movies = selectTopMovies(workingData.movies, cap);
  workingData.lastUpdated = todayIso;
  workingData.maxMovies = opts.maxMovies;
  workingData.minDurationMin = MIN_DURATION_MIN;
  aggregate.totalCount = workingData.movies.length;

  for (const w of aggregate.warnings) {
    console.warn(`WARN: ${w}`);
  }

  const summaryStr = `+${aggregate.added.length} -${aggregate.removed.length} ~${aggregate.checked.length} checked`;

  if (opts.dryRun) {
    console.log(
      JSON.stringify(
        {
          checked: aggregate.checked.length,
          removed: aggregate.removed,
          added: aggregate.added.map((m) => ({
            videoId: m.videoId,
            title: m.title,
            durationMin: m.durationMin,
            collection: m.collection,
            aiStatus: m.aiStatus,
            uploadDate: m.uploadDate,
          })),
          rejectedCount: aggregate.rejected.length,
          warnings: aggregate.warnings,
          totalCount: workingData.movies.length,
        },
        null,
        2
      )
    );
    console.log(`SUMMARY_NOTIFICATION=Movies dry run (${summaryStr}, total ${workingData.movies.length})`);
    return aggregate;
  }

  if (fs.existsSync(dataPath)) {
    fs.mkdirSync(backupDir, { recursive: true });
    fs.copyFileSync(dataPath, path.join(backupDir, `movies.${timestamp}.js`));
  } else {
    fs.mkdirSync(path.dirname(dataPath), { recursive: true });
  }

  const tmpPath = `${dataPath}.tmp`;
  fs.writeFileSync(tmpPath, serializeMoviesFile(workingData, headerComment), 'utf8');
  try {
    loadMoviesFile(tmpPath);
  } catch (err) {
    fs.rmSync(tmpPath, { force: true });
    throw new Error(`Validation failed after serialize; original untouched: ${err.message}`);
  }
  fs.renameSync(tmpPath, dataPath);

  const existingMd = fs.existsSync(changelogPath)
    ? fs.readFileSync(changelogPath, 'utf8')
    : '# Changelog\n\nAll notable changes to the hello_web data pages. Newest first.\n';
  fs.writeFileSync(changelogPath, prependMoviesChangelog(existingMd, todayIso, aggregate), 'utf8');

  if (!opts.noCommit) {
    const status = execFileSync(
      'git',
      ['-C', rootDir, 'status', '--porcelain', '--', 'data/movies.js', 'CHANGELOG.md'],
      { encoding: 'utf8' }
    ).trim();
    if (status) {
      execFileSync('git', ['-C', rootDir, 'add', 'data/movies.js', 'CHANGELOG.md'], {
        stdio: 'inherit',
      });
      execFileSync(
        'git',
        ['-C', rootDir, 'commit', '-m', `Weekly movies update ${todayIso}: ${summaryStr}`],
        { stdio: 'inherit' }
      );
    }
  }

  console.log(`SUMMARY_NOTIFICATION=Movies updated (${summaryStr}, total ${workingData.movies.length})`);
  return aggregate;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch((err) => {
    console.error(`ERROR: ${err.stack || err.message}`);
    process.exit(1);
  });
}
