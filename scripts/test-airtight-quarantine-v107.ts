/**
 * v1.0.7 REGRESSION SUITE — THE AIRTIGHT QUARANTINE
 * (the «سلمى E85» follow-up report, v1.0.6 deployed:
 *  `youtube.results=20 matched=1 identities=1` beside `YouTube: 0`,
 *  with NO quarantine note — and E88 beside it showing the note. Two
 *  episodes, same app, same situation, two different shapes).
 *
 * The user's directive (2026-12-24, unchanged): the wave order — عرب
 * سيد، Dailymotion، YouTube — is a CAPTURE QUARANTINE: «لمنع يوتيوب من
 * التقاط محتوى وهمي يحتوي نفس الاسم، لأن يوتيوب لا يملكه أصلاً».
 *
 * WHAT THE E85 REPORT PROVED LIVE: عرب سيد's capture landed LATE —
 * past the lane's own 60s budget, from the background grind the budget
 * never kills — so wave 2 armed the wave-3 hedge while `links` was
 * still empty, the hedge legally burned YouTube's whole 20s search,
 * and the walk then ended at wave 2's gate BEFORE the content-blind
 * door: no note, unexplained counters. One step further, the same race
 * seats YouTube's identities BESIDE the late real link — the original
 * E88 breach, resurrected through the timeout overflow.
 *
 * THE v1.0.7 LAW UNDER TEST (registry.ts):
 *   1. the content-blind tier NEVER hedges — no staged search, ever;
 *   2. its door SETTLES every earlier lane's raw run (45s cap) before
 *      deciding — a late capture quarantines, a late staged-bucket
 *      tail surfaces FIRST;
 *   3. cap expiry keeps the tier SHUT with an explanatory note (the
 *      player's rescue leg owns playback recovery);
 *   4. an emission gate drops content-blind links beside any higher
 *      wave's capture — enforcement, not design;
 *   5. UNIFORM accounting: every withheld episode gets the note, so
 *      the E85 report reads exactly like the E88 report.
 *
 * This suite REPLACES test-last-resort-v106.ts (which pinned the
 * residual hedge race as expected behaviour — C2 "the staged YouTube
 * search DID run" — and B4 "no quarantine note"; both inverted here
 * by design).
 *
 * Run: npx tsx scripts/test-airtight-quarantine-v107.ts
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

/** Which fake lanes actually EXECUTED (staged or live), and WHEN. */
const executed = new Map<string, number>();
const executedAt = new Map<string, number>();
const markExecuted = (id: string) => {
  executed.set(id, (executed.get(id) ?? 0) + 1);
  if (!executedAt.has(id)) executedAt.set(id, Date.now());
};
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
  startedAt: number;
}

const runWalk = async (opts: {
  meta: TmdbMeta;
  providers: Provider[];
  plan: ProbePlan;
  settleMs: number;
  maxLinksPerProvider?: number;
  budgets?: Record<string, number>;
  settleCapMs?: number;
}): Promise<WalkOutcome> => {
  probeCalls = 0;
  probePlan = opts.plan;
  executed.clear();
  executedAt.clear();
  registry.setActiveProvidersForTest(opts.providers);
  registry.setProviderBudgetsForTests(opts.budgets ?? null);
  if (opts.settleCapMs != null) {
    registry.setSettleCapForTests(opts.settleCapMs);
  }
  const startedAt = Date.now();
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
  return { result, seenLinks, lastAll, lastProgress, probeCalls, startedAt };
};

const countFor = (o: WalkOutcome, id: string): number =>
  o.lastProgress.find((p) => p.providerId === id)?.linkCount ?? -1;

const statusFor = (o: WalkOutcome, id: string): string =>
  o.lastProgress.find((p) => p.providerId === id)?.status ?? 'missing';

const quarantinedIds = (): string[] =>
  registry
    .getLastQuarantinedLanes()
    .map((q: { providerId: string }) => q.providerId);

const quarantinedDetail = (): string | null =>
  registry.getLastQuarantinedLanes()[0]?.detail ?? null;

/* ═══════════════════════════════════════════════════════════════════ */

const main = async (): Promise<void> => {
  registry.setHedgeDelayForTests(40);

  console.log(
    '\n--- A. THE E88 SHAPE (regression): عرب سيد captured, probe never healthy → wave 3 stays shut ---',
  );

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
      'A6. the quarantine note names the withheld lane — exactly once (door + walk-end dedupe)',
      quarantinedIds().join(','),
      'youtube',
    );
    expect(
      'A7. a plain capture note carries no detail',
      quarantinedDetail(),
      null,
    );
    expect(
      'A8. trusted-tier descent intact: Dailymotion DID open behind the unverified عرب سيد link',
      timesExecuted('dailymotion'),
      1,
    );
    expect(
      'A9. gate probes: 3 (wave 1) + 3 (wave 2), none for the blocked wave 3',
      outcome.probeCalls,
      6,
    );
    expect(
      'A10. no late YouTube row appears after the walk (v1.0.5 flush stays repealed)',
      outcome.lastAll.some((l) => l.type === 'youtube'),
      false,
    );
    expect(
      'A11. every participant settled (done/error, none idle)',
      outcome.lastProgress.every((p) => p.status === 'done' || p.status === 'error'),
      true,
    );
  }

  console.log(
    '\n--- B. THE E85 FIELD SHAPE, FIXED: عرب سيد’s capture lands LATE (past its budget) → still quarantined, no burned search ---',
  );

  {
    // The real E85: the lane exceeded its own 60s budget (CF solve
    // grinding), the capture landed a minute later from the background
    // run. Budget shrunk to 120ms so the suite lives the race offline.
    const outcome = await runWalk({
      meta: salmaMeta(85),
      providers: [
        lane('arabseed', 300, () => [mp4Link('arabseed')]),
        lane('dailymotion', 100, () => []),
        lane('youtube', 150, () => [ytIdentity('e85bait')]),
      ],
      plan: () => null,
      settleMs: 400,
      budgets: { arabseed: 120 },
    });

    expect(
      'B1. THE LAW HELD BEHIND A LATE CAPTURE: walk ends with عرب سيد alone',
      outcome.result.links.length,
      1,
    );
    expect(
      'B2. the late capture is عرب سيد’s',
      outcome.result.links[0]?.source,
      'arabseed',
    );
    expect(
      'B3. YouTube NEVER executed — the hedge did not pre-run it (was the field report’s results=20)',
      timesExecuted('youtube'),
      0,
    );
    expect(
      'B4. the youtube trace reads not-run (no matched=1 identities=1 counters this time)',
      getYoutubeTrace(),
      null,
    );
    expect(
      'B5. providers line: YouTube: 0',
      countFor(outcome, 'youtube'),
      0,
    );
    expect(
      'B6. UNIFORM ACCOUNTING: the note explains the withheld lane even though the door was reached late',
      quarantinedIds().join(','),
      'youtube',
    );
    expect(
      'B7. no probe ever ran (both earlier waves gated on an empty list)',
      outcome.probeCalls,
      0,
    );
    expect(
      'B8. no late YouTube row after the walk',
      outcome.lastAll.some((l) => l.type === 'youtube'),
      false,
    );
  }

  console.log(
    '\n--- C. THE HEDGE REMOVAL: waves empty at arm time, Dailymotion captures mid-wave-2 → YouTube search NOT pre-burned ---',
  );

  {
    // v1.0.6’s own suite pinned “the staged YouTube search DID run”
    // here (its check C2). The E85 field report inverted that pin: the
    // burned search IS the bug. v1.0.7 must not run it at all.
    const outcome = await runWalk({
      meta: salmaMeta(90),
      providers: [
        lane('arabseed', 50, () => []),
        lane('dailymotion', 250, () => [mp4Link('dailymotion', 480)]),
        lane('youtube', 150, () => [ytIdentity('late-race')]),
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
      'C2. THE HEDGE LAW v1.0.7: YouTube never executed (v1.0.6 burned the search here)',
      timesExecuted('youtube'),
      0,
    );
    expect(
      'C3. providers line: YouTube: 0',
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

  console.log(
    '\n--- D. THE LEGIT LAST RESORT, SETTLED: earlier lanes grind past budget and find NOTHING → the door waits, then opens ---',
  );

  {
    const outcome = await runWalk({
      meta: salmaMeta(42),
      providers: [
        // عرب سيد outlives its budget and lands NOTHING — the door must
        // wait for the true settle, then let the last resort serve.
        lane('arabseed', 300, () => []),
        lane('dailymotion', 50, () => []),
        lane('youtube', 100, () => [ytIdentity('d1'), ytIdentity('d2'), ytIdentity('d3')]),
      ],
      plan: (links, call) =>
        call === 1 ? (links.find((l) => l.type === 'youtube') ?? null) : null,
      settleMs: 400,
      maxLinksPerProvider: 2,
      budgets: { arabseed: 120 },
    });

    expect(
      'D1. the door WAITED for the grinding lane, then opened: YouTube executed',
      timesExecuted('youtube'),
      1,
    );
    expect(
      'D2. …and it ran LIVE at the door, AFTER عرب سيد truly settled (≥250ms in)',
      (executedAt.get('youtube') ?? 0) - outcome.startedAt >= 250,
      true,
    );
    expect(
      'D3. the cap honoured on adoption: YouTube: 2 (not 3)',
      countFor(outcome, 'youtube'),
      2,
    );
    expect(
      'D4. returned links: exactly the 2 capped identities',
      outcome.result.links.length,
      2,
    );
    expect(
      'D5. no quarantine note — the tier earned its open',
      quarantinedIds().length,
      0,
    );
    expect(
      'D6. one gate probe (the identity answers healthy)',
      outcome.probeCalls,
      1,
    );
    expect(
      'D7. each identity emitted exactly once (no double-push)',
      new Set(outcome.seenLinks.map((l) => l.url)).size,
      outcome.seenLinks.length,
    );
  }

  console.log(
    '\n--- E. THE SETTLE CAP: an earlier lane never settles → the tier stays SHUT, the note says why ---',
  );

  {
    const outcome = await runWalk({
      meta: salmaMeta(87),
      providers: [
        // Still grinding long past the (shrunk) settle cap — a hung
        // socket class. Its capture lands at 400ms, after the capped
        // door already gave up on waiting.
        lane('arabseed', 400, () => [mp4Link('arabseed')]),
        lane('dailymotion', 50, () => []),
        lane('youtube', 150, () => [ytIdentity('capbait')]),
      ],
      plan: () => null,
      settleMs: 500,
      budgets: { arabseed: 120 },
      settleCapMs: 100,
    });

    expect(
      'E1. THE CAP LAW: the tier stayed shut (YouTube never executed)',
      timesExecuted('youtube'),
      0,
    );
    expect(
      'E2. the note names the lane…',
      quarantinedIds().join(','),
      'youtube',
    );
    expect(
      'E3. …and its detail says the earlier lane was still resolving',
      quarantinedDetail(),
      'an earlier lane was still resolving when the walk ended',
    );
    expect(
      'E4. the walk itself returned nothing (the rescue leg owns playback)',
      outcome.result.links.length,
      0,
    );
    expect(
      'E5. عرب سيد’s LATE capture still surfaces through onLink afterwards',
      outcome.lastAll.length,
      1,
    );
    expect(
      'E6. the late surfacing link is عرب سيد’s (never a YouTube identity)',
      outcome.lastAll[0]?.source,
      'arabseed',
    );
  }

  console.log(
    '\n--- F. THE HAPPY PATH: fast healthy wave 1 — nothing staged, and the note is UNIFORM now ---',
  );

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
      'F1. walk ended at wave 1 with the single link',
      outcome.result.links.length,
      1,
    );
    expect(
      'F2. the hedge never fired: Dailymotion never executed',
      timesExecuted('dailymotion'),
      0,
    );
    expect(
      'F3. YouTube never executed',
      timesExecuted('youtube'),
      0,
    );
    expect(
      'F4. UNIFORM ACCOUNTING: even the happy path notes the withheld lane (E85 reads like E88 reads like this)',
      quarantinedIds().join(','),
      'youtube',
    );
    expect(
      'F5. exactly one gate probe ran',
      outcome.probeCalls,
      1,
    );
    expect(
      'F6. no late rows after the walk',
      outcome.lastAll.length,
      1,
    );
  }

  console.log(
    '\n--- G. THE FOREIGN TWIN, v1.0.9 LAW: staged embed lane behind healthy vidrock is ADOPTED by the background harvest ---',
  );

  {
    // v1.0.7 pinned the staged bucket DROPPED here ("strict priority,
    // foreign content too"). The Lucy live audit («الركاكة بالبحث… ما
    // بحصل دائماً على جودات متعددة», 2026-12-24) inverted that pin for
    // FOREIGN content: every wave-2 lane is TMDB-keyed (it cannot seat a
    // same-titled different production — the reason the ARABIC
    // quarantine exists does not apply), so v1.0.9's background harvest
    // adopts the staged bucket and keeps filling the sheet after the
    // walk returns. The CONTENT-BLIND tier (YouTube) keeps the old law —
    // its buckets stay dropped (see A–F above).
    const outcome = await runWalk({
      meta: foreignMeta(),
      providers: [
        lane('vidrock', 300, () => [mp4Link('vidrock')]),
        lane('embed:test', 450, () => [mp4Link('embed:test', 480)], 'embed-server'),
      ],
      // Wave 1's first probe answers healthy — the walk ends right there,
      // with the embed lane staged and still pending.
      plan: (links, call) =>
        call === 1 ? (links.find((l) => l.source === 'vidrock') ?? null) : null,
      settleMs: 700,
    });

    expect(
      'G1. return snapshot: vidrock alone (the walk returned before the staged lane settled — playback never waits)',
      outcome.result.links.length,
      1,
    );
    expect(
      'G2. the staged embed search ran (the trusted-tier hedge is untouched)',
      timesExecuted('embed:test'),
      1,
    );
    expect(
      'G3. v1.0.9 HARVEST: the staged bucket was ADOPTED after the walk — embed:test: 1',
      countFor(outcome, 'embed:test'),
      1,
    );
    expect(
      'G4. the late row merges into the live list via onLink',
      outcome.lastAll.length,
      2,
    );
    expect(
      'G5. the adopted row IS the embed server’s (the sheet gains a server family)',
      outcome.lastAll.some((l) => l.source === 'embed:test'),
      true,
    );
    expect(
      'G6. no quarantine note — the note is reserved for the content-blind tier',
      quarantinedIds().length,
      0,
    );
  }

  console.log(
    '\n--- H. FRESH DIAGNOSTICS: traces reset per walk, note lives one walk ---',
  );

  {
    // Make the REAL youtube trace non-null without touching the network:
    // resolveTmdb assigns the trace BEFORE the tv/movie branch, and a
    // meta whose mediaType is neither returns right after the assignment.
    const oddMeta = { ...salmaMeta(88), mediaType: 'other' } as unknown as TmdbMeta;
    await (youtubeProvider as TmdbDirectProvider).resolveTmdb(oddMeta, () => {});
    expect(
      'H1. precondition: the youtube trace is set (previous episode’s run)',
      getYoutubeTrace() !== null,
      true,
    );
    setArabseedMatched(3);
    expect(
      'H2. precondition: the arabseed trace is set',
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
      'H3. the walk cleared the youtube trace: a never-run lane reads "not run"',
      getYoutubeTrace(),
      null,
    );
    expect(
      'H4. the walk cleared the arabseed trace too',
      getArabseedTrace(),
      null,
    );
    expect(
      'H5. the note was reset for the new walk (no phantom quarantines) — then re-added by ITS accounting',
      quarantinedIds().join(','),
      'youtube',
    );

    // And a walk with NOTHING captured leaves no note behind.
    await runWalk({
      meta: salmaMeta(88),
      providers: [
        lane('arabseed', 10, () => []),
        lane('dailymotion', 10, () => []),
        lane('youtube', 10, () => []),
      ],
      plan: () => null,
      settleMs: 200,
    });
    expect(
      'H6. an all-empty walk runs every lane and notes nothing',
      quarantinedIds().length,
      0,
    );
    expect(
      'H7. …and YouTube legitimately executed (the true last resort)',
      timesExecuted('youtube'),
      1,
    );
  }

  /* ── teardown: never leak the fake fleet into other suites ───────────── */
  registry.setActiveProvidersForTest(null);
  registry.setHedgeDelayForTests(4_000);
  registry.setGateProbeForTests(null);
  registry.setSettleCapForTests(45_000);
  registry.setProviderBudgetsForTests(null);

  console.log(
    `\n${failed === 0 ? 'ALL PASS' : 'FAILURES'} | ${passed} passed, ${failed} failed\n`,
  );
  if (failed > 0) process.exit(1);
};

void main().catch((err) => {
  console.error('SUITE CRASHED:', err);
  process.exit(1);
});
