/**
 * The external-servers lane (v2.7.0) — every embed server becomes an
 * ordinary `TmdbDirectProvider` in the unified engine.
 *
 * The legacy "Server-First" layer used to surface these as manual servers
 * (Rive, VidLink, VidSrc…), then v2.6.21 removed them from playback and
 * left only the download resolver using them. This module brings them BACK
 * as the first tier of the FOREIGN resolution strategy (see strategy.ts):
 * each server's embed page is scraped by a hidden `WebViewScraper`
 * (through `EmbedScrapeService`, max 2 slots in parallel, session caches,
 * in-flight de-dup) and the extracted REAL stream URL lands in the same
 * flat, quality-sorted link list as everyone else — native ExoPlayer
 * playback, full control, downloads, subtitles.
 *
 * Provider ids use the `embed:` prefix so remoteConfig can address them
 * (`{"id": "embed:vidsrc", "enabled": false}`) — the kill-switch for a
 * flaky server works without an app release, exactly like the sites.
 * The user's OWN custom servers (Server Settings) join the same lane with
 * the `custom:` prefix — adding a server in Settings finally affects
 * PLAYBACK too, not just the download test bench.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import type {
  ExtractorLink,
  Provider,
  ProviderLinkType,
  TmdbDirectProvider,
  TmdbMeta,
} from './types';
import { inferLinkType } from './types';
import {
  embedPlaybackHeaders,
  scrapeEmbedServer,
  sniffLinkKind,
  type EmbedServerConfig,
} from '@/src/services/EmbedScrapeService';
import {
  peekHlsQuality,
  qualityHintFromUrl,
} from '@/src/utils/hlsVariants';

/** Raw shape of a servers/list.json entry (same file the Settings server
 * screen reads — one list, two consumers). */
interface RemoteEmbedServerJson {
  id?: string;
  name: string;
  url: string;
  movie_url_pattern?: string | null;
  tv_url_pattern?: string | null;
  movie_alias?: string | null;
  tv_alias?: string | null;
  scraper_timeout_seconds?: number | null;
}

/**
 * Bundled defaults — the field-verified live fleet (2026-12, tested from
 * the sandbox against real TMDB ids; see the v2.7.0 section of
 * docs/ARCHITECTURE.md). Mirrors servers/list.json so a fresh install
 * works offline; the remote list can rotate domains without a release.
 *
 *   vidsrc  — vidsrc.to   (vidsrc.sbs is dead)
 *   cinejoy — cinejoy.pk   (cinejoy.to 301s here)
 *   videasy — player.videasy.net (redirects to the family's current domain)
 *   cineplay — kept in the list for reference, disabled by default (dead).
 *
 * v1.0.11 — «فيدفاست أولاً» (the Lucy report: «طبعا فيدلينك ماعم بقدم
 *   شي، لكن فيدفاست جيد ولكن تأخر جدا الى ان اكتشف التطبيق وجود
 *   فيدفاست»): VidFast leads the fleet — its scrape answers with the
 *   COMPLETE ladder (2160–480) while it used to sit fourth in the
 *   2-slot queue and land ~40s late. VidLink is RETIRED: the scrape
 *   answers but the stream never plays («ماعم بقدم شي») — restore it
 *   in servers/list.json + here (and flip providers.json) if the
 *   family ever revives.
 */
const DEFAULT_EMBED_SERVERS: Array<EmbedServerConfig & { priority: number }> = [
  {
    id: 'vidfast',
    name: 'VidFast',
    url: 'https://vidfast.vc',
    scraperTimeoutSeconds: 42,
    priority: 12,
  },
  {
    id: 'rive',
    name: 'Rive',
    url: 'https://www.rivestream.app',
    movieUrlPattern: '{url}/watch?type=movie&id={tmdbId}',
    tvUrlPattern: '{url}/watch?type=tv&id={tmdbId}&season={season}&episode={episode}',
    scraperTimeoutSeconds: 30,
    priority: 10,
  },
  {
    id: 'vidsrc',
    name: 'VidSrc',
    url: 'https://vidsrc.to',
    movieUrlPattern: '{url}/embed/movie/{tmdbId}?autoplay=true',
    tvUrlPattern: '{url}/embed/tv/{tmdbId}/{season}/{episode}?autoplay=true',
    scraperTimeoutSeconds: 30,
    priority: 9,
  },
  {
    id: 'cinejoy',
    name: 'CineJoy',
    url: 'https://cinejoy.pk',
    movieUrlPattern: '{url}/watch/{type}/{tmdbId}',
    tvUrlPattern: '{url}/watch/{type}/{tmdbId}/{season}/{episode}',
    movieTypeLabel: 'movie',
    tvTypeLabel: 'tv',
    scraperTimeoutSeconds: 24,
    priority: 8,
  },
  {
    id: 'cinesrc',
    name: 'CineSrc',
    url: 'https://cinesrc.st/embed',
    scraperTimeoutSeconds: 24,
    priority: 7,
  },
  {
    id: 'videasy',
    name: 'Videasy',
    url: 'https://player.videasy.net',
    scraperTimeoutSeconds: 24,
    priority: 6,
  },
  {
    id: 'screenscape',
    name: 'ScreenScape',
    url: 'https://screenscape.me',
    movieUrlPattern: '{url}/embed?tmdb={tmdbId}&type=movie&autoplay=true',
    tvUrlPattern: '{url}/embed?tmdb={tmdbId}&type=tv&s={season}&e={episode}&autoplay=true',
    scraperTimeoutSeconds: 24,
    priority: 5,
  },
];

/**
 * Where the LIVE server list is fetched from — this repo's own raw file
 * (NOT the upstream's): when a server family rotates domains again, one
 * commit to servers/list.json fixes every installed app without a
 * release (same idea as providers.json, next section).
 */
export const EMBED_SERVERS_LIST_URL =
  'https://raw.githubusercontent.com/abdalhajzein-art/WatchTogether/main/servers/list.json';

const LIST_CACHE_KEY = 'w2g.embedServers.list.v1';
const LIST_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const LIST_FETCH_TIMEOUT_MS = 6_000;

/** Retired built-in embed servers — filtered even if a stale AsyncStorage
 *  cache or remote list still advertises them (VidLink scrapes but never
 *  plays; CinePlay domain is dead). */
export const RETIRED_EMBED_SERVER_IDS = new Set(['vidlink', 'cineplay']);

const filterRetiredServers = <T extends { id: string }>(servers: T[]): T[] =>
  servers.filter((s) => !RETIRED_EMBED_SERVER_IDS.has(s.id.toLowerCase()));

/** Fetch the server list with a HARD timeout — this sits on the engine's
 * critical path (getActiveProviders awaits it), and RN's fetch has no
 * built-in timeout: a stalled raw.githubusercontent connection on a slow
 * ISP must never hang the first resolve of the session. */
const fetchListWithTimeout = async (): Promise<
  RemoteEmbedServerJson[] | null
> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LIST_FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(EMBED_SERVERS_LIST_URL, {
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const json = (await res.json()) as RemoteEmbedServerJson[];
    return Array.isArray(json) ? json : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
};

/** Where `useServers` persists the user's custom servers (same key — the
 * engine reads it so custom servers affect playback, not just downloads). */
const CUSTOM_SERVERS_KEY = 'w2g.servers';

const toEmbedServerConfig = (
  entry: RemoteEmbedServerJson,
  fallbackPriority: number,
): (EmbedServerConfig & { priority: number }) | null => {
  const url = entry.url?.trim();
  const name = entry.name?.trim();
  if (!url || !name || !/^https?:\/\//i.test(url)) return null;
  return {
    id: entry.id?.trim() || name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    name,
    url: url.replace(/\/+$/, ''),
    ...(entry.movie_url_pattern
      ? { movieUrlPattern: entry.movie_url_pattern }
      : {}),
    ...(entry.tv_url_pattern ? { tvUrlPattern: entry.tv_url_pattern } : {}),
    ...(entry.movie_alias ? { movieTypeLabel: entry.movie_alias } : {}),
    ...(entry.tv_alias ? { tvTypeLabel: entry.tv_alias } : {}),
    ...(typeof entry.scraper_timeout_seconds === 'number' &&
    Number.isFinite(entry.scraper_timeout_seconds)
      ? { scraperTimeoutSeconds: entry.scraper_timeout_seconds }
      : {}),
    priority: fallbackPriority,
  };
};

const loadCachedList = async (): Promise<{
  servers: Array<EmbedServerConfig & { priority: number }>;
  fetchedAt: number;
} | null> => {
  try {
    const raw = await AsyncStorage.getItem(LIST_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      fetchedAt: number;
      servers: RemoteEmbedServerJson[];
    };
    if (!Array.isArray(parsed.servers)) return null;
    return {
      servers: parsed.servers
        .map((s, i) => toEmbedServerConfig(s, Math.max(1, 10 - i)))
        .filter((s): s is EmbedServerConfig & { priority: number } => !!s),
      fetchedAt: parsed.fetchedAt,
    };
  } catch {
    return null;
  }
};

const persistList = async (servers: RemoteEmbedServerJson[]): Promise<void> => {
  try {
    await AsyncStorage.setItem(
      LIST_CACHE_KEY,
      JSON.stringify({ fetchedAt: Date.now(), servers }),
    );
  } catch {
    /* cache write failure is non-fatal */
  }
};

/** The user's custom servers from Settings — webview-type only (the
 * streamflix/flixquest resolvers are not embed pages). */
const loadCustomServers = async (): Promise<
  Array<EmbedServerConfig & { priority: number }>
> => {
  try {
    const raw = await AsyncStorage.getItem(CUSTOM_SERVERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as {
      servers?: Array<Record<string, unknown>>;
    };
    const servers = Array.isArray(parsed.servers) ? parsed.servers : [];
    return servers
      .filter(
        (s) =>
          !s.builtIn &&
          (!('resolver' in s) ||
            s.resolver == null ||
            s.resolver === 'webview'),
      )
      .map((s) => {
        const cfg = toEmbedServerConfig(
          s as unknown as RemoteEmbedServerJson,
          4,
        );
        if (!cfg) return null;
        // Custom ids are already namespaced by useServers (`custom-…`);
        // otherwise namespace here so remoteConfig can address them
        // (`embed:custom-…`) without colliding with the built-in fleet.
        const finalId = cfg.id.startsWith('custom-')
          ? cfg.id
          : `custom-${cfg.id}`;
        return { ...cfg, id: finalId, name: cfg.name };
      })
      .filter(
        (s): s is EmbedServerConfig & { priority: number } => !!s,
      );
  } catch {
    return [];
  }
};

const makeEmbedProvider = (
  server: EmbedServerConfig & { priority: number },
): TmdbDirectProvider => {
  const id = `embed:${server.id}`;
  return {
    id,
    name: server.name,
    lang: 'en',
    kind: 'embed-server',
    mainUrl: server.url,
    priority: server.priority,

    async search() {
      return []; // TMDB-keyed: the TMDB id IS the search key.
    },
    async load() {
      return null;
    },

    async resolveTmdb(meta: TmdbMeta, onLink) {
      // v3.5.0 — Arabic-origin content is now ROUTED HERE (strategy.ts
      // wave 2). The old guard refused it because the 3.3.0 table skipped
      // the lane; keeping it would have made the new wave an instant
      // no-op for exactly the classic Syrian drama it exists to save.
      //
      // These lanes are keyed by the TMDB id the user picked, so they
      // cannot play a same-titled DIFFERENT production — the failure mode
      // the site lanes keep showing (Syrian vs Gulf «كسر الخواطر»).
      if (meta.mediaType === 'tv' && (meta.season == null || meta.episode == null)) {
        return;
      }
      const result = await scrapeEmbedServer({
        server,
        tmdbId: meta.tmdbId,
        imdbId: meta.imdbId,
        type: meta.mediaType,
        season: meta.season,
        episode: meta.episode,
        title: meta.englishTitle ?? meta.title,
      });
      const headers = embedPlaybackHeaders(server);
      // Extensionless playlist/file URLs are the norm on these players —
      // sniff the first KB so ExoPlayer gets the right source type
      // (inferLinkType alone would file VidLink's extensionless masters
      // as generic MP4s).
      const sniffed = await sniffLinkKind(result.videoUrl, headers).catch(
        () => null,
      );
      const type: ProviderLinkType =
        sniffed ?? inferLinkType(result.videoUrl);

      // v1.0.9 — THE LADDER PEEK (same law as vidrock): an HLS link's
      // playlist is read once right here so the link carries its REAL
      // best rung (`quality`) and ladder floor (`ladderMinHeight`) — the
      // quality-first sheet then shows "1080p / 720p / …" rows for this
      // server instead of an anonymous "Auto" one. The peek rides the
      // same headers playback itself sends; a media playlist falls to
      // the URL height hint; total silence keeps today's Auto shape.
      let quality = 0;
      let ladderMinHeight: number | undefined;
      let ladderHeights: number[] | undefined;
      let nameSuffix = '';
      if (type === 'hls') {
        const peek = await peekHlsQuality(result.videoUrl, headers).catch(
          () => null,
        );
        if (peek) {
          quality = peek.maxHeight;
          if (peek.rungs > 1) ladderMinHeight = peek.minHeight;
          // v1.0.10 — the whole ladder rides the link so the quality
          // sheet can offer its LOW rungs as rows (the «الجودات
          // المنخفضة ايضا» report: Lucy's Nova carried 360 all along).
          if (peek.rungs > 1 && peek.heights.length) {
            ladderHeights = peek.heights;
          }
          nameSuffix =
            peek.rungs > 1
              ? ` · ${peek.minHeight}–${peek.maxHeight}p`
              : ` · ${peek.maxHeight}p`;
        } else {
          const hint = qualityHintFromUrl(result.videoUrl);
          if (hint > 0) {
            quality = hint;
            nameSuffix = ` · ${hint}p`;
          }
        }
      }
      const link: ExtractorLink = {
        source: id,
        sourceName: server.name,
        name: `${server.name}${nameSuffix}`,
        url: result.videoUrl,
        type,
        // v1.0.9 — the peeked best rung (0 only when nothing could be
        // read: the ladder then appears in-player once it starts).
        quality,
        ...(ladderMinHeight != null ? { ladderMinHeight } : {}),
        ...(ladderHeights != null ? { ladderHeights } : {}),
        referer: server.url,
        headers,
        language: 'en',
        parentUrl: server.url,
      };
      onLink(link);
    },

    async loadLinks() {
      // TMDB-direct provider; the registry calls resolveTmdb instead.
    },
  };
};

let cachedProviders: TmdbDirectProvider[] | null = null;
let inflight: Promise<TmdbDirectProvider[]> | null = null;

/**
 * Every enabled embed server as an engine provider. Cache-first over the
 * remote list (the fetch never blocks the engine's critical path —
 * raw.githubusercontent is frequently slow on Arab ISPs): a fresh-enough
 * cached list or the bundled defaults are returned immediately and a
 * stale cache triggers a background refresh that applies next launch.
 */
export const getEmbedServerProviders = (): Promise<TmdbDirectProvider[]> => {
  if (cachedProviders) return Promise.resolve(cachedProviders);
  if (inflight) return inflight;
  inflight = (async () => {
    const cached = await loadCachedList();
    let servers: Array<EmbedServerConfig & { priority: number }>;
    if (cached && Date.now() - cached.fetchedAt < LIST_CACHE_TTL_MS) {
      servers = cached.servers;
    } else {
      servers = DEFAULT_EMBED_SERVERS;
      if (cached) {
        // Stale cache: use it NOW, refresh the cache in the background.
        servers = cached.servers;
        void (async () => {
          const fresh = await fetchListWithTimeout();
          if (fresh) await persistList(fresh);
        })();
      } else {
        // First launch (no cache): fetch with a short timeout inline, but
        // never at the cost of the engine's start — defaults on failure.
        const fresh = await fetchListWithTimeout();
        if (fresh && fresh.length) {
          await persistList(fresh);
          servers = fresh
            .map((s, i) => toEmbedServerConfig(s, Math.max(1, 10 - i)))
            .filter(
              (s): s is EmbedServerConfig & { priority: number } => !!s,
            );
        }
      }
    }

    const custom = await loadCustomServers();
    cachedProviders = [...filterRetiredServers(servers), ...custom].map(
      makeEmbedProvider,
    );
    return cachedProviders;
  })().finally(() => {
    inflight = null;
  });
  return inflight;
};

/** Test-time escape hatch. */
export const resetEmbedServerProviders = (): void => {
  cachedProviders = null;
};

/** The plain-Provider shape never resolves links itself (registry detects
 * `resolveTmdb`), kept for type completeness/tests. */
export const embedServerStubProvider: Provider = {
  id: 'embed:servers',
  name: 'External servers',
  lang: 'en',
  kind: 'embed-server',
  mainUrl: 'https://example.invalid',
  async search() {
    return [];
  },
  async load() {
    return null;
  },
  async loadLinks() {},
};
