/**
 * Vidrock provider — port of the StreamflixService Vidrock leg
 * (GPL-3.0 lineage, from the original WatchTogether provider), with the
 * fixes that made it the foreign backbone:
 *  1. the Atlas MP4 ladder is emitted **in full** instead of only its
 *     highest rung (the original "single quality" root cause), and
 *  2. v1.0.9 — THE LADDER PEEK: every HLS entry's playlist is read once
 *     at resolve time so its real best rung becomes the link's `quality`
 *     (and its floor `ladderMinHeight`).
 *  3. v1.0.11 — THE STREAMING LANE (the «فيدروك بطيء جداً» report: Click
 *     2006 and The Gifted crawled while Lucy flew): per-entry concurrent
 *     workers that EMIT the moment they settle (no peek barrier), fully
 *     parallel Atlas ladders, and a 10-minute TTL cache of the API body
 *     (vidrock's origin needs ~15s on a cold title — an in-session retry
 *     must never pay that twice).
 *  4. v1.0.34 — THE MIRROR FAILOVER (the «فيدروك ضعيف جداً» report + the
 *     user's proven MultiServerResolver heritage): vidrock.to is a live
 *     twin of vidrock.net's API (verified live 2026-12-30: identical
 *     bodies, shared origin, .to answered in 0.4s where .net took 1.0s).
 *     Transport-level failures on the preferred host — DNS blocks,
 *     Cloudflare 403s, 5xx storms, timeouts — fail over to the twin on
 *     the NEXT request automatically (and the twin becomes preferred
 *     once it answers). A 200-with-empty-urls does NOT fail over: both
 *     hosts share one origin, the title is genuinely missing there,
 *     and a second 15s cold grind would buy the same empty answer
 *     (measured live: empty bodies are never edge-cached — every miss
 *     re-pays the full origin latency).
 */

import { gcm } from '@noble/ciphers/aes.js';
import { bytesToUtf8, hexToBytes } from '@noble/ciphers/utils.js';
import type {
  ExtractorLink,
  Provider,
  ProviderLoadResponse,
  ProviderSearchResult,
  TmdbDirectProvider,
  TmdbMeta,
} from '../types';
import { httpGet, httpJson } from '../http';
import {
  peekHlsQuality,
  qualityHintFromUrl,
  type HlsQualityPeek,
} from '../../utils/hlsVariants';

/** Live API twins — same backend, independent edges (v1.0.34). */
const API_HOSTS = ['https://vidrock.net', 'https://vidrock.to'] as const;
/** Start at the host that last answered; failover re-orders this. */
let preferredHostIdx = 0;

const STREAM_KEY = hexToBytes(
  '7f3e9c2a8b5d1f4e6a9c3b7d2e5f8a1c4b6d9e2f5a8c1b4d7e9f2a5c8b1d4e7f',
);

const base64ToBytes = (payload: string, urlSafe = false): Uint8Array => {
  const normalized = urlSafe
    ? payload.replace(/-/g, '+').replace(/_/g, '/')
    : payload;
  const padded =
    normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = globalThis.atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
};

const decryptVidrockUrl = (payload: string): string | null => {
  try {
    const packed = base64ToBytes(payload, true);
    if (packed.length < 28) return null;
    const nonce = packed.subarray(0, 12);
    const ciphertextAndTag = packed.subarray(12);
    const url = bytesToUtf8(
      gcm(STREAM_KEY, nonce).decrypt(ciphertextAndTag),
    ).trim();
    return /^https?:\/\//i.test(url) ? url : null;
  } catch {
    return null;
  }
};

interface VidrockSource {
  url?: string | null;
  type?: string | null;
  language?: string | null;
  flag?: string | null;
}

interface AtlasQuality {
  resolution?: number;
  url?: string;
}

/** All rungs of an Atlas ladder — the fix for the single-quality bug. */
const listAtlasQualities = async (
  listUrl: string,
  baseUrl: string,
): Promise<{ quality: number; url: string }[]> => {
  try {
    const res = await httpGet(listUrl, {
      headers: { Accept: 'application/json' },
      referer: `${baseUrl}/`,
    });
    if (!res.ok) return [];
    const qualities = JSON.parse(res.text) as AtlasQuality[];
    if (!Array.isArray(qualities)) return [];
    return qualities
      .filter((q) => typeof q.url === 'string' && /^https?:\/\//i.test(q.url!))
      .map((q) => ({ quality: q.resolution ?? 0, url: q.url as string }))
      .sort((a, b) => b.quality - a.quality);
  } catch {
    return [];
  }
};

// ── v1.0.11 — THE API BODY CACHE ─────────────────────────────────────────
//
// Measured live 2026-12-30 from the wire: vidrock's edge answers a cached
// title in ~0.4s (Lucy, Inception) but a COLD one in ~15.4s (Click 2006,
// The Gifted S1E1 — the origin scrapes upstream on the miss and the user
// stares at an empty sheet the whole time). This cache stops an
// in-session retry / back-navigation / re-resolve from paying the origin
// latency twice. Only bodies that carry at least one playable entry are
// cached: an all-empty answer (the title is missing) must keep hitting
// the live wire so a retry stays honest.
const API_CACHE_TTL_MS = 10 * 60 * 1000;
const API_CACHE_MAX_ENTRIES = 60;
const apiCache = new Map<
  string,
  { at: number; body: string; host: string }
>();

/** Test seam — the offline suites must never see a previous case's body
 * or the mirror preference a previous case switched to. */
export const resetVidrockApiCacheForTests = (): void => {
  apiCache.clear();
  preferredHostIdx = 0;
};

const rememberApiBody = (
  apiPath: string,
  body: string,
  host: string,
): void => {
  apiCache.set(apiPath, { at: Date.now(), body, host });
  while (apiCache.size > API_CACHE_MAX_ENTRIES) {
    const oldest = apiCache.keys().next().value as string | undefined;
    if (oldest === undefined) break;
    apiCache.delete(oldest);
  }
};

const bodyCarriesLinks = (body: Record<string, VidrockSource>): boolean =>
  Object.values(body).some(
    (d) => typeof d?.url === 'string' && d.url.trim().length > 0,
  );

const parseApiBody = (text: string): Record<string, VidrockSource> | null => {
  try {
    const body = JSON.parse(text);
    if (!body || typeof body !== 'object') return null;
    return body as Record<string, VidrockSource>;
  } catch {
    return null;
  }
};

/** One host's answer, with the host that issued it (referers must match). */
interface VidrockApiAnswer {
  body: Record<string, VidrockSource>;
  baseUrl: string;
}

const fetchFromHost = async (
  host: string,
  apiPath: string,
): Promise<VidrockApiAnswer | null> => {
  const res = await httpGet(`${host}${apiPath}`, {
    headers: {
      Accept: 'application/json',
      Referer: `${host}/`,
      'Accept-Language': 'en-US,en;q=0.9',
    },
  });
  if (!res.ok) return null; // 403 CF wall / 5xx storm → the twin may pass
  const body = parseApiBody(res.text);
  if (!body) return null;
  return { body, baseUrl: host };
};

/**
 * Resolve the API body for one content path: the last host that answered
 * serves first, and a TRANSPORT failure on it fails over to the twin
 * (v1.0.34). A 200-empty answer does NOT fail over — both hosts share
 * the origin, the title is missing there, and the second host would
 * re-pay the full ~15s cold grind for the same empty body.
 */
const fetchVidrockApi = async (
  apiPath: string,
): Promise<VidrockApiAnswer | null> => {
  const cached = apiCache.get(apiPath);
  if (cached) {
    if (Date.now() - cached.at <= API_CACHE_TTL_MS) {
      const body = parseApiBody(cached.body);
      if (body) return { body, baseUrl: cached.host };
    }
    apiCache.delete(apiPath);
  }

  const order = [
    API_HOSTS[preferredHostIdx],
    ...API_HOSTS.filter((_, i) => i !== preferredHostIdx),
  ];
  for (const host of order) {
    let answer: VidrockApiAnswer | null = null;
    try {
      answer = await fetchFromHost(host, apiPath);
    } catch {
      answer = null; // network-level failure → try the twin
    }
    if (!answer) continue;
    preferredHostIdx = API_HOSTS.indexOf(host as (typeof API_HOSTS)[number]);
    if (bodyCarriesLinks(answer.body)) {
      rememberApiBody(apiPath, JSON.stringify(answer.body), host);
    }
    return answer;
  }
  return null;
};

/** One decrypted entry of the API answer. */
interface DecryptedEntry {
  name: string;
  data: VidrockSource;
  url: string;
}

export const vidrockProvider: TmdbDirectProvider = {
  id: 'vidrock',
  name: 'Vidrock',
  lang: 'en',
  mainUrl: API_HOSTS[0],
  priority: 9,

  async search() {
    // TMDB-keyed API — no catalog search.
    return [];
  },
  async load() {
    return null;
  },

  async resolveTmdb(meta: TmdbMeta, onLink) {
    const tmdbId = meta.tmdbId;
    const isTv =
      meta.mediaType === 'tv' && meta.season != null && meta.episode != null;
    const apiPath = isTv
      ? `/api/tv/${tmdbId}/${meta.season}/${meta.episode}`
      : `/api/movie/${tmdbId}`;

    const answer = await fetchVidrockApi(apiPath);
    if (!answer) return;
    const { body, baseUrl } = answer;

    const isEnglish = (language?: string | null, flag?: string | null): boolean => {
      const lang = String(language || '').toLowerCase();
      const fl = String(flag || '').toLowerCase();
      return lang === 'english' || fl === 'us';
    };

    const entries = Object.entries(body).sort(([aName, a], [bName, b]) => {
      const aEn = isEnglish(a.language, a.flag) ? 1 : 0;
      const bEn = isEnglish(b.language, b.flag) ? 1 : 0;
      if (aEn !== bEn) return bEn - aEn;
      if (aName.toLowerCase() === 'atlas') return 1;
      if (bName.toLowerCase() === 'atlas') return -1;
      return 0;
    });

    const decrypted = entries
      .map(([name, data]) => {
        const packed = typeof data?.url === 'string' ? data.url.trim() : '';
        if (!packed) return null;
        const url = decryptVidrockUrl(packed);
        return url ? { name, data, url } : null;
      })
      .filter((e): e is DecryptedEntry => !!e);

    const isHlsUrl = (url: string): boolean => /\.m3u8(\?|#|$)/i.test(url);

    // v1.0.11 — ONE WORKER PER ENTRY, each emitting the moment it settles.
    // A slow CDN delays ONLY its own row now; the fastest entry surfaces
    // first through the progressive `onLink` seam (the sheet fills live).
    const emitHlsEntry = async ({ name, data, url }: DecryptedEntry) => {
      const language = data.language?.toLowerCase() ?? 'en';
      const headers = {
        Referer: `${baseUrl}/`,
        Origin: baseUrl,
      };
      // Same headers playback itself sends (Referer/Origin of the embed
      // page): some CDNs REJECT a bare request.
      const peek = await peekHlsQuality(url, headers).catch(() => null);
      if (peek) {
        // THE LADDER PEEK: the master carries its REAL best rung as
        // `quality` and its floor as `ladderMinHeight`, plus the whole
        // ladder (`ladderHeights`) so the quality sheet can offer the LOW
        // rungs as rows.
        const suffix =
          peek.rungs > 1
            ? `${peek.minHeight}–${peek.maxHeight}p`
            : `${peek.maxHeight}p`;
        onLink({
          source: 'vidrock',
          name: `${name} (Vidrock) · ${suffix}`,
          url,
          type: 'hls',
          quality: peek.maxHeight,
          ...(peek.rungs > 1 ? { ladderMinHeight: peek.minHeight } : {}),
          ...(peek.rungs > 1 && peek.heights.length
            ? { ladderHeights: peek.heights }
            : {}),
          referer: baseUrl,
          headers,
          language,
        });
        return;
      }
      // A silent peek (media playlist, dead CDN) falls to the URL height
      // hint, else stays Auto — exactly the v1.0.9 behavior, per entry.
      const hint = qualityHintFromUrl(url);
      if (hint > 0) {
        onLink({
          source: 'vidrock',
          name: `${name} (Vidrock) · ${hint}p`,
          url,
          type: 'hls',
          quality: hint,
          referer: baseUrl,
          headers,
          language,
        });
        return;
      }
      onLink({
        source: 'vidrock',
        name: `${name} (Vidrock) · تلقائي`,
        url,
        type: 'hls',
        quality: 0,
        referer: baseUrl,
        headers,
        language,
      });
    };

    // MP4 ladders (Atlas & friends) — fetched CONCURRENTLY and every
    // quality is emitted as its own row.
    const emitMp4Entry = async ({ name, data, url }: DecryptedEntry) => {
      const language = data.language?.toLowerCase() ?? 'en';
      const headers = { Referer: `${baseUrl}/`, Origin: baseUrl };
      const ladder = await listAtlasQualities(url, baseUrl);
      if (ladder.length) {
        for (const rung of ladder) {
          onLink({
            source: 'vidrock',
            name: `${name} (Vidrock) · ${rung.quality || '?'}p`,
            url: rung.url,
            type: 'mp4',
            quality: rung.quality,
            referer: baseUrl,
            headers,
            language,
          });
        }
        return;
      }
      if (name.toLowerCase() !== 'atlas') {
        onLink({
          source: 'vidrock',
          name: `${name} (Vidrock)`,
          url,
          type: 'mp4',
          quality: 0,
          referer: baseUrl,
          headers,
          language,
        });
      }
    };

    await Promise.all(
      decrypted.map((e) =>
        (isHlsUrl(e.url) ? emitHlsEntry(e) : emitMp4Entry(e)).catch(() => {
          // One entry's failure must never take its siblings down —
          // the lane's other rows still emit.
        }),
      ),
    );
  },

  async loadLinks() {
    // TMDB-direct provider; the registry calls resolveTmdb instead.
  },
};

export const vidrockStubProvider: Provider = vidrockProvider;
export type { ProviderLoadResponse, ProviderSearchResult, ExtractorLink };
