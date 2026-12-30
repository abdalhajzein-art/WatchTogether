/**
 * Offline regression checks — peer stream rescue.
 * Part of the `npm test` suite: pure logic and source-contract
 * assertions, no device or network required.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel: string) => readFileSync(rel, 'utf8');

// ---------------------------------------------------------------------------
// 1-4: the pure helpers, exercised for real (no source-text guessing).
// ---------------------------------------------------------------------------
const {
  isCrossIpSafeStreamUrl,
  sanitizeStreamHintRungs,
  buildStreamHint,
  orderRungsForAdoption,
  PEER_HINT_MAX_RUNGS,
} = require('../src/party/streamHint');

// 1 — cross-IP classification.
assert.equal(
  isCrossIpSafeStreamUrl('https://rr3---sn-abc.googlevideo.com/videoplayback?x=1'),
  false,
  'googlevideo CDN URLs are IP-bound (the v1.0.21 corpse)',
);
assert.equal(
  isCrossIpSafeStreamUrl('https://www.youtube.com/watch?v=x'),
  false,
  'youtube.com hosts are IP-bound',
);
assert.equal(
  isCrossIpSafeStreamUrl('https://inv.nadeko.net/videoplayback?local=true&id=abc'),
  true,
  'Invidious local=true proxied URLs serve from ANY network',
);
assert.equal(
  isCrossIpSafeStreamUrl('https://pipedproxy.kavin.rocks/videoplayback?i=1'),
  true,
  'Piped proxy URLs are cross-IP safe',
);
assert.equal(isCrossIpSafeStreamUrl('ftp://nope'), false, 'non-http is not usable');

// 2 — buildStreamHint prefers the SAFE rung for the legacy fields and
// keeps the full ladder for v1.0.22 adopters.
const publisherLadder = [
  { url: 'https://rr3---sn-x.googlevideo.com/videoplayback?sig=A', type: 'mp4' as const, via: 'newpipe' },
  { url: 'https://inv.nadeko.net/videoplayback?local=true&id=abc', type: 'hls' as const, via: 'invidious', ua: 'W2G-UA' },
  { url: 'https://rr3---sn-y.googlevideo.com/videoplayback?sig=B', type: 'mp4' as const, via: 'innertube' },
];
const hint = buildStreamHint('dQw4w9WgXcQ', publisherLadder, publisherLadder[0].url, 'mp4');
assert.ok(hint, 'a usable ladder must build a hint');
assert.equal(
  hint.url,
  publisherLadder[1].url,
  'legacy url field MUST prefer the cross-IP-safe rung (v1.0.21 adopters)',
);
assert.equal(hint.type, 'hls', 'legacy type follows the safe rung');
assert.equal(hint.rungs?.length, 3, 'the full ladder rides the wire');
assert.equal(hint.rungs?.[0].url, publisherLadder[0].url, 'current rung stays first in the ladder');
assert.equal(hint.rungs?.[1].ua, 'W2G-UA', 'the proxied rung keeps its UA');
assert.equal(buildStreamHint('dQw4w9WgXcQ', [], null, null), null, 'nothing usable -> null');

// 3 — sanitization: caps, dedupe, http only, type normalization.
const longUrl = `https://inv.nadeko.net/videoplayback?${'x='.repeat(2200)}`;
const sanitized = sanitizeStreamHintRungs([
  { url: 'javascript:alert(1)', type: 'mp4' },
  { url: publisherLadder[0].url, type: 'weird' },
  { url: publisherLadder[0].url, type: 'mp4' }, // dupe
  { url: longUrl, type: 'mp4' },
  { url: publisherLadder[1].url, type: 'hls', via: 'invidious', ua: 'U'.repeat(999) },
  { url: 'https://pipedproxy.kavin.rocks/v', type: 'mp4' },
  { url: 'https://pipedapi.adminforge.de/v2', type: 'mp4' },
  'not-an-object',
  null,
]);
assert.equal(sanitized.length, PEER_HINT_MAX_RUNGS, 'rung count is capped');
assert.ok(
  sanitized.every((r) => /^https?:\/\//i.test(r.url) && r.url.length <= 4096),
  'rung URLs are http(s) and length-capped',
);
assert.ok(
  sanitized.every((r) => r.type === 'mp4' || r.type === 'hls'),
  'rung types are normalized to mp4|hls',
);
assert.ok(
  new Set(sanitized.map((r) => r.url)).size === sanitized.length,
  'rung URLs are deduped',
);
assert.ok(sanitized.some((r) => r.ua && r.ua.length <= 300), 'UA is capped');
assert.deepEqual(sanitizeStreamHintRungs('garbage'), [], 'non-array rungs sanitize to empty');

// 4 — adoption order: safe class first, freshest inside each class; the
// legacy v1.0.21 single-URL hint shape still contributes its one rung.
const older = { at: 1_000 };
const newer = { at: 2_000 };
const ordered = orderRungsForAdoption(
  [
    {
      videoId: 'dQw4w9WgXcQ',
      url: 'https://rr3---sn-old.googlevideo.com/videoplayback?sig=old',
      type: 'mp4' as const,
      ...older,
    },
    {
      videoId: 'OTHERVIDEO',
      url: 'https://inv.nadeko.net/videoplayback?local=true&id=zzz',
      type: 'hls' as const,
      ...newer,
    },
    {
      videoId: 'dQw4w9WgXcQ',
      url: 'https://rr3---sn-new.googlevideo.com/videoplayback?sig=new',
      type: 'mp4' as const,
      ...newer,
    },
    {
      videoId: 'dQw4w9WgXcQ',
      url: 'https://invidious.nerdvpn.de/videoplayback?local=true&id=abc',
      type: 'hls' as const,
      rungs: [
        { url: 'https://invidious.nerdvpn.de/videoplayback?local=true&id=abc', type: 'hls' as const, via: 'invidious' },
      ],
      ...older,
    },
    null,
    undefined,
  ],
  'dQw4w9WgXcQ',
);
assert.equal(ordered.length, 3, 'other-videoId hints are skipped');
assert.equal(
  ordered[0].url,
  'https://invidious.nerdvpn.de/videoplayback?local=true&id=abc',
  'SAFE class comes first',
);
assert.equal(ordered[0].via, 'invidious', 'lane tag survives the flatten');
assert.equal(
  ordered[1].url,
  'https://rr3---sn-new.googlevideo.com/videoplayback?sig=new',
  'IP-bound class orders by freshness',
);
assert.deepEqual(orderRungsForAdoption([], 'dQw4w9WgXcQ'), [], 'no hints -> no rungs');

// ---------------------------------------------------------------------------
// 5-7: the PlayerCore/client wiring (source laws, v1021-suite style).
// ---------------------------------------------------------------------------
const core = read('src/components/player/PlayerCore.tsx');
assert.ok(
  core.includes("type: 'streamHintRequest'"),
  'PlayerCore must raise rescue requests when every rung is burned',
);
assert.ok(
  core.includes('hintRequestCountRef.current < 3'),
  'requests are bounded: at most 3 per videoId',
);
assert.ok(
  core.includes('rescueLastRespondedAtRef.current < 15_000'),
  'the responder rate-limits fresh mints to one per 15s',
);
assert.ok(
  core.includes('const respond = () => {') &&
    core.includes('m.hintRequest?.videoId === myVideoId'),
  'a healthy member must answer peers stuck on the video it is playing',
);
assert.ok(
  core.includes('let deepenTimer = setTimeout(') &&
    core.includes('peekYoutubeNativeCache(youtubeVideoId)') &&
    // v1.0.27 — the deepen is DURABLE: a slow deep merge (16-20s on a weak
    // network) must still reach the published hint, or adopters on other
    // networks inherit only this device's IP-bound rungs.
    core.includes('DEEPEN_BUDGET_MS'),
  'the published ladder must deepen from the background lane merge',
);
assert.ok(
  core.includes('buildStreamHint('),
  'the publisher must build the ladder-shaped hint',
);
assert.ok(
  core.includes('orderRungsForAdoption('),
  'adoption must use the safe-first ladder order',
);
assert.ok(
  core.includes('if (r.via === \'invidious\') rememberPeerInvidiousBase(r.url)'),
  'an adopted Invidious rung must seed the sticky base',
);
assert.ok(
  core.includes('publishedHintRungs.length') &&
    core.includes('sendParty({\n      type: \'streamHint\','),
  'the ladder hint publish must keep the guarded wire call',
);
assert.ok(
  /sendParty\(\{ type: 'streamHintRequest', videoId: null \}\)/.test(core),
  'recovery must retract the outstanding rescue request',
);

const protocol = read('src/party/protocol.ts');
assert.ok(
  protocol.includes('export interface PartyStreamRung'),
  'protocol must declare the rung type',
);
assert.ok(
  protocol.includes('rungs?: PartyStreamRung[]'),
  'PartyStreamHint must carry the ladder',
);
assert.ok(
  protocol.includes("type: 'streamHintRequest'") &&
    protocol.includes('hintRequest?: { videoId: string; at?: number } | null'),
  'the request message + member field must be on the wire',
);

const client = read('src/party/FirebasePartyClient.ts');
assert.ok(
  client.includes("case 'streamHintRequest':") &&
    client.includes('members/${me}/hintRequest'),
  'the client must store/clear the rescue request on the member node',
);
assert.ok(
  client.includes('sanitizeStreamHintRungs(hint?.rungs)'),
  'the client must sanitize the untrusted rung ladder',
);
assert.ok(
  client.includes('hintRequest:') &&
    client.includes('hintRequest?: { videoId: string; at?: number } | null'),
  'buildRoom must pass hintRequest through the dedup',
);

const resolver = read('src/providers/arabic/youtubeNative.ts');
assert.ok(
  resolver.includes('export const rememberPeerInvidiousBase') &&
    resolver.includes('export const peekYoutubeNativeCache'),
  'the resolver must export the sticky-seed + cache-peek helpers',
);

// 8 — version sync (the standing same-push rule). The exact pin was
// freed (the established pattern): a FORMAT check keeps this suite green
// on every future release while check-release enforces the exact number.
const versionTxt = read('version.txt').trim();
const pkgVersion = JSON.parse(read('package.json')).version as string;
const changelog = read('CHANGELOG.md');
const newestChangelog = (changelog.match(/^(?:# Changelog\s*)?## (\d+\.\d+\.\d+)/m) ?? [])[1];
assert.ok(/^\d+\.\d+\.\d+$/.test(versionTxt), 'version.txt holds a bare semver');
assert.equal(
  pkgVersion,
  versionTxt,
  `package.json (${pkgVersion}) == version.txt (${versionTxt})`,
);
assert.equal(
  newestChangelog,
  versionTxt,
  `CHANGELOG's newest section (${newestChangelog}) matches both`,
);
assert.ok(
  JSON.parse(read('package.json')).scripts.test.includes(
    'check-peer-rescue.ts',
  ),
  'the v1022 suite must be wired into the npm test chain',
);

console.log('checks: ALL 24 CHECKS PASSED');
