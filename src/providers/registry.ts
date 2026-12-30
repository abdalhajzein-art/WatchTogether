/**
 * The unified provider registry — the replacement for the legacy
 * "Server-First" resolution model.
 *
 * Old model: pick a server → resolve ONE stream → if HLS, hope it has
 * variants; if the server only serves one quality, that's all you get.
 *
 * New model (CloudStream's `loadLinks` philosophy, GPL-3.0): ask EVERY
 * enabled provider in parallel, collect EVERY link each one finds, sort
 * them all by quality, and let the user pick from one flat list — for
 * both playback and download.
 */

import { hydrateCookieJar } from './http';
import { arabicProviders } from './arabic';
import {
  resetArabseedTrace,
  setArabseedMatched,
  setArabseedResolve,
} from './arabic/arabseed';
import { resetYoutubeTrace } from './arabic/youtube';
import { englishProviders } from './english';
import { getFlixQuestProviders } from './english/flixquest';
import { getEmbedServerProviders } from './embedServers';
import {
  getOpenHostProviders,
  resetOpenHostDiagnostics,
} from './arabic/openHosts';
import {
  fetchTmdbTitles,
  findProviderMatches,
  healMistypedMovie,
  mergeScriptAwareTitles,
  resolveWatchUrl,
} from './tmdbBridge';
import { applyOverrides, loadRemoteConfig } from './remoteConfig';
import {
  capturesOnlyWhenEarlierWavesFoundNothing,
  isArabicOriginContent,
  providerTimeoutMs,
  strategyWaveFor,
  type StrategyWave,
} from './strategy';
import { probeFirstHealthy, probeLinkDetailed, type ProbeVerdict } from './linkHealth';
import type {
  ExtractorLink,
  Provider,
  TmdbMeta,
} from './types';
import { isTmdbDirectProvider } from './types';

export type ProviderStatus =
  | 'idle'
  | 'searching'
  | 'resolving'
  | 'done'
  | 'error';

export interface ProviderProgress {
  providerId: string;
  providerName: string;
  lang: 'ar' | 'en';
  status: ProviderStatus;
  linkCount: number;
}

export interface ResolveSession {
  meta: TmdbMeta;
  links: ExtractorLink[];
  progress: Map<string, ProviderProgress>;
  startedAt: number;
}

const allProviders: Provider[] = [...englishProviders, ...arabicProviders];

let activeProviders: Provider[] | null = null;

/**
 * The static list plus every enabled external server (the v2.7.0 embed
 * lane: VidFast first since v1.0.11, then Rive, VidSrc, CineJoy, CineSrc,
 * Videasy, ScreenScape + the user's custom servers — VidLink retired
 * v1.0.11: scrape answered, stream never played) and every enabled
 * FlixQuest provider (the legacy "foreign servers"). They are ordinary
 * providers now — same flat list, same quality sort, same remote config.
 */
export const getActiveProviders = async (): Promise<Provider[]> => {
  if (activeProviders) return activeProviders;
  // v3.6.1 — the fleet is assembled from GROUPS, flattened. The v3.6.0
  // draft destructured a four-promise Promise.all into three names, so
  // `getOpenHostProviders()` was awaited and then thrown away: the open
  // hosts never reached the walk, never appeared in the progress list and
  // never appeared in a source report. A user tested the release and saw
  // exactly the v3.5.0 provider list. Flattening the groups makes that
  // class of mistake impossible — a new group needs no new name.
  const overrides = await loadRemoteConfig();
  const groups = await Promise.all([
    getFlixQuestProviders(),
    getEmbedServerProviders(),
    getOpenHostProviders(),
  ]);
  const { active } = applyOverrides(
    [...allProviders, ...groups.flat()],
    overrides,
    (p) => p.mainUrl,
    (p, url) => ({ ...p, mainUrl: url }),
  );
  activeProviders = active.sort(
    (a, b) => (b.priority ?? 0) - (a.priority ?? 0),
  );
  return activeProviders;
};

/** Test-time escape hatch. */
export const resetActiveProviders = (): void => {
  activeProviders = null;
};

/**
 * Test seam (scripts/test-last-resort-v106.ts): inject a synthetic
 * provider fleet. The wave-quarantine races need fake providers with
 * millisecond-precise latencies — the real fleet answers in seconds and
 * touches the network. Passing `null` restores the normal assembly.
 */
export const setActiveProvidersForTest = (
  providers: Provider[] | null,
): void => {
  activeProviders = providers;
};

/**
 * Test seam: shrink the hedge delay so the wave race is reproducible
 * offline (production keeps the 4s default below).
 */
let hedgeDelayMs = 4_000;
export const setHedgeDelayForTests = (ms: number): void => {
  hedgeDelayMs = Math.max(0, ms);
};

/**
 * Test seam (v1.0.7 suite): shrink the content-blind door's settle cap
 * so the cap-expiry race is reproducible offline (production keeps the
 * 45s default — one full CF-solve wait past a lane's own budget).
 */
let contentBlindSettleCapMs = 45_000;
export const setSettleCapForTests = (ms: number): void => {
  contentBlindSettleCapMs = Math.max(0, ms);
};

/**
 * Test seam (v1.0.7 suite): override per-provider budgets so a fake
 * lane can realistically outlive its OWN budget (the E85 field shape —
 * عرب سيد's capture landing a minute LATE, from the background grind)
 * without the suite waiting a real minute. `null` restores the
 * strategy table.
 */
const budgetOverridesForTests = new Map<string, number>();
export const setProviderBudgetsForTests = (
  overrides: Record<string, number> | null,
): void => {
  budgetOverridesForTests.clear();
  if (!overrides) return;
  for (const [id, ms] of Object.entries(overrides)) {
    budgetOverridesForTests.set(id, ms);
  }
};

/**
 * Test seam: override the walk's GATE probe (the wave-end health
 * verdict). tsx loads these modules as frozen ESM namespaces, so a
 * suite cannot monkey-patch linkHealth from outside — the fake fleet's
 * URLs are also unroutable, and the real XHR probe does not exist in
 * Node at all. `null` (the app's state) keeps the shared wire probe.
 */
let gateProbe: typeof probeFirstHealthy | null = null;
export const setGateProbeForTests = (
  probe: typeof probeFirstHealthy | null,
): void => {
  gateProbe = probe;
};

/**
 * Test seam (v1.0.8 suite): override the content-blind door's per-link
 * VERDICT probe (the corpse-vs-unknown distinction — see the door below).
 * Same frozen-namespace reasoning as the gate seam; `null` (the app's
 * state) keeps the real probeLinkDetailed with its shared verdict cache.
 */
let verdictProbeForTests:
  | ((link: ExtractorLink) => Promise<ProbeVerdict>)
  | null = null;
export const setVerdictProbeForTests = (
  probe: ((link: ExtractorLink) => Promise<ProbeVerdict>) | null,
): void => {
  verdictProbeForTests = probe;
};

/**
 * v1.0.6 — THE LAST-RESORT QUARANTINE NOTE, for the source report: the
 * lanes the walk kept shut because an earlier wave already captured the
 * episode (strategy.ts → capturesOnlyWhenEarlierWavesFoundNothing).
 * Lives for exactly one walk — the next resolveAllLinks starts it fresh
 * — and SourceDiagnostics renders it so the next field report separates
 * «يوتيوب لم يُفتح أصلاً» from «يوتيوب فُتح ولم يجد».
 */
export interface QuarantinedLane {
  providerId: string;
  providerName: string;
  /** v1.0.7 — why, when it was NOT a plain higher-wave capture: the
   * settle cap expired while an earlier lane was still grinding, or
   * the emission gate withheld identities a race tried to seat. */
  detail?: string;
}
let lastQuarantinedLanes: QuarantinedLane[] = [];
export const getLastQuarantinedLanes = (): QuarantinedLane[] =>
  lastQuarantinedLanes;

/**
 * v1.0.8 — THE LAST-RESORT OPENING NOTE, for the source report. When the
 * content-blind door opens over a fleet of VERIFIED CORPSES (the سلمى
 * E88 live audit: the cdn.makeup file answered 404 on every range while
 * the page still listed it — «عرب سيد: 1» counting a corpse), the walk
 * NEEDS the report to say so, or the same counters (`عرب سيد: 1 ·
 * YouTube: 2`) read as the original quarantine breach all over again.
 * Lives for exactly one walk, like the quarantine note.
 */
let lastResortNote: string | null = null;
export const getLastResortNote = (): string | null => lastResortNote;

const makeProgress = (
  provider: Provider,
  status: ProviderStatus,
  linkCount = 0,
): ProviderProgress => ({
  providerId: provider.id,
  providerName: provider.name,
  lang: provider.lang,
  status,
  linkCount,
});

/**
 * Deduplicate links (same URL from two providers) keeping the first
 * (higher priority) occurrence.
 */
export const dedupeLinks = (links: ExtractorLink[]): ExtractorLink[] => {
  const seen = new Set<string>();
  const out: ExtractorLink[] = [];
  for (const link of links) {
    const key = `${link.url}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(link);
  }
  return out;
};

/**
 * v2.6.31: a link whose URL carries a signed short-TTL token
 * (`…mp4?s=…`, `?sig=`, `?token=`, `?exp=` — signed-host MP4s are the
 * observed case) plays fine at probe time and dies MID-STREAM when the
 * token expires: the user saw "plays a few seconds, then the server
 * flips and breaks". Untokenized MP4s (arabseed's cdn.makeup) and HLS
 * manifests stay alive for the whole session.
 *
 * v3.8.1 — HLS manifests carry short-TTL tokens TOO. The ليل live audit
 * (scripts/diag-layl-links-v381): byse emits
 * `…/master.m3u8?t=_-uoY0MfUTiuBhWXRkGq` — probed 200 + segments 206
 * for 24 straight seconds, then the SAME URL answered an HTML 404 error
 * page minutes later. That is «يجلب بشكل صحيح لكن بعد ثواني بيفشل» on
 * the device: the token lapses mid-episode and every later variant /
 * segment request eats the 404. `?t=` on a manifest is the same class
 * of signed short-TTL token as `?s=` on an MP4, so HLS loses its blanket
 * exemption — a manifest carrying a token-ish param is volatile.
 */
const VOLATILE_PARAM_RE = /[?&](s|sig|signature|token|exp|expires)=/i;
const VOLATILE_HLS_RE = /\.m3u8[^#]*[?&](t|token|sig|signature|exp|expires)=/i;

const isVolatileLink = (l: ExtractorLink): boolean =>
  l.type === 'hls'
    ? VOLATILE_HLS_RE.test(l.url)
    : VOLATILE_PARAM_RE.test(l.url);

/**
 * Sort links for display: quality desc, then user-language first, then
 * provider priority. Auto (HLS, quality 0) sinks to the bottom of its
 * quality group since its real ladder appears in-player.
 *
 * v2.6.31: STABILITY FIRST within a reachable quality gap — a stable
 * source beats a volatile one unless the volatile link is meaningfully
 * sharper (>300p higher). Auto-play used to pick a volatile signed 760p
 * over arabseed's rock-solid 480p and die mid-stream minutes later; the
 * failover walk then cycled sources — the reported instability.
 *
 * v3.8.1 — STABLE ALWAYS WINS, the 300p exception is GONE. The ليل
 * audit proved the byse 1080p HLS token lives for MINUTES: the old
 * exception let it win auto-play over the tolerant cdn.makeup 480p, and
 * the user lived the exact death it was written to prevent — «يجلب بشكل
 * صحيح لكن بعد ثواني بيفشل و بيبدأ بيبحث باماكن اخرى و بيفشل». A
 * 480p that plays the whole episode now always outranks a 1080p that
 * dies mid-episode; the volatile link stays in the list for a MANUAL
 * pick from the source sheet.
 *
 * v2.6.42: equal-quality ties break by OBSERVED source stability
 * (sourceStabilityRank below) — arrival order alone let a dead wecima
 * 720p outrank the live arabseed 480p in the probe list.
 */

/**
 * v2.6.42 — observed source stability rank for equal-quality ties.
 * Measured live 2026-12 across the fleet: arabseed's cdn.makeup files
 * and the wecima-family ednlink/download/* files answer 200
 * consistently, while link.cddn.space HASH files 502 on every fresh
 * upload (the الست موناليزa mid-play slide). Lower = more stable;
 * used ONLY when quality and language tie.
 */
const sourceStabilityRank = (source: string): number => {
  if (source === 'arabseed') return 0; // cdn.makeup direct files
  if (source === 'dailymotion') return 1; // api.dailymotion HLS — no wall
  if (source === 'vidara') return 1; // myseed's HLS API
  if (source === 'wecima-ss') return 1; // decoded ednlink/download files
  if (source === 'mycima' || source === 'shahid4u') return 2; // cddn hashes
  return 3; // embed extractors (voe, vidmoly…, youtube) — unranked middle ground
};

export const sortLinks = (
  links: ExtractorLink[],
  userLang: 'ar' | 'en',
): ExtractorLink[] =>
  [...links].sort((a, b) => {
    // v4.3.0 — the YouTube identity is always LAST, independent of
    // quality/volatility ties. Waves 1–2 own the direct-file lanes; this
    // keeps any late YouTube candidate behind every native MP4/HLS link.
    const aYoutube = a.type === 'youtube';
    const bYoutube = b.type === 'youtube';
    if (aYoutube !== bYoutube) return aYoutube ? 1 : -1;
    const aVolatile = isVolatileLink(a);
    const bVolatile = isVolatileLink(b);
    // v3.8.1 — no quality exception (see the doc above): the volatile
    // link sinks below EVERY stable one.
    if (aVolatile !== bVolatile) return aVolatile ? 1 : -1;
    if (b.quality !== a.quality) return b.quality - a.quality;
    const aLang = a.language?.slice(0, 2) ?? '';
    const bLang = b.language?.slice(0, 2) ?? '';
    const aPref = aLang === userLang ? 1 : 0;
    const bPref = bLang === userLang ? 1 : 0;
    if (aPref !== bPref) return bPref - aPref;
    const aRank = sourceStabilityRank(a.source);
    const bRank = sourceStabilityRank(b.source);
    if (aRank !== bRank) return aRank - bRank;
    return 0;
  });

/**
 * v3.9.1 — THE START-LOW LAW: the order playback-STARTING decisions walk.
 *
 * The field directive (أهل الراية/ورود, 2026-12): «يجب البدء بالمنخفضة» —
 * the app auto-played عرب سيد's 1080p file first, and on a challenged
 * network the highest rung means the longest wait before the first frame
 * (and, when it cannot sustain, a mid-episode stall avalanche). The user
 * asked for the LOWEST rung to start; escalation upward stays one tap
 * away (the sheet and the drawer are unchanged, still quality-desc for
 * browsing) and one failure away (the walk escalates through the same
 * ascending order as candidates burn).
 *
 * The sorting contract, top → bottom:
 *   1. stable before volatile — the v3.8.1 law is untouched (a live
 *      worse link always beats a dying sharper one);
 *   2. quality ASCENDING, with one deliberate wrinkle: quality 0 (an
 *      HLS "Auto" master) sorts AFTER every concrete rung — an ABR
 *      master's floor is unknown (it may well open high), while a
 *      concrete 480p is a GUARANTEED low start, which is what this law
 *      is for. v1.0.9 — THE LADDER FLOOR: a PEEKED master
 *      (`ladderMinHeight`, from the resolve-time ladder peek) sorts by
 *      its lowest rung instead of sinking to the bottom — its ABR
 *      starts conservative and climbs, so a 360–2160p master IS a
 *      guaranteed-low start that just happens to carry the whole
 *      ladder with it (the Lucy report: the whole fleet surfaced as
 *      quality-0 "Auto" rows, the probe took the first tie-break winner
 *      — a single-808p master — while a 2160p ladder sat unlabelled);
 *   3./4. language preference and observed stability ranks — the same
 *      tie-breakers as sortLinks, so the two orders differ in exactly
 *      one dimension (quality direction) and nothing else.
 *
 * `sortLinks` (display order) is UNCHANGED: sheets, drawer rows and the
 * server chips keep listing qualities high → low. Only the machine's own
 * starting pick (auto-play probe order, the failure walk, the blind
 * slow-network pick) runs this ladder instead.
 */
export const orderForStart = (
  links: ExtractorLink[],
  userLang: 'ar' | 'en',
): ExtractorLink[] =>
  [...links].sort((a, b) => {
    // v4.3.0 — YouTube identity last, after every native direct-file rung.
    const aYoutube = a.type === 'youtube';
    const bYoutube = b.type === 'youtube';
    if (aYoutube !== bYoutube) return aYoutube ? 1 : -1;
    const aVolatile = isVolatileLink(a);
    const bVolatile = isVolatileLink(b);
    if (aVolatile !== bVolatile) return aVolatile ? 1 : -1;
    // Concrete rungs ascend; the Auto master (quality 0) sinks below
    // every concrete rung — see the law above. v1.0.9 — a PEEKED ladder
    // climbs by its FLOOR (ladderMinHeight): its ABR starts at the
    // bottom rung on a challenged network, so it honors «البدء
    // بالمنخفضة» while carrying every rung above it.
    const aQ = a.ladderMinHeight ?? (a.quality > 0 ? a.quality : Number.POSITIVE_INFINITY);
    const bQ = b.ladderMinHeight ?? (b.quality > 0 ? b.quality : Number.POSITIVE_INFINITY);
    if (aQ !== bQ) return aQ - bQ;
    const aLang = a.language?.slice(0, 2) ?? '';
    const bLang = b.language?.slice(0, 2) ?? '';
    const aPref = aLang === userLang ? 1 : 0;
    const bPref = bLang === userLang ? 1 : 0;
    if (aPref !== bPref) return bPref - aPref;
    const aRank = sourceStabilityRank(a.source);
    const bRank = sourceStabilityRank(b.source);
    if (aRank !== bRank) return aRank - bRank;
    return 0;
  });

/**
 * A provider must never stall the whole cycle: a site that hangs (or a
 * challenge that never clears) gets this hard cap and is marked as an
 * error, so the "X/N searched" progress always completes — the stuck
 * "3/9 forever" bug.
 *
 * v2.8.0: the budget is PER PROVIDER (strategy.ts → providerTimeoutMs):
 * 45s fleet default (v2.6.25's tuning — CF solves run parallel per host,
 * slow embed pages and multi-page season walks land well under it),
 * 60s Dailymotion (episode queries + the channel sweep), 20s YouTube
 * (v4.3.0 SEARCH ONLY — no /player call or BotGuard mint). A single
 * dead site must never hold a whole cycle hostage; the per-link probe
 * and the player watchdog catch the rest.
 */

const withTimeout = async <T,>(
  work: Promise<T>,
  ms: number,
): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('provider-timeout')), ms);
    work.finally(() => clearTimeout(timer)).then(resolve, reject);
  });

export interface ResolveOptions {
  /** Called on every newly discovered link (progressive UI). */
  onLink?: (link: ExtractorLink, all: ExtractorLink[]) => void;
  /** Called on every provider state change. */
  onProgress?: (progress: ProviderProgress[]) => void;
  userLang?: 'ar' | 'en';
  /** Cap per-provider link emission to keep lists sane. */
  maxLinksPerProvider?: number;
}

/**
 * Resolve every playable link for a TMDB item across all providers.
 * Progressive: `onLink`/`onProgress` fire as things land; the returned
 * promise settles when every provider finished (or failed).
 */
export const resolveAllLinks = async (
  metaInput: TmdbMeta,
  opts: ResolveOptions = {},
): Promise<{
  links: ExtractorLink[];
  progress: ProviderProgress[];
  /** v1.0.36 — the walk's ENRICHED ORIGIN (see the return below). */
  originArabic: boolean;
}> => {
  await hydrateCookieJar();
  const providers = await getActiveProviders();
  const maxPer = opts.maxLinksPerProvider ?? 12;

  // Enrich with the Arabic + English + original titles (best-effort) —
  // Arab sites index Arabic titles, English names for western shows and
  // original-language names, whichever applies.
  // v2.6.29: also carries the TMDB season name (resolveWatchUrl's
  // single-season fallback needs it to prove an unnumbered entry IS the
  // wanted season).
  // v2.6.31: also carries the ORIGINAL LANGUAGE (the query builder and
  // scorer gate Latin queries for Arabic/Turkish-origin shows — the
  // reported wrong-foreign-content for ليل/كريستال came from the English
  // TMDB titles matching foreign shows on the sites).
  // v3.8.0 — MISTYPED-ENTRY HEALING first (the فاروق عمر report): a
  // movie TMDB mistyped from a series flips to its TV twin's identity
  // BEFORE the enrichment, so the whole walk (queries, matcher, the
  // DM/YouTube ladders) runs on the name the world actually indexes.
  let meta = metaInput;
  if (meta.mediaType === 'movie') {
    meta = await healMistypedMovie(meta);
  }
  if (
    meta.mediaType &&
    (!meta.arabicTitle ||
      !meta.englishTitle ||
      !meta.originalTitle ||
      !meta.originalLanguage ||
      !meta.seasonName ||
      !meta.altTitles?.length ||
      !meta.castNames?.length)
  ) {
    const titles = await fetchTmdbTitles(meta).catch(() => null);
    if (
      titles &&
      (titles.arabic ||
        titles.english ||
        titles.original ||
        titles.originalLanguage ||
        titles.seasonName ||
        titles.alternatives.length ||
        titles.castNames.length)
    ) {
      // v3.7.7 — SCRIPT-AWARE merge (tmdbBridge.mergeScriptAwareTitles):
      // a Latin `arabicTitle` the caller stuffed with the display title
      // is REPLACED by the real Arabic name, not preserved by `??`. That
      // poisoned field is what made every Arabic lane search Latin
      // («results=77 matched=0» for Roses in salty soil).
      meta = mergeScriptAwareTitles(meta, titles);
    }
  }

  // v3.3.0 — the FOCUS strategy (src/providers/strategy.ts): the
  // content's ORIGIN language routes the walk. Arabic originals run the
  // three proven-stable lanes (arabseed + Dailymotion, YouTube as the
  // last resort); foreign content runs vidrock ALONE.
  //
  // The un-enriched fallback (v3.3.0): when TMDB enrichment failed and
  // originalLanguage is MISSING, route to the ARABIC fleet — its lanes
  // are a coverage superset (arabseed indexes translated foreign titles
  // too), while the foreign lane's single provider would leave an
  // Arabic original with literally nothing. Never-lost, restated for
  // the focused era.
  const isArabic =
    isArabicOriginContent(meta) || !meta.originalLanguage;
  const waveOfProvider = (p: Provider): StrategyWave | null =>
    strategyWaveFor(p, isArabic);
  // Only participating providers surface in the progress list — a skipped
  // lane must not pollute "جارٍ البحث… X/N" with dead counters.
  const participants = providers.filter(
    (p) => waveOfProvider(p) != null,
  );

  const links: ExtractorLink[] = [];

  // v1.0.7 — THE AIRTIGHT LAW'S BOOKKEEPING (per-walk, all local):
  //  • waveById — the strategy's wave number per participating lane.
  //  • capturedProviders — who already seated ≥1 link in the live list
  //    (by PROVIDER id, never by link.source — arabseed emits links
  //    under other source ids like `vidara`).
  //  • ranLive — whose wave officially entered and ran them LIVE.
  //  • rawRuns / rawRunSettled — every lane's UNDERLYING run() promise,
  //    including the ones that outlived their own budget and kept
  //    grinding in the background (the E85 field shape), plus who has
  //    truly settled — the content-blind door waits on these.
  //  • gateDropped — identities the emission gate withheld (defense in
  //    depth; nonzero only if a future refactor re-opens a race).
  //  • waivedCorpseProviders — v1.0.8: higher-wave providers whose links
  //    the door VERIFIED all dead (a corpse is not a capture). Their
  //    “capture” no longer blocks the content-blind tier — not at the
  //    door, not at the emission gate.
  const waveById = new Map<string, StrategyWave>(
    participants.map((p) => [p.id, waveOfProvider(p) as StrategyWave]),
  );
  const capturedProviders = new Set<string>();
  const waivedCorpseProviders = new Set<string>();
  const ranLive = new Set<string>();
  const rawRuns = new Map<string, Promise<unknown>>();
  const rawRunSettled = new Set<string>();
  let gateDropped = 0;

  const progress = new Map<string, ProviderProgress>(
    participants.map((p) => [p.id, makeProgress(p, 'idle')]),
  );
  const emitProgress = () =>
    opts.onProgress?.(
      participants.map((p) => progress.get(p.id) ?? makeProgress(p, 'idle')),
    );
  const pushLink = (provider: Provider, link: ExtractorLink) => {
    // v1.0.7 — THE EMISSION GATE (the airtight backstop): a content-blind
    // tier link can NEVER surface beside a higher wave's capture. The
    // door law below already keeps the tier shut; this converts that
    // design into ENFORCEMENT — no code path (bucket adoption, a late
    // live emit, a future hedge refactor) can seat a YouTube identity
    // next to عرب سيد's link. The user's directive was a quarantine, not
    // a preference: «لمنع يوتيوب من التقاط محتوى وهمي يحتوي نفس الاسم».
    if (capturesOnlyWhenEarlierWavesFoundNothing(provider)) {
      const myWave = waveById.get(provider.id);
      const earlierCaptured =
        myWave != null &&
        [...capturedProviders].some(
          (id) =>
            (waveById.get(id) ?? 9) < myWave &&
            // v1.0.8 — a waived corpse is not a capture: when the door
            // verified the higher tier dead on the wire, this tier
            // earned its open and its identities seat beside the
            // corpses (the E88 live shape, now on purpose).
            !waivedCorpseProviders.has(id),
        );
      if (earlierCaptured) {
        gateDropped += 1;
        return;
      }
    }
    const current = progress.get(provider.id);
    if (current && current.linkCount >= maxPer) return;
    links.push(link);
    capturedProviders.add(provider.id);
    if (current) current.linkCount += 1;
    opts.onLink?.(link, sortLinks(dedupeLinks([...links]), opts.userLang ?? 'ar'));
  };

  // v1.0.6 — FRESH DIAGNOSTICS PER WALK. Each lane repopulates its own
  // trace as it runs; a lane that never runs in THIS walk (skipped by
  // the strategy, or held shut by the last-resort quarantine below)
  // must read "not run" in the source report — not the PREVIOUS
  // episode's stale counters, which would claim the lane searched this
  // episode when it never did (the E85 report's `identities=1` next to
  // `YouTube: 0` was exactly this class of confusion).
  resetArabseedTrace();
  resetYoutubeTrace();
  resetOpenHostDiagnostics();
  lastQuarantinedLanes = [];
  lastResortNote = null;

  emitProgress();

  // ── v3.8.0 — HEDGED WAVES (the «التبديل بين الموجات بطيء جدا» fix) ──
  //
  // The strict priority ORDER is untouched (the user's law: عرب سيد →
  // Dailymotion → YouTube). What changes is EXECUTION overlap: while
  // wave N runs, wave N+1's providers are STARTED in the background
  // («staged») — links land in a private bucket, the UI progress stays
  // idle, nothing surfaces — so when wave N ends empty, the next lane's
  // search has ALREADY been done and its links adopt instantly. The
  // visible switch between waves becomes ~free instead of paying each
  // lane's full search latency serially.
  //
  // The hedge fires HEDGE_DELAY_MS after the wave STARTS — a healthy
  // wave 1 usually ends the walk inside that window, so no wasted
  // background search on the happy path; a slow/struggling wave 1 is
  // exactly the case the prep pays for. A wave that fails fast (before
  // the delay) runs the next lane live exactly as before.
  //
  // v1.0.7 — the hedge never stages the CONTENT-BLIND tier at all: an
  // empty `links` list at arm time can mean "found nothing" OR "still
  // grinding past its own budget" — the E85 field report proved it live
  // (عرب سيد's capture landed a minute LATE, the wave-3 hedge had
  // legally armed on the still-empty list, and YouTube burned its whole
  // 20s search plus a baffling `matched=1 identities=1` counter for an
  // episode a higher lane already owned). The last-resort tier pays its
  // search LIVE at its own door, after every earlier lane truly settled
  // with nothing; a manual-only tier's latency is never worth one wasted
  // search or one unexplained counter. Trusted tiers (Dailymotion, the
  // foreign embed fleet, the open hosts) keep the hedge untouched.
  const stagedRuns = new Map<string, Promise<void>>();
  const stagedBuckets = new Map<string, ExtractorLink[]>();
  const stagedStatus = new Map<string, ProviderStatus>();

  // The wave list comes from the strategy layer (strategyWaveFor),
  // never from per-provider fields — one table, the whole strategy.
  //
  // Wave semantics (v2.8.0): wave 2 runs only when wave 1 finished with
  // zero HEALTHY links (the probe-gated law); a wave that yields a
  // healthy link ends the walk. A provider that exceeds its budget keeps
  // RUNNING in the background — its late links still surface through
  // `onLink` (progressive UI) — the walk's early exit never drops them.
  //
  // v1.0.6 — THE LAST-RESORT CAPTURE LAW (strategy.ts →
  // capturesOnlyWhenEarlierWavesFoundNothing; the سلمى E88 report:
  // `عرب سيد: 1 · Dailymotion: 0 · YouTube: 2`). The health gate above
  // is the GUARANTEED-PLAYBACK law and stays for TRUSTED tiers: a dead
  // عرب سيد link honestly falls through to Dailymotion's official
  // uploads. But the CONTENT-BLIND identity tier (YouTube) is quarantined
  // harder: its wave opens ONLY when every earlier wave found NOTHING —
  // zero links, not zero *verified-healthy* ones. E88's عرب سيد lane
  // said `resolve=ok watch=ok links=1` while the 4.5s probe kept timing
  // out on the slow CDN, so the walk read wave 1 as empty and YouTube's
  // same-name bait identities captured the episode beside the real link
  // (v1.0.3's fake-upload class — no metadata gate can tell them apart).
  // From now on a real-but-slow capture ends the walk; playback
  // recovery stays where it belongs, in the player's failover walk and
  // rescue leg.
  const runOne = async (provider: Provider, staged = false) => {
    // v1.0.7 — LIVE runs are recorded for the walk-end quarantine
    // accounting: a content-blind lane that officially RAN (its wave's
    // door legitimately opened) is never mistaken for a withheld one.
    if (!staged) ranLive.add(provider.id);
    // Staged lanes are INVISIBLE: their links bucket up and their
    // progress lives in stagedStatus, never in the shared progress map —
    // the strict-priority visuals the user asked for stay intact.
    const bucket = staged ? [] as ExtractorLink[] : null;
    const emit = (link: ExtractorLink) => {
      if (bucket) {
        bucket.push(link);
        return;
      }
      pushLink(provider, link);
    };
    const setStatus = (status: ProviderStatus) => {
      if (staged) {
        stagedStatus.set(provider.id, status);
        return;
      }
      const current = progress.get(provider.id);
      if (current) current.status = status;
      emitProgress();
    };
    const run = async () => {
      if (isTmdbDirectProvider(provider)) {
        // English TMDB-keyed sources + the DM/YouTube official lanes:
        // direct resolution.
        setStatus('resolving');
        await provider.resolveTmdb(meta, emit);
        setStatus('done');
        return;
      }

      // Arabic scraping sources: search → match → episode → links.
      // v2.6.24: findProviderMatches returns the TOP entries (not just
      // the best) and the engine retries them in order until one
      // yields links — a wrong-season/wrong-sequel pick used to end the
      // provider silently even though the right entry was sitting in
      // the same search results.
      setStatus('searching');
      const matches = await findProviderMatches(meta, [provider]);
      // v3.7.8 — the arabseed lane's trace (the «عرب سيد: 0» blind spot:
      // the report now says whether search, match or the watch page died).
      if (provider.id === 'arabseed') setArabseedMatched(matches.length);
      if (!matches.length) {
        setStatus('done'); // No results is a normal outcome, not an error.
        return;
      }
      setStatus('resolving');
      let resolvedEpisode: string | null = null;
      for (const match of matches) {
        const watch = await resolveWatchUrl(match, meta);
        if (!watch) continue;
        resolvedEpisode = `ok:S${meta.season ?? 1}E${meta.episode ?? 1}`;
        const countBefore = () =>
          bucket ? bucket.length : (progress.get(provider.id)?.linkCount ?? 0);
        const before = countBefore();
        try {
          await provider.loadLinks(watch.url, emit);
        } catch {
          // try the next matched entry
        }
        if (countBefore() > before) break; // links found — this candidate works
      }
      // v1.0.4 — the arabseed lane's episode-pick verdict for the source
      // report (the سلمى E42 blind spot: `matched=1 links=0` with no
      // `watch=` bit left the phase that died unnamed; `resolve=` says
      // whether the season/episode gates rejected every candidate).
      if (provider.id === 'arabseed') {
        setArabseedResolve(resolvedEpisode ?? 'no-url');
      }
      setStatus('done');
    };
    try {
      // v2.8.0 — the budget is per-provider (strategy.ts): the fleet
      // default 45s, YouTube 20s (v4.3.0 search + match + native
      // stream identities only; the 120s BotGuard mint is dormant),
      // Dailymotion 60s (per-episode queries + the channel sweep),
      // arabseed 60s (the CF solve's headroom, v3.8.0).
      //
      // v1.0.7 — register the RAW run so the content-blind door can
      // wait for the REAL end of a lane that outlived its own budget
      // (the E85 field shape: the 60s cap fires, the CF solve keeps
      // grinding, the capture lands a minute later — still a capture,
      // still the law). The timeout below only ends the WAVE's wait;
      // the run itself keeps going and its late links still surface
      // through pushLink, exactly as before.
      const rawPromise = run();
      rawRuns.set(provider.id, rawPromise);
      rawPromise
        .catch(() => {}) // handled by withTimeout's own chain
        .finally(() => rawRunSettled.add(provider.id));
      await withTimeout(
        rawPromise,
        budgetOverridesForTests.get(provider.id) ?? providerTimeoutMs(provider),
      );
    } catch {
      setStatus('error');
    }
    // v1.0.7 — ALWAYS register the bucket, empty included: a staged
    // lane whose budget fired with zero links can still land links
    // LATER, and the content-blind door must be able to see them (a
    // staged capture is a capture). Registration is by reference, so
    // late pushes into the same array stay visible.
    if (bucket) stagedBuckets.set(provider.id, bucket);
  };

  /** Providers whose staged bucket was already (partially) surfaced —
   * the double-push guard. v1.0.7: adoption is TAIL-AWARE — a staged
   * lane that kept grinding past its budget can push MORE links into
   * its bucket after its wave adopted, and the content-blind door (and
   * only it — the v1.0.5 staged-flush stays repealed) surfaces that
   * late tail before deciding anything. */
  const adoptedProviders = new Set<string>();
  const adoptedCounts = new Map<string, number>();

  /** Surface one provider's staged links + final status — called when
   * the walk officially enters that provider's wave, and by the
   * content-blind door for late bucket additions. */
  const adoptStaged = (provider: Provider) => {
    const bucket = stagedBuckets.get(provider.id) ?? [];
    const surfaced = adoptedCounts.get(provider.id) ?? 0;
    if (surfaced < bucket.length) {
      for (const link of bucket.slice(surfaced)) pushLink(provider, link);
      adoptedCounts.set(provider.id, bucket.length);
    }
    adoptedProviders.add(provider.id);
    const current = progress.get(provider.id);
    if (current) {
      current.status =
        (adoptedCounts.get(provider.id) ?? 0) > 0
          ? 'done' // a lane that delivered links is done, not errored
          : (stagedStatus.get(provider.id) ?? 'done');
    }
    emitProgress();
  };

  // ── v1.0.11 — THE FOREIGN EARLY SURFACE (the «فيدروك بطيء جداً»
  // report: Click 2006 / The Gifted) ─────────────────────────────────────
  //
  // vidrock's ORIGIN needs ~15s on a cold title (measured live 2026-12-30:
  // Lucy 0.4s cached vs Click 15.4s cold — the empty-sheet wait the user
  // lived). The strict wave order kept the sheet empty for that entire
  // grind even when the hedged embed fleet had already scraped playable
  // links — wave 2's bucket only surfaced AFTER wave 1 officially ended.
  //
  // THE LAW: on a FOREIGN walk, when a staged WAVE-2 lane (the
  // TMDB-keyed embed fleet — it cannot seat a same-titled different
  // production, so the Arabic quarantine's reason does not apply)
  // lands its FIRST bucket link while the live list is STILL empty,
  // that bucket surfaces right there — the sheet (and the player's
  // auto-play race, which re-runs on every onLink) get a playable row
  // that much sooner. The strict vidrock priority holds everywhere the
  // lane can observe it: the moment vidrock (or any live lane) emitted
  // ANYTHING, `links.length > 0` keeps every later bucket sealed until
  // its wave officially opens. Wave 3 (open hosts — title-searched,
  // content-blind) never early-surfaces, and the Arabic walk (the
  // user's quarantine world) is untouched.
  // v1.0.36 — REPEALED (the flat wave): the foreign embed fleet now runs
  // LIVE in wave 1 beside vidrock, so foreign staging no longer exists
  // and there is nothing to early-surface. The Arabic walk's staging
  // (Dailymotion's hedge) is untouched below.

  // v3.7.8 — the walk IS the user's order: عرب سيد (1) → Dailymotion (2) →
  // YouTube (3), each lane in its own wave, each ending the walk the
  // moment it answers a healthy link (the gate law below).
  // v3.8.0 — but the NEXT wave's search now PRE-RUNS (staged) while the
  // current wave resolves, so switching waves no longer waits for the
  // next lane's search from scratch.
  // v1.0.6 — and the last-resort tier NEVER opens behind an earlier
  // wave's capture, healthy or not (the quarantine law above).
  // v1.0.7 — and it never HEDGES either: the content-blind door SETTLES
  // every earlier lane before it decides (see below), so the tier runs
  // LIVE or never at all.
  const waves: StrategyWave[] = [1, 2, 3];
  let hedgeTimer: ReturnType<typeof setTimeout> | null = null;
  const clearHedge = (): void => {
    if (hedgeTimer) clearTimeout(hedgeTimer);
    hedgeTimer = null;
  };
  for (const wave of waves) {
    const waveProviders = participants.filter(
      (p) => waveOfProvider(p) === wave,
    );
    if (!waveProviders.length) continue;

    // v1.0.7 → v1.0.8 — THE CONTENT-BLIND DOOR. Settle, then verdict,
    // then decide. The E85 field report (v1.0.6) proved the residual
    // hedge race live: عرب سيد's capture landed a minute LATE — past its
    // own 60s budget, from the background grind — so wave 2 armed while
    // `links` was still empty, the hedge legally burned YouTube's whole
    // 20s search, and the walk ended before this door: no note,
    // unexplained counters. And the سلمى E88 LIVE audit (v1.0.8, the
    // user's «حاكِ التطبيق لا الكود»: the player tries and fails)
    // proved the opposite hole: the cdn.makeup file behind «عرب سيد: 1»
    // answered **404 on every range** — a VERIFIED CORPSE the page still
    // lists — while the door read `links.length > 0` as a capture and
    // quarantined the last resort behind a dead link, leaving the
    // player nothing to try («المشغل يحاول الالتقاط بعدها يفشل»).
    //
    // THE REFINED LAW — a CORPSE is not a CAPTURE:
    //   1. SETTLE (v1.0.7): wait for every earlier lane's raw run (45s
    //      cap); surface any late staged-bucket tail first.
    //   2. VERDICT the earlier links (the shared probe cache — the
    //      wave gate's own rounds already seeded it):
    //        • any HEALTHY → a capture. Quarantine (v1.0.6 law).
    //        • any TIMEOUT/UNKNOWN → might be a slow-but-real link.
    //          Quarantine (the ORIGINAL E88 law — a bait identity must
    //          never sit beside a possibly-real link).
    //        • any lane still grinding past the cap → Quarantine with
    //          the detail note (v1.0.7 law — its late capture is still
    //          more real than any identity).
    //        • ALL definitively dead (4xx/5xx/HTML at headers) and all
    //          settled → THE DOOR OPENS. This is the guaranteed-playback
    //          law («مصدر أسوأ لكنه حي يتفوق على جثة أفضل موجة»)
    //          extended to the content-blind tier through the only lens
    //          that can: DEFINITIVE death, never a timeout. The v1.0.3
    //          manual-only law keeps the human as the content gate.
    //   3. The opening is RECORDED (lastResortNote) so the source report
    //      explains why YouTube rows sit beside «عرب سيد: 1» — the
    //      original report shape, now with its reason attached.
    if (waveProviders.every(capturesOnlyWhenEarlierWavesFoundNothing)) {
      const earlierProviders = participants.filter(
        (p) => (waveOfProvider(p) ?? 9) < wave,
      );
      const stillGrinding = (): Provider[] =>
        earlierProviders.filter(
          (p) => rawRuns.has(p.id) && !rawRunSettled.has(p.id),
        );

      // 1. SETTLE — wait for the real end of any lane still grinding
      // (past-budget runs keep running; their late captures are real).
      const inFlight = stillGrinding();
      if (inFlight.length) {
        await new Promise<void>((resolve) => {
          const cap = setTimeout(resolve, contentBlindSettleCapMs);
          Promise.allSettled(
            inFlight.map((p) => rawRuns.get(p.id) as Promise<unknown>),
          ).then(() => {
            clearTimeout(cap);
            resolve();
          });
        });
        // A staged earlier lane may have landed links into its bucket
        // AFTER its wave adopted — surface that tail before deciding.
        for (const p of earlierProviders) {
          const bucket = stagedBuckets.get(p.id);
          if (
            stagedRuns.has(p.id) &&
            bucket &&
            bucket.length > (adoptedCounts.get(p.id) ?? 0)
          ) {
            adoptStaged(p);
          }
        }
      }
      const grinding = stillGrinding();

      // 2. VERDICT + DECIDE.
      let quarantineDetail: string | null = null;
      if (links.length > 0) {
        // v1.0.8 — A CORPSE IS NOT A CAPTURE: verdict every earlier
        // link (≤16, the wave gate's own budget; the shared cache
        // answers definitive deaths and healthy links instantly, so
        // this only pays the wire for never-cached timeouts).
        const verdicts = await Promise.all(
          links.slice(0, 16).map((l) =>
            (verdictProbeForTests ?? probeLinkDetailed)(l).catch(
              () => ({ ok: false, reason: 'timeout' as const }) as ProbeVerdict,
            ),
          ),
        );
        const anyAlive = verdicts.some((v) => v.ok);
        const anyUnknown = verdicts.some((v) => !v.ok && v.reason === 'timeout');
        if (!anyAlive && !anyUnknown && grinding.length === 0) {
          // Every earlier link verified DEAD on the wire and every
          // earlier lane settled: the episode is NOT captured by the
          // higher tiers — the last resort may serve it (manual-only,
          // v1.0.3). Record WHY, or the report reads like the bug; and
          // WAIVE the corpses so the emission gate seats this tier's
          // identities beside them (a corpse is not a capture).
          lastResortNote =
            'opened over verified corpses — every earlier link answered dead on the wire';
          for (const id of capturedProviders) {
            if ((waveById.get(id) ?? 9) < wave) {
              waivedCorpseProviders.add(id);
            }
          }
        } else {
          quarantineDetail =
            anyAlive || anyUnknown
              ? null // a plain capture/unknown — the standard note
              : 'an earlier lane was still resolving when the walk ended';
        }
      } else if (grinding.length) {
        quarantineDetail =
          'an earlier lane was still resolving when the walk ended';
      }

      if (links.length > 0 || quarantineDetail) {
        if (!lastResortNote) {
          // A pending hedge for this wave can never surface now.
          clearHedge();
          for (const p of waveProviders) {
            lastQuarantinedLanes.push({
              providerId: p.id,
              providerName: p.name,
              ...(quarantineDetail ? { detail: quarantineDetail } : {}),
            });
          }
          continue; // this wave never runs; no wave after it can exist
        }
        // lastResortNote set → the door OPENS below (corpse fleet).
      }
      // Door passed: the tier runs LIVE, right here — the hedge never
      // pre-runs it (see the arming change below).
    }

    // Arm the next wave's background prep. The timer is cleared when the
    // NEXT wave officially starts (its providers go live) — a walk that
    // ends before the delay never burns the prep at all.
    clearHedge();
    const nextWave = (wave + 1) as StrategyWave;
    if (waves.includes(nextWave)) {
      const nextProviders = participants.filter(
        (p) => waveOfProvider(p) === nextWave,
      );
      // v1.0.7 — the content-blind tier NEVER hedges — not behind a
      // capture, not on an empty list either: "empty" at arm time can
      // mean "found nothing" OR "still grinding past its budget" (the
      // E85 field shape — the hedge legally armed and burned YouTube's
      // 20s search for an episode عرب سيد captured a minute late). The
      // last-resort tier pays its search LIVE at its own door, after
      // every earlier lane truly settled with nothing. Trusted tiers
      // (Dailymotion, the foreign embed fleet, the open hosts) keep
      // their hedge untouched.
      const nextWaveQuarantined = nextProviders.some(
        capturesOnlyWhenEarlierWavesFoundNothing,
      );
      if (nextProviders.length && !nextWaveQuarantined) {
        hedgeTimer = setTimeout(() => {
          hedgeTimer = null;
          for (const p of nextProviders) {
            if (stagedRuns.has(p.id)) continue;
            stagedRuns.set(p.id, runOne(p, true));
          }
        }, hedgeDelayMs);
      }
    }

    // ── v1.0.36 — THE FOREIGN FLAT WAVE (the «نبسط الاستراتيجية» ─────
    // directive) ─────────────────────────────────────────────────────────
    //
    // THE REPORT (the 1.0.34/35 field recordings + the live simulation,
    // scripts/sim-foreign-live.ts): Lucy's VERIFIED link lands at +0.5s
    // yet the user waited 74s — the sequential tiers ate the rest. The
    // wave gate probed vidrock's links for up to ~20s (three 4.5s probe
    // rounds + gaps) before the embed lane was even ALLOWED to start,
    // then the embed scrape ran its own ~40s, then the room's auto-pick
    // probed the head again. Every tier paid for the previous tier's
    // uncertainty.
    //
    // THE LAW: for FOREIGN content every TMDB-keyed lane (vidrock + the
    // embed fleet, all wave 1 now) runs from t=0 in parallel. The walk
    // RETURNS the moment a link has landed and 2.5s passed without
    // another (the settle) — playback never waits for the slowest
    // scraper; still-grinding lanes keep filling the sheet in the
    // background through the same progressive `onLink` seam (their
    // runs are already live, so late links surface exactly like
    // budget-exceeded lanes always did). No probe gate, no hedge tiers:
    // EMISSION IS TRUST — the resolve-time peek already read the
    // master, the player's own onError owns the dead-candidate walk
    // (cheap since the v1.0.35 no-remount failover), and the open
    // hosts remain the wave-3 last resort for titles nothing carries.
    // The Arabic walk keeps its full sequential/quarantine world below.
    if (!isArabic) {
      waveProviders.forEach((p) => {
        void runOne(p, false).catch(() => {});
      });
      await new Promise<void>((resolve) => {
        let lastCount = links.length;
        let settledAt: number | null = null;
        const poll = setInterval(() => {
          const allSettled = waveProviders.every((p) =>
            rawRunSettled.has(p.id),
          );
          if (allSettled) {
            clearInterval(poll);
            resolve();
            return;
          }
          if (links.length !== lastCount) {
            lastCount = links.length;
            settledAt = Date.now();
          }
          if (lastCount > 0) {
            if (settledAt === null) settledAt = Date.now();
            if (Date.now() - settledAt >= 2_500) {
              clearInterval(poll);
              resolve();
            }
          }
        }, 250);
      });
      // Emission is trust — the walk ends here; background lanes keep
      // surfacing their late links through onLink.
      if (links.length) break;
      continue;
    }

    await Promise.all(
      waveProviders.map((p) => {
        const staged = stagedRuns.get(p.id);
        if (!staged) return runOne(p, false);
        // The hedge already ran (or is still running) this lane: await
        // its completion, then surface what it found — the walk switches
        // to this wave with the search already done.
        return staged.then(() => adoptStaged(p));
      }),
    );
    // v2.7.4's gate law, now per wave — a wave ends the walk only when
    // it yielded a PLAYABLE link (the same ranged-GET the player's
    // auto-play uses, shared session verdict cache). Dead links STAY in
    // the list: the source sheet still offers them for manual picks, and
    // a site that heals mid-session keeps them as candidates.
    if (links.length) {
      const probeBudget = Math.min(links.length, 16);
      let healthy: ExtractorLink | null = null;
      // v2.8.0 — up to THREE probe rounds before opening the next wave:
      // a slow-first-byte CDN (measured live: cold edge ~1s, congested
      // paths >4.5s on Arab ISPs) must not start the expensive next wave
      // for content the sites serve. Probe TIMEOUTS are never
      // verdict-cached (linkHealth), so later rounds re-verdict them
      // from the wire; definitive corpses answer instantly from the
      // 60s cache and cost nothing but the small delays.
      // v3.7.8 — the gaps tightened (2.2/4.5s → 1.5/3s): the strict
      // priority order made every wave transition user-visible, and the
      // field report called exactly that out («التبديل بين الموجات
      // الثلاث بطيء جداً»).
      // v3.8.0 — 0.8/1.6s: with the next wave pre-searched (hedged), the
      // remaining dead time in a failing switch is these gaps; a
      // congested CDN still gets its second chance before the walk pays
      // for the next lane.
      for (const delayMs of [0, 800, 1_600]) {
        if (delayMs) {
          await new Promise((r) => setTimeout(r, delayMs));
        }
        healthy = await (gateProbe ?? probeFirstHealthy)([...links], probeBudget).catch(
          () => null,
        );
        if (healthy) break;
      }
      if (healthy) {
        break;
      }
      // All dead so far → the next wave runs (a worse-but-alive source
      // beats a dead best-wave corpse — the guaranteed-playback law).
    }
  }
  clearHedge();

  // v1.0.6 — THE STAGED-BUCKET LAW (REPEALS v1.0.5's staged-flush).
  // A staged lane's bucket surfaces ONLY when the walk officially enters
  // its wave (adoptStaged above); a bucket whose wave was never entered
  // is DROPPED, on purpose. v1.0.5 flushed those buckets into the live
  // list («الهوية المكتشفة لا تختفي»), which is exactly backwards for
  // the user's quarantine: the E85 report's `identities=1 / YouTube: 0`
  // shape was the law WORKING — عرب سيد answered, so YouTube's staged
  // finds were correctly withheld — and flushing them guaranteed every
  // hedge-touched episode a pair of same-name bait rows (the E88 shape,
  // then on EVERY episode the hedge reached). The trace vs providers
  // "contradiction" is honest by design: the trace counts what the lane
  // SEARCHED, the providers line counts what the walk let surface, and
  // the quarantine note (getLastQuarantinedLanes) names the withheld
  // lane in the report so the two can never be confused again.
  //
  // v1.0.7 — the one exemption the repeal needed: the CONTENT-BLIND
  // DOOR may surface a staged earlier lane's late tail (adoptStaged
  // above) before deciding — that is not a flush, that is the earlier
  // wave's own capture arriving late, and it QUARANTINES the tier
  // instead of sitting beside its identities. And since the hedge never
  // stages the content-blind tier anymore, a dropped content-blind
  // bucket is no longer reachable at all.

  // v1.0.7 — UNIFORM QUARANTINE ACCOUNTING. A walk that ends BEFORE the
  // content-blind door (the E85 field shape: the walk broke at wave 2's
  // gate while عرب سيد's late capture was still grinding) used to ship
  // `matched=1 identities=1` counters beside `YouTube: 0` with NO note —
  // the report contradicted itself, and the user read the loophole as
  // still open. Now every content-blind lane that never officially ran,
  // while a higher wave captured the episode, gets the note — the E85
  // report reads exactly like the E88 report: `youtube: not run` +
  // `quarantine: … withheld`. (A lane that RAN legitimately — its door
  // opened on a truly empty fleet — is never noted.)
  for (const p of participants) {
    if (!capturesOnlyWhenEarlierWavesFoundNothing(p)) continue;
    if (ranLive.has(p.id) || adoptedProviders.has(p.id)) continue; // it ran
    if (links.length === 0 && gateDropped === 0) continue; // nothing captured
    if (lastQuarantinedLanes.some((q) => q.providerId === p.id)) continue;
    lastQuarantinedLanes.push({
      providerId: p.id,
      providerName: p.name,
      ...(gateDropped > 0
        ? {
            detail: `${gateDropped} same-name ${
              gateDropped === 1 ? 'identity' : 'identities'
            } withheld at the emission gate`,
          }
        : {}),
    });
  }

  // The walk is over — a healthy exit, a quarantined tier, or all waves
  // run — and providers that never ran must not leave the "X/N
  // searched" counter stuck mid-count forever: mark them done. Their
  // late links still surface through `onLink` (a budget-exceeded lane
  // keeps running in the background); if the chosen link dies at
  // playback, the player's rescue leg re-runs the never-run providers
  // explicitly (runYoutubeRescue in PlayerScreen).
  for (const p of participants) {
    const current = progress.get(p.id);
    if (current && current.status === 'idle') {
      current.status = 'done';
    }
  }
  emitProgress();

  // v1.0.9's FOREIGN BACKGROUND HARVEST is REPEALED by the v1.0.36 flat
  // wave: the embed fleet no longer lives in a later wave that needed
  // adopting after the fact — it runs beside vidrock from t=0, and its
  // links surface through the same progressive `onLink` seam while the
  // walk settles. (The harvest's own rationale — TMDB-keyed lanes
  // beside an already-playing foreign episode — is now the DESIGN.)

  return {
    links: sortLinks(dedupeLinks(links), opts.userLang ?? 'ar'),
    progress: participants.map(
      (p) => progress.get(p.id) ?? makeProgress(p, 'idle'),
    ),
    // v1.0.36 — the ENRICHED ORIGIN, threaded out for the screens: the
    // room/player metas are bare (enrichment happens inside the walk),
    // so the auto-pick learns from the walk itself whether this is
    // foreign content (blind-start) or the Arabic fleet (probe-gated).
    originArabic: isArabic,
  };
};

/** A stable display id for a link (used for tried/failed sets in the player). */
export const linkId = (link: ExtractorLink): string =>
  `${link.source}:${link.quality}:${link.url.slice(0, 48)}`;
