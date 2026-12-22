/**
 * Option A YouTube verifier & public Atom RSS parser (no API key required).
 * - Parses YouTube channel/playlist Atom feeds
 * - Verifies live existence & embeddability via youtube.com/oembed
 * - Extracts exact lengthSeconds, uploadDate, description, live flag, and
 *   altered/synthetic media disclosures from public watch-page HTML
 * - Strictly enforces lengthSeconds >= MIN_MOVIE_SECONDS (3000s = 50 minutes)
 */

export const MIN_MOVIE_SECONDS = 3000;
export const DEFAULT_REGION = 'US';

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

export function isValidVideoId(id) {
  return typeof id === 'string' && VIDEO_ID_RE.test(id.trim());
}

export function extractVideoId(input) {
  if (!input || typeof input !== 'string') return '';
  const raw = input.trim();
  if (VIDEO_ID_RE.test(raw)) return raw;

  try {
    const u = new URL(raw);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'youtu.be') {
      const seg = u.pathname.split('/').filter(Boolean)[0] || '';
      return VIDEO_ID_RE.test(seg) ? seg : '';
    }
    if (host.endsWith('youtube.com') || host.endsWith('youtube-nocookie.com')) {
      const v = u.searchParams.get('v');
      if (v && VIDEO_ID_RE.test(v)) return v;
      const parts = u.pathname.split('/').filter(Boolean);
      if ((parts[0] === 'embed' || parts[0] === 'shorts' || parts[0] === 'live') && VIDEO_ID_RE.test(parts[1] || '')) {
        return parts[1];
      }
    }
  } catch {
    return '';
  }
  return '';
}

export function decodeXmlEntities(str) {
  if (!str || typeof str !== 'string') return '';
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => {
      const code = Number.parseInt(n, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _;
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _;
    });
}

function unescapeJsonString(raw) {
  if (!raw || typeof raw !== 'string') return '';
  try {
    return JSON.parse(`"${raw}"`);
  } catch {
    return raw
      .replace(/\\n/g, '\n')
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, '\\');
  }
}

export function parseIsoDurationSeconds(iso) {
  if (!iso || typeof iso !== 'string') return 0;
  const m = iso.trim().match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (!m) return 0;
  const h = Number.parseInt(m[1] || '0', 10);
  const min = Number.parseInt(m[2] || '0', 10);
  const s = Number.parseInt(m[3] || '0', 10);
  return h * 3600 + min * 60 + s;
}

export function parseLengthTextSeconds(text) {
  if (!text || typeof text !== 'string') return 0;
  const clean = text.trim();
  if (!/^\d+(?::\d{2}){1,2}$/.test(clean)) return 0;
  const parts = clean.split(':').map((n) => Number.parseInt(n, 10));
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

export function detectKeywordAiSignal(title, description, channel = '') {
  const text = `${title || ''}\n${description || ''}\n${channel || ''}`;
  const lower = text.toLowerCase();

  // Check AI-remaster/upscale first so a 1965 classic upscaled in 4K isn't mislabeled AI-generated.
  const assistedPatterns = [
    /\bai[- ]?(upscal\w*|remaster\w*|restor\w*|enhanc\w*|coloriz\w*)\b/i,
    /\b4k\s+ai\b/i,
    /\bupscaled\s+with\s+ai\b/i,
    /\btopaz\s+video\s+ai\b/i,
  ];
  for (const re of assistedPatterns) {
    const match = text.match(re);
    if (match) {
      return { signal: 'ai_assisted', matchedTerm: match[0] };
    }
  }

  const generatedPatterns = [
    /\bai[- ]?(generated\s+(film|movie|feature|cinema)|movie|film|cinema)\b/i,
    /\bfull\s+ai\s+(movie|film)\b/i,
    /\bmade\s+(entirely\s+|100%\s+)?with\s+ai\b/i,
    /\bcreated\s+(entirely\s+|100%\s+)?with\s+ai\b/i,
    /ai\s*(漫剧|漫劇|短剧|短劇|电影|電影|大电影|大電影|动画|動畫|真人剧|真人劇|生成|剧场|劇場|制作|製作)/i,
    /ai\s*(영화|드라마)/i,
    /ai\s*(映画|アニメ)/i,
    /\b(epic\s+ai\s+films|ai\s+cinema|ai\s+movie\s+channel|ai\s+studios?)\b/i,
    /\b(sora\s*2?|veo\s*[23]?|kling\s*(?:ai|1\.\d|2\.\d)?|runway\s*gen[- ]?\d?|hailuo\s*ai|minimax\s*hailuo|pika\s*ai|seedance|luma\s*dream\s*machine|longstories\.ai|midjourney|higgsfield)\b/i,
  ];
  for (const re of generatedPatterns) {
    const match = lower.match(re);
    if (match) {
      return { signal: 'ai_generated', matchedTerm: match[0] };
    }
  }

  return { signal: 'none', matchedTerm: '' };
}

export function parseRssFeedXml(xmlText, channelMeta = {}) {
  const entries = [];
  if (!xmlText || typeof xmlText !== 'string') return entries;

  const entryBlocks = xmlText.match(/<entry>[\s\S]*?<\/entry>/g) || [];
  for (const block of entryBlocks) {
    const videoId = (block.match(/<yt:videoId>([^<]+)<\/yt:videoId>/)?.[1] || '').trim();
    if (!isValidVideoId(videoId)) continue;

    const rawTitle =
      block.match(/<media:title>([\s\S]*?)<\/media:title>/)?.[1] ||
      block.match(/<title>([\s\S]*?)<\/title>/)?.[1] ||
      '';
    const title = decodeXmlEntities(rawTitle).trim();

    const channelId =
      (block.match(/<yt:channelId>([^<]+)<\/yt:channelId>/)?.[1] || channelMeta.channelId || '').trim();
    const authorName = decodeXmlEntities(
      block.match(/<author>\s*<name>([\s\S]*?)<\/name>/)?.[1] || channelMeta.name || ''
    ).trim();

    const publishedRaw = (block.match(/<published>([^<]+)<\/published>/)?.[1] || '').trim();
    const publishedAt = /^\d{4}-\d{2}-\d{2}/.test(publishedRaw) ? publishedRaw.slice(0, 10) : '';

    const rawDesc = block.match(/<media:description>([\s\S]*?)<\/media:description>/)?.[1] || '';
    const description = decodeXmlEntities(rawDesc).trim();

    const viewsRaw = block.match(/<media:statistics[^>]*\bviews="(\d+)"/)?.[1];
    const views = viewsRaw ? Number.parseInt(viewsRaw, 10) : null;

    entries.push({
      videoId,
      title,
      channel: authorName || channelMeta.name || '',
      channelId,
      publishedAt,
      description,
      views: Number.isFinite(views) ? views : null,
      defaultCollection: channelMeta.collection || '',
      defaultLanguage: channelMeta.defaultLanguage || '',
      defaultAiHint: channelMeta.defaultAiHint || '',
    });
  }
  return entries;
}

export function parseWatchPageHtml(htmlText, videoId = '', { region = DEFAULT_REGION } = {}) {
  const empty = {
    videoId,
    lengthSeconds: 0,
    uploadDate: '',
    title: '',
    author: '',
    shortDescription: '',
    isLiveContent: false,
    playableInEmbed: true,
    youtubeSyntheticDisclosure: false,
    keywordAiSignal: { signal: 'none', matchedTerm: '' },
    regionBlocked: false,
    membersOnly: false,
    unavailable: false,
    unavailableReason: '',
  };
  if (!htmlText || typeof htmlText !== 'string') return empty;

  const hasStatusError = /"status"\s*:\s*"ERROR"/.test(htmlText);
  const textUnavailable =
    /"reason"\s*:\s*"Video unavailable"/.test(htmlText) ||
    /"reason"\s*:\s*"This video is private"/.test(htmlText) ||
    /"reason"\s*:\s*"This video has been removed/.test(htmlText) ||
    /not available in your country/i.test(htmlText);
  const membersOnly =
    /members[- ]only|join this channel|channel.?s members/i.test(htmlText) &&
    /"playabilityStatus"[\s\S]{0,600}"status"\s*:\s*"UNPLAYABLE"/.test(htmlText);

  let regionBlocked = false;
  const countriesMatch = htmlText.match(/"availableCountries"\s*:\s*\[([^\]]*)\]/);
  if (countriesMatch) {
    const list = [...countriesMatch[1].matchAll(/"([A-Z]{2})"/g)].map((m) => m[1]);
    if (list.length > 0 && !list.includes(region)) {
      regionBlocked = true;
    }
  }

  const unavailable = hasStatusError || textUnavailable || regionBlocked || membersOnly;
  const unavailableReason = regionBlocked
    ? `geo_blocked_${region}`
    : membersOnly
      ? 'members_only'
      : textUnavailable
        ? 'video_unavailable'
        : hasStatusError
          ? 'player_error'
          : '';

  let lengthSeconds = 0;
  const lenMatch = htmlText.match(/"lengthSeconds"\s*:\s*"(\d+)"/);
  if (lenMatch) {
    lengthSeconds = Number.parseInt(lenMatch[1], 10);
  } else {
    const isoMatch = htmlText.match(/itemprop="duration"\s+content="(PT[^"]+)"/i);
    if (isoMatch) {
      lengthSeconds = parseIsoDurationSeconds(isoMatch[1]);
    }
  }

  const pubRaw =
    htmlText.match(/"publishDate"\s*:\s*"(\d{4}-\d{2}-\d{2})[^"]*"/)?.[1] ||
    htmlText.match(/"uploadDate"\s*:\s*"(\d{4}-\d{2}-\d{2})[^"]*"/)?.[1] ||
    htmlText.match(/itemprop="uploadDate"\s+content="(\d{4}-\d{2}-\d{2})[^"]*"/i)?.[1] ||
    '';

  const rawTitle =
    htmlText.match(/"videoDetails"\s*:\s*\{[^}]*"title"\s*:\s*"((?:\\.|[^"\\])*)"/)?.[1] ||
    '';
  let title = unescapeJsonString(rawTitle).trim();
  if (!title) {
    const ogTitle = htmlText.match(/<meta\s+property="og:title"\s+content="([^"]*)"/i)?.[1] || '';
    title = decodeXmlEntities(ogTitle).trim();
  }

  const rawAuthor =
    htmlText.match(/"videoDetails"\s*:\s*\{[\s\S]{0,600}?"author"\s*:\s*"((?:\\.|[^"\\])*)"/)?.[1] ||
    htmlText.match(/"ownerChannelName"\s*:\s*"((?:\\.|[^"\\])*)"/)?.[1] ||
    '';
  const author = unescapeJsonString(rawAuthor).trim();

  const rawDesc =
    htmlText.match(/"shortDescription"\s*:\s*"((?:\\.|[^"\\])*)"/)?.[1] ||
    '';
  const shortDescription = unescapeJsonString(rawDesc).trim();

  const isLiveNow = /"isLive"\s*:\s*true/.test(htmlText);
  const isLiveBadge = /"isLiveContent"\s*:\s*true/.test(htmlText) && lengthSeconds === 0;
  const isLiveContent = isLiveNow || isLiveBadge;

  const embedMatch = htmlText.match(/"playableInEmbed"\s*:\s*(true|false)/);
  const playableInEmbed = embedMatch ? embedMatch[1] === 'true' : true;

  const youtubeSyntheticDisclosure =
    /Altered or synthetic content/i.test(htmlText) ||
    /"syntheticMediaDisclosure"/i.test(htmlText) ||
    /Sound or visuals were significantly edited or digitally generated/i.test(htmlText) ||
    /"howThisContentWasMade"/i.test(htmlText);

  const keywordAiSignal = detectKeywordAiSignal(title, shortDescription);

  return {
    videoId,
    lengthSeconds: Number.isFinite(lengthSeconds) ? lengthSeconds : 0,
    uploadDate: pubRaw,
    title,
    author,
    shortDescription,
    isLiveContent,
    playableInEmbed,
    youtubeSyntheticDisclosure,
    keywordAiSignal,
    regionBlocked,
    membersOnly,
    unavailable,
    unavailableReason,
  };
}

export async function checkOembed(videoId, fetchImpl = fetch) {
  const url = `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetchImpl(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (res.status === 200) {
      let json = {};
      try {
        json = await res.json();
      } catch {
        // Ignore parse failures on 200; video exists.
      }
      return {
        exists: true,
        embeddable: true,
        status: 200,
        title: json.title || '',
        author: json.author_name || '',
        transientError: false,
      };
    }
    if (res.status === 401 || res.status === 403) {
      return {
        exists: true,
        embeddable: false,
        status: res.status,
        title: '',
        author: '',
        transientError: false,
      };
    }
    if (res.status === 404 || res.status === 400) {
      return {
        exists: false,
        embeddable: false,
        status: res.status,
        title: '',
        author: '',
        transientError: false,
      };
    }
    return {
      exists: null,
      embeddable: null,
      status: res.status,
      title: '',
      author: '',
      transientError: true,
    };
  } catch (err) {
    return {
      exists: null,
      embeddable: null,
      status: 0,
      title: '',
      author: '',
      transientError: true,
      error: err.message,
    };
  } finally {
    clearTimeout(timer);
  }
}

export function parsePlayerApiJson(json, videoId = '', { region = DEFAULT_REGION } = {}) {
  const empty = {
    videoId,
    lengthSeconds: 0,
    uploadDate: '',
    title: '',
    author: '',
    shortDescription: '',
    isLiveContent: false,
    playableInEmbed: true,
    youtubeSyntheticDisclosure: false,
    keywordAiSignal: { signal: 'none', matchedTerm: '' },
    regionBlocked: false,
    membersOnly: false,
    unavailable: false,
    unavailableReason: '',
  };
  if (!json || typeof json !== 'object') return empty;

  const details = json.videoDetails || {};
  const micro = json.microformat?.playerMicroformatRenderer || {};
  const playability = json.playabilityStatus || {};

  const status = String(playability.status || '');
  const renderer = playability.errorScreen?.playerErrorMessageRenderer || {};
  const reason = String(playability.reason || renderer.reason?.simpleText || '');
  const subreason = String(
    renderer.subreason?.simpleText ||
      (Array.isArray(renderer.subreason?.runs) ? renderer.subreason.runs.map((r) => r.text).join('') : '') ||
      ''
  );

  const availableCountries = micro.availableCountries;
  const regionBlocked =
    Array.isArray(availableCountries) &&
    availableCountries.length > 0 &&
    !availableCountries.includes(region);

  const membersOnly = /members[- ]only|join this channel|channel.?s members/i.test(
    JSON.stringify(playability)
  );

  const textUnavailable =
    /video unavailable|this video is private|this video has been removed|not available in your country|account.*terminated|purchase|pay to watch/i.test(
      `${reason} ${subreason}`
    );

  const unavailable =
    status === 'ERROR' ||
    Boolean(details.isPrivate) ||
    regionBlocked ||
    membersOnly ||
    textUnavailable;

  const unavailableReason = regionBlocked
    ? `geo_blocked_${region}`
    : membersOnly
      ? 'members_only'
      : textUnavailable
        ? 'video_unavailable'
        : status === 'ERROR'
          ? 'player_error'
          : details.isPrivate
            ? 'private'
            : '';

  const lengthSeconds =
    Number.parseInt(details.lengthSeconds || micro.lengthSeconds || '0', 10) || 0;
  const pubRaw = String(micro.publishDate || micro.uploadDate || '');
  const uploadDate = /^\d{4}-\d{2}-\d{2}/.test(pubRaw) ? pubRaw.slice(0, 10) : '';
  const title = String(details.title || micro.title?.simpleText || '').trim();
  const author = String(details.author || micro.ownerChannelName || '').trim();
  const shortDescription = String(
    details.shortDescription || micro.description?.simpleText || ''
  ).trim();

  const isLiveContent =
    Boolean(details.isLive) ||
    Boolean(details.isLowLatencyLiveStream) ||
    (Boolean(details.isLiveContent) && lengthSeconds === 0);

  const playableInEmbed =
    playability.playableInEmbed !== undefined ? Boolean(playability.playableInEmbed) : true;

  const rawText = JSON.stringify(json);
  const youtubeSyntheticDisclosure =
    /Altered or synthetic content/i.test(rawText) ||
    /syntheticMediaDisclosure/i.test(rawText) ||
    /Sound or visuals were significantly edited or digitally generated/i.test(rawText) ||
    /howThisContentWasMade/i.test(rawText);

  const keywordAiSignal = detectKeywordAiSignal(title, shortDescription);
  const viewCountRaw = Number.parseInt(details.viewCount || micro.viewCount || '', 10);
  const likeCountRaw = Number.parseInt(micro.likeCount || '', 10);

  return {
    videoId: details.videoId || videoId,
    lengthSeconds: Number.isFinite(lengthSeconds) ? lengthSeconds : 0,
    uploadDate,
    title,
    author,
    shortDescription,
    viewCount: Number.isFinite(viewCountRaw) ? viewCountRaw : null,
    likeCount: Number.isFinite(likeCountRaw) ? likeCountRaw : null,
    isLiveContent,
    playableInEmbed,
    youtubeSyntheticDisclosure,
    keywordAiSignal,
    regionBlocked,
    membersOnly,
    unavailable,
    unavailableReason,
  };
}

export async function fetchPlayerApiMeta(videoId, fetchImpl = fetch) {
  const url = 'https://www.youtube.com/youtubei/v1/player';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      body: JSON.stringify({
        videoId,
        context: {
          client: {
            clientName: 'WEB',
            clientVersion: '2.20250101.00.00',
            hl: 'en',
            gl: 'US',
          },
        },
      }),
    });
    if (!res.ok) {
      return { fetchFailed: true, status: res.status };
    }
    const json = await res.json();
    return { fetchFailed: false, status: res.status, ...parsePlayerApiJson(json, videoId) };
  } catch (err) {
    return { fetchFailed: true, status: 0, error: err.message };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchWatchPageMeta(videoId, fetchImpl = fetch) {
  const url = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const res = await fetchImpl(url, {
      signal: controller.signal,
      headers: {
        'Accept-Language': 'en-US,en;q=0.9',
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      },
    });
    if (!res.ok) {
      return { fetchFailed: true, status: res.status };
    }
    const html = await res.text();
    return { fetchFailed: false, status: res.status, ...parseWatchPageHtml(html, videoId) };
  } catch (err) {
    return { fetchFailed: true, status: 0, error: err.message };
  } finally {
    clearTimeout(timer);
  }
}

export async function verifyYouTubeVideo(videoId, seedMeta = {}, fetchImpl = fetch) {
  const cleanId = extractVideoId(videoId);
  if (!cleanId) {
    return {
      videoId: String(videoId || ''),
      exists: false,
      embeddable: false,
      lengthSeconds: 0,
      durationMin: 0,
      passesDurationGate: false,
      transientError: false,
      reason: 'invalid_video_id',
    };
  }

  const oembed = await checkOembed(cleanId, fetchImpl);
  if (oembed.exists === false) {
    return {
      videoId: cleanId,
      exists: false,
      embeddable: false,
      lengthSeconds: 0,
      durationMin: 0,
      passesDurationGate: false,
      transientError: false,
      reason: `oembed_http_${oembed.status}`,
    };
  }

  let watch = await fetchPlayerApiMeta(cleanId, fetchImpl);
  if (watch.fetchFailed || (!watch.unavailable && !watch.lengthSeconds)) {
    const htmlMeta = await fetchWatchPageMeta(cleanId, fetchImpl);
    if (!htmlMeta.fetchFailed) {
      watch = htmlMeta;
    }
  }
  if (watch.fetchFailed) {
    return {
      videoId: cleanId,
      exists: oembed.exists,
      embeddable: Boolean(oembed.embeddable),
      lengthSeconds: 0,
      durationMin: 0,
      uploadDate: seedMeta.publishedAt || '',
      title: oembed.title || seedMeta.title || '',
      channel: oembed.author || seedMeta.channel || '',
      channelId: seedMeta.channelId || '',
      description: seedMeta.description || '',
      isLiveContent: false,
      youtubeSyntheticDisclosure: false,
      keywordAiSignal: detectKeywordAiSignal(oembed.title || seedMeta.title, seedMeta.description),
      passesDurationGate: false,
      transientError: true,
      reason: 'watch_page_fetch_failed',
    };
  }

  if (watch.unavailable) {
    return {
      videoId: cleanId,
      exists: false,
      embeddable: false,
      lengthSeconds: 0,
      durationMin: 0,
      passesDurationGate: false,
      transientError: false,
      reason: watch.unavailableReason || 'watch_page_unavailable',
    };
  }

  const exists = oembed.exists === true || (!watch.unavailable && watch.lengthSeconds > 0);
  const embeddable = oembed.embeddable !== null ? Boolean(oembed.embeddable) : Boolean(watch.playableInEmbed);
  const lengthSeconds = watch.lengthSeconds || 0;
  const durationMin = Math.round(lengthSeconds / 60);
  const title = watch.title || oembed.title || seedMeta.title || '';
  const channel = watch.author || oembed.author || seedMeta.channel || '';
  const description = watch.shortDescription || seedMeta.description || '';
  const uploadDate = watch.uploadDate || seedMeta.publishedAt || '';
  const keywordAiSignal =
    watch.keywordAiSignal?.signal !== 'none'
      ? watch.keywordAiSignal
      : detectKeywordAiSignal(title, description, channel);

  const passesDurationGate =
    exists === true && !watch.isLiveContent && lengthSeconds >= MIN_MOVIE_SECONDS;

  return {
    videoId: cleanId,
    exists,
    embeddable,
    lengthSeconds,
    durationMin,
    uploadDate,
    title,
    channel,
    channelId: seedMeta.channelId || '',
    description,
    views: seedMeta.views ?? null,
    viewCount: Number.isFinite(watch.viewCount) ? watch.viewCount : (seedMeta.viewCount ?? null),
    likeCount: Number.isFinite(watch.likeCount) ? watch.likeCount : null,
    isLiveContent: Boolean(watch.isLiveContent),
    youtubeSyntheticDisclosure: Boolean(watch.youtubeSyntheticDisclosure),
    keywordAiSignal,
    defaultCollection: seedMeta.defaultCollection || '',
    defaultLanguage: seedMeta.defaultLanguage || '',
    defaultAiHint: seedMeta.defaultAiHint || '',
    passesDurationGate,
    transientError: Boolean(oembed.transientError),
    reason: passesDurationGate
      ? 'verified'
      : watch.isLiveContent
        ? 'livestream_rejected'
        : lengthSeconds < MIN_MOVIE_SECONDS
          ? 'under_50_minutes'
          : 'unverified',
  };
}

export async function fetchChannelFeed(channelEntry, fetchImpl = fetch) {
  const url = channelEntry.playlistId
    ? `https://www.youtube.com/feeds/videos.xml?playlist_id=${encodeURIComponent(channelEntry.playlistId)}`
    : `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelEntry.channelId)}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const res = await fetchImpl(url, { signal: controller.signal });
    if (!res.ok) {
      return { ok: false, status: res.status, entries: [], channel: channelEntry.name };
    }
    const xml = await res.text();
    const entries = parseRssFeedXml(xml, channelEntry);
    return { ok: true, status: res.status, entries, channel: channelEntry.name };
  } catch (err) {
    return { ok: false, status: 0, entries: [], channel: channelEntry.name, error: err.message };
  } finally {
    clearTimeout(timer);
  }
}

export function parseSearchResponseJson(json) {
  const seen = new Set();
  const out = [];

  function walk(node) {
    if (!node || typeof node !== 'object') return;
    if (node.videoRenderer && node.videoRenderer.videoId) {
      const v = node.videoRenderer;
      const vid = String(v.videoId || '').trim();
      if (isValidVideoId(vid) && !seen.has(vid)) {
        seen.add(vid);
        const title =
          v.title?.runs?.map((r) => r.text).join('') ||
          v.title?.simpleText ||
          '';
        const lengthText = v.lengthText?.simpleText || '';
        const lengthSeconds = parseLengthTextSeconds(lengthText);
        const channel = v.ownerText?.runs?.[0]?.text || '';
        const channelId =
          v.ownerText?.runs?.[0]?.navigationEndpoint?.browseEndpoint?.browseId || '';
        const publishedTimeText = v.publishedTimeText?.simpleText || '';
        const viewText = v.viewCountText?.simpleText || '';
        const viewDigits = viewText.replace(/[^0-9]/g, '');
        out.push({
          videoId: vid,
          title: title.trim(),
          lengthText,
          lengthSeconds,
          channel: channel.trim(),
          channelId: String(channelId).trim(),
          publishedTimeText,
          viewCount: viewDigits ? Number.parseInt(viewDigits, 10) : null,
        });
      }
    }
    for (const val of Object.values(node)) {
      if (val && typeof val === 'object') walk(val);
    }
  }

  walk(json);
  return out;
}

export async function searchYouTubeLongVideos(
  query,
  {
    fetchImpl = fetch,
    defaultCollection = '',
    defaultLanguage = '',
    defaultAiHint = 'ai_generated',
    minSeconds = MIN_MOVIE_SECONDS,
  } = {}
) {
  const url = 'https://www.youtube.com/youtubei/v1/search';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      body: JSON.stringify({
        query,
        params: 'EgIYAg%3D%3D',
        context: {
          client: {
            clientName: 'WEB',
            clientVersion: '2.20250101.00.00',
            hl: 'en',
            gl: 'US',
          },
        },
      }),
    });
    if (!res.ok) {
      return { ok: false, status: res.status, entries: [], query };
    }
    const json = await res.json();
    const raw = parseSearchResponseJson(json);
    const entries = raw
      .filter((it) => it.lengthSeconds >= minSeconds)
      .map((it) => ({
        videoId: it.videoId,
        title: it.title,
        channel: it.channel,
        channelId: it.channelId,
        publishedAt: '',
        description: '',
        views: it.viewCount ?? null,
        viewCount: it.viewCount ?? null,
        lengthSeconds: it.lengthSeconds,
        defaultCollection,
        defaultLanguage,
        defaultAiHint,
      }));
    return { ok: true, status: res.status, entries, totalRaw: raw.length, query };
  } catch (err) {
    return { ok: false, status: 0, entries: [], query, error: err.message };
  } finally {
    clearTimeout(timer);
  }
}

export async function mapWithConcurrency(items, concurrency, fn, delayMs = 120) {
  const results = new Array(items.length);
  let cursor = 0;

  async function worker() {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await fn(items[idx], idx);
      if (delayMs > 0 && cursor < items.length) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
  }

  const workerCount = Math.min(Math.max(1, concurrency), items.length || 1);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}
