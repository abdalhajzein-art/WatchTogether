/**
 * Live E2E — the FOREIGN pipeline on a real title, exactly as the app's
 * walk runs it (the سلمى E88 «حاكِ التطبيق لا الكود» rule, now applied
 * to the English lane the user reported: «ركاكة بالبحث… ما بحصل دائماً
 * على جودات متعددة» — Lucy screenshot: Vidrock ×5, single 808p row).
 *
 * Runs the REAL vidrock provider code (API → AES-GCM decrypt → ladder
 * expansion), then for every emitted link the REAL health probe AND the
 * REAL HLS-master ladder parse the player's quality drawer would run —
 * so the report shows precisely what the user's drawer would show.
 *
 * Run: npx tsx scripts/diag-english-e2e.ts [movie|tv] <query> [S E]
 *   npx tsx scripts/diag-english-e2e.ts movie Lucy
 *   npx tsx scripts/diag-english-e2e.ts movie Inception
 *   npx tsx scripts/diag-english-e2e.ts tv "Breaking Bad" 1 1
 */
const asStore = new Map<string, string>();
const asShim = {
  getItem: async (k: string) => asStore.get(k) ?? null,
  setItem: async (k: string, v: string) => void asStore.set(k, v),
  removeItem: async (k: string) => void asStore.delete(k),
};
const asPath = require.resolve('@react-native-async-storage/async-storage');
require.cache[asPath] = {
  id: asPath, filename: asPath, loaded: true, exports: asShim,
} as unknown as (typeof require.cache)[string];
const rnPath = require.resolve('react-native');
require.cache[rnPath] = {
  id: rnPath, filename: rnPath, loaded: true,
  exports: new Proxy(
    { Platform: { OS: 'android', select: (o: Record<string, unknown>) => o.android } },
    { get: (t, p) => (p in t ? (t as Record<string, unknown>)[p] : () => ({})) },
  ),
} as unknown as (typeof require.cache)[string];

// Cloudflare fingerprints Node's undici TLS while the device's OkHttp
// passes — route every fetch through curl so the live run matches the app.
require('./helpers/curlFetch').installCurlFetch();


import type { ExtractorLink, TmdbMeta } from '../src/providers/types';
import { linkHeaders } from '../src/providers/types';
import { fetchHlsVariants } from '../src/utils/hlsVariants';
import { probeLinkDetailed } from '../src/providers/linkHealth';

const { vidrockProvider } = require('../src/providers/english/vidrock');

// ── TMDB identity: direct id (the repo's .env key is a CI placeholder) ─
const KNOWN: Record<string, number> = {
  lucy: 240832,
  inception: 27205,
  interstellar: 157336,
  'breaking bad': 1396,
  'game of thrones': 1399,
};
const tmdbIdFromArg = (raw: string): number | null => {
  if (/^\d+$/.test(raw)) return Number(raw);
  const hit = KNOWN[raw.toLowerCase()];
  return hit ?? null;
};

const fmt = (ms: number): string => `${(ms / 1000).toFixed(1)}s`;

const main = async (): Promise<void> => {
  const mediaType = (process.argv[2] ?? 'movie') as 'movie' | 'tv';
  const query = process.argv[3] ?? 'Lucy';
  const season = process.argv[4] ? Number(process.argv[4]) : undefined;
  const episode = process.argv[5] ? Number(process.argv[5]) : undefined;
  const isTv = mediaType === 'tv' && season != null && episode != null;

  const tmdbId = tmdbIdFromArg(query);
  if (!tmdbId) throw new Error(`No TMDB id for «${query}» — pass a numeric id`);
  console.log(
    `TMDB: «${query}» id=${tmdbId} ${isTv ? `S${season}E${episode}` : ''}`,
  );

  const meta = {
    tmdbId,
    imdbId: null,
    title: query,
    englishTitle: query,
    originalTitle: query,
    originalLanguage: 'en',
    year: 0,
    mediaType,
    ...(isTv ? { season, episode } : {}),
  } as TmdbMeta;

  // ── WAVE 1: vidrock, the real provider code ─────────────────────────
  const t0 = Date.now();
  const links: ExtractorLink[] = [];
  await vidrockProvider.resolveTmdb(meta, (link) => links.push(link));
  const resolveMs = Date.now() - t0;
  console.log(
    `\nvidrock.resolveTmdb → ${links.length} link(s) in ${fmt(resolveMs)}`,
  );

  // ── Per-link: health probe + the drawer's real ladder parse ─────────
  for (const [i, link] of links.entries()) {
    const tv = await probeLinkDetailed(link).catch(() => null);
    const probeStr = tv
      ? tv.ok
        ? `HEALTHY (${fmt(tv.ms)})`
        : `DEAD/${tv.reason} (${fmt(tv.ms)})`
      : 'probe-error';
    let ladderStr = '—';
    if (link.type === 'hls') {
      const variants = await fetchHlsVariants(
        link.url,
        linkHeaders(link),
      ).catch(() => []);
      ladderStr = variants.length
        ? variants.map((v) => `${v.label}${v.bandwidth ? `@${Math.round(v.bandwidth / 1000)}k` : ''}`).join(' ')
        : 'NO-VARIANTS (media playlist or fetch failed)';
    }
    console.log(
      `\n[${i + 1}] ${link.name}\n    type=${link.type} q=${link.quality} probe=${probeStr}\n    url=${link.url.slice(0, 100)}`,
    );
    if (ladderStr !== '—') console.log(`    ladder: ${ladderStr}`);
  }

  // ── The walk gate, exactly as registry.ts runs it ────────────────────
  const { probeFirstHealthy } = require('../src/providers/linkHealth');
  const tGate = Date.now();
  const healthy = await probeFirstHealthy([...links]).catch(() => null);
  console.log(
    `\nGATE (probeFirstHealthy over ${links.length}): ${healthy ? `«${healthy.name}» → walk BREAKS at wave 1` : 'no healthy link → walk descends to wave 2'} (${fmt(Date.now() - tGate)})`,
  );
  console.log(
    healthy
      ? '→ embed fleet (Rive, VidLink, VidFast…) never runs: staged bucket dropped.'
      : '→ embed fleet runs (WebView lanes — not testable headless here).',
  );
};

main().catch((e) => {
  console.error('E2E FAILED:', e);
  process.exit(1);
});
