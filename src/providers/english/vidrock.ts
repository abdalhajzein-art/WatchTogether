/**
 * Vidrock provider — port of the StreamflixService Vidrock leg
 * (GPL-3.0 lineage, from the original WatchTogether provider), with the
 * fixes that made it the foreign backbone:
 *  1. the Atlas MP4 ladder is emitted **in full** instead of only its
 *     highest rung (the original "single quality" root cause), and
 *  2. v1.0.9 — THE LADDER PEEK: every HLS entry's playlist is read once
 *     at resolve time so its real best rung becomes the link's `quality`
 *     (and its floor `ladderMinHeight`). The live Lucy audit found a
 *     2160/1080/720/360 master hiding behind a quality-0 "Auto" row —
 *     the user had 4K within reach and no way to see it.
 *  3. v1.0.11 — THE STREAMING LANE (the «فيدروك بطيء جداً» report: Click
 *     2006 and The Gifted crawled while Lucy flew). Two structural
 *     stalls are gone:
 *       • the peek barrier — the code used to await EVERY entry's peek
 *         before emitting ANY row, so one cold CDN held the whole sheet
 *         hostage for its own 10s budget. Each entry is now its own
 *         concurrent worker that EMITS the moment it settles: the
 *         fastest entry's row lands first, slow CDNs only delay their
 *         own row.
 *       • the serial Atlas walk — the MP4 ladders were awaited
 *         one-by-one inside the emission loop (each with a 20s budget);
 *         they all start together now.
 *     Plus a 10-minute TTL cache of the API body itself: vidrock's
 *     origin needs ~15s on a cold title (measured live: Lucy 0.4s cached
 *     vs Click 15.4s cold), so an in-session retry / back-nav /
 *     re-resolve must never pay that origin latency twice.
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

const MAIN_URL = 'https://vidrock.net';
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
): Promise<{ quality: number; url: string }[]> => {
  try {
    const res = await httpGet(listUrl, {
      headers: { Accept: 'application/json' },
      referer: `${MAIN_URL}/`,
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
// stares at an empty sheet the whole time). Their edge keeps the answer
// warm afterwards, so a second in-session resolve of the same endpoint
// is cheap for them too — this cache simply stops PAYING it at all:
// the player's "Try again", a back-navigation into the same episode and
// a room re-resolve all re-serve the body instantly.
//
// Only bodies that carry at least one playable entry are cached: an
// all-empty answer (the title is missing / geo-blocked) must keep
// hitting the live wire so a retry stays honest.
const API_CACHE_TTL_MS = 10 * 60 * 1000;
const API_CACHE_MAX_ENTRIES = 60;
const apiCache = new Map<string, { at: number; body: string }>();

/** Test seam — the offline suites must never see a previous case's body. */
export const resetVidrockApiCacheForTests = (): void => {
  apiCache.clear();
};

const rememberApiBody = (apiUrl: string, body: string): void => {
  apiCache.set(apiUrl, { at: Date.now(), body });
  while (apiCache.size > API_CACHE_MAX_ENTRIES) {
    const oldest = apiCache.keys().next().value as string | undefined;
    if (oldest === undefined) break;
    apiCache.delete(oldest);
  }
};

const fetchVidrockApi = async (
  apiUrl: string,
): Promise<Record<string, VidrockSource> | null> => {
  const cached = apiCache.get(apiUrl);
  if (cached) {
    if (Date.now() - cached.at <= API_CACHE_TTL_MS) {
      try {
        const body = JSON.parse(cached.body) as Record<string, VidrockSource>;
        if (body && typeof body === 'object') return body;
      } catch {
        // Corrupt cache entry — fall through to the wire.
      }
    }
    apiCache.delete(apiUrl);
  }

  const res = await httpGet(apiUrl, {
    headers: {
      Accept: 'application/json',
      Referer: `${MAIN_URL}/`,
      'Accept-Language': 'en-US,en;q=0.9',
    },
  });
  if (!res.ok) return null;
  let body: Record<string, VidrockSource>;
  try {
    body = JSON.parse(res.text);
  } catch {
    return null;
  }
  if (!body || typeof body !== 'object') return null;
  if (
    Object.values(body).some(
      (d) => typeof d?.url === 'string' && d.url.trim().length > 0,
    )
  ) {
    rememberApiBody(apiUrl, res.text);
  }
  return body;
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
  mainUrl: MAIN_URL,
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
    const apiUrl = isTv
      ? `${MAIN_URL}/api/tv/${tmdbId}/${meta.season}/${meta.episode}`
      : `${MAIN_URL}/api/movie/${tmdbId}`;

    const body = await fetchVidrockApi(apiUrl);
    if (!body) return;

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
        Referer: `${MAIN_URL}/`,
        Origin: MAIN_URL,
      };
      // Same headers playback itself sends (Referer/Origin of the
      // embed page): the live Lucy audit parsed the 2160p master with
      // exactly these — some CDNs also REJECT a bare request.
      const peek = await peekHlsQuality(url, headers).catch(() => null);
      if (peek) {
        // THE LADDER PEEK: the master carries its REAL best rung as
        // `quality` (the quality-first UI sorts and labels by it) and its
        // floor as `ladderMinHeight` (the START-LOW key), plus the whole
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
          referer: MAIN_URL,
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
          referer: MAIN_URL,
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
        referer: MAIN_URL,
        headers,
        language,
      });
    };

    // MP4 ladders (Atlas & friends) — fetched CONCURRENTLY (v1.0.11; they
    // used to serialize inside the emission loop) and every quality is
    // emitted as its own row.
    const emitMp4Entry = async ({ name, data, url }: DecryptedEntry) => {
      const language = data.language?.toLowerCase() ?? 'en';
      const headers = { Referer: `${MAIN_URL}/`, Origin: MAIN_URL };
      const ladder = await listAtlasQualities(url);
      if (ladder.length) {
        for (const rung of ladder) {
          onLink({
            source: 'vidrock',
            name: `${name} (Vidrock) · ${rung.quality || '?'}p`,
            url: rung.url,
            type: 'mp4',
            quality: rung.quality,
            referer: MAIN_URL,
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
          referer: MAIN_URL,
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
