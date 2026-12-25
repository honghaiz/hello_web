import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  MIN_MOVIE_SECONDS,
  isValidVideoId,
  extractVideoId,
  parseIsoDurationSeconds,
  detectKeywordAiSignal,
  parseRssFeedXml,
  parseLengthTextSeconds,
  parseSearchResponseJson,
  parseWatchPageHtml,
  parsePlayerApiJson,
  verifyYouTubeVideo,
} from './lib/youtube_verifier.mjs';
import {
  createEmptyMoviesData,
  bucketOf,
  popularityScore,
  countBuckets,
  trimBucketsToTargets,
  guessCandidateBucket,
  parseArgs,
  applyLinkRotChecks,
  applyClassifiedMovies,
  selectTopMovies,
  loadMoviesFile,
  serializeMoviesFile,
  prependMoviesChangelog,
} from './update_movies.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

test('isValidVideoId and extractVideoId handle watch, short, embed URLs and reject junk', () => {
  assert.equal(isValidVideoId('ERY8FmeK8mI'), true);
  assert.equal(isValidVideoId('bad'), false);
  assert.equal(extractVideoId('https://www.youtube.com/watch?v=ERY8FmeK8mI&t=10s'), 'ERY8FmeK8mI');
  assert.equal(extractVideoId('https://youtu.be/KqmyxpdEumk'), 'KqmyxpdEumk');
  assert.equal(extractVideoId('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(extractVideoId('https://example.com/not-youtube'), '');
});

test('parseIsoDurationSeconds and detectKeywordAiSignal classify AI-generated vs remastered human classics', () => {
  assert.equal(parseIsoDurationSeconds('PT1H25M10S'), 5110);
  assert.equal(parseIsoDurationSeconds('PT49M59S'), 2999);

  assert.equal(
    detectKeywordAiSignal('The Last Eden — Full AI Movie (Sora 2)', 'Created with AI video').signal,
    'ai_generated'
  );
  assert.equal(
    detectKeywordAiSignal('Samurai Classic (1962) 4K AI Remastered Full Movie', 'Upscaled with Topaz Video AI')
      .signal,
    'human'
  );
  assert.equal(
    detectKeywordAiSignal('Deaf Samryongi (1964) Full Film', 'Restored 35mm print from archive').signal,
    'none'
  );
  assert.equal(
    detectKeywordAiSignal('【AI漫剧全集】外婆 第1~88集', 'KK爱看').signal,
    'ai_generated'
  );
  assert.equal(
    detectKeywordAiSignal('[FULL MOVIE] CODENAME J #AI드라마', 'MoistenAI').signal,
    'ai_generated'
  );
  assert.equal(
    detectKeywordAiSignal('AI映画 長編フル', '').signal,
    'ai_generated'
  );
});

test('parseLengthTextSeconds and parseSearchResponseJson handle search videoRenderer items', () => {
  assert.equal(parseLengthTextSeconds('1:04:55'), 3895);
  assert.equal(parseLengthTextSeconds('50:44'), 3044);
  assert.equal(parseLengthTextSeconds('LIVE'), 0);

  const parsed = parseSearchResponseJson({
    contents: {
      twoColumnSearchResultsRenderer: {
        primaryContents: {
          sectionListRenderer: {
            contents: [
              {
                itemSectionRenderer: {
                  contents: [
                    {
                      videoRenderer: {
                        videoId: 'm4RKxKEFnNA',
                        title: { runs: [{ text: '【AI漫剧全集】假意渐生情' }] },
                        lengthText: { simpleText: '50:44' },
                        ownerText: {
                          runs: [
                            {
                              text: 'KK爱看',
                              navigationEndpoint: { browseEndpoint: { browseId: 'UCabc123def456ghi789jkl' } },
                            },
                          ],
                        },
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
      },
    },
  });
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].videoId, 'm4RKxKEFnNA');
  assert.equal(parsed[0].lengthSeconds, 3044);
  assert.equal(parsed[0].channel, 'KK爱看');
});

test('parseRssFeedXml parses YouTube Atom feed entries and decodes XML entities', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
  <feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/">
    <entry>
      <yt:videoId>ERY8FmeK8mI</yt:videoId>
      <yt:channelId>UCvH6u_Qzn5RQdz9W198umDw</yt:channelId>
      <title>Deaf Samryongi &amp; Friends (1964)</title>
      <author><name>Korean Classic Film</name></author>
      <published>2026-12-03T12:00:09+00:00</published>
      <media:group>
        <media:description>Classic restored film &quot;archive&quot; edition.</media:description>
        <media:community><media:statistics views="12345"/></media:community>
      </media:group>
    </entry>
  </feed>`;

  const entries = parseRssFeedXml(xml, {
    collection: 'asian',
    defaultLanguage: 'Korean',
    defaultAiHint: 'human',
  });

  assert.equal(entries.length, 1);
  assert.equal(entries[0].videoId, 'ERY8FmeK8mI');
  assert.equal(entries[0].title, 'Deaf Samryongi & Friends (1964)');
  assert.equal(entries[0].publishedAt, '2026-12-03');
  assert.equal(entries[0].views, 12345);
  assert.equal(entries[0].defaultCollection, 'asian');
});

test('parseWatchPageHtml extracts duration, upload date, disclosure, and livestream flags', () => {
  const html = `<html><head><meta property="og:title" content="Future Echoes (AI Film)"></head>
    <body>
      "videoDetails":{"videoId":"abcdefghijk","title":"Future Echoes (AI Film)","lengthSeconds":"3420","author":"SciFi AI"},
      "publishDate":"2026-11-18T08:00:00-08:00",
      "shortDescription":"Full 57-minute AI-generated movie made with Veo 3.",
      "Altered or synthetic content"
    </body></html>`;

  const parsed = parseWatchPageHtml(html, 'abcdefghijk');
  assert.equal(parsed.lengthSeconds, 3420);
  assert.equal(parsed.uploadDate, '2026-11-18');
  assert.equal(parsed.youtubeSyntheticDisclosure, true);
  assert.equal(parsed.keywordAiSignal.signal, 'ai_generated');
  assert.equal(parsed.isLiveContent, false);
});

test('parsePlayerApiJson extracts lengthSeconds, publishDate, and synthetic hints', () => {
  const apiRes = parsePlayerApiJson(
    {
      videoDetails: {
        videoId: 'ERY8FmeK8mI',
        title: 'Deaf Samryongi',
        lengthSeconds: '5091',
        author: 'Korean Classic Film',
        shortDescription: 'Restored classic',
        isLiveContent: false,
      },
      microformat: {
        playerMicroformatRenderer: {
          publishDate: '2026-12-03T04:00:09-08:00',
        },
      },
      playabilityStatus: { status: 'OK', playableInEmbed: true },
    },
    'ERY8FmeK8mI'
  );
  assert.equal(apiRes.lengthSeconds, 5091);
  assert.equal(apiRes.uploadDate, '2026-12-03');
  assert.equal(apiRes.author, 'Korean Classic Film');
  assert.equal(apiRes.unavailable, false);

  // Geo-blocked / "Video unavailable" outside US must be flagged unavailable
  const blockedRes = parsePlayerApiJson(
    {
      videoDetails: { videoId: 'iG5xfjshurU', title: 'Kunlun Realm', lengthSeconds: '5565' },
      microformat: { playerMicroformatRenderer: { availableCountries: ['HK', 'MO', 'TW'] } },
      playabilityStatus: { status: 'UNPLAYABLE', reason: 'Video unavailable' },
    },
    'iG5xfjshurU'
  );
  assert.equal(blockedRes.regionBlocked, true);
  assert.equal(blockedRes.unavailable, true);
  assert.equal(blockedRes.unavailableReason, 'geo_blocked_US');

  // Regular US-playable video with WEB client's generic "The page needs to be reloaded." stays valid
  const usPlayableRes = parsePlayerApiJson(
    {
      videoDetails: { videoId: 'tqysLsCQQos', title: 'Burst Rider', lengthSeconds: '4560' },
      microformat: { playerMicroformatRenderer: { availableCountries: ['US', 'CA', 'GB'] } },
      playabilityStatus: { status: 'UNPLAYABLE', reason: 'The page needs to be reloaded.' },
    },
    'tqysLsCQQos'
  );
  assert.equal(usPlayableRes.regionBlocked, false);
  assert.equal(usPlayableRes.unavailable, false);
});

test('verifyYouTubeVideo rejects geo-blocked unavailable video even when oEmbed returns 200', async () => {
  const mockFetch = async (url) => {
    if (url.includes('/oembed')) {
      return {
        status: 200,
        ok: true,
        async json() {
          return { title: 'Kunlun Realm', author_name: 'YOUKU MOVIE' };
        },
      };
    }
    return {
      status: 200,
      ok: true,
      async json() {
        return {
          videoDetails: { videoId: 'iG5xfjshurU', title: 'Kunlun Realm', lengthSeconds: '5565' },
          microformat: { playerMicroformatRenderer: { availableCountries: ['HK', 'TW'] } },
          playabilityStatus: { status: 'UNPLAYABLE', reason: 'Video unavailable' },
        };
      },
    };
  };

  const res = await verifyYouTubeVideo('iG5xfjshurU', {}, mockFetch);
  assert.equal(res.exists, false);
  assert.equal(res.passesDurationGate, false);
  assert.equal(res.reason, 'geo_blocked_US');
});

test('verifyYouTubeVideo enforces strict >= 50 min gate and oEmbed status checks', async () => {
  const mkFetch = (oembedStatus, lengthSeconds) => async (url) => {
    if (url.includes('/oembed')) {
      return {
        status: oembedStatus,
        ok: oembedStatus === 200,
        async json() {
          return { title: 'Test Film', author_name: 'Test Channel' };
        },
      };
    }
    return {
      status: 200,
      ok: true,
      async text() {
        return `"videoDetails":{"title":"Test Film","lengthSeconds":"${lengthSeconds}","author":"Test Channel"},"publishDate":"2026-10-01"`;
      },
    };
  };

  // 2999s (49m 59s) rejected
  const shortRes = await verifyYouTubeVideo('Abcdef12345', {}, mkFetch(200, MIN_MOVIE_SECONDS - 1));
  assert.equal(shortRes.passesDurationGate, false);
  assert.equal(shortRes.reason, 'under_50_minutes');

  // 3000s (50m 00s) accepted even when embeddable=false (403)
  const exactRes = await verifyYouTubeVideo('Abcdef12345', {}, mkFetch(403, MIN_MOVIE_SECONDS));
  assert.equal(exactRes.exists, true);
  assert.equal(exactRes.embeddable, false);
  assert.equal(exactRes.durationMin, 50);
  assert.equal(exactRes.passesDurationGate, true);

  // 404 rejected immediately
  const deadRes = await verifyYouTubeVideo('Abcdef12345', {}, mkFetch(404, 5000));
  assert.equal(deadRes.exists, false);
  assert.equal(deadRes.passesDurationGate, false);
});

test('applyLinkRotChecks moves confirmed 404s to removed and preserves transient errors', () => {
  const data = createEmptyMoviesData('2026-12-13');
  data.movies = [
    { videoId: 'live1234567', title: 'Live Movie', lastChecked: '2026-12-01', embeddable: true },
    { videoId: 'dead1234567', title: 'Dead Movie', lastChecked: '2026-12-01', embeddable: true },
    { videoId: 'flak1234567', title: 'Flaky Movie', lastChecked: '2026-12-01', embeddable: true },
  ];

  const res = applyLinkRotChecks({
    data,
    todayIso: '2026-12-13',
    checkResults: [
      { videoId: 'live1234567', exists: true, embeddable: true, transientError: false },
      { videoId: 'dead1234567', exists: false, embeddable: false, transientError: false, reason: 'oembed_http_404' },
      { videoId: 'flak1234567', exists: null, embeddable: null, transientError: true },
    ],
  });

  assert.equal(res.checked.length, 1);
  assert.equal(res.removed.length, 1);
  assert.equal(res.transientSkipped.length, 1);
  assert.equal(data.movies.length, 2);
  assert.equal(data.removed.length, 1);
  assert.equal(data.removed[0].videoId, 'dead1234567');
});

test('applyClassifiedMovies enforces isMovie, >=50m, synthetic disclosure guardrail, and dedup', () => {
  const data = createEmptyMoviesData('2026-12-13');
  data.removed.push({ videoId: 'removed1234', title: 'Old Deleted', reason: '404', removedAt: '2026-12-01' });

  const verifiedById = new Map([
    [
      'validAi1234',
      {
        videoId: 'validAi1234',
        passesDurationGate: true,
        durationMin: 64,
        lengthSeconds: 3840,
        uploadDate: '2026-12-05',
        channel: 'SpaceAICinema',
        channelId: 'UC123',
        embeddable: true,
        youtubeSyntheticDisclosure: true,
        keywordAiSignal: { signal: 'none', matchedTerm: '' },
      },
    ],
    [
      'asianAi1234',
      {
        videoId: 'asianAi1234',
        passesDurationGate: true,
        durationMin: 72,
        lengthSeconds: 4320,
        uploadDate: '2026-12-06',
        channel: 'KK爱看',
        channelId: 'UC456',
        embeddable: true,
        youtubeSyntheticDisclosure: false,
        keywordAiSignal: { signal: 'ai_generated', matchedTerm: 'AI漫剧' },
      },
    ],
    [
      'remast12345',
      {
        videoId: 'remast12345',
        passesDurationGate: true,
        durationMin: 95,
        lengthSeconds: 5700,
        uploadDate: '2026-12-02',
        channel: 'Classic Cinema',
        channelId: 'UC789',
        embeddable: true,
        youtubeSyntheticDisclosure: false,
        keywordAiSignal: { signal: 'human', matchedTerm: 'ai remastered' },
      },
    ],
    [
      'podcast1234',
      {
        videoId: 'podcast1234',
        passesDurationGate: true,
        durationMin: 90,
        lengthSeconds: 5400,
        uploadDate: '2026-12-04',
        channel: 'Talks',
        embeddable: true,
        youtubeSyntheticDisclosure: false,
      },
    ],
    [
      'shorty12345',
      {
        videoId: 'shorty12345',
        passesDurationGate: false,
        reason: 'under_50_minutes',
      },
    ],
  ]);

  const applied = applyClassifiedMovies({
    data,
    verifiedById,
    todayIso: '2026-12-13',
    classifiedResults: [
      // Attempts to label synthetic-disclosure video as 'human' — must be overridden!
      {
        videoId: 'validAi1234',
        isMovie: true,
        title: 'Orbital Drift',
        releaseYear: 2026,
        collection: 'english_classic',
        genres: ['Sci-Fi'],
        language: 'English',
        subtitles: 'Native English',
        director: '',
        synopsis: 'An AI-generated sci-fi odyssey.',
        whyRecommended: 'Ambitious 64-minute AI sci-fi feature.',
        aiStatus: 'human',
        aiReason: 'Looks cinematic.',
        sources: ['youtube.com'],
      },
      {
        videoId: 'asianAi1234',
        isMovie: true,
        title: 'False Love Turns True',
        releaseYear: 2026,
        collection: 'asian',
        genres: ['Romance', 'Drama'],
        language: 'Mandarin',
        subtitles: 'Chinese subs',
        director: '',
        synopsis: 'An AI-generated animated series omnibus.',
        whyRecommended: 'Full-length Mandarin AI cinema compilation.',
        aiStatus: 'ai_generated',
        aiReason: 'Explicitly labeled AI漫剧全集.',
        sources: ['youtube.com'],
      },
      {
        videoId: 'remast12345',
        isMovie: true,
        title: 'Samurai Classic 4K',
        releaseYear: 1962,
        collection: 'asian',
        genres: ['Action', 'Drama'],
        language: 'Japanese',
        subtitles: 'English subs',
        director: '',
        synopsis: 'A remastered Japanese classic.',
        whyRecommended: 'Restored classic film.',
        aiStatus: 'ai_assisted',
        aiReason: 'Legacy remastered label should collapse to human.',
        sources: ['youtube.com'],
      },
      {
        videoId: 'podcast1234',
        isMovie: false,
        title: 'Film Podcast Ep 10',
        releaseYear: 2026,
        collection: 'english_classic',
        genres: ['Documentary'],
        language: 'English',
        subtitles: 'Native English',
        director: '',
        synopsis: 'Podcast discussion.',
        whyRecommended: 'Not a movie.',
        aiStatus: 'human',
        aiReason: 'Humans talking.',
        sources: ['youtube.com'],
      },
      {
        videoId: 'shorty12345',
        isMovie: true,
        title: 'Short Film',
        releaseYear: 2026,
        collection: 'asian',
        genres: ['Drama'],
        language: 'Korean',
        subtitles: 'English subs',
        director: '',
        synopsis: 'Too short.',
        whyRecommended: 'Too short.',
        aiStatus: 'human',
        aiReason: 'Human.',
        sources: ['youtube.com'],
      },
      {
        videoId: 'removed1234',
        isMovie: true,
        title: 'Old Deleted',
        releaseYear: 1990,
        collection: 'asian',
        genres: ['Action'],
        language: 'Cantonese',
        subtitles: 'English subs',
        director: '',
        synopsis: 'Should be skipped.',
        whyRecommended: 'Previously removed.',
        aiStatus: 'human',
        aiReason: 'Human.',
        sources: ['youtube.com'],
      },
    ],
  });

  assert.equal(applied.added.length, 3);
  assert.equal(applied.added[0].aiStatus, 'ai_generated');
  assert.equal(applied.added[0].collection, 'english_classic');
  assert.equal(applied.added[1].aiStatus, 'ai_generated');
  assert.equal(applied.added[1].collection, 'asian');
  assert.equal(applied.added[2].aiStatus, 'human');
  assert.equal(applied.added[2].collection, 'asian');
  assert.equal(applied.rejected.length, 3);
});

test('selectTopMovies prioritizes recent uploads and balances collections', () => {
  const pool = [];
  for (let i = 0; i < 60; i += 1) {
    pool.push({
      videoId: `asian_${String(i).padStart(5, '0')}`,
      collection: 'asian',
      uploadDate: `2026-${String((i % 12) + 1).padStart(2, '0')}-01`,
    });
    pool.push({
      videoId: `eng_${String(i).padStart(7, '0')}`,
      collection: 'english_classic',
      uploadDate: `2026-${String((i % 12) + 1).padStart(2, '0')}-01`,
    });
  }
  for (let i = 0; i < 12; i += 1) {
    pool.push({
      videoId: `oth_${String(i).padStart(7, '0')}`,
      collection: 'other',
      uploadDate: '2026-12-01',
    });
  }

  const top100 = selectTopMovies(pool, 100);
  assert.equal(top100.length, 100);
  assert.equal(top100.filter((m) => m.collection === 'other').length, 12);
  assert.ok(top100.filter((m) => m.collection === 'asian').length >= 45);
});

test('serializeMoviesFile round-trips and seeded data/movies.js (if present) meets invariants', () => {
  const sample = createEmptyMoviesData('2026-12-13');
  sample.movies.push({
    videoId: 'ERY8FmeK8mI',
    title: 'Deaf Samryongi',
    releaseYear: 1964,
    durationMin: 85,
    lengthSeconds: 5091,
    collection: 'asian',
    genres: ['Drama'],
    language: 'Korean',
    subtitles: 'English subs',
    director: 'Shin Sang-ok',
    channel: 'Korean Classic Film',
    channelId: 'UCvH6u_Qzn5RQdz9W198umDw',
    uploadDate: '2026-12-03',
    embeddable: true,
    synopsis: 'A classic Korean tragedy.',
    whyRecommended: 'Restored KOFA archival edition.',
    aiStatus: 'human',
    aiReason: 'Official 1964 Korean Film Archive feature film.',
    youtubeSyntheticDisclosure: false,
    addedAt: '2026-12-13',
    lastChecked: '2026-12-13',
    sources: ['youtube.com'],
  });
  const text = serializeMoviesFile(sample);
  assert.ok(text.includes('window.MOVIES_DATA ='));

  const changelog = prependMoviesChangelog('# Changelog\n\n## 2026-12-13\n\n### Seattle Events\n- Routine check\n', '2026-12-13', {
    added: sample.movies,
    removed: [],
    checked: [],
    totalCount: 1,
  });
  assert.ok(changelog.includes('### Movies'));
  assert.ok(changelog.includes('### Seattle Events'));

  const realPath = path.join(ROOT, 'data', 'movies.js');
  if (fs.existsSync(realPath)) {
    const { data } = loadMoviesFile(realPath);
    assert.ok(Array.isArray(data.movies));
    const seen = new Set();
    for (const m of data.movies) {
      assert.equal(isValidVideoId(m.videoId), true, `Invalid videoId ${m.videoId}`);
      assert.equal(seen.has(m.videoId), false, `Duplicate videoId ${m.videoId}`);
      seen.add(m.videoId);
      assert.ok(m.durationMin >= 50, `Expected >= 50m for ${m.title}, got ${m.durationMin}`);
      assert.ok(m.lengthSeconds >= MIN_MOVIE_SECONDS);
      assert.ok(['asian', 'english_classic', 'ai_cinema', 'other'].includes(m.collection), `Unexpected collection ${m.collection}`);
      assert.ok(['human', 'ai_generated', 'unknown'].includes(m.aiStatus), `Unexpected aiStatus ${m.aiStatus}`);
      assert.ok(typeof m.aiReason === 'string' && m.aiReason.length > 0);
    }
  }
});

test('bucket quotas: bucketOf, popularityScore recency bias, and trimBucketsToTargets', () => {
  assert.equal(bucketOf({ aiStatus: 'ai_generated', collection: 'asian' }), 'ai:asian');
  assert.equal(bucketOf({ aiStatus: 'ai_generated', collection: 'english_classic' }), 'ai:other');
  assert.equal(bucketOf({ aiStatus: 'ai_generated', collection: 'other' }), 'ai:other');
  assert.equal(bucketOf({ aiStatus: 'human', collection: 'ai_cinema' }), 'ai_cinema');
  assert.equal(bucketOf({ aiStatus: 'ai_generated', collection: 'ai_cinema' }), 'ai_cinema');
  assert.equal(bucketOf({ aiStatus: 'ai_assisted', collection: 'english_classic' }), 'human:other');
  assert.equal(bucketOf({ aiStatus: 'human', collection: 'asian' }), 'human:asian');

  const today = '2026-12-22';
  const popularOld = { likeCount: 50000, viewCount: 5000000, uploadDate: '2018-01-01' };
  const sameButNew = { likeCount: 50000, viewCount: 5000000, uploadDate: '2026-12-01' };
  const unpopularNew = { likeCount: 50, viewCount: 2000, uploadDate: '2026-12-20' };
  assert.ok(popularityScore(sameButNew, today) > popularityScore(popularOld, today));
  assert.ok(popularityScore(popularOld, today) > popularityScore(unpopularNew, today));

  const movies = [];
  for (let i = 0; i < 6; i += 1) {
    movies.push({ videoId: `h${i}`, aiStatus: 'human', collection: 'asian', likeCount: i * 100, viewCount: i * 1000, uploadDate: '2025-01-01' });
  }
  movies.push({ videoId: 'a1', aiStatus: 'ai_generated', collection: 'other', likeCount: 1, viewCount: 1, uploadDate: '2026-01-01' });
  movies.push({ videoId: 't1', aiStatus: 'human', collection: 'ai_cinema', likeCount: 500, viewCount: 5000, uploadDate: '2026-01-01' });
  const targets = { 'ai:asian': 2, 'ai:other': 2, 'human:asian': 4, 'human:other': 2, ai_cinema: 2 };
  const { kept, trimmed } = trimBucketsToTargets(movies, targets, today);
  assert.equal(kept.length, 6);
  assert.deepEqual(trimmed.map((m) => m.videoId).sort(), ['h0', 'h1']);
  assert.deepEqual(countBuckets(kept), { 'ai:asian': 0, 'ai:other': 1, 'human:asian': 4, 'human:other': 0, ai_cinema: 1 });

  assert.equal(guessCandidateBucket({ defaultAiHint: 'human', defaultCollection: 'asian', keywordAiSignal: { signal: 'ai_generated' } }), 'ai:asian');
  assert.equal(guessCandidateBucket({ defaultAiHint: 'human', defaultCollection: 'english_classic' }), 'human:other');
  assert.equal(guessCandidateBucket({ defaultAiHint: 'human', defaultCollection: 'ai_cinema' }), 'ai_cinema');

  const opts = parseArgs([]);
  assert.equal(opts.rebalance, true);
  assert.equal(opts.targetPerBucket, 100);
  assert.equal(parseArgs(['--no-rebalance']).rebalance, false);
});

test('parsePlayerApiJson and parseSearchResponseJson expose view/like counts', () => {
  const api = parsePlayerApiJson({
    videoDetails: { videoId: 'tqysLsCQQos', lengthSeconds: '4560', viewCount: '1675025' },
    microformat: { playerMicroformatRenderer: { likeCount: '13459', availableCountries: ['US'] } },
    playabilityStatus: { status: 'OK' },
  });
  assert.equal(api.viewCount, 1675025);
  assert.equal(api.likeCount, 13459);

  const s = parseSearchResponseJson({
    videoRenderer: {
      videoId: 'm4RKxKEFnNA',
      title: { simpleText: 'x' },
      lengthText: { simpleText: '1:00:00' },
      viewCountText: { simpleText: '1,234,567 views' },
    },
  });
  assert.equal(s[0].viewCount, 1234567);
});
