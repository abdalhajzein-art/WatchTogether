/**
 * v1.0.6 REGRESSION SUITE — THE LAST-RESORT CAPTURE LAW
 * (the «سلمى E88» source report: `عرب سيد: 1 · Dailymotion: 0 · YouTube: 2`).
 *
 * The user's directive (2026-12-24): the wave order — عرب سيد،
 * Dailymotion، YouTube — is an intentional CAPTURE QUARANTINE:
 * «لمنع يوتيوب من التقاط محتوى وهمي يحتوي نفس الاسم، لأن يوتيوب لا
 * يملكه أصلاً». The E88 report broke it: عرب سيد's own trace said
 * `resolve=ok:S1E88 watch=ok links=1`, yet YouTube surfaced 2 same-name
 * identities beside it — because the wave gate asked "is the earlier
 * link HEALTHY?" (a 4.5s probe) instead of "does the earlier lane HAVE
 * the episode?". The slow CDN never answered the probe, the walk
 * descended to wave 3, and the bait tier captured the episode. E85's
 * CDN answered on the wave-2 re-probe, so ITS YouTube stayed shut —
 * probe luck decided the quarantine, episode by episode.
 *
 * v1.0.6 also REPEALS v1.0.5's staged-flush (which surfaced every
 * hedged lane's finds even behind a healthy earlier wave — the exact
 * opposite of the quarantine), and clears each lane's trace at walk
 * start so a lane that never ran reads "not run" in the report.
 *
 * This suite pins the law offline (fake fleet, patched probe, no
 * network) against the REAL resolveAllLinks walk:
 *
 *  A. THE E88 SHAPE — عرب سيد captured the episode, the probe NEVER
 *     answers healthy: wave 3 must NOT open. YouTube never executes,
 *     its counter reads 0, its status settles (no stuck X/N), the
 *     quarantine note names it, and Dailymotion STILL opened (the
 *     trusted-tier health descent is intact).
 *  B. THE E85 SHAPE — the probe answers healthy at wave 2's gate:
 *     walk ends at wave 2; YouTube was never even staged (the hedge
 *     stays disarmed behind an earlier capture).
 *  C. THE RESIDUAL HEDGE RACE — عرب سيد found nothing, so the hedge
 *     pre-searches YouTube, then Dailymotion captures mid-wave-2:
 *     wave 3 is blocked AT ITS DOOR and the staged bucket is DROPPED
 *     (no late flush — the v1.0.5 repeal).
 *  D. THE LEGIT LAST RESORT — both earlier waves empty: wave 3 OPENS,
 *     the staged identities adopt (capped), the gate ends the walk.
 *  E. THE HAPPY PATH — fast healthy wave 1: nothing staged, one probe.
 *  F. THE FOREIGN TWIN — a staged embed lane behind healthy vidrock is
 *     dropped too (strict priority, both content families).
 *  G. FRESH DIAGNOSTICS — traces reset at walk start ("not run", not
 *     the previous episode's counters); the quarantine note lives for
 *     exactly one walk.
 *
 * Run: npx tsx scripts/test-last-resort-v106.ts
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
const {
  getArabseedTrace,
  setArabseedMatched,
} = require('../src/providers/arabic/arabseed');
const { getYoutubeTrace } = require('../src/providers/arabic/youtube');
const { youtubeProvider } = require('../src/providers/arabic/youtube');
import type {
  ExtractorLink,
  TmdbMeta,
  Provider,
  TmdbDirectProvider,
} from '../src/providers/types';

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

/** Which fake lanes actually EXECUTED (staged or live). */
const executed = new Map<string, number>();
const markExecuted = (id: string) =>
  executed.set(id, (executed.get(id) ?? 0) + 1);
const timesExecuted = (id: string): number => executed.get(id) ?? 0;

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
      markExecuted(id);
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
  result: {
    links: ExtractorLink[];
    progress: {
      providerId: string;
      status: string;
      linkCount: number;
    }[];
  };
  seenLinks: ExtractorLink[];
  lastAll: ExtractorLink[];
  lastProgress: {
    providerId: string;
    status: string;
    linkCount: number;
  }[];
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
  executed.clear();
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
  await sleep(opts.settleMs); // any late staged activity must land HERE — or never
  return { result, seenLinks, lastAll, lastProgress, probeCalls };
};

const countFor = (o: WalkOutcome, id: string): number =>
  o.lastProgress.find((p) => p.providerId === id)?.linkCount ?? -1;

const statusFor = (o: WalkOutcome, id: string): string =>
  o.lastProgress.find((p) => p.providerId === id)?.status ?? 'missing';

const quarantinedIds = (): string[] =>
  registry.getLastQuarantinedLanes().map((q: { providerId: string }) => q.providerId);

/* ═══════════════════════════════════════════════════════════════════ */

const main = async (): Promise<void> => {
  registry.setHedgeDelayForTests(40);

  console.log('\n--- A. THE E88 SHAPE: عرب سيد captured, probe never healthy → wave 3 stays shut ---');

  {
    const outcome = await runWalk({
      meta: salmaMeta(88),
      providers: [
        // The reported E88 reality: the lane resolves, watch=ok, links=1 —
        // but the CDN never answers the 4.5s probe.
        lane('arabseed', 300, () => [mp4Link('arabseed')]),
        lane('dailymotion', 150, () => []),
        lane('youtube', 450, () => [ytIdentity('e88a'), ytIdentity('e88b')]),
      ],
      // Every probe round of waves 1 and 2 answers nothing (6 calls).
      plan: () => null,
      settleMs: 400,
    });

    expect(
      'A1. the walk ends with عرب سيد alone (YouTube captured NOTHING)',
      outcome.result.links.length,
      1,
    );
    expect(
      'A2. the surfaced link is عرب سيد',
      outcome.result.links[0]?.source,
      'arabseed',
    );
    expect(
      'A3. THE LAW: YouTube never executed (not staged, not live)',
      timesExecuted('youtube'),
      0,
    );
    expect(
      'A4. providers line honest: YouTube: 0 (was the bug’s 2)',
      countFor(outcome, 'youtube'),
      0,
    );
    expect(
      'A5. no stuck counter: YouTube settles done (the idle→done sweep)',
      statusFor(outcome, 'youtube'),
      'done',
    );
    expect(
      'A6. the quarantine note names the withheld lane',
      quarantinedIds().join(','),
      'youtube',
    );
    expect(
      'A7. trusted-tier descent intact: Dailymotion DID open behind the unverified عرب سيد link',
      timesExecuted('dailymotion'),
      1,
    );
    expect(
      'A8. gate probes: 3 (wave 1) + 3 (wave 2), none for the blocked wave 3',
      outcome.probeCalls,
      6,
    );
    expect(
      'A9. no late YouTube row appears after the walk (v1.0.5 flush repealed)',
      outcome.lastAll.some((l) => l.type === 'youtube'),
      false,
    );
    expect(
      'A10. every participant settled (done/error, none idle)',
      outcome.lastProgress.every((p) => p.status === 'done' || p.status === 'error'),
      true,
    );
  }

  console.log('\n--- B. THE E85 SHAPE: healthy at wave 2’s gate → YouTube never even stages ---');

  {
    const outcome = await runWalk({
      meta: salmaMeta(85),
      providers: [
        lane('arabseed', 300, () => [mp4Link('arabseed')]),
        lane('dailymotion', 150, () => []),
        lane('youtube', 450, () => [ytIdentity('e85vid')]),
      ],
      // Wave 1's gate: three dead rounds (slow CDN). Wave 2's gate: the
      // CDN warms up — عرب سيد answers healthy and the walk ends BEFORE
      // wave 3, exactly like the field report.
      plan: (links, call) =>
        call <= 3 ? null : (links.find((l) => l.source === 'arabseed') ?? null),
      settleMs: 400,
    });

    expect(
      'B1. walk ended at wave 2 with عرب سيد alone',
      outcome.result.links.length,
      1,
    );
    expect(
      'B2. THE HEDGE LAW: the disarmed hedge never pre-searched YouTube',
      timesExecuted('youtube'),
      0,
    );
    expect(
      'B3. providers line: YouTube: 0',
      countFor(outcome, 'youtube'),
      0,
    );
    expect(
      'B4. no quarantine note — wave 3’s door was never even reached',
      quarantinedIds().length,
      0,
    );
    expect(
      'B5. gate probes: 3 (wave 1) + 1 (wave 2 healthy)',
      outcome.probeCalls,
      4,
    );
    expect(
      'B6. no late YouTube row after the walk',
      outcome.lastAll.length,
      1,
    );
  }

  console.log('\n--- C. THE RESIDUAL HEDGE RACE: staged YouTube behind a late Dailymotion capture is DROPPED ---');

  {
    const outcome = await runWalk({
      meta: salmaMeta(90),
      providers: [
        // عرب سيد finds NOTHING — so the hedge law lets wave 3's prep arm.
        lane('arabseed', 300, () => []),
        lane('dailymotion', 150, () => [mp4Link('dailymotion', 480)]),
        lane('youtube', 450, () => [ytIdentity('late-race')]),
      ],
      // Dailymotion's link never verifies either — but it EXISTS, and a
      // capture is a capture: wave 3 must stay shut behind it.
      plan: () => null,
      settleMs: 800,
    });

    expect(
      'C1. walk ends with Dailymotion’s capture alone',
      outcome.result.links.length,
      1,
    );
    expect(
      'C2. the staged YouTube search DID run (the hedge fired while waves were empty)',
      timesExecuted('youtube'),
      1,
    );
    expect(
      'C3. …but its bucket was DROPPED at the blocked door: YouTube: 0',
      countFor(outcome, 'youtube'),
      0,
    );
    expect(
      'C4. no late flush lands after the walk (the v1.0.5 repeal)',
      outcome.lastAll.length,
      1,
    );
    expect(
      'C5. the quarantine note explains the withheld lane',
      quarantinedIds().join(','),
      'youtube',
    );
    expect(
      'C6. gate probes: wave 1 (no links) 0 + wave 2 3',
      outcome.probeCalls,
      3,
    );
  }

  console.log('\n--- D. THE LEGIT LAST RESORT: both earlier waves empty → wave 3 opens ---');

  {
    const outcome = await runWalk({
      meta: salmaMeta(42),
      providers: [
        lane('arabseed', 50, () => []),
        lane('dailymotion', 150, () => []),
        lane('youtube', 450, () => [
          ytIdentity('d1'),
          ytIdentity('d2'),
          ytIdentity('d3'),
        ]),
      ],
      // The identity answers instantly (the v4.3.0 identity law).
      plan: (links, call) =>
        call === 1 ? (links.find((l) => l.type === 'youtube') ?? null) : null,
      settleMs: 400,
      maxLinksPerProvider: 2,
    });

    expect(
      'D1. wave 3 OPENED: the last resort still serves empty earlier waves',
      timesExecuted('youtube'),
      1,
    );
    expect(
      'D2. the cap honoured on adoption: YouTube: 2 (not 3)',
      countFor(outcome, 'youtube'),
      2,
    );
    expect(
      'D3. returned links: exactly the 2 capped identities',
      outcome.result.links.length,
      2,
    );
    expect(
      'D4. no quarantine note — the tier earned its open',
      quarantinedIds().length,
      0,
    );
    expect(
      'D5. each identity emitted exactly once (no double-push)',
      new Set(outcome.seenLinks.map((l) => l.url)).size,
      outcome.seenLinks.length,
    );
    expect(
      'D6. one gate probe (the identity answers healthy)',
      outcome.probeCalls,
      1,
    );
  }

  console.log('\n--- E. THE HAPPY PATH: fast healthy wave 1 stages nothing ---');

  {
    const outcome = await runWalk({
      meta: salmaMeta(85),
      providers: [
        lane('arabseed', 10, () => [mp4Link('arabseed')]),
        lane('dailymotion', 150, () => []),
        lane('youtube', 450, () => [ytIdentity('never')]),
      ],
      plan: (links, call) =>
        call === 1 ? (links.find((l) => l.source === 'arabseed') ?? null) : null,
      settleMs: 300,
    });

    expect(
      'E1. walk ended at wave 1 with the single link',
      outcome.result.links.length,
      1,
    );
    expect(
      'E2. the hedge never fired: Dailymotion never executed',
      timesExecuted('dailymotion'),
      0,
    );
    expect(
      'E3. YouTube never executed',
      timesExecuted('youtube'),
      0,
    );
    expect(
      'E4. exactly one gate probe ran',
      outcome.probeCalls,
      1,
    );
    expect(
      'E5. no late rows after the walk',
      outcome.lastAll.length,
      1,
    );
  }

  console.log('\n--- F. THE FOREIGN TWIN: staged embed lane behind healthy vidrock is dropped ---');

  {
    const outcome = await runWalk({
      meta: foreignMeta(),
      providers: [
        lane('vidrock', 300, () => [mp4Link('vidrock')]),
        lane('embed:test', 450, () => [hlsLink('embed:test')], 'embed-server'),
      ],
      // Wave 1's first probe answers healthy — the walk ends right there,
      // with the embed lane staged and still pending.
      plan: (links, call) =>
        call === 1 ? (links.find((l) => l.source === 'vidrock') ?? null) : null,
      settleMs: 700,
    });

    expect(
      'F1. return snapshot: vidrock alone (walk ended at wave 1)',
      outcome.result.links.length,
      1,
    );
    expect(
      'F2. the staged embed search ran (the hedge was legal — waves were empty)',
      timesExecuted('embed:test'),
      1,
    );
    expect(
      'F3. …but its bucket was DROPPED: embed:test stays 0 (strict priority, foreign content too)',
      countFor(outcome, 'embed:test'),
      0,
    );
    expect(
      'F4. no late flush lands after the walk',
      outcome.lastAll.length,
      1,
    );
    expect(
      'F5. the flushed row never appears in the stream',
      outcome.lastAll.some((l) => l.source === 'embed:test'),
      false,
    );
  }

  console.log('\n--- G. FRESH DIAGNOSTICS: traces reset per walk, note lives one walk ---');

  {
    // Make the REAL youtube trace non-null without touching the network:
    // resolveTmdb assigns the trace BEFORE the tv/movie branch, and a
    // meta whose mediaType is neither returns right after the assignment.
    const oddMeta = { ...salmaMeta(88), mediaType: 'other' } as unknown as TmdbMeta;
    await (youtubeProvider as TmdbDirectProvider).resolveTmdb(oddMeta, () => {});
    expect(
      'G1. precondition: the youtube trace is set (previous episode’s run)',
      getYoutubeTrace() !== null,
      true,
    );
    setArabseedMatched(3);
    expect(
      'G2. precondition: the arabseed trace is set',
      getArabseedTrace() !== null,
      true,
    );

    // Any walk — even one where YouTube never runs — must clear both.
    await runWalk({
      meta: salmaMeta(88),
      providers: [
        lane('arabseed', 10, () => [mp4Link('arabseed')]),
        lane('dailymotion', 150, () => []),
        lane('youtube', 450, () => [ytIdentity('stale')]),
      ],
      plan: (links, call) =>
        call === 1 ? (links.find((l) => l.source === 'arabseed') ?? null) : null,
      settleMs: 300,
    });

    expect(
      'G3. the walk cleared the youtube trace: a never-run lane reads "not run"',
      getYoutubeTrace(),
      null,
    );
    expect(
      'G4. the walk cleared the arabseed trace too',
      getArabseedTrace(),
      null,
    );
    expect(
      'G5. the note was reset for the new walk (no phantom quarantines)',
      quarantinedIds().length,
      0,
    );

    // And a quarantining walk leaves its note behind for the report.
    await runWalk({
      meta: salmaMeta(88),
      providers: [
        lane('arabseed', 300, () => [mp4Link('arabseed')]),
        lane('dailymotion', 150, () => []),
        lane('youtube', 450, () => [ytIdentity('note')]),
      ],
      plan: () => null,
      settleMs: 400,
    });
    expect(
      'G6. after a quarantining walk the note names the lane',
      quarantinedIds().join(','),
      'youtube',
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
