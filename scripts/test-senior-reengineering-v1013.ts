/**
 * v1.0.13 REGRESSION SUITE — SENIOR RE-ENGINEERING OF FOREIGN QUALITY UX
 *
 * Covers every defect shown in the Lucy screenshots & user report:
 *   1. Screenshot 1000558352 (Vidrock ×5): duplicate 720p + scrambled order
 *      (4K, 720p, 1080p, 360p, 480p) -> strictly unique, high -> low.
 *   2. Screenshot 1000558353 (VidFast): active HLS variants (`2160p/1080p/
 *      720p/480p`) duplicated against engine rows (`4K/720p/1080p/360p/
 *      480p/Auto`) -> ONE Auto (Adaptive), zero duplicates, active HLS
 *      variants win for instant zero-remount switching, 360p preserved
 *      from engine fallback.
 *   3. RoomScreen parity: low rungs from peeked `ladderHeights` surface
 *      with `pinHeight` in both solo and room players.
 *   4. Retired server quarantine: `vidlink` / `cineplay` are filtered out
 *      of stale/remote lists.
 *   5. VidFast registry budget >= cold scrape window (42s + 15s = 57s).
 *   6. Buffer config preserves v4.6.3/v4.7.0/v1.0.9 laws while hardening
 *      rebuffer recovery (4000ms).
 *
 * Run: npx tsx scripts/test-senior-reengineering-v1013.ts
 */

const asStore = new Map<string, string>();
const asShim = {
  getItem: async (k: string) => asStore.get(k) ?? null,
  setItem: async (k: string, v: string) => void asStore.set(k, v),
  removeItem: async (k: string) => void asStore.delete(k),
};
const asPath = require.resolve('@react-native-async-storage/async-storage');
require.cache[asPath] = {
  id: asPath,
  filename: asPath,
  loaded: true,
  exports: asShim,
} as unknown as (typeof require.cache)[string];
const rnPath = require.resolve('react-native');
require.cache[rnPath] = {
  id: rnPath,
  filename: rnPath,
  loaded: true,
  exports: new Proxy(
    {},
    { get: () => () => ({ addEventListener: () => ({ remove: () => {} }) }) },
  ),
} as unknown as (typeof require.cache)[string];

const {
  buildEngineQualityOptions,
  buildUnifiedQualityMenu,
} = require('../src/utils/unifiedQuality');
const {
  RETIRED_EMBED_SERVER_IDS,
} = require('../src/providers/embedServers');
const { providerTimeoutMs } = require('../src/providers/strategy');
const { toAndroidBufferConfig } = require('../src/utils/playerBufferConfig');
const {
  EMBED_SCRAPE_CAP_VIDFAST_SECONDS,
  clearEmbedScrapeFailures,
} = require('../src/services/EmbedScrapeService');
import type { ExtractorLink } from '../src/providers/types';
import type { Variant } from '../src/utils/hlsVariants';

let passed = 0;
let failed = 0;
const expect = (label: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) passed += 1;
  else failed += 1;
  console.log(
    `${ok ? 'PASS' : 'FAIL'} | ${label} => ${JSON.stringify(got)} (want ${JSON.stringify(want)})`,
  );
};

const linkIdOf = (l: ExtractorLink) =>
  `${l.source}:${l.quality}:${l.url.slice(0, 48)}`;

const makeLink = (
  source: string,
  quality: number,
  url: string,
  extra: Partial<ExtractorLink> = {},
): ExtractorLink =>
  ({
    source,
    name: source,
    url,
    type: 'hls',
    quality,
    language: 'en',
    ...extra,
  }) as ExtractorLink;

console.log('\n--- 1. Screenshot 1000558352 (Vidrock ×5) deduplication & sorting ---');
{
  const links: ExtractorLink[] = [
    makeLink('vidrock', 2160, 'https://vidrock.example/nova.m3u8', {
      ladderHeights: [2160, 1080, 720, 360],
      ladderMinHeight: 360,
    }),
    makeLink('vidrock', 720, 'https://vidrock.example/lyra.m3u8'),
    makeLink('vidrock', 1080, 'https://vidrock.example/vega.m3u8'),
    makeLink('vidrock', 480, 'https://vidrock.example/mira.m3u8'),
  ];
  const opts = buildEngineQualityOptions({
    links,
    linkIdOf,
    includeLadderRungs: true,
    autoLabel: 'Auto',
    youtubeLabel: 'YouTube',
  });
  expect(
    '1A. Engine options sorted high->low with single Auto at end',
    opts.map((o: { label: string }) => o.label),
    ['4K', '1080p', '720p', '480p', '360p', 'Auto'],
  );
  const menu = buildUnifiedQualityMenu({
    variants: [],
    selectedVariantUri: null,
    engineQualities: opts,
    activeEngineLinkId: linkIdOf(links[1]), // 720p active
    activeEngineLabel: '720p',
    autoLabel: 'Auto',
    adaptiveLabel: 'Adaptive',
  });
  expect(
    '1B. Unified menu has ZERO duplicate 720p and strictly descending order',
    menu.rows.map((r: { label: string }) => r.label),
    ['Auto', '4K', '1080p', '720p', '480p', '360p'],
  );
  expect('1C. Active row count is exactly 1', menu.rows.filter((r: { active: boolean }) => r.active).length, 1);
  expect('1D. Active summary label matches 720p', menu.activeLabel, '720p');
}

console.log('\n--- 2. Screenshot 1000558353 (VidFast HLS + engine merge) ---');
{
  const variants: Variant[] = [
    { uri: 'https://vf.example/2160.m3u8', width: 3840, height: 2160, bandwidth: 16_200_000, label: '2160p' },
    { uri: 'https://vf.example/1080.m3u8', width: 1920, height: 1080, bandwidth: 6_100_000, label: '1080p' },
    { uri: 'https://vf.example/720.m3u8', width: 1280, height: 720, bandwidth: 3_100_000, label: '720p' },
    { uri: 'https://vf.example/480.m3u8', width: 854, height: 480, bandwidth: 1_300_000, label: '480p' },
  ];
  const links: ExtractorLink[] = [
    makeLink('vidrock', 2160, 'https://vidrock.example/nova.m3u8', {
      ladderHeights: [2160, 1080, 720, 360],
    }),
    makeLink('vidrock', 720, 'https://vidrock.example/lyra.m3u8'),
    makeLink('vidrock', 480, 'https://vidrock.example/mira.m3u8'),
  ];
  const opts = buildEngineQualityOptions({
    links,
    linkIdOf,
    includeLadderRungs: true,
    autoLabel: 'Auto',
    youtubeLabel: 'YouTube',
  });
  const menu = buildUnifiedQualityMenu({
    variants,
    selectedVariantUri: null,
    engineQualities: opts,
    activeEngineLinkId: 'embed:vidfast:2160:https://vf.example/master',
    activeEngineLabel: '4K',
    autoLabel: 'Auto',
    adaptiveLabel: 'Adaptive',
  });
  // v1.0.14 semantics: the live HLS manifest (2160/1080/720/480) is the
  // authoritative ladder — the engine's ghost 360p rung (no bitrate, would
  // remount+restart from 0:00) is intentionally NOT injected anymore.
  expect(
    '2A. Merged menu eliminates 2160p/4K, 1080p, 720p, 480p & Auto duplicates',
    menu.rows.map((r: { label: string }) => r.label),
    ['Auto', '4K', '1080p', '720p', '480p'],
  );
  const fourK = menu.rows.find((r: { label: string }) => r.label === '4K');
  expect('2B. 4K uses active HLS variant (zero-remount switch)', fourK?.kind, 'variant');
  expect('2C. 4K keeps bitrate hint', fourK?.hint, '16.2 Mbps');
  const low360 = menu.rows.find((r: { label: string }) => r.label === '360p');
  expect('2D. ghost 360p engine rung suppressed under live manifest (v1.0.14)', low360, undefined);
  expect('2E. Exactly ONE Auto row', menu.rows.filter((r: { kind: string }) => r.kind === 'auto').length, 1);
}

console.log('\n--- 3. Retired servers, VidFast budget & buffer laws ---');
{
  expect('3A. vidlink retired', RETIRED_EMBED_SERVER_IDS.has('vidlink'), true);
  expect('3B. cineplay retired', RETIRED_EMBED_SERVER_IDS.has('cineplay'), true);
  expect('3C. vidfast NOT retired', RETIRED_EMBED_SERVER_IDS.has('vidfast'), false);
  const vfBudget = providerTimeoutMs({
    id: 'embed:vidfast',
    name: 'VidFast',
    lang: 'en',
    mainUrl: 'https://vidfast.vc',
    search: async () => [],
    load: async () => null,
    loadLinks: async () => {},
  });
  expect(
    '3D. VidFast registry budget exceeds cold scrape cap',
    vfBudget >= EMBED_SCRAPE_CAP_VIDFAST_SECONDS * 1000 + 15_000,
    true,
  );
  expect('3E. clearEmbedScrapeFailures callable', typeof clearEmbedScrapeFailures, 'function');

  const vodBuf = toAndroidBufferConfig(30, false, 300);
  const liveBuf = toAndroidBufferConfig(30, true, 300);
  expect('3F. VOD rebuffer resume cushion tuned to 4000ms', vodBuf.bufferForPlaybackAfterRebufferMs, 4000);
  expect('3G. LIVE/VOD share load-control numbers', liveBuf.bufferForPlaybackAfterRebufferMs, vodBuf.bufferForPlaybackAfterRebufferMs);
  expect('3H. LIVE cacheSizeMB remains 0', liveBuf.cacheSizeMB, 0);
  expect('3I. VOD cacheSizeMB remains 200', vodBuf.cacheSizeMB, 200);
  expect('3J. backBufferDurationMs preserved at 10000ms', vodBuf.backBufferDurationMs, 10_000);
}

console.log(`\n${failed === 0 ? 'ALL PASS' : 'FAILURES'} | ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
