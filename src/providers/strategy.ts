/**
 * The v3.3.0 FOCUS strategy — ONE place that decides which provider
 * runs, in which WAVE, for which content.
 *
 * THE USER'S DIRECTIVE (2026-12-12, after the "the app is stuffed with
 * providers" report — a foreign title walked up to 13 lanes, played a
 * few seconds, died, then the failover walk cycled servers): stop
 * breadth-first enumeration, bet on the PROVEN-STABLE lanes only, run
 * them to their maximum, and gather clean observations.
 *
 *  ARABIC-ORIGINAL content — exactly THREE lanes, in the user's order,
 *  each in its OWN sequential wave (v3.7.8):
 *    WAVE 1 — عرب سيد / arabseed (native direct files).
 *    WAVE 2 — Dailymotion (official-upload API, native HLS).
 *    WAVE 3 — YouTube (SEARCH + MATCH ONLY → native-stream identity).
 *    Everything else — mycima, the external/embed servers, custom
 *      servers, FlixQuest, vidrock — is SKIPPED for Arabic originals.
 *
 *  FOREIGN content — vidrock → TMDB-keyed embed fleet → open hosts, in
 *  waves 1/2/3 respectively. The Arabic sites and YouTube are skipped.
 *
 *  THE GATE LAW (unchanged for direct files): a wave ends the walk ONLY
 *  with a link that answers actual media bytes (the shared health-probe
 *  verdict cache — registry.ts / linkHealth.ts). A wave whose every link
 *  is a corpse does NOT gate the next wave away; a worse-but-ALIVE
 *  source beats a dead best-tier corpse. The v4.3.0 YouTube identity
 *  has no bytes to range-probe; PlayerCore resolves it to a direct
 *  URL and ExoPlayer's onLoad/onError is the real gate. The link probe
 *  answers "healthy" immediately for the identity.
 *
 *  THE PLAYER-RESCUE EXCEPTION (kept, deliberately): when the focused
 *  fleet exhausts with nothing playable, the screens' direct YouTube
 *  search/match pass (runYoutubeRescue) may still emit native-stream
 *  identities as the absolute last resort — it never joins the normal
 *  walk, so the focused lanes stay clean data, and its links carry the
 *  `youtube` source label so the observation stays separable.
 *
 *  v4.3.0 — ONE PLAYER SURFACE: waves 1–2 stay native direct files.
 *  YouTube (wave 3) emits a video identity that PlayerCore resolves to
 *  a real HTTP(S) HLS/MP4 URL through bounded native lanes. No IFrame
 *  or WebView enters the player hierarchy; play/pause/seek, PiP, quality
 *  and the room clock all stay on ExoPlayer.
 *
 *  WATCH-PARTY LAW (kept): every participating device resolves its OWN
 *  links (RoomScreen runs the same engine for host and guests alike),
 *  so IP-bound Dailymotion manifests are minted per-device. The room also
 *  publishes the host's tiny YouTube videoId, guaranteeing the same
 *  upload on every screen while the CLOCK remains the only synced state.
 *
 *  `null` return = the provider is skipped for this content.
 */

import type { ExtractorLink, Provider, TmdbMeta } from './types';

/**
 * Resolution waves. The same three numbers route BOTH content families:
 *   Arabic:  1 = عرب سيد, 2 = Dailymotion, 3 = YouTube native-stream identity
 *   Foreign: 1 = vidrock, 2 = TMDB-keyed embed fleet, 3 = open hosts
 * There is NO wave 4. YouTube has no provider-wave extraction lane; the
 * identity is resolved to direct media at playback time.
 */
export type StrategyWave = 1 | 2 | 3;

/** `true` when the content itself is an Arabic ORIGINAL. Routing trusts
 * TMDB's `original_language` — never the displayed title, which is Arabic
 * for EVERY title when the app language is Arabic (the v2.6.31 lesson:
 * "ليل"/"كريستال" matched foreign shows through their English TMDB names).
 * Missing enrichment defaults to `false` (foreign lane: vidrock). */
export const isArabicOriginContent = (meta: TmdbMeta): boolean =>
  (meta.originalLanguage ?? '').slice(0, 2).toLowerCase() === 'ar';

/**
 * v1.0.3 — THE MANUAL-ONLY YOUTUBE LAW (the «مسلسل سلمى» report).
 *
 * A wave-3 YouTube identity is metadata-honest but content-BLIND: the
 * bait uploads that dominate Arabic-series searches carry the real
 * show's name, the real episode number, the real cover and a genuine
 * in-range duration — every identity gate passes, and what actually
 * plays is a different video (the report: سلمى E41 answered by an
 * عالمة TV upload while عرب سيد serves the real episode). No metadata
 * filter can tell those apart, so the POLICY must: for Arabic-fleet
 * content the machine NEVER auto-plays a YouTube identity — the links
 * stay in the sheet/drawer as clearly-labelled MANUAL picks, because a
 * conscious human tap is the only gate that can verify content.
 *
 * The routing test mirrors the registry's own law: a MISSING
 * `originalLanguage` routes to the Arabic fleet (the screens build bare
 * metas; enrichment happens inside resolveAllLinks). YouTube never
 * joins foreign walks anyway, so the filter is a no-op there.
 */
export const youtubeManualOnlyContent = (meta: TmdbMeta): boolean =>
  isArabicOriginContent(meta) || !meta.originalLanguage;

/**
 * The auto-play probe / failover walk candidate list: YouTube identities
 * are REMOVED for manual-only content (they remain manual picks in the
 * sheet and the drawer). Unchanged for everything else.
 */
export const autoPlayableLinks = (
  links: ExtractorLink[],
  meta: TmdbMeta,
): ExtractorLink[] =>
  youtubeManualOnlyContent(meta)
    ? links.filter((link) => link.type !== 'youtube')
    : links;

/** Is this provider part of the external-servers (embed/API) lane? */
export const isExternalServerProvider = (provider: Provider): boolean =>
  provider.kind === 'embed-server' ||
  provider.id === 'vidrock' ||
  provider.id.startsWith('fq:');

/**
 * The wave a provider runs in for this content — or `null` to skip it.
 * One table, the whole strategy, nothing hidden in provider files.
 *
 * v4.3.0 — the FOCUS strategy: Arabic = exactly عرب سيد → Dailymotion →
 * YouTube, in three sequential waves; foreign = vidrock → embed fleet →
 * open hosts. Unknown/future providers join NOTHING by default — the
 * fleet stays exactly what the user directed until the strategy table
 * says otherwise.
 */
/**
 * Historical note: v3.5–v4.1 tried to make YouTube's `/player` response
 * into direct googlevideo/HLS links. The 2026-12 field reports for
 * «ورود في تربة مالحة» and «أهل الراية» settled it: search matched
 * 99/32 uploads while `extracted=0`, with `LOGIN_REQUIRED` on every
 * tokenless client. v4.3.0 keeps that extraction chain out of the
 * runtime path; only search, strict gates and the native-stream identity
 * remain in the provider wave.
 *
 */
/**
 * v3.7.8 — THE USER'S ORDER, VERBATIM (2026-12-13):
 * «دائماً الأولوية بالبحث عرب سيد، بعدها ديلي موشن، بعدها يوتيوب».
 *
 * The 3.7.x table ran عرب سيد and Dailymotion as ONE parallel wave, so
 * the walk waited for the SLOWER of the two before its gate could end
 * anything — the field complaint «التبديل بين الموجات الثلاث بطيء جداً».
 * The lanes are now STRICTLY SEQUENTIAL, each in its own wave, in exactly
 * the order the user dictated:
 *
 *   WAVE 1 — عرب سيد ALONE. When it answers a healthy link the walk ends
 *     right there: the two proven-fast official lanes never burn each
 *     other's clock again.
 *   WAVE 2 — Dailymotion ALONE (only when عرب سيد ended with zero healthy
 *     links).
 *   WAVE 3 — YouTube (only when Dailymotion also ended empty — the
 *     last-resort law, unchanged).
 *
 * Foreign content is unchanged: vidrock → embed fleet → open hosts.
 */
export const strategyWaveFor = (
  provider: Provider,
  isArabicContent: boolean,
): StrategyWave | null => {
  if (isArabicContent) {
    switch (provider.id) {
      case 'arabseed':
        return 1;
      case 'dailymotion':
        return 2;
      case 'youtube':
        return 3;
      default:
        return null;
    }
  }

  // v1.0.36 — THE FOREIGN FLAT WAVE (the «نبسط الاستراتيجية» directive):
  // vidrock AND the embed fleet run in ONE parallel wave — no sequential
  // tiers, no hedges, no wave-gate probes between them. Every lane is
  // TMDB-keyed (it cannot seat a different same-titled production), so
  // the only thing the old tiers ever bought was latency: the walk's
  // gate probed vidrock's links for up to ~20s before the embed lane was
  // even allowed to start (the 74s Lucy). Emission is trust now — the
  // resolve-time peek already verified the master, the player's own
  // onError owns the dead-candidate walk, and the open hosts stay the
  // wave-3 last resort for titles nothing else carries.
  if (provider.id.startsWith('open:')) return 3;
  if (provider.kind === 'embed-server' || provider.id.startsWith('embed:')) {
    return 1;
  }
  return provider.id === 'vidrock' ? 1 : null;
};

/**
 * v1.0.6 — THE LAST-RESORT CAPTURE LAW (the سلمى E88 report:
 * `عرب سيد: 1 · Dailymotion: 0 · YouTube: 2`).
 *
 * The user's directive (2026-12-24): the wave order — عرب سيد،
 * Dailymotion، YouTube — is an intentional CAPTURE QUARANTINE, not a
 * preference ranking: «لمنع يوتيوب من التقاط محتوى وهمي يحتوي نفس
 * الاسم، لأن يوتيوب لا يملكه أصلاً». A lower wave must never take
 * the episode while a higher wave already has it.
 *
 * THE HOLE THE REPORT EXPOSED: the walk's wave gate asked "is the
 * earlier lane's link HEALTHY right now?" (a 4.5s ranged-GET probe),
 * not "does the earlier lane HAVE the episode?". A slow-first-byte CDN
 * — normal on Arab ISPs, and exactly what E88 lived: the lane's own
 * trace said `resolve=ok:S1E88 watch=ok links=1` while the probe kept
 * timing out — read wave 1 as empty, the walk descended to wave 3, and
 * YouTube's same-name bait uploads (v1.0.3: real title, real episode
 * number, real cover, different video) captured the episode BESIDE the
 * good عرب سيد link. E85's CDN answered on the wave-2 re-probe, so its
 * walk ended one gate earlier and YouTube stayed shut — pure probe luck
 * decided the quarantine, episode by episode.
 *
 * THE LAW: a provider in this tier opens ONLY when every earlier wave
 * found NOTHING — zero links, not zero *verified-healthy* links. A
 * real-but-slow link is the player's problem (the failover walk and
 * the rescue leg own playback recovery); a fake-but-plausible identity
 * is nobody's — no metadata gate can tell them apart (v1.0.3). The
 * guaranteed-playback law keeps its teeth for the tiers whose content
 * is TRUSTED (wave 2's official Dailymotion uploads still open behind
 * a dead عرب سيد link) — only the content-BLIND identity tier is
 * quarantined this hard, because only it can pass every gate and
 * still be the wrong video.
 *
 * v1.0.7 — THE AIRTIGHT VERSION (the سلمى E85 follow-up report:
 * `results=20 matched=1 identities=1` beside `YouTube: 0`, unexplained).
 * "Found nothing" must mean the earlier lane truly SETTLED with nothing
 * — not "its 60s budget fired while the CF solve kept grinding and the
 * capture landed a minute late". The registry now enforces three locks
 * on this tier: (1) it NEVER hedges — its search runs LIVE at its own
 * door only; (2) the door WAITS (45s cap) for every earlier lane's
 * underlying run to settle before deciding, and a late capture
 * quarantines just like an on-time one; (3) an emission gate drops this
 * tier's links outright if a higher wave ever captured — enforcement,
 * not design. A late capture can no more seat a bait identity beside
 * عرب سيد's link than an on-time one.
 *
 * v1.0.8 — THE CORPSE LENS (the سلمى E88 LIVE audit — the user's
 * «حاكِ التطبيق، لا الكود»: the player tried and failed while the
 * report said `عرب سيد: 1`). The cdn.makeup file behind that "1"
 * answered **404 on every range** — a VERIFIED CORPSE the episode page
 * still lists — and the "zero links" quarantine read the corpse as a
 * capture, so the last resort stayed shut and the player had nothing.
 * The law now separates the two deaths a probe can report: a TIMEOUT
 * is UNKNOWN (might be a slow-but-real link — quarantines, the original
 * E88 law) while a DEFINITIVE 4xx/5xx/HTML verdict is a corpse, and a
 * corpse is NOT a capture — when every earlier link is verified dead
 * and every earlier lane settled, the last resort opens (manual-only,
 * v1.0.3 keeps the human as the content gate), the corpses are WAIVED
 * at the emission gate, and the source report's `last-resort:` line
 * says exactly why YouTube rows sit beside «عرب سيد: 1».
 */
export const capturesOnlyWhenEarlierWavesFoundNothing = (
  provider: Provider,
): boolean => provider.id === 'youtube';

/**
 * v2.8.0 — per-provider wall-clock budget. The fleet default (45s) was
 * tuned for site scrapes; two legs need their own, measured live:
 *
 *  • youtube: v4.3.0 SEARCH-ONLY. No /player call, no PO-token mint,
 *    no cipher solver, no pot server. One Innertube search (7s) + one
 *    HTML fallback (7s) per query, a 16s total search budget and the
 *    same strict title/episode gates. 20s is an honest ceiling for the
 *    whole last-resort wave — down from the 120s extraction mint.
 *  • dailymotion: up to 3 episode queries (50-result windows) + the
 *    channel-catalog sweep + per-candidate manifest mints. 60s.
 */
export const providerTimeoutMs = (provider: Provider): number => {
  switch (provider.id) {
    case 'youtube':
      return 20_000;
    case 'dailymotion':
      return 60_000;
    case 'embed:vidfast':
      // Cold VidFast scrape runs up to 42s + 15s page-load allowance (57s).
      // Keep the registry budget above it so VidFast is never prematurely
      // marked errored right before its master playlist arrives.
      return 60_000;
    case 'arabseed':
      // v3.8.0 — 60s (was 25). The 25s cap was the REASON the CF solve
      // never landed on the challenged device: http.ts fires the solver
      // reactively after a 403, the solve alone needs up to 45s, and the
      // provider budget killed the lane mid-solve — `search=http=403`
      // forever. arabseed's search() now drives its own three-pass
      // strategy (native → WebView-solve-and-replay → wp-json REST) and
      // needs the honest headroom for the 30s solve wait. The «التبديل
      // بطيء» cost of a longer wave-1 is paid for by the hedged next-wave
      // prep in registry.ts (the next lane searches WHILE this one
      // resolves), so the user never waits the budget serially.
      return 60_000;
    default:
      return 45_000;
  }
};

/**
 * Display name for a link's `source` id — the server chips and the
 * labelled source rows read this. Providers may carry their own
 * `sourceName` on links (the embed servers do — names come from the
 * server list); this map covers the static fleet so the UI never shows
 * a raw id like `mycima`.
 */
const STATIC_DISPLAY_NAMES: Record<string, string> = {
  'open:archive': 'Archive.org',
  'open:rutube': 'Rutube',
  'open:okru': 'OK.ru',
  arabseed: 'عرب سيد',
  mycima: 'وي سيما',
  dailymotion: 'Dailymotion',
  youtube: 'YouTube',
  vidrock: 'Vidrock',
};

export const providerDisplayName = (
  sourceId: string,
  sourceName?: string | null,
): string => {
  if (sourceName && sourceName.trim()) return sourceName.trim();
  const staticName = STATIC_DISPLAY_NAMES[sourceId];
  if (staticName) return staticName;
  if (sourceId.startsWith('embed:')) return sourceId.slice('embed:'.length);
  if (sourceId.startsWith('fq:')) return sourceId.slice('fq:'.length);
  if (sourceId.startsWith('custom:')) return sourceId.slice('custom:'.length);
  return sourceId;
};
