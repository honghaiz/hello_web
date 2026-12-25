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
  searchYouTubeLongVideos,
  verifyYouTubeVideo,
  checkOembed,
  fetchPlayerApiMeta,
  mapWithConcurrency,
} from './lib/youtube_verifier.mjs';

export const MIN_DURATION_MIN = 50;
export const DEFAULT_MAX_MOVIES = 500;
export const DEFAULT_SEED_TARGET = 200;
export const DEFAULT_VERIFY_BATCH = 25;
export const DEFAULT_CLASSIFY_BATCH = 15;
export const MAX_NEW_PER_WEEKLY_RUN = 15;
export const MAX_REMOVAL_RATIO = 0.25;

export const VALID_COLLECTIONS = ['asian', 'english_classic', 'ai_cinema', 'other'];
export const VALID_AI_STATUS = ['human', 'ai_generated', 'unknown'];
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
    rebalance: true,
    targetPerBucket: 100,
    refreshPerBucket: 8,
    maxClassify: 320,
    onlyBucket: '',
    pruneUnavailable: false,
    addAiMovies: 0,
    minAsianAi: 55,
    maxPerChannel: 8,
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
    else if (arg === '--prune-unavailable') opts.pruneUnavailable = true;
    else if (arg === '--no-rebalance') opts.rebalance = false;
    else if (arg === '--target-per-bucket' && argv[i + 1]) {
      const n = Number.parseInt(argv[++i], 10);
      if (Number.isFinite(n) && n >= 5 && n <= 500) opts.targetPerBucket = n;
    } else if (arg === '--refresh-per-bucket' && argv[i + 1]) {
      const n = Number.parseInt(argv[++i], 10);
      if (Number.isFinite(n) && n >= 0 && n <= 100) opts.refreshPerBucket = n;
    } else if (arg === '--max-classify' && argv[i + 1]) {
      const n = Number.parseInt(argv[++i], 10);
      if (Number.isFinite(n) && n >= 0 && n <= 1000) opts.maxClassify = n;
    } else if (arg === '--only-bucket' && argv[i + 1]) {
      opts.onlyBucket = String(argv[++i]).trim();
    }
    else if (arg === '--verify-limit' && argv[i + 1]) {
      const n = Number.parseInt(argv[++i], 10);
      if (Number.isFinite(n) && n >= 1 && n <= 1000) opts.verifyLimit = n;
    } else if (arg === '--add-ai-movies' && argv[i + 1]) {
      const n = Number.parseInt(argv[++i], 10);
      if (Number.isFinite(n) && n >= 1 && n <= 500) opts.addAiMovies = n;
    } else if (arg === '--min-asian-ai' && argv[i + 1]) {
      const n = Number.parseInt(argv[++i], 10);
      if (Number.isFinite(n) && n >= 0 && n <= 500) opts.minAsianAi = n;
    } else if (arg === '--max-per-channel' && argv[i + 1]) {
      const n = Number.parseInt(argv[++i], 10);
      if (Number.isFinite(n) && n >= 1 && n <= 50) opts.maxPerChannel = n;
    } else if (arg === '--dry-run') opts.dryRun = true;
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
      { id: 'other', label: 'Other' },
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

  targets: ${JSON.stringify(data.targets || {})},

  rejected: ${indentArray(data.rejected || [])},
};
`;
}

// -------------------- Normalization Helpers --------------------

export function normalizeCollection(col, fallback = 'english_classic') {
  const s = String(col || '').trim().toLowerCase();
  if (VALID_COLLECTIONS.includes(s)) return s;
  if (/ai_cinema|ai cinema|superintelligence|singularity/.test(s)) return 'ai_cinema';
  if (/asian|korean|chinese|mandarin|cantonese|taiwan|hong kong|japanese|thai|martial|wuxia|xianxia|hokkien/.test(s)) return 'asian';
  if (/english|classic/.test(s)) return 'english_classic';
  if (/other|international|foreign|world|european|latin|french|spanish|italian|german|russian|urdu|hindi|arabic/.test(s)) return 'other';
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
  // Collapse any legacy ai_assisted / remastered status into human.
  const normalizedProposed = proposedStatus === 'ai_assisted' ? 'human' : proposedStatus;
  let aiStatus = VALID_AI_STATUS.includes(normalizedProposed) ? normalizedProposed : 'unknown';
  let aiReason = String(proposedReason || '').trim();

  if (verified?.youtubeSyntheticDisclosure) {
    if (verified.keywordAiSignal?.signal === 'human') {
      aiStatus = 'human';
    } else if (aiStatus === 'human' || aiStatus === 'unknown') {
      aiStatus = 'ai_generated';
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
  } else if (verified?.keywordAiSignal?.signal === 'human' && aiStatus === 'unknown') {
    aiStatus = 'human';
    if (!aiReason) {
      aiReason = `Human-made film digitally restored or upscaled (${verified.keywordAiSignal.matchedTerm}).`;
    }
  }

  if (!aiReason) {
    if (aiStatus === 'human') {
      aiReason = 'Human-directed film released through a verified film archive or studio distribution channel.';
    } else if (aiStatus === 'ai_generated') {
      aiReason = 'Feature-length AI-generated cinema project produced with generative AI tools.';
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
    focus === 'ai_generated'
      ? `Focus exclusively on FULL-LENGTH AI-GENERATED MOVIES on YouTube (each MUST be at least 50 minutes long, uploaded recently in 2024–2026, openly made with Sora, Veo, Kling, Runway, Hailuo, Pika, Seedance, Luma, LongStories.ai, etc.). Prefer visually polished films featuring attractive, photogenic ("beautiful and handsome") lead characters. Find up to ${targetCount} verified videoIds.`
      : focus === 'asian'
        ? `Focus on FULL-LENGTH ASIAN CINEMA movies on YouTube (Chinese, Taiwanese, Hong Kong, Korean, Japanese, and other Asian cinema — each MUST be at least 50 minutes long, strongly preferring 2024–2026 uploads/restorations from official studio/archive channels like KOFA, iQIYI, YOUKU, Tencent, MGTV, Wu Tang Collection, AsianCrush, etc.). Prefer romance, drama, fantasy, wuxia, and mainstream films featuring attractive, photogenic ("beautiful and handsome") lead actors/characters. Find up to ${targetCount} verified videoIds.`
        : `Aim for a balanced mix across Asian Cinema (~50%), English Classics (~35%), and Other international non-Asian/non-English cinema (~15%), including both human-made and full-length AI-generated films, preferring visually appealing films with attractive, photogenic ("beautiful and handsome") lead casts/characters, returning up to ${targetCount} verified videoIds.`;

  return `Find real, currently available FULL-LENGTH movies on YouTube (each MUST be at least 50 minutes long) for a curated movie catalog updated on ${todayIso}.

Use your web search tool (search_web) to verify every YouTube video URL/ID, channel, and film detail. Do NOT edit any files or run any shell commands — only use web search and return JSON matching the schema. Never invent or guess YouTube video IDs; every videoId must be the exact 11-character ID from a verified youtube.com/watch?v=... or youtu.be/... URL found via search.

Target focus & preferences:
1. Recency & visual appeal preference: Strongly prioritize videos uploaded or restored on YouTube recently (2024–2026 uploads first, especially newly released official streams, recent 4K restorations, and recent AI-generated feature films), and prefer movies with attractive, photogenic ("beautiful and handsome") lead casts or characters and high production values.
2. Taste & focus:
   ${focusBlock}
3. Strict exclusions:
   - NO trailers, teasers, movie recaps/summaries ("explained in 15 minutes"), clips, or short films under 50 minutes.
   - NO livestreams, 24/7 loops, podcasts, video essays, audiobooks, or gameplay videos.
   - Do NOT return any videoId already listed in these sets:
     existing: ${JSON.stringify(existingIds.slice(0, 140))}
     removed: ${JSON.stringify(removedIds.slice(0, 80))}

AI-origin labeling rules (required for every movie):
- "human": Real human-made movie with verified film credits/studio/archive provenance — INCLUDING human-made classics that were 4K AI-upscaled, AI-remastered, or AI-colorized (treat all remastered/upscaled human films as "human").
- "ai_generated": Movie whose visuals/scenes are primarily generated by AI video tools.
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

  return `Review the following batch of ${payload.length} verified YouTube videos for ${todayIso}. Every video has ALREADY been confirmed live and strictly >= 50 minutes long by YouTube metadata. Do NOT call any tools (no search_web, browser, file, or shell tools) — classify directly from the provided verified YouTube metadata (title, channel, descriptionSnippet, disclosure/keyword signals) and your film knowledge, and return JSON matching the schema immediately.

For every videoId in the input, decide:
1. isMovie (boolean):
   - true ONLY if it is an actual full-length movie, feature documentary, or feature-length AI-generated film/compilation/anthology.
   - false for podcasts, livestreams, interviews, commentary-only talks, video essays, movie recaps, reaction videos, lectures, gameplay walkthroughs, music/ambient streams, or non-fiction tutorials.
2. Clean metadata:
   - Strip clickbait noise and hashtag spam from title (e.g. remove "FULL MOVIE | FREE | 4K | ENG SUB | #AI短剧"). For Asian titles (Chinese/Korean/Japanese), keep a clean concise title (with English title if provided or brief clean original title).
   - collection: ALWAYS classify by topic/region regardless of whether aiStatus is "human" or "ai_generated":
     * "ai_cinema" for ANY movie (narrative sci-fi/thriller/drama/anime OR feature documentary) whose central topic/theme is future AI, artificial intelligence, superintelligence, AGI, technological singularity, sentient machines/androids, or human-AI conflict/coexistence — whether Human-Made or AI-Generated, and regardless of language/region.
     * "asian" for Asian-language or Asian-cinema films (Chinese/Mandarin/Cantonese, Taiwanese, Hong Kong, Korean, Japanese, Southeast Asian, etc.) that are NOT primarily about future AI/superintelligence.
     * "english_classic" for English-language movies (classic, indie, vault, or English-language AI-generated films) that are NOT primarily about future AI/superintelligence.
     * "other" ONLY for non-Asian AND non-English movies (e.g., European, Latin American, Middle Eastern, South Asian/Urdu, Italian, French, Spanish, etc. — whether Human-Made or AI-Generated) that are NOT primarily about future AI/superintelligence.
   - Visual appeal preference: when writing "whyRecommended", note appealing lead casts/characters ("beautiful and handsome" leads, glamorous stars, or striking visual styling) when applicable, and favor visually polished narrative films over gritty low-effort uploads.
   - genres: 1–3 from ${JSON.stringify(VALID_GENRES)}.
   - language & subtitles (e.g., "Mandarin", "Cantonese", "Korean", "Japanese", "English"; subtitles like "Chinese subs", "English subs", "Native English", or "Unverified"), releaseYear (integer or null), director (string or "" if unknown), synopsis (1–2 sentences), whyRecommended (1 sentence), sources (real domains).
3. AI-origin classification (strictly required):
   - Check youtubeSyntheticDisclosure, keywordAiSignal, descriptionSnippet, channel, and real-world film credits.
   - Label "ai_generated" if visuals/story are generated primarily with AI video/animation tools (including AI电影, AI漫剧, AI短剧, AI真人剧, AI영화, AI드라마, AI映画, Sora/Veo/Kling/Runway/Hailuo/Seedance/LongStories films). Do NOT label human-made sci-fi films just *about* AI as "ai_generated".
   - Label "human" if verified as a real human-made studio/indie/archive movie — INCLUDING human-made classics that were 4K AI-upscaled, AI-remastered, or AI-colorized (do NOT use "ai_assisted"; classify all remastered/upscaled human films as "human").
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
      viewCount: Number.isFinite(res.viewCount) ? res.viewCount : (movie.viewCount ?? null),
      likeCount: Number.isFinite(res.likeCount) ? res.likeCount : (movie.likeCount ?? null),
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
  requireAiGenerated = false,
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

    if (requireAiGenerated && aiStatus !== 'ai_generated') {
      rejected.push({ videoId: vid, reason: `not_ai_generated:${aiStatus}` });
      continue;
    }

    const collection = normalizeCollection(item.collection, verified.defaultCollection);
    const language = String(item.language || verified.defaultLanguage || 'English').trim() || 'English';

    const domains = uniqueValidDomains([...(item.sources || []), 'youtube.com']);

    const entry = {
      videoId: vid,
      title: cleanTitle,
      releaseYear,
      durationMin: verified.durationMin,
      lengthSeconds: verified.lengthSeconds,
      collection,
      genres: normalizeGenres(item.genres),
      language,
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
      viewCount: Number.isFinite(verified.viewCount) ? verified.viewCount : null,
      likeCount: Number.isFinite(verified.likeCount) ? verified.likeCount : null,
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
    other: Math.round(targetCount * 0.15),
    asian: Math.round(targetCount * 0.45),
    english_classic: Math.round(targetCount * 0.40),
  };

  const selected = [];
  const selectedIds = new Set();

  for (const col of ['other', 'asian', 'english_classic']) {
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
  if (summary.bucketCounts) {
    const bc = summary.bucketCounts;
    lines.push(
      `- **Mix:** AI Asian ${bc['ai:asian'] || 0}, AI other ${bc['ai:other'] || 0}, Human Asian ${bc['human:asian'] || 0}, Human other ${bc['human:other'] || 0}, AI Cinema ${bc['ai_cinema'] || 0} (total ${summary.totalCount}).`
    );
  }
  if (summary.trimmed && summary.trimmed.length) {
    lines.push(`- **Trimmed (lowest likes/views over quota):** ${summary.trimmed.length}`);
  }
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

// -------------------- Popularity & Bucket Quotas --------------------

export const BUCKET_KEYS = ['ai:asian', 'ai:other', 'human:asian', 'human:other', 'ai_cinema'];
export const RECENCY_WEIGHT = 0.4;
export const RECENCY_WINDOW_DAYS = 730;

export function bucketOf(m) {
  if (m.collection === 'ai_cinema') return 'ai_cinema';
  const ai = m.aiStatus === 'ai_generated' ? 'ai' : 'human';
  const region = m.collection === 'asian' ? 'asian' : 'other';
  return `${ai}:${region}`;
}

// Higher likes/views dominate; uploads within ~2 years get a small linear recency boost.
export function popularityScore(m, todayIso) {
  const likes = Number(m.likeCount) || 0;
  const views = Number(m.viewCount) || 0;
  const base = 0.6 * Math.log10(likes + 1) + 0.4 * Math.log10(views + 1);
  const age = daysBetween(m.uploadDate, todayIso);
  const recency = Number.isFinite(age) && age >= 0
    ? Math.max(0, 1 - age / RECENCY_WINDOW_DAYS) * RECENCY_WEIGHT
    : 0;
  return base + recency;
}

export function normalizeTargets(existing, perBucket) {
  const out = {};
  for (const k of BUCKET_KEYS) {
    const n = Number(existing?.[k]);
    out[k] = Number.isFinite(n) && n > 0 && perBucket === undefined ? n : perBucket ?? 100;
  }
  return out;
}

export function countBuckets(movies) {
  const counts = Object.fromEntries(BUCKET_KEYS.map((k) => [k, 0]));
  for (const m of movies || []) counts[bucketOf(m)] += 1;
  return counts;
}

export function trimBucketsToTargets(movies, targets, todayIso) {
  const byBucket = Object.fromEntries(BUCKET_KEYS.map((k) => [k, []]));
  for (const m of movies || []) byBucket[bucketOf(m)].push(m);
  const kept = [];
  const trimmed = [];
  for (const k of BUCKET_KEYS) {
    const sorted = byBucket[k].sort(
      (a, b) => popularityScore(b, todayIso) - popularityScore(a, todayIso)
    );
    const cap = targets[k] ?? Infinity;
    kept.push(...sorted.slice(0, cap));
    trimmed.push(...sorted.slice(cap));
  }
  kept.sort((a, b) => (b.uploadDate || '').localeCompare(a.uploadDate || ''));
  return { kept, trimmed };
}

export function guessCandidateBucket(v) {
  if (v.defaultCollection === 'ai_cinema') return 'ai_cinema';
  const ai =
    v.youtubeSyntheticDisclosure ||
    v.keywordAiSignal?.signal === 'ai_generated' ||
    v.defaultAiHint === 'ai_generated';
  return `${ai ? 'ai' : 'human'}:${v.defaultCollection === 'asian' ? 'asian' : 'other'}`;
}

export const AI_CINEMA_QUERIES = [
  // Topic: Future AI, superintelligence, AGI, singularity, sentient machines (Human-Made & AI-Generated)
  { query: 'artificial intelligence sci fi full movie', defaultCollection: 'ai_cinema', defaultAiHint: 'human', defaultLanguage: 'English' },
  { query: 'AI robot future sci fi full movie', defaultCollection: 'ai_cinema', defaultAiHint: 'human', defaultLanguage: 'English' },
  { query: 'superintelligence artificial intelligence full movie', defaultCollection: 'ai_cinema', defaultAiHint: 'human', defaultLanguage: 'English' },
  { query: 'singularity artificial intelligence full movie', defaultCollection: 'ai_cinema', defaultAiHint: 'human', defaultLanguage: 'English' },
  { query: 'android sentient AI sci fi full movie', defaultCollection: 'ai_cinema', defaultAiHint: 'human', defaultLanguage: 'English' },
  { query: 'rogue AI sci fi thriller full movie', defaultCollection: 'ai_cinema', defaultAiHint: 'human', defaultLanguage: 'English' },
  { query: 'humanoid robot sci fi full movie', defaultCollection: 'ai_cinema', defaultAiHint: 'human', defaultLanguage: 'English' },
  { query: 'AI takeover future dystopia full movie', defaultCollection: 'ai_cinema', defaultAiHint: 'human', defaultLanguage: 'English' },
  { query: 'robot uprising sci fi full movie', defaultCollection: 'ai_cinema', defaultAiHint: 'human', defaultLanguage: 'English' },
  { query: 'cyberpunk AI consciousness full movie', defaultCollection: 'ai_cinema', defaultAiHint: 'human', defaultLanguage: 'English' },
  { query: 'artificial intelligence thriller full movie free', defaultCollection: 'ai_cinema', defaultAiHint: 'human', defaultLanguage: 'English' },
  { query: 'artificial intelligence documentary full', defaultCollection: 'ai_cinema', defaultAiHint: 'human', defaultLanguage: 'English' },
  { query: 'superintelligence AGI documentary full', defaultCollection: 'ai_cinema', defaultAiHint: 'human', defaultLanguage: 'English' },
  { query: 'future of artificial intelligence documentary full movie', defaultCollection: 'ai_cinema', defaultAiHint: 'human', defaultLanguage: 'English' },
  { query: 'technological singularity documentary full', defaultCollection: 'ai_cinema', defaultAiHint: 'human', defaultLanguage: 'English' },
  { query: 'AI consciousness future humanity documentary', defaultCollection: 'ai_cinema', defaultAiHint: 'human', defaultLanguage: 'English' },
  { query: 'transhumanism future AI full documentary', defaultCollection: 'ai_cinema', defaultAiHint: 'human', defaultLanguage: 'English' },
  { query: 'Full AI Sci-Fi Movie artificial intelligence OR robot OR singularity', defaultCollection: 'ai_cinema', defaultAiHint: 'ai_generated', defaultLanguage: 'English' },
  { query: 'Full AI Movie future superintelligence OR cyberpunk', defaultCollection: 'ai_cinema', defaultAiHint: 'ai_generated', defaultLanguage: 'English' },
  { query: '人工智能 科幻电影 完整版', defaultCollection: 'ai_cinema', defaultAiHint: 'human', defaultLanguage: 'Mandarin' },
  { query: '机器人 未来 科幻电影 完整版', defaultCollection: 'ai_cinema', defaultAiHint: 'human', defaultLanguage: 'Mandarin' },
  { query: 'AI科幻 人工智能 未来 电影 完整版', defaultCollection: 'ai_cinema', defaultAiHint: 'ai_generated', defaultLanguage: 'Mandarin' },
  { query: 'sci fi movie about artificial intelligence full length', defaultCollection: 'ai_cinema', defaultAiHint: 'human', defaultLanguage: 'English' },
  { query: 'autonomous AI machine sci fi full movie', defaultCollection: 'ai_cinema', defaultAiHint: 'human', defaultLanguage: 'English' },
  { query: 'virtual reality AI simulation sci fi full movie', defaultCollection: 'ai_cinema', defaultAiHint: 'human', defaultLanguage: 'English' },
  { query: 'cyborg android future sci fi full movie free', defaultCollection: 'ai_cinema', defaultAiHint: 'human', defaultLanguage: 'English' },
  { query: 'artificial general intelligence documentary full', defaultCollection: 'ai_cinema', defaultAiHint: 'human', defaultLanguage: 'English' },
  { query: 'do you trust this computer AI documentary full', defaultCollection: 'ai_cinema', defaultAiHint: 'human', defaultLanguage: 'English' },
  { query: 'future of robots and AI documentary full length', defaultCollection: 'ai_cinema', defaultAiHint: 'human', defaultLanguage: 'English' },
  { query: 'machine intelligence sci fi full movie', defaultCollection: 'ai_cinema', defaultAiHint: 'human', defaultLanguage: 'English' },
  { query: 'AI apocalypse sci fi full movie', defaultCollection: 'ai_cinema', defaultAiHint: 'human', defaultLanguage: 'English' },
  { query: 'futuristic AI drama sci fi full movie', defaultCollection: 'ai_cinema', defaultAiHint: 'human', defaultLanguage: 'English' },
  { query: 'AI anime sci fi full movie', defaultCollection: 'ai_cinema', defaultAiHint: 'human', defaultLanguage: 'Japanese' },
  { query: '인공지능 로봇 SF 영화 풀버전', defaultCollection: 'ai_cinema', defaultAiHint: 'human', defaultLanguage: 'Korean' },
  { query: 'Full AI Movie singularity OR superintelligence OR sentient AI', defaultCollection: 'ai_cinema', defaultAiHint: 'ai_generated', defaultLanguage: 'English' },
];

export const REBALANCE_QUERIES = [
  // AI-generated, Asian (Chinese, Korean, Japanese — favoring polished/glamorous romance, fantasy, wuxia)
  { query: 'AI漫剧 全集 完整版', defaultCollection: 'asian', defaultAiHint: 'ai_generated', defaultLanguage: 'Mandarin' },
  { query: 'AI短剧 全集 合集', defaultCollection: 'asian', defaultAiHint: 'ai_generated', defaultLanguage: 'Mandarin' },
  { query: 'AI电影 完整版', defaultCollection: 'asian', defaultAiHint: 'ai_generated', defaultLanguage: 'Mandarin' },
  { query: 'AI修仙 全集', defaultCollection: 'asian', defaultAiHint: 'ai_generated', defaultLanguage: 'Mandarin' },
  { query: 'AI古装 爱情 OR 美女 全集', defaultCollection: 'asian', defaultAiHint: 'ai_generated', defaultLanguage: 'Mandarin' },
  { query: 'AI科幻 电影 完整版', defaultCollection: 'asian', defaultAiHint: 'ai_generated', defaultLanguage: 'Mandarin' },
  { query: 'AI动画电影 完整版', defaultCollection: 'asian', defaultAiHint: 'ai_generated', defaultLanguage: 'Mandarin' },
  { query: 'AI真人剧 全集', defaultCollection: 'asian', defaultAiHint: 'ai_generated', defaultLanguage: 'Mandarin' },
  { query: 'AI武侠 电影 OR 漫剧 全集', defaultCollection: 'asian', defaultAiHint: 'ai_generated', defaultLanguage: 'Mandarin' },
  { query: 'AI 영화 풀버전', defaultCollection: 'asian', defaultAiHint: 'ai_generated', defaultLanguage: 'Korean' },
  { query: 'AI 드라마 로맨스 통합본', defaultCollection: 'asian', defaultAiHint: 'ai_generated', defaultLanguage: 'Korean' },
  { query: 'AI映画 長編', defaultCollection: 'asian', defaultAiHint: 'ai_generated', defaultLanguage: 'Japanese' },
  // AI-generated, English / global
  { query: 'Full AI Movie 2026', defaultCollection: 'english_classic', defaultAiHint: 'ai_generated', defaultLanguage: 'English' },
  { query: 'Full AI Sci-Fi Movie', defaultCollection: 'english_classic', defaultAiHint: 'ai_generated', defaultLanguage: 'English' },
  { query: 'Full AI Fantasy Movie', defaultCollection: 'english_classic', defaultAiHint: 'ai_generated', defaultLanguage: 'English' },
  { query: 'AI Generated Movie Full', defaultCollection: 'english_classic', defaultAiHint: 'ai_generated', defaultLanguage: 'English' },
  { query: 'Full AI Action Movie', defaultCollection: 'english_classic', defaultAiHint: 'ai_generated', defaultLanguage: 'English' },
  { query: 'Full AI Romance Drama Movie', defaultCollection: 'english_classic', defaultAiHint: 'ai_generated', defaultLanguage: 'English' },
  { query: 'Full AI Drama Movie', defaultCollection: 'english_classic', defaultAiHint: 'ai_generated', defaultLanguage: 'English' },
  { query: 'Full AI Adventure Movie 4K', defaultCollection: 'english_classic', defaultAiHint: 'ai_generated', defaultLanguage: 'English' },
  { query: 'Full AI Thriller Movie', defaultCollection: 'english_classic', defaultAiHint: 'ai_generated', defaultLanguage: 'English' },
  { query: 'Full AI Cyberpunk OR Space Movie', defaultCollection: 'english_classic', defaultAiHint: 'ai_generated', defaultLanguage: 'English' },
  { query: 'AI Feature Film Full Movie', defaultCollection: 'english_classic', defaultAiHint: 'ai_generated', defaultLanguage: 'English' },
  // Human-made, Asian (Chinese, Hong Kong, Taiwanese, Korean, Japanese — romance, wuxia, drama, classics)
  { query: 'Chinese romance full movie English subtitles', defaultCollection: 'asian', defaultAiHint: 'human', defaultLanguage: 'Mandarin' },
  { query: 'Chinese full movie English subtitles', defaultCollection: 'asian', defaultAiHint: 'human', defaultLanguage: 'Mandarin' },
  { query: 'Korean romance full movie English sub', defaultCollection: 'asian', defaultAiHint: 'human', defaultLanguage: 'Korean' },
  { query: 'Korean movie full English sub', defaultCollection: 'asian', defaultAiHint: 'human', defaultLanguage: 'Korean' },
  { query: 'Japanese full movie English subtitles', defaultCollection: 'asian', defaultAiHint: 'human', defaultLanguage: 'Japanese' },
  { query: 'Hong Kong action full movie', defaultCollection: 'asian', defaultAiHint: 'human', defaultLanguage: 'Cantonese' },
  { query: 'Taiwanese romance movie full', defaultCollection: 'asian', defaultAiHint: 'human', defaultLanguage: 'Mandarin' },
  { query: 'iQIYI Movie Theater full movie', defaultCollection: 'asian', defaultAiHint: 'human', defaultLanguage: 'Mandarin' },
  { query: 'Wu Tang Collection full movie', defaultCollection: 'asian', defaultAiHint: 'human', defaultLanguage: 'Mandarin' },
  { query: '华语电影 完整版 Multi Sub', defaultCollection: 'asian', defaultAiHint: 'human', defaultLanguage: 'Mandarin' },
  { query: '한국영화 풀버전', defaultCollection: 'asian', defaultAiHint: 'human', defaultLanguage: 'Korean' },
  // Human-made, English classics
  { query: 'classic romance full movie Hollywood', defaultCollection: 'english_classic', defaultAiHint: 'human', defaultLanguage: 'English' },
  { query: 'classic full movie public domain', defaultCollection: 'english_classic', defaultAiHint: 'human', defaultLanguage: 'English' },
  { query: 'film noir full movie', defaultCollection: 'english_classic', defaultAiHint: 'human', defaultLanguage: 'English' },
  { query: 'classic western full movie', defaultCollection: 'english_classic', defaultAiHint: 'human', defaultLanguage: 'English' },
  { query: 'classic sci-fi full movie 1950s', defaultCollection: 'english_classic', defaultAiHint: 'human', defaultLanguage: 'English' },
  { query: 'Hitchcock full movie', defaultCollection: 'english_classic', defaultAiHint: 'human', defaultLanguage: 'English' },
  { query: 'classic comedy full movie', defaultCollection: 'english_classic', defaultAiHint: 'human', defaultLanguage: 'English' },
  { query: 'FilmRise full movie', defaultCollection: 'english_classic', defaultAiHint: 'human', defaultLanguage: 'English' },
];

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
  requireAiGenerated = false,
  warnings,
}) {
  const added = [];
  const rejected = [];
  const verifiedById = new Map(verifiedCandidates.map((v) => [v.videoId, v]));
  const totalBatches = Math.ceil(verifiedCandidates.length / batchSize);

  for (let i = 0; i < verifiedCandidates.length; i += batchSize) {
    if (added.length >= maxAdd) break;
    const batch = verifiedCandidates.slice(i, i + batchSize);
    const batchNum = Math.floor(i / batchSize) + 1;
    console.log(`Classifying batch ${batchNum}/${totalBatches} (${batch.length} videos)...`);
    const prompt = buildClassificationPrompt({ todayIso, candidates: batch });
    let res;
    try {
      res = await callAgy({
        agyBin,
        model,
        prompt,
        jsonSchema: CLASSIFY_MOVIES_SCHEMA,
        printTimeout,
      });
    } catch (err) {
      if (err.isAuthError) throw err;
      const msg = `Batch ${batchNum}/${totalBatches} failed (${err.message}); continuing.`;
      console.warn(`WARN: ${msg}`);
      if (warnings) warnings.push(msg);
      continue;
    }
    const applied = applyClassifiedMovies({
      data,
      verifiedById,
      classifiedResults: res.parsed?.results || [],
      todayIso,
      maxAdd: maxAdd - added.length,
      requireAiGenerated,
    });
    added.push(...applied.added);
    rejected.push(...applied.rejected);
    console.log(
      `  Batch ${batchNum}/${totalBatches} done: +${applied.added.length} accepted, ${applied.rejected.length} rejected (running added=${added.length})`
    );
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

  // Step 1: Link-rot & availability verification on existing movies
  if (!opts.skipVerify && workingData.movies.length > 0) {
    const fullScan = opts.pruneUnavailable || (opts.rebalance && !opts.seed && !(opts.addAiMovies > 0));
    const limit = fullScan ? workingData.movies.length : opts.verifyLimit;
    const batch = selectLinkRotBatch(workingData.movies, limit);
    const checkResults = await mapWithConcurrency(
      batch,
      5,
      async (movie) => {
        const res = await checkOembed(movie.videoId);
        if (res.exists === false) {
          return {
            videoId: movie.videoId,
            exists: false,
            embeddable: false,
            transientError: false,
            reason: `oembed_http_${res.status}`,
          };
        }
        if (res.transientError || res.exists === null) {
          return {
            videoId: movie.videoId,
            exists: null,
            embeddable: null,
            transientError: true,
            reason: '',
          };
        }
        const player = await fetchPlayerApiMeta(movie.videoId);
        if (!player.fetchFailed && player.unavailable) {
          return {
            videoId: movie.videoId,
            exists: false,
            embeddable: false,
            transientError: false,
            reason: player.unavailableReason || 'player_unavailable',
          };
        }
        return {
          videoId: movie.videoId,
          exists: true,
          embeddable: res.embeddable,
          viewCount: player.viewCount,
          likeCount: player.likeCount,
          transientError: false,
          reason: '',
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
  const effectiveCap =
    opts.seed && opts.targetCountSpecified ? opts.targetCount : opts.maxMovies;

  if (opts.pruneUnavailable) {
    console.log(
      `Prune-unavailable scan complete: checked=${aggregate.checked.length}, removed=${aggregate.removed.length}, transientSkipped=${aggregate.transientSkipped.length}`
    );
  } else if (opts.rebalance && !opts.seed && !(opts.addAiMovies > 0)) {
    // ---------- Quota rebalance: ~targetPerBucket in each of AI/Human x Asian/Other ----------
    const targets = normalizeTargets(workingData.targets, opts.targetPerBucket);
    workingData.targets = targets;
    const rejectedIds = new Set((workingData.rejected || []).map((r) => r.videoId));
    const counts = countBuckets(workingData.movies);
    const deficits = Object.fromEntries(
      BUCKET_KEYS.map((k) => [k, Math.max(0, targets[k] - counts[k])])
    );
    const minScore = {};
    for (const k of BUCKET_KEYS) {
      const scores = workingData.movies
        .filter((m) => bucketOf(m) === k)
        .map((m) => popularityScore(m, todayIso));
      minScore[k] = deficits[k] > 0 || scores.length === 0 ? -Infinity : Math.min(...scores);
    }
    console.log(`Rebalance counts=${JSON.stringify(counts)} deficits=${JSON.stringify(deficits)}`);

    const activeBuckets =
      opts.onlyBucket && BUCKET_KEYS.includes(opts.onlyBucket) ? [opts.onlyBucket] : BUCKET_KEYS;
    const seen = new Set([...existingIds, ...removedIds, ...rejectedIds]);
    const pool = [];
    if (!opts.onlyBucket && fs.existsSync(channelsPath)) {
      const registry = JSON.parse(fs.readFileSync(channelsPath, 'utf8'));
      const feeds = await mapWithConcurrency(registry.channels || [], 5, (ch) => fetchChannelFeed(ch), 100);
      for (const feed of feeds) {
        for (const e of feed.entries) {
          if (!seen.has(e.videoId)) {
            seen.add(e.videoId);
            pool.push(e);
          }
        }
      }
    }
    const allQueries = [...REBALANCE_QUERIES, ...AI_CINEMA_QUERIES];
    const queriesToRun = opts.onlyBucket
      ? allQueries.filter((q) => guessCandidateBucket(q) === opts.onlyBucket)
      : allQueries;
    const searchResults = await mapWithConcurrency(
      queriesToRun,
      1,
      (q) => searchYouTubeLongVideos(q.query, q),
      250
    );
    const chCounts = new Map();
    for (const sr of searchResults) {
      if (!sr.ok) {
        aggregate.warnings.push(`Search failed for "${sr.query}" (status ${sr.status})`);
        continue;
      }
      for (const e of sr.entries) {
        if (seen.has(e.videoId)) continue;
        const chKey = e.channelId || e.channel || e.videoId;
        const c = chCounts.get(chKey) || 0;
        if (c >= opts.maxPerChannel) continue;
        chCounts.set(chKey, c + 1);
        seen.add(e.videoId);
        pool.push(e);
      }
    }
    // Pre-rank and cap per bucket using search/RSS view counts before verifying,
    // avoiding unnecessary player API hits on hundreds of lower-view candidates.
    const rawByBucket = Object.fromEntries(BUCKET_KEYS.map((k) => [k, []]));
    for (const c of pool) {
      rawByBucket[guessCandidateBucket(c)].push(c);
    }
    const toVerify = [];
    for (const k of activeBuckets) {
      rawByBucket[k].sort((a, b) => (b.viewCount || b.views || 0) - (a.viewCount || a.views || 0));
      const budget = deficits[k] > 0 ? Math.ceil(deficits[k] * 1.8) + 10 : opts.refreshPerBucket;
      const cap = Math.max(budget * 2, 16);
      toVerify.push(...rawByBucket[k].slice(0, cap));
    }
    console.log(
      `Rebalance candidate pool: ${pool.length} unseen -> verifying top ${toVerify.length} by views`
    );

    const verified = (
      await mapWithConcurrency(toVerify, 3, (c) => verifyYouTubeVideo(c.videoId, c), 180)
    ).filter((v) => v.passesDurationGate);

    const perBucket = Object.fromEntries(BUCKET_KEYS.map((k) => [k, []]));
    for (const v of verified) {
      v.prelimScore = popularityScore(v, todayIso);
      const k = guessCandidateBucket(v);
      if (activeBuckets.includes(k) && v.prelimScore > minScore[k]) perBucket[k].push(v);
    }
    const selectedByBucket = {};
    for (const k of BUCKET_KEYS) {
      if (!activeBuckets.includes(k)) {
        selectedByBucket[k] = [];
        continue;
      }
      perBucket[k].sort((a, b) => b.prelimScore - a.prelimScore);
      const budget = deficits[k] > 0 ? Math.ceil(deficits[k] * 1.8) + 10 : opts.refreshPerBucket;
      selectedByBucket[k] = perBucket[k].slice(0, budget);
    }
    const toClassify = [];
    for (let i = 0; toClassify.length < opts.maxClassify; i += 1) {
      let any = false;
      for (const k of BUCKET_KEYS) {
        if (i < selectedByBucket[k].length && toClassify.length < opts.maxClassify) {
          toClassify.push(selectedByBucket[k][i]);
          any = true;
        }
      }
      if (!any) break;
    }
    console.log(
      `Verified >= 50m: ${verified.length}; selected for classification: ${toClassify.length} ` +
        JSON.stringify(Object.fromEntries(BUCKET_KEYS.map((k) => [k, selectedByBucket[k].length])))
    );

    if (toClassify.length > 0) {
      try {
        const clsRes = await classifyBatches({
          verifiedCandidates: toClassify,
          batchSize: opts.batchSize,
          todayIso,
          agyBin,
          model: opts.model,
          printTimeout: opts.printTimeout,
          data: workingData,
          maxAdd: Infinity,
          warnings: aggregate.warnings,
        });
        aggregate.added.push(...clsRes.added);
        aggregate.rejected.push(...clsRes.rejected);
        workingData.rejected = [...(workingData.rejected || [])];
        for (const r of clsRes.rejected) {
          if (/^(not_a_movie|duplicate_title_year|empty_title)/.test(r.reason || '')) {
            workingData.rejected.push({ videoId: r.videoId, reason: r.reason, at: todayIso });
          }
        }
      } catch (err) {
        if (err.isAuthError) {
          console.error(`ERROR: ${err.message}`);
          console.log('AUTH_REQUIRED=1');
          process.exitCode = 3;
          return aggregate;
        }
        aggregate.warnings.push(`Rebalance classification failed: ${err.message}`);
      }
    }
  } else if (opts.addAiMovies > 0) {
    const ASIAN_AI_QUERIES = [
      'AI漫剧 全集 完整版',
      'AI短剧 全集 合集 2026',
      'AI电影 完整版 2026',
      'AI修仙 全集 合集',
      'AI古装 短剧 OR 电影 全集',
      'AI武侠 电影 OR 漫剧 全集',
      'AI科幻 电影 完整版',
      'AI动画电影 完整版',
      'AI真人剧 全集 合集',
      'AI悬疑 OR 末世 漫剧 全集',
      'AI武侠 电影 OR 漫剧 全集',
      'AI玄幻 完整版 全集',
    ];
    const GLOBAL_AI_QUERIES = [
      'Full AI Movie 2026',
      'Full AI Sci-Fi Movie 2026',
      'Full AI Fantasy Movie',
      'Full AI Movie 4K',
      'AI Generated Movie Full',
      'AI Feature Film Full Movie',
      'Full AI Action Movie',
      'Full AI Thriller OR Horror Movie',
      'Full AI Drama Movie',
      'Full AI Adventure Movie',
    ];

    const queryDefs = [
      ...ASIAN_AI_QUERIES.map((q) => ({ query: q, defaultCollection: 'asian' })),
      ...GLOBAL_AI_QUERIES.map((q) => ({ query: q, defaultCollection: 'english_classic' })),
    ];

    console.log(`Searching YouTube across ${queryDefs.length} AI movie queries...`);
    const searchResults = await mapWithConcurrency(
      queryDefs,
      1,
      (qd) => searchYouTubeLongVideos(qd.query, { defaultCollection: qd.defaultCollection }),
      250
    );

    const seenSearchIds = new Set();
    const bucketChannelCounts = { asian: new Map(), english_classic: new Map() };
    const asianPool = [];
    const globalPool = [];

    for (const sr of searchResults) {
      if (!sr.ok) {
        aggregate.warnings.push(`Search failed for "${sr.query}" (status ${sr.status})`);
        continue;
      }
      for (const entry of sr.entries) {
        if (existingIds.has(entry.videoId) || removedIds.has(entry.videoId) || seenSearchIds.has(entry.videoId)) {
          continue;
        }
        seenSearchIds.add(entry.videoId);
        const col = entry.defaultCollection === 'asian' ? 'asian' : 'english_classic';
        const chKey = entry.channelId || entry.channel || entry.videoId;
        const chCounts = bucketChannelCounts[col];
        const prevCount = chCounts.get(chKey) || 0;
        if (prevCount >= opts.maxPerChannel) continue;
        chCounts.set(chKey, prevCount + 1);
        if (col === 'asian') asianPool.push(entry);
        else globalPool.push(entry);
      }
    }

    const combinedSearch = [
      ...asianPool.slice(0, Math.max(95, opts.minAsianAi + 35)),
      ...globalPool.slice(0, Math.max(85, opts.addAiMovies - opts.minAsianAi + 35)),
    ];
    console.log(
      `Search pool (>= 50m by lengthText): Asian=${asianPool.length}, Global=${globalPool.length} -> verifying ${combinedSearch.length} candidates`
    );

    const verifiedAiAll = await mapWithConcurrency(
      combinedSearch,
      4,
      (c) => verifyYouTubeVideo(c.videoId, c),
      120
    );
    const verifiedAiPassed = verifiedAiAll.filter((v) => {
      if (!v.passesDurationGate) return false;
      const hay = `${v.title} ${v.channel} ${v.description}`;
      return (
        v.youtubeSyntheticDisclosure ||
        v.keywordAiSignal?.signal === 'ai_generated' ||
        /\bai\b|人工智能/i.test(hay)
      );
    });

    const vAsian = verifiedAiPassed
      .filter((v) => v.defaultCollection === 'asian')
      .sort((a, b) => (b.uploadDate || '').localeCompare(a.uploadDate || ''));
    const vGlobal = verifiedAiPassed
      .filter((v) => v.defaultCollection !== 'asian')
      .sort((a, b) => (b.uploadDate || '').localeCompare(a.uploadDate || ''));

    const interleaved = [];
    let aiIdx = 0;
    while (aiIdx < vAsian.length || aiIdx < vGlobal.length) {
      if (aiIdx < vAsian.length) interleaved.push(vAsian[aiIdx]);
      if (aiIdx < vGlobal.length) interleaved.push(vGlobal[aiIdx]);
      aiIdx += 1;
    }

    console.log(
      `Verified >= 50m AI candidates: Asian=${vAsian.length}, Global=${vGlobal.length}, Total=${interleaved.length}`
    );

    if (interleaved.length > 0) {
      const priorMovies = [...workingData.movies];
      try {
        const clsRes = await classifyBatches({
          verifiedCandidates: interleaved,
          batchSize: opts.batchSize,
          todayIso,
          agyBin,
          model: opts.model,
          printTimeout: opts.printTimeout,
          data: workingData,
          maxAdd: opts.addAiMovies + 60,
          requireAiGenerated: true,
          warnings: aggregate.warnings,
        });
        aggregate.rejected.push(...clsRes.rejected);

        const sortNewest = (a, b) => (b.uploadDate || '').localeCompare(a.uploadDate || '');
        const addedAsian = clsRes.added.filter((m) => m.collection === 'asian').sort(sortNewest);
        const addedGlobal = clsRes.added.filter((m) => m.collection !== 'asian').sort(sortNewest);

        // Keep up to opts.addAiMovies while guaranteeing at least minAsianAi and >= 50% Asian
        const targetAsian = Math.min(
          addedAsian.length,
          Math.max(opts.minAsianAi, opts.addAiMovies - addedGlobal.length)
        );
        const keptAsian = addedAsian.slice(0, targetAsian);
        const maxGlobalAllowed = Math.min(
          addedGlobal.length,
          Math.max(0, opts.addAiMovies - keptAsian.length),
          keptAsian.length
        );
        const keptGlobal = addedGlobal.slice(0, maxGlobalAllowed);
        const extraAsianNeeded = Math.max(0, opts.addAiMovies - (keptAsian.length + keptGlobal.length));
        const keptNew = [
          ...keptAsian,
          ...addedAsian.slice(keptAsian.length, keptAsian.length + extraAsianNeeded),
          ...keptGlobal,
        ];

        workingData.movies = [...priorMovies, ...keptNew];
        aggregate.added.push(...keptNew);
        console.log(
          `Selected ${keptNew.length} new AI-generated movies (Asian=${keptNew.filter((m) => m.collection === 'asian').length}, Global=${keptNew.filter((m) => m.collection !== 'asian').length})`
        );
      } catch (err) {
        workingData.movies = priorMovies;
        if (err.isAuthError) {
          console.error(`ERROR: ${err.message}`);
          console.log('AUTH_REQUIRED=1');
          process.exitCode = 3;
          return aggregate;
        }
        aggregate.warnings.push(`AI movie classification failed: ${err.message}`);
      }
    }
  } else {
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
  const byCol = { ai_cinema: [], other: [], asian: [], english_classic: [] };
  for (const v of passedRssRaw) {
    const col = normalizeCollection(v.defaultCollection);
    byCol[col].push(v);
  }
  for (const arr of Object.values(byCol)) {
    arr.sort((a, b) => (b.uploadDate || '').localeCompare(a.uploadDate || ''));
  }
  const perColCap = opts.seed
    ? { ai_cinema: 100, other: 100, asian: 200, english_classic: 200 }
    : { ai_cinema: 20, other: 20, asian: 25, english_classic: 25 };
  const passedRss = [];
  let idx = 0;
  while (true) {
    let addedAny = false;
    for (const col of ['ai_cinema', 'other', 'asian', 'english_classic']) {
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
    const aiCount = workingData.movies.filter((m) => m.aiStatus === 'ai_generated').length;
    const asianCount = workingData.movies.filter((m) => m.collection === 'asian').length;
    const passesNeeded = opts.seed
      ? [
          ...(aiCount < 12 ? [{ focus: 'ai_generated', targetCount: 10 }] : []),
          ...(workingData.movies.length < opts.targetCount
            ? [{ focus: asianCount < 45 ? 'asian' : 'all', targetCount: Math.min(20, opts.targetCount - workingData.movies.length + 10) }]
            : []),
        ]
      : [{ focus: aiCount < 12 ? 'ai_generated' : 'all', targetCount: 8 }];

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
  } // end regular RSS + discovery else branch

  // Step 5: Keep movies sorted by recency & balance up to effectiveCap (or quota trim)
  if (opts.rebalance && !opts.seed && !(opts.addAiMovies > 0) && !opts.pruneUnavailable) {
    const targets = normalizeTargets(workingData.targets, opts.targetPerBucket);
    const { kept, trimmed } = trimBucketsToTargets(workingData.movies, targets, todayIso);
    workingData.movies = kept;
    const trimmedIds = new Set(trimmed.map((m) => m.videoId));
    aggregate.added = aggregate.added.filter((m) => !trimmedIds.has(m.videoId));
    aggregate.trimmed = trimmed.map((m) => ({ videoId: m.videoId, title: m.title }));
    workingData.rejected = [...(workingData.rejected || [])];
    for (const m of trimmed) {
      workingData.rejected.push({ videoId: m.videoId, reason: 'trimmed_low_score', at: todayIso });
    }
    workingData.rejected = workingData.rejected.slice(-3000);
    aggregate.bucketCounts = countBuckets(workingData.movies);
    console.log(`Final bucket counts: ${JSON.stringify(aggregate.bucketCounts)} (trimmed ${trimmed.length})`);
  } else {
    workingData.movies = selectTopMovies(workingData.movies, effectiveCap);
  }
  workingData.lastUpdated = todayIso;
  workingData.maxMovies = opts.maxMovies;
  workingData.minDurationMin = MIN_DURATION_MIN;
  workingData.collections = createEmptyMoviesData(todayIso).collections;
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
