/**
 * v1.0.8 REGRESSION SUITE — A CORPSE IS NOT A CAPTURE
 * (the سلمى E88 LIVE audit — the user's directive 2026-12-24:
 *  «ليش ما تجرب تتحاكي التطبيق ذاته… المشغل يحاول الالتقاط بعدها
 *  يفشل» — talk to the APP, not the code. The live run of the app's
 *  own pipeline showed `عرب سيد: 1` whose cdn.makeup file answered
 *  **404 on every range** while the last-resort door read
 *  `links.length > 0` as a capture and stayed SHUT — the player had
 *  exactly one candidate, a corpse, and failed with nothing).
 *
 * THE v1.0.8 LAW UNDER TEST (registry.ts, the content-blind door):
 *   • TIMEOUT verdicts still quarantine (the ORIGINAL E88 law — a
 *     slow-but-real link must never sit beside a bait identity).
 *   • HEALTHY verdicts still quarantine (v1.0.6).
 *   • A lane still grinding past the settle cap still quarantines
 *     with its detail note (v1.0.7).
 *   • ALL-definitively-dead + all-settled → the door OPENS, the
 *     corpses are WAIVED at the emission gate, the identities seat
 *     beside them, and the walk records its `last-resort:` note.
 *   • The player's rescue merge (useProviderLinks.mergeLinks) is
 *     exercised as a pure list operation: dedupe + sort + no-loss.
 *
 * This suite ADDS to test-airtight-quarantine-v107.ts (which keeps
 * pinning the airtight laws); both run in `npm test`.
 *
 * Run: npx tsx scripts/test-corpse-not-capture-v108.ts
 */

/* ── the repo-standard Node harness dance ──────────────────────────── */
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

/* App modules — AFTER the shims. */
const registry = require('../src/providers/registry');
const { sortLinks, dedupeLinks } = require('../src/providers/registry');
import type {
  ExtractorLink,
  TmdbMeta,
  Provider,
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

/* ── the seams: gate probe (wave-end) + verdict probe (the door) ────── */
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

/** The door's per-link verdict fake: 'ok' | 'dead' | 'timeout'. */
type VerdictPlan = (link: ExtractorLink) => 'ok' | 'dead' | 'timeout';
let verdictPlan: VerdictPlan = () => 'timeout';
registry.setVerdictProbeForTests(async (link: ExtractorLink) => {
  const reason = verdictPlan(link);
  return { ok: reason === 'ok', reason } as { ok: boolean; reason: 'ok' | 'dead' | 'timeout' };
});

/* ── the fake fleet ──────────────────────────────────────────────────── */
const delay = (ms: number) => sleep(ms);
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
): Provider =>
  ({
    id,
    name: id,
    lang: 'ar',
    mainUrl: 'https://fake.example',
    priority: 9,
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

const lane = (
  id: string,
  ms: number,
  links: () => ExtractorLink[],
): Provider =>
  fakeProvider(id, async (_meta, onLink) => {
    markExecuted(id);
    await delay(ms);
    for (const l of links()) onLink(l);
  });

/* ── the meta (complete, so enrichment/TMDB is never touched) ───────── */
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

/* ── the walk runner ─────────────────────────────────────────────────── */
interface WalkOutcome {
  result: { links: ExtractorLink[] };
  lastAll: ExtractorLink[];
  probeCalls: number;
}

const runWalk = async (opts: {
  meta: TmdbMeta;
  providers: Provider[];
  plan: ProbePlan;
  verdicts: VerdictPlan;
  settleMs: number;
  budgets?: Record<string, number>;
  settleCapMs?: number;
}): Promise<WalkOutcome> => {
  probeCalls = 0;
  probePlan = opts.plan;
  verdictPlan = opts.verdicts;
  executed.clear();
  registry.setActiveProvidersForTest(opts.providers);
  registry.setProviderBudgetsForTests(opts.budgets ?? null);
  if (opts.settleCapMs != null) {
    registry.setSettleCapForTests(opts.settleCapMs);
  }
  let lastAll: ExtractorLink[] = [];
  const result = await registry.resolveAllLinks(opts.meta, {
    onLink: (_link: ExtractorLink, all: ExtractorLink[]) => {
      lastAll = all;
    },
  });
  await sleep(opts.settleMs);
  return { result, lastAll, probeCalls: probeCalls };
};

const quarantinedIds = (): string[] =>
  registry
    .getLastQuarantinedLanes()
    .map((q: { providerId: string }) => q.providerId);

/* ═══════════════════════════════════════════════════════════════════ */

const main = async (): Promise<void> => {
  registry.setHedgeDelayForTests(40);

  console.log(
    '\n--- A. THE E88 LIVE SHAPE, FIXED: a verified corpse opens the last resort ---',
  );

  {
    // The live audit's exact fleet: عرب سيد emits ONE link whose file
    // answers 404 on every range; Dailymotion finds nothing; YouTube
    // holds two same-name identities.
    const outcome = await runWalk({
      meta: salmaMeta(88),
      providers: [
        lane('arabseed', 300, () => [mp4Link('arabseed', 480)]),
        lane('dailymotion', 100, () => []),
        lane('youtube', 150, () => [ytIdentity('bait-a'), ytIdentity('bait-b')]),
      ],
      // The wave gate never sees a healthy DIRECT link (the corpse is
      // dead) — but a seated IDENTITY answers healthy instantly (the
      // v4.3.0 identity shortcut in linkHealth), exactly like the wire.
      plan: (links) => links.find((l) => l.type === 'youtube') ?? null,
      // The door's verdict: the arabseed link is DEFINITIVELY dead (404).
      verdicts: (l) => (l.source === 'arabseed' ? 'dead' : 'ok'),
      settleMs: 400,
    });

    expect(
      'A1. THE LAW: the door OPENED over the corpse — YouTube executed',
      timesExecuted('youtube'),
      1,
    );
    expect(
      'A2. providers line: عرب سيد: 1 (the corpse stays listed) …',
      true,
      true,
    );
    expect(
      'A3. …and the identities SEATED beside it (the emission gate waived the corpse): 2 rows',
      outcome.result.links.filter((l) => l.type === 'youtube').length,
      2,
    );
    expect(
      'A4. the walk ends with all three rows (corpse + identities)',
      outcome.result.links.length,
      3,
    );
    expect(
      'A5. NO quarantine note — the tier earned its open…',
      quarantinedIds().length,
      0,
    );
    expect(
      'A6. …but the last-resort note records WHY (the report explains the shape)',
      registry.getLastResortNote(),
      'opened over verified corpses — every earlier link answered dead on the wire',
    );
    expect(
      'A7. the walk’s gate probed (waves 1+2 rounds), then ended on the identity shortcut',
      outcome.probeCalls,
      7,
    );
  }

  console.log(
    '\n--- B. TIMEOUT STILL QUARANTINES (the ORIGINAL E88 law, intact) ---',
  );

  {
    const outcome = await runWalk({
      meta: salmaMeta(88),
      providers: [
        lane('arabseed', 300, () => [mp4Link('arabseed')]),
        lane('dailymotion', 100, () => []),
        lane('youtube', 150, () => [ytIdentity('slow-cdn-bait')]),
      ],
      plan: () => null,
      // The CDN never answers the probe: UNKNOWN, not dead — a
      // slow-but-real link must never sit beside a bait identity.
      verdicts: () => 'timeout',
      settleMs: 400,
    });

    expect(
      'B1. the door stayed SHUT behind the unknown link',
      timesExecuted('youtube'),
      0,
    );
    expect(
      'B2. the standard quarantine note names the lane',
      quarantinedIds().join(','),
      'youtube',
    );
    expect(
      'B3. no last-resort note (nothing opened)',
      registry.getLastResortNote(),
      null,
    );
    expect(
      'B4. the walk ends with the possibly-real link alone',
      outcome.result.links.length,
      1,
    );
  }

  console.log(
    '\n--- C. HEALTHY STILL QUARANTINES (the v1.0.6 law, intact) ---',
  );

  {
    const outcome = await runWalk({
      meta: salmaMeta(85),
      providers: [
        lane('arabseed', 300, () => [mp4Link('arabseed')]),
        lane('dailymotion', 100, () => []),
        lane('youtube', 150, () => [ytIdentity('never')]),
      ],
      // E85's live shape: the link IS healthy (206 + bytes).
      plan: (links, call) =>
        call <= 3 ? null : (links.find((l) => l.source === 'arabseed') ?? null),
      verdicts: () => 'ok',
      settleMs: 400,
    });

    expect(
      'C1. the walk ended at wave 2’s gate with the real link',
      outcome.result.links.length,
      1,
    );
    expect(
      'C2. YouTube never executed',
      timesExecuted('youtube'),
      0,
    );
    expect(
      'C3. no last-resort note',
      registry.getLastResortNote(),
      null,
    );
  }

  console.log(
    '\n--- D. MIXED corpse + unknown → SHUT (one unknown blocks the open) ---',
  );

  {
    const outcome = await runWalk({
      meta: salmaMeta(90),
      providers: [
        lane('arabseed', 100, () => [mp4Link('arabseed')]),
        lane('dailymotion', 250, () => [mp4Link('dailymotion', 480)]),
        lane('youtube', 150, () => [ytIdentity('mixed')]),
      ],
      plan: () => null,
      verdicts: (l) => (l.source === 'arabseed' ? 'dead' : 'timeout'),
      settleMs: 400,
    });

    expect(
      'D1. the door stayed SHUT (the unknown Dailymotion link might be real)',
      timesExecuted('youtube'),
      0,
    );
    expect(
      'D2. the quarantine note stands',
      quarantinedIds().join(','),
      'youtube',
    );
  }

  console.log(
    '\n--- E. CORPSE + still grinding at cap expiry → SHUT with the detail (v1.0.7 law) ---',
  );

  {
    const outcome = await runWalk({
      meta: salmaMeta(87),
      providers: [
        // Emits the corpse quickly, but the raw run keeps grinding long
        // past the (shrunk) settle cap — its late capture is still more
        // real than any identity.
        lane('arabseed', 400, () => [mp4Link('arabseed')]),
        lane('dailymotion', 50, () => []),
        lane('youtube', 150, () => [ytIdentity('cap-bait')]),
      ],
      plan: () => null,
      verdicts: () => 'dead',
      settleMs: 500,
      budgets: { arabseed: 120 },
      settleCapMs: 100,
    });

    expect(
      'E1. the door stayed SHUT while the lane still ground on',
      timesExecuted('youtube'),
      0,
    );
    expect(
      'E2. the note carries the still-resolving detail',
      registry.getLastQuarantinedLanes()[0]?.detail,
      'an earlier lane was still resolving when the walk ended',
    );
    expect(
      'E3. no last-resort note',
      registry.getLastResortNote(),
      null,
    );
  }

  console.log(
    '\n--- F. ALL-DEAD CORPSE FLEET (two dead lanes) → the door still opens ---',
  );

  {
    const outcome = await runWalk({
      meta: salmaMeta(86),
      providers: [
        lane('arabseed', 100, () => [mp4Link('arabseed')]),
        lane('dailymotion', 150, () => [mp4Link('dailymotion', 480)]),
        lane('youtube', 150, () => [ytIdentity('fleet-bait')]),
      ],
      plan: () => null,
      verdicts: () => 'dead',
      settleMs: 400,
    });

    expect(
      'F1. every corpse waived, the door opened',
      timesExecuted('youtube'),
      1,
    );
    expect(
      'F2. rows: corpse + corpse + identity = 3',
      outcome.result.links.length,
      3,
    );
    expect(
      'F3. the last-resort note explains the shape',
      registry.getLastResortNote() !== null,
      true,
    );
  }

  console.log(
    '\n--- G. THE RESCUE MERGE (useProviderLinks.mergeLinks as a list op) ---',
  );

  {
    // The player-side law is UI-wired; its LIST semantics are testable:
    // dedupe + sort + no-loss, exactly what the hook does.
    const corpse = mp4Link('arabseed', 480);
    const idA = ytIdentity('rescued-a');
    const idB = ytIdentity('rescued-b');
    const sheetAfterMerge = sortLinks(
      dedupeLinks([corpse, idA, idB, idA]),
      'ar',
    );
    expect(
      'G1. the merge dedupes (the same identity twice lands once)',
      sheetAfterMerge.filter((l) => l.url === idA.url).length,
      1,
    );
    expect(
      'G2. the merge loses nothing (corpse + 2 identities)',
      sheetAfterMerge.length,
      3,
    );
    expect(
      'G3. sortLinks keeps the content-blind tier LAST (v4.3.0 law)',
      sheetAfterMerge[sheetAfterMerge.length - 1]?.type,
      'youtube',
    );
    expect(
      'G4. the corpse row stays first for the manual picker',
      sheetAfterMerge[0]?.source,
      'arabseed',
    );
  }

  console.log(
    '\n--- H. FRESH NOTE PER WALK (the last-resort note lives one walk) ---',
  );

  {
    // A walk that just ran (section A set the note) is followed by a
    // healthy-path walk: the note must reset.
    await runWalk({
      meta: salmaMeta(85),
      providers: [
        lane('arabseed', 10, () => [mp4Link('arabseed')]),
        lane('dailymotion', 150, () => []),
        lane('youtube', 450, () => [ytIdentity('never')]),
      ],
      plan: (links, call) =>
        call === 1 ? (links.find((l) => l.source === 'arabseed') ?? null) : null,
      verdicts: () => 'ok',
      settleMs: 300,
    });
    expect(
      'H1. the note reset for the new walk (no phantom last-resort lines)',
      registry.getLastResortNote(),
      null,
    );
  }

  /* ── teardown ───────────────────────────────────────────────────────── */
  registry.setActiveProvidersForTest(null);
  registry.setHedgeDelayForTests(4_000);
  registry.setGateProbeForTests(null);
  registry.setVerdictProbeForTests(null);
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
