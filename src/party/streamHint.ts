/**
 * v1.0.22 — PEER RESCUE 2.0: pure wire-shaping helpers for the room's
 * YouTube stream-hint lane. The v1.0.21 rescue published ONE URL — the
 * publisher's CURRENT rung, usually a googlevideo link signed for the
 * PUBLISHER'S IP — so the adopter on another network watched it 403 and
 * the «Not playing for rama» chip stayed up even after adoption. These
 * helpers fix the shape of the lane:
 *
 *   1. A hint now carries the publisher's whole failover LADDER (rungs),
 *      each tagged with the resolver lane that minted it.
 *   2. Old-client fields (`url`/`type`) prefer the first CROSS-IP-SAFE
 *      rung (a proxied URL — Invidious `local=true`, Piped proxy) so even
 *      v1.0.21 adopters receive a URL that plays from any network.
 *   3. Adoption order is safe-first, then freshest — a dead-end googlevideo
 *      link is only ever the LAST resort.
 *
 * Pure by design: zero imports beyond wire types, so the regression suite
 * can exercise it directly under tsx without touching React/i18n.
 */
import type { PartyStreamHint, PartyStreamRung } from './protocol';

// Re-exported for consumers (PlayerCore, the regression suite) that import
// the wire rung shape from this module.
export type { PartyStreamRung };

/** Rungs published per hint — four URLs is a full failover walk's worth. */
export const PEER_HINT_MAX_RUNGS = 4;
/**
 * Per-rung URL cap. Signed googlevideo URLs run long; 4 KiB leaves a
 * whole member node comfortably inside a single Firebase patch.
 */
export const PEER_HINT_URL_MAX = 4096;

/**
 * CDN hosts that sign URLs against the RESOLVER'S IP. A rung on any other
 * host is an instance-proxied URL (Invidious `local=true`, a Piped proxy)
 * that serves from ANY network — those are the cross-IP-safe rungs the
 * adoption order must prefer.
 */
const IP_BOUND_HOST_RE =
  /(?:^|\.)(?:googlevideo\.com|youtube\.com|youtubei\.com|googleusercontent\.com|ytimg\.com)$/i;

/** True when `url` can be played from a network OTHER than the resolver's. */
export const isCrossIpSafeStreamUrl = (url: string): boolean => {
  const match = /^https?:\/\/([^/?#]+)/i.exec(url.trim());
  if (!match) return false;
  const host = match[1].toLowerCase();
  // Strip userinfo and port before the CDN test.
  const bare = (host.split('@').pop() ?? host).replace(/:\d+$/, '');
  return !IP_BOUND_HOST_RE.test(bare);
};

/** Private/loopback/link-local host detector — a peer-supplied rung that
 *  points here would turn every stuck member's ExoPlayer into a probe of
 *  the responder's OWN device/LAN (request forgery from a room member),
 *  so no adopted rung may ever target it. */
const PRIVATE_HOST_RE =
  /^(?:localhost|localhost\.[a-z0-9.-]+|127\.[0-9.]+|0\.0\.0\.0|10\.[0-9.]+|192\.168\.[0-9.]+|169\.254\.[0-9.]+|172\.(?:1[6-9]|2[0-9]|3[01])\.[0-9.]+|\[?::1\]?|\[?fe80:[0-9a-f:]*\]?)$/i;

/** True when the URL's host is a PUBLIC internet host fit for adoption. */
export const isAdoptableStreamUrl = (url: string): boolean => {
  const match = /^https?:\/\/([^/?#]+)/i.exec(String(url).trim());
  if (!match) return false;
  const host = match[1].toLowerCase();
  const bare = (host.split('@').pop() ?? host).replace(/:\d+$/, '');
  if (!bare || !bare.includes('.')) return false;
  return !PRIVATE_HOST_RE.test(bare);
};

/**
 * Normalizes a raw rungs array (untrusted wire shape) into clean
 * `PartyStreamRung`s: http(s) only, URL/UA caps, mp4|hls, deduped by URL,
 * capped at `max` entries. Order is preserved (publisher priority).
 */
export const sanitizeStreamHintRungs = (
  rungs: unknown,
  max = PEER_HINT_MAX_RUNGS,
): PartyStreamRung[] => {
  if (!Array.isArray(rungs)) return [];
  const seen = new Set<string>();
  const out: PartyStreamRung[] = [];
  for (const raw of rungs) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    if (typeof r.url !== 'string' || !/^https?:\/\//i.test(r.url)) continue;
    // Never adopt a rung aimed at a private/loopback host — a malicious
    // member could otherwise aim every stuck peer's player at their own
    // device or LAN (request forgery), with a chosen User-Agent to boot.
    if (!isAdoptableStreamUrl(r.url)) continue;
    const url = r.url.slice(0, PEER_HINT_URL_MAX);
    if (seen.has(url)) continue;
    seen.add(url);
    out.push({
      url,
      type: r.type === 'mp4' ? 'mp4' : 'hls',
      ...(typeof r.via === 'string' && r.via
        ? { via: r.via.slice(0, 24) }
        : {}),
      ...(typeof r.ua === 'string' && r.ua
        ? { ua: r.ua.slice(0, 300) }
        : {}),
    });
    if (out.length >= max) break;
  }
  return out;
};

/**
 * Builds the wire hint from the publisher's ladder. `currentUrl`/`currentType`
 * is the rung the publisher's ExoPlayer is REALLY reading; it is forced to
 * the FRONT of the rungs (publisher priority) when not already there. The
 * legacy `url`/`type` fields — what v1.0.21 adopters read — prefer the
 * first cross-IP-safe rung so an old client still receives a URL that
 * plays from its own network. Returns null when there is nothing usable.
 */
export const buildStreamHint = (
  videoId: string,
  rungs: PartyStreamRung[],
  currentUrl: string | null,
  currentType: 'hls' | 'mp4' | null,
): PartyStreamHint | null => {
  const clean = sanitizeStreamHintRungs(rungs);
  if (
    currentUrl &&
    /^https?:\/\//i.test(currentUrl) &&
    isAdoptableStreamUrl(currentUrl) &&
    !clean.some((r) => r.url === currentUrl.slice(0, PEER_HINT_URL_MAX))
  ) {
    clean.unshift({
      url: currentUrl.slice(0, PEER_HINT_URL_MAX),
      type: currentType === 'mp4' ? 'mp4' : 'hls',
    });
  }
  if (!clean.length) return null;
  const preferred =
    clean.find((r) => isCrossIpSafeStreamUrl(r.url)) ?? clean[0];
  return {
    videoId,
    url: preferred.url,
    type: preferred.type,
    rungs: clean,
  };
};

/**
 * Flattens every member hint for `videoId` into ONE adoption-ordered
 * ladder: cross-IP-safe rungs first (freshest within the class), then the
 * IP-bound rungs (freshest first) — a googlevideo corpse is only ever the
 * last thing tried. Falls back to the legacy single `url`/`type` pair for
 * hints published by v1.0.21 peers. Deduped by URL across members.
 */
export const orderRungsForAdoption = (
  hints: (PartyStreamHint | null | undefined)[],
  videoId: string,
): (PartyStreamRung & { at?: number })[] => {
  const seen = new Set<string>();
  const out: (PartyStreamRung & { at?: number })[] = [];
  for (const hint of hints) {
    if (!hint || hint.videoId !== videoId) continue;
    const rungs: { url: string; type: 'hls' | 'mp4' }[] = hint.rungs?.length
      ? hint.rungs
      : [{ url: hint.url, type: hint.type }];
    for (const r of rungs) {
      if (!r || typeof r.url !== 'string' || !/^https?:\/\//i.test(r.url)) {
        continue;
      }
      // Reader-side defense: the wire data may come from a raw node write
      // that never passed the sender-side sanitizer.
      if (!isAdoptableStreamUrl(r.url)) continue;
      if (seen.has(r.url)) continue;
      seen.add(r.url);
      out.push({
        url: r.url,
        type: r.type === 'mp4' ? 'mp4' : 'hls',
        ...(typeof (r as PartyStreamRung).via === 'string' &&
        (r as PartyStreamRung).via
          ? { via: (r as PartyStreamRung).via }
          : {}),
        ...(typeof (r as PartyStreamRung).ua === 'string' &&
        (r as PartyStreamRung).ua
          ? { ua: (r as PartyStreamRung).ua }
          : {}),
        at: hint.at,
      });
    }
  }
  const classOf = (r: { url: string }) => (isCrossIpSafeStreamUrl(r.url) ? 0 : 1);
  return out.sort(
    (a, b) => classOf(a) - classOf(b) || (b.at ?? 0) - (a.at ?? 0),
  );
};
