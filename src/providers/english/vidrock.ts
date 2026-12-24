/**
 * Vidrock provider — port of the StreamflixService Vidrock leg
 * (GPL-3.0 lineage, from the original WatchTogether provider), with two
 * critical fixes:
 *  1. the Atlas MP4 ladder is emitted **in full** instead of only its
 *     highest rung (the original "single quality" root cause), and
 *  2. v1.0.9 — THE LADDER PEEK: every HLS entry's playlist is read once
 *     at resolve time so its real best rung becomes the link's `quality`
 *     (and its floor `ladderMinHeight`). The live Lucy audit found a
 *     2160/1080/720/360 master hiding behind a quality-0 "Auto" row —
 *     the user had 4K within reach and no way to see it.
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

    const res = await httpGet(apiUrl, {
      headers: { Accept: 'application/json', Referer: `${MAIN_URL}/` },
    });
    if (!res.ok) return;
    let body: Record<string, VidrockSource>;
    try {
      body = JSON.parse(res.text);
    } catch {
      return;
    }
    if (!body || typeof body !== 'object') return;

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

    // Decrypt every entry first, then peek every HLS ladder in PARALLEL —
    // the peek costs one small GET per entry and runs concurrently, so
    // the lane's own latency grows by the slowest peek, not their sum.
    const decrypted = entries
      .map(([name, data]) => {
        const packed = typeof data?.url === 'string' ? data.url.trim() : '';
        if (!packed) return null;
        const url = decryptVidrockUrl(packed);
        return url ? { name, data, url } : null;
      })
      .filter((e): e is { name: string; data: VidrockSource; url: string } =>
        !!e,
      );

    const isHlsUrl = (url: string): boolean => /\.m3u8(\?|#|$)/i.test(url);

    const peeks = new Map<string, HlsQualityPeek | null>();
    await Promise.all(
      decrypted
        .filter((e) => isHlsUrl(e.url))
        .map(async (e) => {
          // Same headers playback itself sends (Referer/Origin of the
          // embed page): the live Lucy audit parsed the 2160p master with
          // exactly these — some CDNs also REJECT a bare request.
          peeks.set(
            e.url,
            await peekHlsQuality(e.url, {
              Referer: `${MAIN_URL}/`,
              Origin: MAIN_URL,
            }).catch(() => null),
          );
        }),
    );

    for (const { name, data, url } of decrypted) {
      const language = data.language?.toLowerCase() ?? 'en';

      if (isHlsUrl(url)) {
        // v1.0.9 — THE LADDER PEEK: the live Lucy audit found a
        // 2160/1080/720/360 master hiding behind a quality-0 "Auto" row
        // («ما بحصل دائماً على جودات متعددة»). Every master now carries
        // its REAL best rung as `quality` (the quality-first UI sorts and
        // labels by it) and its floor as `ladderMinHeight` (the START-LOW
        // key). A media playlist (single rendition) falls to the URL
        // height hint; a silent peek stays Auto, exactly as before.
        const peek = peeks.get(url) ?? null;
        const hint = peek ? 0 : qualityHintFromUrl(url);
        const headers = {
          Referer: `${MAIN_URL}/`,
          Origin: MAIN_URL,
        };
        if (peek) {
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
            // v1.0.10 — the whole ladder rides the link so the quality
            // sheet can offer its LOW rungs as rows (the «الجودات
            // المنخفضة ايضا» report: Lucy's Nova carried 360 all along).
            ...(peek.rungs > 1 && peek.heights.length
              ? { ladderHeights: peek.heights }
              : {}),
            referer: MAIN_URL,
            headers,
            language,
          });
          continue;
        }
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
          continue;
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
        continue;
      }

      // MP4 ladders (Atlas & friends): emit EVERY quality.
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
            headers: { Referer: `${MAIN_URL}/`, Origin: MAIN_URL },
            language,
          });
        }
      } else if (name.toLowerCase() !== 'atlas') {
        onLink({
          source: 'vidrock',
          name: `${name} (Vidrock)`,
          url,
          type: 'mp4',
          quality: 0,
          referer: MAIN_URL,
          headers: { Referer: `${MAIN_URL}/`, Origin: MAIN_URL },
          language,
        });
      }
    }
  },

  async loadLinks() {
    // TMDB-direct provider; the registry calls resolveTmdb instead.
  },
};

export const vidrockStubProvider: Provider = vidrockProvider;
export type { ProviderLoadResponse, ProviderSearchResult, ExtractorLink };
