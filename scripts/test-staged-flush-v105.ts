/**
 * v1.0.5 REGRESSION SUITE — THE STAGED-FLUSH LAW
 * (the «سلمى E85» source report: `identities=1` vs `YouTube: 0`).
 *
 * The field reports, same version, same show, three episodes apart:
 *
 *   E85: `providers: عرب سيد: 1 · Dailymotion: 0 · YouTube: 0`
 *        `youtube.results=20 matched=1 identities=1`
 *   E88: `providers: عرب سيد: 1 · Dailymotion: 0 · YouTube: 2`
 *        `youtube.results=20 matched=2 identities=2`
 *
 * The provider ALWAYS calls onLink for every gate-approved identity
 * (youtube.ts: `emitted.forEach(onLink)`), so E85's identity was handed
 * to the engine and still never became a link. The only path where a
 * link is counted by the provider's trace but lands nowhere is the
 * HEDGE's staged bucket: a staged lane's links are adopted ONLY when
 * the walk officially enters that lane's wave, and a walk that ends
 * healthy one gate earlier (E85's slow عرب سيد CDN answering on the
 * wave-2 re-probe) dropped the bucket on the floor. E88's CDN never
 * answered, the walk entered wave 3, and the same bucket survived.
 * A pure race — probe luck decided whether manual picks existed.
 *
 * This suite pins the fix offline (fake fleet, patched probe, no
 * network) against the REAL resolveAllLinks walk:
 *
 *  A. THE E85 RACE — a staged wave-3 identity FLUSHES into the live
 *     list after the walk ended healthy at wave 2: the late onLink
 *     stream carries it, the provider counter becomes honest
 *     (YouTube: 1), sortLinks keeps it LAST and the v1.0.3
 *     manual-only law still keeps it OUT of the auto-play pool.
 *  B. THE E88 PATH — when the walk DOES enter the staged lane's wave,
 *     adoption happens exactly once: 2 identities, counter 2, and no
 *     post-walk double-push.
 *  C. THE CAP — the flush respects maxLinksPerProvider.
 *  D. THE HAPPY PATH — a fast healthy wave 1 stages nothing; no
 *     phantom flush, no extra probes.
 *  E. THE FOREIGN TWIN (the «مشاكل لمحتوى آخر» concern) — a staged
 *     wave-2 embed lane flushes the same way when vidrock answers
 *     healthy at wave 1's gate.
 *
 * Run: npx tsx scripts/test-staged-flush-v105.ts
 */

/* ── the repo-standard Node harness dance (test-room-survival-v101):
 * AsyncStorage and react-native must be shimmed in require.cache
 * BEFORE any app module is required. All app modules load through
 * RUNTIME require() below. ──────────────────────────────────────────── */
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
    {
      get: () => () => ({
        addEventListener: () => ({ remove: () => {} }),
        removeEventListener: () => {},
      }),
    },
  ),
} as unknown as (typeof require.cache)[string];

/* App modules — AFTER the shims. tsx loads them as frozen ESM
 * namespaces, so the gate probe is swapped through registry's own test
 * seam (setGateProbeForTests), never by monkey-patching linkHealth. */
const registry = require('../src/providers/registry');
const { autoPlayableLinks } = require('../src/providers/strategy');
import type { ExtractorLink, TmdbMeta, Provider } from '../src/providers/types';

let failed = 0;
let passed = 0;
const expect = (label: string, got: unknown, want: unknown) => {
  const ok = got === want;
  if (ok) passed += 1;
  else failed += 1;
  console.log(
    `${ok ? 'PASS' : 'FAIL'} | ${label} => ${String(got)} (want ${String(want)})`,
  );
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/* ── the gate probe fake: the walk's wave-end verdict ────────────────── */
let probeCalls = 0;
type ProbePlan = (
  links: ExtractorLink[],
  callIndex: number,
) => ExtractorLink | null;
let probePlan: ProbePlan = () => null;
registry.setGateProbeForTests(
  async (
    links: ExtractorLink[],
    _budget?: number,
  ): Promise<ExtractorLink | null> => {
    const callIndex = ++probeCalls;
    return probePlan(links, callIndex);
  },
);

/* ── the fake fleet ──────────────────────────────────────────────────── */
const delay = (ms: number) => sleep(ms);

const fakeProvider = (
  id: string,
  resolveTmdb: (
    meta: TmdbMeta,
    onLink: (link: ExtractorLink) => void,
  ) => Promise<void>,
  kind?: Provider['kind'],
): Provider =>
  ({
    id,
    name: id,
    lang: 'ar',
    mainUrl: 'https://fake.example',
    priority: 9,
    ...(kind ? { kind } : {}),
    search: async () => [],
    load: async () => null,
    loadLinks: async () => {},
    resolveTmdb,
  }) as Provider;

const mp4Link = (source: string, quality = 720): ExtractorLink =>
  ({
    source,
    name: source,
    url: `https://fake.example/${source}.mp4`,
    type: 'mp4',
    quality,
    language: 'ar',
  }) as ExtractorLink;

const hlsLink = (source: string): ExtractorLink =>
  ({
    source,
    name: source,
    url: `https://fake.example/${source}.m3u8`,
    type: 'hls',
    quality: 0,
    language: 'ar',
  }) as ExtractorLink;

const ytIdentity = (vid: string): ExtractorLink =>
  ({
    source: 'youtube',
    name: `YouTube · ${vid}`,
    url: `https://www.youtube.com/watch?v=${vid}`,
    type: 'youtube',
    quality: 0,
    language: 'ar',
    parentUrl: `https://www.youtube.com/watch?v=${vid}`,
    sourceName: 'YouTube',
  }) as ExtractorLink;

/** A TMDB-direct provider that waits `ms`, then emits its links. */
const lane = (
  id: string,
  ms: number,
  links: () => ExtractorLink[],
  kind?: Provider['kind'],
): Provider =>
  fakeProvider(
    id,
    async (_meta, onLink) => {
      await delay(ms);
      for (const l of links()) onLink(l);
    },
    kind,
  );

/* ── the metas (complete, so enrichment/TMDB is never touched) ───────── */
const salmaMeta = (episode: number): TmdbMeta =>
  ({
    tmdbId: 250213,
    imdbId: null,
    title: 'سلمى',
    arabicTitle: 'سلمى',
    englishTitle: 'Salma',
    originalTitle: 'سلمى',
    originalLanguage: 'ar',
    year: 2026,
    mediaType: 'tv',
    season: 1,
    episode,
    seasonName: 'الموسم الأول',
    altTitles: ['سلمى'],
    castNames: ['ممثل'],
  }) as TmdbMeta;

const foreignMeta = (): TmdbMeta =>
  ({
    tmdbId: 424,
    imdbId: null,
    title: 'Alien',
    arabicTitle: 'المخلوق',
    englishTitle: 'Alien',
    originalTitle: 'Alien',
    originalLanguage: 'en',
    year: 1979,
    mediaType: 'tv',
    season: 1,
    episode: 1,
    seasonName: 'Season 1',
    altTitles: ['Alien'],
    castNames: ['Actor'],
  }) as TmdbMeta;

/* ── the walk runner ─────────────────────────────────────────────────── */
interface WalkOutcome {
  result: { links: ExtractorLink[]; progress: { providerId: string; status: string; linkCount: number }[] };
  seenLinks: ExtractorLink[];
  lastAll: ExtractorLink[];
  lastProgress: { providerId: string; status: string; linkCount: number }[];
  probeCalls: number;
}

const runWalk = async (opts: {
  meta: TmdbMeta;
  providers: Provider[];
  plan: ProbePlan;
  settleMs: number;
  maxLinksPerProvider?: number;
}): Promise<WalkOutcome> => {
  probeCalls = 0;
  probePlan = opts.plan;
  registry.setActiveProvidersForTest(opts.providers);
  const seenLinks: ExtractorLink[] = [];
  let lastAll: ExtractorLink[] = [];
  let lastProgress: WalkOutcome['lastProgress'] = [];
  const result = await registry.resolveAllLinks(opts.meta, {
    onLink: (link: ExtractorLink, all: ExtractorLink[]) => {
      seenLinks.push(link);
      lastAll = all;
    },
    onProgress: (p: WalkOutcome['lastProgress']) => {
      lastProgress = p;
    },
    ...(opts.maxLinksPerProvider
      ? { maxLinksPerProvider: opts.maxLinksPerProvider }
      : {}),
  });
  await sleep(opts.settleMs); // let any late staged-flush land
  return { result, seenLinks, lastAll, lastProgress, probeCalls };
};

const countFor = (o: WalkOutcome, id: string): number =>
  o.lastProgress.find((p) => p.providerId === id)?.linkCount ?? -1;

/* ═══════════════════════════════════════════════════════════════════ */

const main = async (): Promise<void> => {
registry.setHedgeDelayForTests(40);

console.log('\n--- A. THE E85 RACE: staged identity flushes after a healthy wave-2 exit ---');

{
  const outcome = await runWalk({
    meta: salmaMeta(85),
    providers: [
      lane('arabseed', 300, () => [mp4Link('arabseed')]),
      lane('dailymotion', 150, () => []),
      // 900ms: the staged search OUTLIVES the walk's return (the real
      // E85 — YouTube's 20s search pending when the gate answered), so
      // the flush must land LATE, through the onLink stream.
      lane('youtube', 900, () => [ytIdentity('e85vid')]),
    ],
    // Wave 1's gate: all three probe rounds answer nothing (the slow
    // CDN). Wave 2's gate: one more dead round (the hedge fires inside
    // this window and stages YouTube), THEN the CDN warms up — عرب سيد
    // answers healthy and the walk ends BEFORE wave 3, with YouTube's
    // staged search still pending.
    plan: (links, call) =>
      call <= 4 ? null : (links.find((l) => l.source === 'arabseed') ?? null),
    settleMs: 1_500,
  });

  // The RETURNED snapshot predates the flush (the walk could not wait a
  // 20s background search) — the screens consume the late rows through
  // onLink, exactly like a budget-exceeded live lane.
  expect(
    'A1. return snapshot: walk ended with عرب سيد alone',
    outcome.result.links.length,
    1,
  );
  expect(
    'A2. return snapshot: the link is عرب سيد',
    outcome.result.links[0]?.source,
    'arabseed',
  );
  // THE FIX — the staged identity surfaced through the late onLink
  // stream instead of dying in an abandoned bucket (v1.0.4: YouTube: 0
  // forever, identities=1 in the trace — the report contradiction).
  expect(
    'A3. late onLink stream carries the staged identity (both links)',
    outcome.lastAll.length,
    2,
  );
  expect(
    'A4. the flushed row is the YouTube identity',
    outcome.lastAll.some((l) => l.type === 'youtube'),
    true,
  );
  expect(
    'A5. providers line is honest now: YouTube: 1 (was the bug’s 0)',
    countFor(outcome, 'youtube'),
    1,
  );
  expect(
    'A6. عرب سيد counter intact',
    countFor(outcome, 'arabseed'),
    1,
  );
  expect(
    'A7. sortLinks keeps the identity LAST (display law)',
    outcome.lastAll[outcome.lastAll.length - 1]?.type,
    'youtube',
  );
  expect(
    'A8. v1.0.3 manual-only law: the flushed identity never auto-plays',
    autoPlayableLinks(outcome.lastAll, salmaMeta(85)).length,
    1,
  );
  expect(
    'A9. no duplicate emission',
    new Set(outcome.seenLinks.map((l) => l.url)).size,
    outcome.seenLinks.length,
  );
  expect(
    'A10. gate probes: 3 (wave 1) + 2 (wave 2: dead round, then healthy)',
    outcome.probeCalls,
    5,
  );
  expect(
    'A11. the walk really ended healthy before wave 3 (no wave-3 gate probe)',
    outcome.probeCalls < 7,
    true,
  );
}

console.log('\n--- B. THE E88 PATH: wave entry adopts exactly once, no double-push ---');

{
  const outcome = await runWalk({
    meta: salmaMeta(88),
    providers: [
      lane('arabseed', 100, () => [mp4Link('arabseed')]),
      lane('dailymotion', 10, () => []),
      lane('youtube', 450, () => [ytIdentity('e88a'), ytIdentity('e88b')]),
    ],
    // Waves 1 and 2 gates: nothing healthy (six rounds). Wave 3's gate:
    // the identity answers instantly (the v4.3.0 identity law).
    plan: (links, call) =>
      call <= 6 ? null : (links.find((l) => l.type === 'youtube') ?? null),
    settleMs: 700,
  });

  expect(
    'B1. walk entered wave 3: all three rows returned',
    outcome.result.links.length,
    3,
  );
  expect(
    'B2. YouTube counter is EXACTLY the two identities',
    countFor(outcome, 'youtube'),
    2,
  );
  expect(
    'B3. no post-walk double-push (last stream still 3 rows)',
    outcome.lastAll.length,
    3,
  );
  expect(
    'B4. each identity emitted exactly once',
    outcome.seenLinks.filter((l) => l.type === 'youtube').length,
    2,
  );
  expect(
    'B5. both identities sit behind the direct file (display law)',
    outcome.result.links
      .slice(0, 1)
      .every((l) => l.type !== 'youtube'),
    true,
  );
}

console.log('\n--- C. THE CAP: the flush respects maxLinksPerProvider ---');

{
  const outcome = await runWalk({
    meta: salmaMeta(85),
    providers: [
      lane('arabseed', 300, () => [mp4Link('arabseed')]),
      lane('dailymotion', 150, () => []),
      lane('youtube', 450, () => [
        ytIdentity('c1'),
        ytIdentity('c2'),
        ytIdentity('c3'),
      ]),
    ],
    plan: (links, call) =>
      call <= 4 ? null : (links.find((l) => l.source === 'arabseed') ?? null),
    settleMs: 1_500,
    maxLinksPerProvider: 2,
  });

  expect(
    'C1. cap honoured on the flush: YouTube: 2 (not 3)',
    countFor(outcome, 'youtube'),
    2,
  );
  expect(
    'C2. final stream: عرب سيد + 2 capped rows',
    outcome.lastAll.length,
    3,
  );
}

console.log('\n--- D. THE HAPPY PATH: fast healthy wave 1 stages nothing ---');

{
  const outcome = await runWalk({
    meta: salmaMeta(85),
    providers: [
      lane('arabseed', 10, () => [mp4Link('arabseed')]),
      lane('dailymotion', 150, () => []),
      lane('youtube', 450, () => [ytIdentity('d1')]),
    ],
    plan: (links, call) =>
      call === 1 ? (links.find((l) => l.source === 'arabseed') ?? null) : null,
    settleMs: 600,
  });

  expect(
    'D1. walk ended at wave 1 with the single link',
    outcome.result.links.length,
    1,
  );
  expect(
    'D2. no hedge fired, no flush: stream stays at 1 row',
    outcome.lastAll.length,
    1,
  );
  expect(
    'D3. exactly one gate probe ran',
    outcome.probeCalls,
    1,
  );
  expect(
    'D4. no YouTube row appeared',
    outcome.lastAll.some((l) => l.type === 'youtube'),
    false,
  );
}

console.log('\n--- E. THE FOREIGN TWIN: staged embed lane flushes behind healthy vidrock ---');

{
  const outcome = await runWalk({
    meta: foreignMeta(),
    providers: [
      lane('vidrock', 300, () => [mp4Link('vidrock')]),
      lane('embed:test', 450, () => [hlsLink('embed:test')], 'embed-server'),
    ],
    // Wave 1's first probe answers healthy — the walk ends right there,
    // with the embed lane staged and pending (the foreign-content
    // version of the E85 drop).
    plan: (links, call) =>
      call === 1 ? (links.find((l) => l.source === 'vidrock') ?? null) : null,
    settleMs: 1_200,
  });

  expect(
    'E1. return snapshot: vidrock alone (walk ended at wave 1)',
    outcome.result.links.length,
    1,
  );
  expect(
    'E2. the staged embed link FLUSHED into the late stream',
    outcome.lastAll.length,
    2,
  );
  expect(
    'E3. embed lane counter honest: 1 (was the silent 0 drop)',
    countFor(outcome, 'embed:test'),
    1,
  );
  expect(
    'E4. the flushed row is the embed HLS link',
    outcome.lastAll.some((l) => l.source === 'embed:test' && l.type === 'hls'),
    true,
  );
}

/* ── teardown: never leak the fake fleet into other suites ───────────── */
registry.setActiveProvidersForTest(null);
registry.setHedgeDelayForTests(4_000);
registry.setGateProbeForTests(null);

console.log(
  `\n${failed === 0 ? 'ALL PASS' : 'FAILURES'} | ${passed} passed, ${failed} failed\n`,
);
if (failed > 0) process.exit(1);
};

void main().catch((err) => {
  console.error('SUITE CRASHED:', err);
  process.exit(1);
});
