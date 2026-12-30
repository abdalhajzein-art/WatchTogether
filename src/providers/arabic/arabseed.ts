/**
 * ArabSeed provider — rewritten for the site's 2026 relaunch as **MySeed**
 * (`m.myseed.tv`, theme `MySeed`; the old `e.arabseed.ink` domain now just
 * redirects there and the `Elshaikh2021` theme markup is gone).
 *
 * Live structure (verified 2026-12; the host now redirects to myseed.sbs —
 * the redirect is followed, so the pinned mainUrl stays rotation-proof):
 *  - Search:   `/find/?word=Q` renders `a.movie__block` cards.
 *  - Series:   season grids are `ul.episodes__list li a` — SLICED INTO
 *    40-EPISODE PAGES chained by `<link rel="next">` (v1.0.4: load()
 *    walks the whole chain; a season of 90 episodes = 3 pages). An
 *    EPISODE page embeds only the static 1–40 window with NO chain of
 *    its own — its grid is completed from the season container's
 *    backlink (see pickSeasonContainer).
 *  - Watching: every post has a `/watch/` subpage with `li[data-link]`
 *    server buttons carrying a `data-qu` (480/720/1080). Links come in
 *    three flavours: the native `/vids.php?t=…` server (one gateway
 *    iframe hop → a cdn.makeup `<source>`), base64-obfuscated redirects
 *    (`m.myseed.pics/vid/?id=<base64 embed URL>`), and plain embed URLs
 *    (vidmoly / voe / playmogo…).
 */

import { parse } from '../html';
import type { ParsedElement } from '../html';
import type {
  Provider,
  ProviderLoadResponse,
  ProviderSearchResult,
} from '../types';
import { httpGet, httpJson } from '../http';
import { loadExtractor } from '../extractors';
import { inferLinkType } from '../types';
import { cleanArabicTitle } from './shared';
import { solveCloudflare } from '../cloudflare';
import { coreOfTitle } from '../tmdbBridge';

/** v3.7.8 — the site answers on BOTH hosts (hrefs in the cards point at
 * the bare domain). `m.` stays primary; the bare domain is the fallback
 * for networks where the mobile host specifically dies (the ليل report:
 * search answered fine from another network but the device got 0). */
const MAIN_URL = 'https://m.myseed.tv';
const FALLBACK_URL = 'https://myseed.tv';

const getInt = (text: string): number | null => {
  const m = /\d+/.exec(text);
  return m ? Number(m[0]) : null;
};

/** Read the runtime base URL (remoteConfig can swap it without a release). */
const base = (): string => arabseedProvider.mainUrl || MAIN_URL;

/**
 * v3.7.8 — THE ARABSEED TRACE (the ليل field report's blind spot).
 *
 * The source report read «عرب سيد: 0» with no other line for the lane —
 * while the very same chain, run from another network, answers 42 cards
 * and 2 playable links for the same episode. A zero with no "why" cannot
 * be acted on. The counters below are all free (state the lane already
 * passes through) and the source report renders them (SourceDiagnostics),
 * so the NEXT report says which of the three phases died on the device:
 * the search page (net/host), the match (results exist, all rejected), or
 * the watch page (`watch=net|empty-grid`) — and `host` names WHICH of
 * the two hosts answered, since the fallback exists precisely because
 * one of them can be dead on a given network.
 *
 * v3.8.0 — `solve` + `lane` fields: the challenged-network strategy
 * below has THREE passes and the report must say WHICH one answered
 * (`lane=html|proxy|rest`), plus the Cloudflare solve's verdict
 * (`solve=ok|failed`) so a device that still reads 0 finally tells us
 * whether its WebView could clear the challenge at all.
 */
export interface ArabseedTrace {
  at: number;
  /** The query whose search last ran. */
  query: string | null;
  /** Which host answered the search (m.myseed.tv / myseed.tv). */
  searchHost: string | null;
  /** `ok:N` · `empty` · `http=N` · `net` — the search page's verdict. */
  search: string | null;
  /** v3.8.0 — the Cloudflare solve: `ok` · `failed` · null (not needed). */
  solve: string | null;
  /** v3.8.0 — which pass answered: `html` · `proxy` · `rest`. */
  lane: string | null;
  /** Candidates the matcher accepted (gated ≥55). */
  matched: number;
  /** v1.0.4 — the load() grid's verdict: `grid:N:pgM` · `movie` · `net`.
   *
   * The سلمى E42 report died with `matched=1 links=0` and NO `watch=`
   * bit — the lane failed BETWEEN the match and loadLinks, and nothing
   * in the report said so. `load=` names that phase now: how many
   * episodes the grid actually carried (after the v1.0.4 pagination
   * walk) and how many pages they came from, or `movie`/`net` when the
   * page wasn't a grid at all / never answered. */
  load: string | null;
  /** v1.0.4 — the episode pick: `ok:S1E42` · `no-url` · null (never
   * reached — every match was rejected before load() ran). */
  resolve: string | null;
  /** The watch page's verdict: `ok` · `net` · `empty-grid`. */
  watch: string | null;
  /** Links the lane actually emitted. */
  links: number;
}

let arabseedTrace: ArabseedTrace = {
  at: 0,
  query: null,
  searchHost: null,
  search: null,
  solve: null,
  lane: null,
  matched: 0,
  load: null,
  resolve: null,
  watch: null,
  links: 0,
};

export const getArabseedTrace = (): ArabseedTrace | null =>
  arabseedTrace.at ? arabseedTrace : null;

/** The registry records the matcher's verdict (findProviderMatches runs
 * in tmdbBridge, which must not import provider modules). */
export const setArabseedMatched = (count: number): void => {
  trace({ matched: count });
};

/** v1.0.4 — the registry records resolveWatchUrl's verdict for the
 * report: `ok:S1E42` when an episode URL was picked, `no-url` when every
 * matched candidate failed the season/episode gates. */
export const setArabseedResolve = (verdict: string): void => {
  trace({ resolve: verdict });
};

/**
 * v1.0.6 — the registry clears the trace at the START of each walk, so
 * a lane that never runs (foreign content, or a walk that ended before
 * the lane's wave) reads "not run" in the source report instead of the
 * PREVIOUS episode's verdicts. The lane repopulates every field as it
 * runs, exactly as before.
 */
export const resetArabseedTrace = (): void => {
  arabseedTrace = {
    at: 0,
    query: null,
    searchHost: null,
    search: null,
    solve: null,
    lane: null,
    matched: 0,
    load: null,
    resolve: null,
    watch: null,
    links: 0,
  };
};

const trace = (patch: Partial<ArabseedTrace>): void => {
  arabseedTrace = { ...arabseedTrace, ...patch, at: Date.now() };
};

/**
 * One search page across the given hosts — the first that answers wins.
 * v3.8.0 — the host list is a parameter: pass 2 (post-solve) must lead
 * with the host the Cloudflare session lives under (myseed.tv), because
 * http.ts routes a request through the WebView proxy by the request's
 * OWN host — an m.myseed.tv request finds no session there and dies
 * natively.
 */
const searchPage = async (
  path: string,
  hosts: string[] = [base(), FALLBACK_URL],
): Promise<{ text: string; host: string } | null> => {
  for (const host of hosts) {
    try {
      const page = await httpGet(`${host}${path}`, {
        referer: host,
        // v3.7.8 — 12s (was 30): the strict wave order means a hanging
        // search page now stalls the WHOLE walk alone; the healthy site
        // answers in 1-3s, and 12s is already 4-10× that.
        timeoutMs: 12_000,
      });
      if (page.ok && page.text) {
        trace({ searchHost: new URL(page.url || `${host}${path}`).host });
        return { text: page.text, host: new URL(page.url || `${host}${path}`).host };
      }
      trace({ search: `http=${page.status}` });
    } catch {
      trace({ search: 'net' });
    }
  }
  return null;
};

/**
 * v3.8.0 — PASS 3, the wp-json REST lane.
 *
 * `/wp-json/wp/v2/search?search=Q` is the same WordPress search the
 * `/find/` page renders, answered as compact JSON (`{title,url}` rows —
 * ~5 KB instead of a ~170 KB HTML page). Two reasons it earns a pass of
 * its own after the HTML passes failed:
 *  - a challenged network that DID clear the WebView solve replays a
 *    170 KB HTML document through the JS bridge byte-by-byte; the JSON
 *    lane costs a fraction of that on the same slow path;
 *  - an edge that hard-blocks the HTML route does not always block the
 *    REST route (per-path rules are common in WAF configs).
 *
 * Rows map 1:1 onto what toSearchResult produces from the HTML cards;
 * parseTitleHints keeps doing the season/episode reading downstream.
 */
interface WpSearchRow {
  title?: string;
  url?: string;
}
const restSearch = async (
  host: string,
  query: string,
): Promise<ProviderSearchResult[] | null> => {
  const data = await httpJson<WpSearchRow[]>(
    `${host}/wp-json/wp/v2/search?search=${encodeURIComponent(query)}&per_page=25`,
    { referer: host, timeoutMs: 9_000 },
  );
  if (!data || !Array.isArray(data)) return null;
  const out: ProviderSearchResult[] = [];
  for (const row of data) {
    const rawTitle = String(row.title ?? '')
      .replace(/&#\d+;/g, ' ')
      .replace(/&amp;/g, '&')
      .trim();
    const url = String(row.url ?? '');
    if (!rawTitle || !/^https?:\/\//.test(url)) continue;
    const cleaned = cleanArabicTitle(rawTitle)
      .replace(/مشاهدة|تحميل|مترجم|مترجمة|مدبلج|مدبلجة/g, '')
      .trim();
    const year = getInt(/\((19|20)\d{2}\)/.exec(rawTitle)?.[0] ?? '');
    out.push({
      title: cleaned || rawTitle,
      matchTitle: cleaned || rawTitle,
      url,
      poster: null,
      year,
      type: /فيلم/i.test(rawTitle) ? 'movie' : 'series',
    });
  }
  return out;
};

/** Base64 (URL-safe tolerant) decode of the `myseed.pics/vid/?id=` redirects. */
const decodeIdParam = (id: string): string | null => {
  try {
    const normalized = id.replace(/-/g, '+').replace(/_/g, '/');
    const padded =
      normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    const decoded = globalThis.atob(padded);
    return /^https?:\/\//i.test(decoded) ? decoded : null;
  } catch {
    return null;
  }
};

const toSearchResult = (a: import('../html').ParsedElement): ProviderSearchResult | null => {
  const href = a.getAttribute('href');
  if (!href) return null;
  if (/\/(category|login|register|tag|page)\//i.test(href)) return null;
  const rawTitle = a.getAttribute('title') ?? '';
  if (!rawTitle.trim()) return null;
  const cleaned = cleanArabicTitle(rawTitle)
    .replace(/مشاهدة|تحميل|مترجم|مترجمة|مدبلج|مدبلجة/g, '')
    .trim();
  const year = getInt(/\((19|20)\d{2}\)/.exec(rawTitle)?.[0] ?? '');
  return {
    title: cleaned || rawTitle,
    matchTitle: cleaned || rawTitle,
    url: href,
    poster:
      a.querySelector('img')?.getAttribute('data-src') ??
      a.querySelector('img')?.getAttribute('src') ??
      null,
    year,
    type: /فيلم/i.test(rawTitle) ? 'movie' : 'series',
  };
};

/** Season from a `-s2-eps8` slug or a `الموسم الرابع` title. */
export const seasonOf = (text: string): number | null => {
  // v2.6.48: MySeed hrefs arrive percent-encoded — the Arabic slug
  // patterns below must see the decoded form.
  let t = text;
  if (t && /%[0-9A-Fa-f]{2}/.test(t)) {
    try {
      const decoded = decodeURIComponent(t);
      if (/[\u0600-\u06FF]/.test(decoded)) t = decoded;
    } catch {
      // malformed encoding — keep the raw form
    }
  }
  const slug = /-s(\d+)-/i.exec(t)?.[1];
  if (slug) return Number(slug);
  const named: Record<string, number> = {
    الاول: 1, الأول: 1, الثاني: 2, الثالث: 3, الرابع: 4,
    الخامس: 5, السادس: 6, السابع: 7, الثامن: 8, التاسع: 9, العاشر: 10,
  };
  for (const [name, n] of Object.entries(named)) {
    if (new RegExp(`(الموسم|الجزء)\\s*${name}`).test(t)) return n;
  }
  const m = /الموسم\s*(\d+)/.exec(t);
  if (m) return Number(m[1]);
  // v2.6.42: MySeed lists long-runners with a BARE season digit and no
  // season word. Two shapes, both measured live:
  //  - EPISODE cards: "باب الحارة 13 الحلقة 30" — digit immediately
  //    before the episode marker.
  //  - SEASON cards: /selary/…-13/ — the trailing digit of the SEASON
  //    slug itself (the container page's grid IS that season's
  //    episodes; the title is just "باب الحارة 13"). Slug-only, so a
  //    show NAME that ends in a number ("31 مركز شرطة") can't be
  //    misread — names never reach this pattern, only /selary/ slugs
  //    do (via the URL the caller passes).
  // 1 never appears (S1 cards omit the digit); years are 4-digit and
  //  can't hit \d{1,2}.
  const bare = /(?:^|\s)(\d{1,2})\s+(?:الموسم\s+)?الحلقة/.exec(t)?.[1];
  if (bare && Number(bare) > 1) return Number(bare);
  const selary = /\/selary\/[^\s]*-(\d{1,2})\/?/i.exec(t)?.[1];
  if (selary && Number(selary) > 1) return Number(selary);
  // v2.6.48: MySeed sequel slugs — "مسلسل-كسر-عضم-2-السراديب-الحلقة-1"
  // (digit, subtitle word, then الحلقة). Without this an S2 card's grid
  // labeled itself season 1 and an S1 request happily served S2 episodes
  // (the كسر عضم field report: wrong-season content, playback stalls).
  const sequelSlug = /-(\d{1,2})-[^\s/-]+-الحلقة/i.exec(t)?.[1];
  if (sequelSlug && Number(sequelSlug) > 1 && Number(sequelSlug) <= 30) {
    return Number(sequelSlug);
  }
  // v2.6.42: "جN" shorthand for الجزء N ("باب الحارة ج11: حارة
  // الصالحية" = S11). Token-scoped so ordinary words can't trip it.
  const jeem = /(?:^|[\s\-])ج\s*(\d{1,2})(?=[\s:\-]|$)/.exec(t)?.[1];
  if (jeem && Number(jeem) > 0) return Number(jeem);
  return null;
};

/**
 * v2.8.0 — the label's episode number. The old implementation fed a
 * RegExp MATCH ARRAY into Number() when the label carried the
 * "الحلقة N" form — Number(['الحلقة 24', '24']) is NaN, the grid's
 * episodes all parsed NaN, and resolveWatchUrl's exact gates then
 * matched NOTHING (an episode whose label carries "الحلقة 24" yielded
 * zero links while digit-only labels worked — the intermittent
 * per-show failure class). Both patterns now yield plain strings.
 * (Exported for the regression suite — same precedent as seasonOf.)
 */
export const episodeNumberOf = (text: string): number | null => {
  const m =
    /الحلقة\s*(\d+)/.exec(text)?.[1] ??
    /-eps(\d+)/i.exec(text)?.[1] ??
    null;
  if (m != null) return Number(m);
  return getInt(text);
};

/* ── v1.0.4 — THE PAGINATED SEASON GRID (the سلمى E42 report) ────────
 *
 * The field report read `search=ok:25 … matched=1 links=0` with NO
 * `watch=` bit: the lane died BETWEEN the match and loadLinks. The live
 * audit of the matched card (the /selary/ season container, score 100)
 * found why: MySeed slices a season's episode grid into pages of 40
 * (`<link rel="next">` chains them; سلمى's 90 episodes = 3 pages), and
 * load() only ever parsed page 1. resolveWatchUrl's exact gate then
 * found neither episode 42 (it lives on page 2) nor any fallback →
 * null → loadLinks never ran → a silent zero, and the walk fell
 * through to the manual-YouTube lane. Every episode past #40 of any
 * show was unresolvable — the newest episodes included: an episode
 * card's own page embeds the same static 1–40 window with no chain of
 * its own.
 *
 * Two completions now run inside load():
 *  1. THE PAGINATION WALK — a selary page's rel=next chain is followed
 *     (capped at MAX_GRID_PAGES, deduped by URL) until a page stops
 *     adding episodes.
 *  2. THE WINDOW RESCUE — an EPISODE page's static window is completed
 *     from its season container backlink (the breadcrumb «مسلسل سلمى
 *     الموسم الاول»), but only when the container's core name IS the
 *     page's own show and its season matches — a related show's
 *     container, or another season's, can never inject episodes
 *     (wrong-content playback is the one sin this engine must not
 *     commit; see pickSeasonContainer's gates).
 */

/** A grid page carries ~40 episodes; 8 pages (320) is beyond any season
 * the sites actually host — the cap only bounds a runaway chain. */
const MAX_GRID_PAGES = 8;

export interface GridAnchor {
  url: string;
  label: string;
}

const gridAnchorsOf = (root: ReturnType<typeof parse>): GridAnchor[] =>
  root
    .querySelectorAll('ul.episodes__list li a[href]')
    .map((a) => ({
      url: a.getAttribute('href') ?? '',
      label: (
        a.querySelector('.epi__num')?.text ??
        a.getAttribute('title') ??
        a.getAttribute('href') ??
        ''
      ).trim(),
    }));

/** The page's `<link rel="next">` — WordPress's canonical grid chain
 * (attribute-order agnostic; `&amp;` decoded). */
export const relNextOf = (html: string): string | null => {
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    if (!/rel=["']next["']/i.test(tag)) continue;
    const href = /href=["']([^"']+)["']/i.exec(tag)?.[1];
    if (href) return href.replace(/&amp;/g, '&');
  }
  return null;
};

/** The page fetcher seam: the provider passes its httpGet, the
 * regression suite passes fixture pages — the walk itself stays pure. */
export type GridFetcher = (
  url: string,
) => Promise<{ ok: boolean; text: string } | null>;

/**
 * Merge a grid's full rel=next chain into one anchor list (deduped by
 * URL). Stops on a dead page, an empty grid, a page that adds nothing
 * new (a looping chain), or the MAX_GRID_PAGES cap.
 */
export const collectGridAnchors = async (
  firstPageText: string,
  firstPageAnchors: GridAnchor[],
  fetchPage: GridFetcher,
): Promise<{ anchors: GridAnchor[]; pages: number }> => {
  const anchors = [...firstPageAnchors];
  const seen = new Set(anchors.map((a) => a.url));
  let pages = 1;
  let next = relNextOf(firstPageText);
  while (next && pages < MAX_GRID_PAGES) {
    const page = await fetchPage(next).catch(() => null);
    if (!page?.ok) break;
    const got = gridAnchorsOf(parse(page.text));
    if (!got.length) break;
    let added = 0;
    for (const a of got) {
      if (!a.url || seen.has(a.url)) continue;
      seen.add(a.url);
      anchors.push(a);
      added += 1;
    }
    pages += 1;
    if (!added) break; // a pure-repeat page: the chain looped or ended
    next = relNextOf(page.text);
  }
  return { anchors, pages };
};

/**
 * v1.0.4 — which /selary/ backlink on an EPISODE page is this episode's
 * own season container: the breadcrumb whose full grid completes the
 * page's static window. Two gates, both mandatory:
 *   NAME — the container's core name (coreOfTitle: episode/season
 *     markers and marketing filler stripped) must be the page's own
 *     show, bidirectionally contained («سلمى» ⊆ «سلمى الثانية
 *     والأربعون»). A related show's container («سلمى الليلة») never
 *     passes — merging its grid would inject ANOTHER show's episodes.
 *   SEASON — a season-MARKED container must carry the page's own
 *     season; a season-less container is trusted only on season-1
 *     pages (the multi-season shows index one selary per season, so a
 *     season-less one cannot prove which season its grid holds).
 */
export const pickSeasonContainer = (
  root: ReturnType<typeof parse>,
  pageTitle: string,
  pageSeason: number,
): string | null => {
  const pageCore = coreOfTitle(pageTitle);
  if (!pageCore || pageCore.length < 3) return null;
  const seen = new Set<string>();
  const marked: string[] = [];
  const unmarked: string[] = [];
  for (const a of root.querySelectorAll('a[href*="/selary/"]')) {
    const href = a.getAttribute('href') ?? '';
    if (!/^https?:\/\//.test(href) || seen.has(href)) continue;
    seen.add(href);
    const text = a.text?.trim() ?? '';
    if (!text) continue;
    const core = coreOfTitle(text);
    if (!core || core.length < 3) continue;
    if (!pageCore.includes(core) && !core.includes(pageCore)) continue;
    const season = seasonOf(text) ?? seasonOf(href);
    if (season != null) {
      if (season === pageSeason) marked.push(href);
    } else {
      unmarked.push(href);
    }
  }
  if (marked.length) return marked[0];
  // A season-less container only vouches for a season-1 page.
  return pageSeason === 1 ? (unmarked[0] ?? null) : null;
};

/**
 * Collect search-result anchors from a myseed page. Two shapes exist:
 *  - the plain `/find/` page renders episode/movie cards as `a.movie__block`;
 *  - the `type=series` filter renders SEASON container cards (`/selary/…`)
 *    as class-LESS anchors — they only exist as `<a href="…/selary/…"
 *    title="…">`. Season containers are what a multi-season request needs
 *    to match (episode cards are pinned to the site's latest episode).
 */
const collectAnchors = (
  root: ReturnType<typeof parse>,
): { kind: 'card' | 'selary'; a: import('../html').ParsedElement }[] => {
  const out: { kind: 'card' | 'selary'; a: import('../html').ParsedElement }[] = [];
  for (const a of root.querySelectorAll('a.movie__block')) {
    out.push({ kind: 'card', a });
  }
  const seen = new Set<string>();
  for (const a of root.querySelectorAll('a[href*="/selary/"]')) {
    const href = a.getAttribute('href') ?? '';
    if (!/^https?:\/\//.test(href)) continue;
    if (href.includes('/page/')) continue; // pagination twins, not content
    if (seen.has(href)) continue;
    seen.add(href);
    out.push({ kind: 'selary', a });
  }
  return out;
};

export const arabseedProvider: Provider = {
  id: 'arabseed',
  name: 'MySeed',
  lang: 'ar',
  mainUrl: MAIN_URL,
  // v2.6.41: THE Arabic primary. The widest verified catalog of the
  // surviving providers (13/29 of the 2026-12 coverage sample — wecima
  // and shahid4u together cover the rest) and the most stable chain:
  // no Cloudflare, direct MP4s off cdn.makeup, and the vidara HLS
  // family. It runs first; the Wecima-family providers complement it.
  priority: 9,

  async search(query) {
    // `/find/?word=` is the canonical search (the WP `?s=` 301-redirects to it).
    // v2.6.25: we now ALSO run the same query through the `type=series`
    // filter, which surfaces the SEASON container cards (`/selary/…الموسم
    // الاول`) instead of only the latest-episode cards. For series the
    // episode cards are a trap: the site pins them to whatever episode was
    // uploaded last, so a multi-season request could only ever match one
    // season's episode page — and resolveWatchUrl's strict season gate then
    // rejected every other season. Season cards + the existing episode
    // cards give the matcher both shapes; parseTitleHints scores the season
    // markers and the right season's card wins.
    //
    // v3.8.0 — THE CHALLENGED-NETWORK STRATEGY (the ليل/ستيلتو field
    // reports: `search=http=403` on BOTH hosts from the device's network
    // while the very same chain, from other networks, answers 42 cards and
    // 2 playable links). The 403 is Cloudflare challenging the NATIVE
    // client (OkHttp TLS / no clearance cookie) — the user is sure the
    // series are on the site because their phone's Chrome opens it fine.
    // The engine already owns the answer: the invisible Cloudflare WebView
    // (cloudflare.ts), a REAL Chromium with the system WebView's identity —
    // exactly what passes on the device. It just never got the chance:
    // the solver only fires reactively inside http.ts, and the 25s provider
    // budget killed the lane long before a 45s solve could clear.
    // The lane now drives its own fate in three passes:
    //   PASS 1 — native HTML, both hosts (the fast path, unchanged);
    //   PASS 2 — when BOTH hosts hard-failed (http=403/net, NOT a real
    //     «empty»), ASK for the WebView solve on the site and wait up to
    //     30s; once cleared, every request for myseed.tv rides the WebView
    //     proxy (http.ts auto-routes on a live session) — Chromium TLS,
    //     real cookies, real UA — and the search (plus every later load/
    //     loadLinks call of this resolution) replays through it;
    //   PASS 3 — the wp-json REST lane (see restSearch): a ~5 KB JSON
    //     answer for networks where even the proxied HTML page stays
    //     blocked, and a fraction of the bridge cost on slow paths.
    // The trace records `solve=` and `lane=` so the next source report
    // says exactly which pass answered — or why none did.
    const q = encodeURIComponent(query);
    // A new resolution starts at its search: reset the per-run fields so
    // counters from a previous episode never bleed into this report.
    trace({
      query,
      search: null,
      searchHost: null,
      matched: 0,
      load: null,
      resolve: null,
      links: 0,
      watch: null,
      solve: null,
      lane: null,
    });

    // PASS 1 — native HTML, both hosts.
    let pages = await Promise.all([
      searchPage(`/find/?word=${q}`),
      searchPage(`/find/?word=${q}&type=series`).catch(() => null),
    ]);
    if (pages.some(Boolean)) trace({ lane: 'html' });

    // PASS 2 — the solve-and-replay. Only when BOTH hosts hard-failed —
    // a definitive `empty` (200 with zero cards) means the site truly
    // doesn't carry the query and no clearance can change that.
    const hardFailure = () => /^(http=|net)/.test(arabseedTrace.search ?? '');
    if (!pages.some(Boolean) && hardFailure()) {
      const solved = await solveCloudflare(
        `${FALLBACK_URL}/find/?word=${q}`,
        30_000,
      ).catch(() => false);
      trace({ solve: solved ? 'ok' : 'failed' });
      if (solved) {
        // myseed.tv FIRST: the proxy session lives under the host the
        // WebView actually loaded (m. 301-redirects there), and http.ts
        // routes by the request's own host.
        pages = await Promise.all([
          searchPage(`/find/?word=${q}`, [FALLBACK_URL, base()]),
          searchPage(`/find/?word=${q}&type=series`, [FALLBACK_URL, base()]).catch(
            () => null,
          ),
        ]);
        if (pages.some(Boolean)) trace({ lane: 'proxy' });
      }
    }

    const out: ProviderSearchResult[] = [];
    for (const page of pages) {
      if (!page) continue;
      const root = parse(page.text);
      for (const { a } of collectAnchors(root)) {
        const hit = toSearchResult(a);
        if (hit) out.push(hit);
      }
    }

    // PASS 3 — the wp-json REST lane, only when every HTML pass stayed
    // dead (connection-level failure). Same `hardFailure` law: a real
    // empty from a live page needs no REST echo.
    if (!out.length && hardFailure()) {
      for (const host of [FALLBACK_URL, base()]) {
        const rows = await restSearch(host, query);
        if (rows && rows.length) {
          out.push(...rows);
          trace({
            lane: 'rest',
            search: `rest:ok:${rows.length}`,
            searchHost: new URL(host).host,
          });
          break;
        }
      }
    }

    trace({
      search: out.length ? `ok:${out.length}` : (arabseedTrace.search ?? 'empty'),
    });
    const seen = new Set<string>();
    return out.filter((r) => {
      const key = r.url.replace(/\/?$/, '');
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  },

  async load(url) {
    let page;
    try {
      page = await httpGet(url, { referer: base(), timeoutMs: 30_000 });
    } catch (error) {
      // resolveWatchUrl turns the throw into "this candidate is dead" —
      // the trace still names WHICH phase died on the wire.
      trace({ load: 'net' });
      throw error;
    }
    const root = parse(page.text);

    const rawTitle = root.querySelector('title')?.text ?? '';
    const title = cleanArabicTitle(
      rawTitle
        .replace(/\s*[-|]\s*(ماي سيد|MySeed).*$/i, '')
        .replace(/مشاهدة|تحميل|مترجم|مترجمة|مدبلج|مدبلجة/g, ''),
    ).trim();
    const poster =
      root.querySelector('.post__image img')?.getAttribute('data-src') ??
      root.querySelector('meta[property="og:image"]')?.getAttribute('content') ??
      null;
    const year = getInt(/\((19|20)\d{2}\)/.exec(rawTitle)?.[0] ?? '');

    // Series: the per-season episode grid.
    const baseAnchors = gridAnchorsOf(root);
    if (!baseAnchors.length) {
      trace({ load: 'movie' });
      return { title, url, type: 'movie', year, poster, episodes: [] };
    }

    const season = seasonOf(url) ?? seasonOf(rawTitle) ?? 1;
    // v1.0.4 — the grid pages ride the same session/cookie lane as any
    // other request (httpGet); 10s each keeps a dead edge from eating
    // the provider's 60s budget.
    const fetchGridPage: GridFetcher = (u) =>
      httpGet(u, { referer: url, timeoutMs: 10_000 })
        .then((p) => ({ ok: p.ok, text: p.text }))
        .catch(() => null);

    // 1) The page's own pagination chain (the selary grids).
    let { anchors, pages } = await collectGridAnchors(
      page.text,
      baseAnchors,
      fetchGridPage,
    );

    // 2) THE WINDOW RESCUE — an episode page's grid is a static 1–40
    //    window with no chain of its own: complete it from the season
    //    container's FULL grid (its own page 1 + chain), merged and
    //    deduped against the window. Skipped for selary URLs (their
    //    chain already ran above) and whenever the backlink fails the
    //    name/season gates (pickSeasonContainer) — an unprovable
    //    container merges nothing, so the window stays as good as it
    //    was, never worse.
    if (!/\/selary\//i.test(url)) {
      const container = pickSeasonContainer(root, title, season);
      if (container && container !== url) {
        try {
          const cPage = await httpGet(container, {
            referer: url,
            timeoutMs: 12_000,
          });
          if (cPage.ok) {
            const cBase = gridAnchorsOf(parse(cPage.text));
            if (cBase.length) {
              const merged = await collectGridAnchors(
                cPage.text,
                [...anchors, ...cBase],
                fetchGridPage,
              );
              anchors = merged.anchors;
              pages += merged.pages;
            }
          }
        } catch {
          // the window stays as good as it was
        }
      }
    }

    const episodes = anchors.map((a) => ({
      url: a.url,
      season,
      episode: episodeNumberOf(a.label) ?? episodeNumberOf(a.url),
      title: cleanArabicTitle(a.label).replace(/الحلقة|مدبلجة|مترجمة/g, '').trim(),
    }));

    trace({ load: `grid:${episodes.length}:pg${pages}` });
    return { title, url, type: 'series', year, poster, episodes };
  },

  async loadLinks(url, onLink) {
    // Every emission from THIS lane counts into the trace — native
    // cdn.makeup files and the extractor family alike.
    const emit = (link: Parameters<typeof onLink>[0]): void => {
      trace({ links: arabseedTrace.links + 1 });
      onLink(link);
    };
    const watchUrl = `${url.replace(/\/+$/, '')}/watch/`;
    let root: ReturnType<typeof parse>;
    try {
      const page = await httpGet(watchUrl, { referer: url, timeoutMs: 15_000 });
      root = parse(page.text);
      trace({ watch: 'ok' });
    } catch {
      trace({ watch: 'net' });
      return;
    }

    // v2.6.41: emit the NATIVE /vids.php server first — its cdn.makeup
    // MP4s are the site's most stable links (verified 200, no token).
    // Order only matters for the app's own debug logs; sortLinks is
    // what the user sees. But resolving native first means its quality
    // lands in the list even when a slow embed extractor times out.
    const serverNodes = root.querySelectorAll('li[data-link]');
    if (!serverNodes.length) trace({ watch: 'empty-grid' });
    const nativeFirst = (a: ParsedElement, b: ParsedElement) => {
      const aNative =
        (a.getAttribute('data-direct-arabseed') === '1' ? 1 : 0) +
        (/^\/vids\.php/.test(a.getAttribute('data-link') ?? '') ? 1 : 0);
      const bNative =
        (b.getAttribute('data-direct-arabseed') === '1' ? 1 : 0) +
        (/^\/vids\.php/.test(b.getAttribute('data-link') ?? '') ? 1 : 0);
      return bNative - aNative;
    };
    await Promise.all(
      [...serverNodes]
        .sort(nativeFirst)
        .map(async (li) => {
        const rawLink = li.getAttribute('data-link');
        if (!rawLink) return;
        const quality = getInt(li.getAttribute('data-qu') ?? '') ?? 0;
        const serverName = li.getAttribute('data-server-name') ?? '';
        const native = li.getAttribute('data-direct-arabseed') === '1';
        const label = quality
          ? `${serverName ? `${serverName} · ` : ''}${quality}p`
          : serverName || 'MySeed';

        // Native MySeed server: /vids.php?t=… wraps a player-gateway
        // iframe whose page carries the real <video><source>. Probed
        // 2026-12: cdn.makeup answers 200 with no token in the URL —
        // the most stable link the site offers, so it runs FIRST.
        if (native || /^\/vids\.php/.test(rawLink)) {
          const absolute = /^https?:\/\//.test(rawLink)
            ? rawLink
            : `${base()}${rawLink}`;
          try {
            const srcPage = await httpGet(absolute, {
              referer: watchUrl,
              timeoutMs: 12_000,
            });
            let src = parse(srcPage.text)
              .querySelector('source')?.getAttribute('src');
            if (!src) {
              // Follow the player-gateway iframe one hop deeper.
              const gateway = parse(srcPage.text)
                .querySelector('iframe')?.getAttribute('src');
              if (gateway && /^https?:\/\//.test(gateway.replace(/&amp;/g, '&'))) {
                const gPage = await httpGet(gateway.replace(/&amp;/g, '&'), {
                  referer: absolute,
                  timeoutMs: 10_000,
                });
                src = parse(gPage.text)
                  .querySelector('source')?.getAttribute('src');
              }
            }
            if (src && /^https?:\/\//.test(src)) {
              emit({
                source: 'arabseed',
                name: `MySeed · ${label}`,
                url: src,
                type: inferLinkType(src),
                quality,
                referer: watchUrl,
                language: 'ar',
                parentUrl: url,
              });
            }
          } catch {
            // Token-bound link expired — the other servers still emit.
          }
          return;
        }

        // Obfuscated redirect: m.myseed.pics/vid/?id=<base64 embed URL>.
        // v2.6.41: decode FIRST and hand the real embed host to the
        // extractor registry (vidara/voe/vidmoly/dood…); unknown hosts
        // (vtbe.to's iframe-loop shells, upload services) are skipped
        // silently instead of burning a fetch on a dead end.
        let embedUrl = rawLink;
        const idParam = /[?&]id=([^&]+)/.exec(rawLink)?.[1];
        if (idParam && /myseed\.pics|\/vid\?/i.test(rawLink)) {
          const decoded = decodeIdParam(decodeURIComponent(idParam));
          if (decoded) embedUrl = decoded;
        }
        if (!/^https?:\/\//.test(embedUrl)) return;
        await loadExtractor(embedUrl, watchUrl, emit);
      }),
    );

    // NOTE (verified live 2026-12): myseed's `/download/` ladder exists
    // but its links are FILE-HOST download pages (frdl.io / up-4ever /
    // d.arabseed.top shells), NOT playable media — unlike Wecima's
    // cddn.space ladder. Emitting them produced dead HTML "links", so
    // we deliberately do NOT scrape the download tab here.
  },
};
