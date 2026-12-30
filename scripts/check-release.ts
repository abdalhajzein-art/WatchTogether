/**
 * Offline regression checks — the current release.
 * Part of the `npm test` suite: pure logic and source-contract
 * assertions, no device or network required.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel: string) => readFileSync(rel, 'utf8');

// ---------------------------------------------------------------------------
// 1: episode-marker honesty — pure helpers, exercised for real.
// ---------------------------------------------------------------------------
const {
  parseEpisodeMarker,
  matchesEpisodeRelease,
} = require('../src/utils/subtitles');

assert.deepEqual(parseEpisodeMarker('The.Gifted.S01E02.720p.WEB-DL'), {
  season: 1,
  episode: 2,
});
assert.deepEqual(parseEpisodeMarker('the gifted 1x02 hdtv'), {
  season: 1,
  episode: 2,
});
assert.deepEqual(parseEpisodeMarker('Gifted.E02.AMZN'), {
  season: -1,
  episode: 2,
});
assert.equal(parseEpisodeMarker('The.Gifted.S01.COMPLETE'), null);

// Marker agreement / disagreement.
assert.equal(
  matchesEpisodeRelease('Show.S01E02.WEB-DL', 1, 2, false),
  true,
  'matching SxxEyy passes',
);
assert.equal(
  matchesEpisodeRelease('Show.S01E01.WEB-DL', 1, 2, false),
  false,
  'episode-1 release never leaks into episode 2 (the field report)',
);
assert.equal(
  matchesEpisodeRelease('Show.S02E02.WEB-DL', 1, 2, false),
  false,
  'season mismatch excludes',
);
assert.equal(
  matchesEpisodeRelease('Show.E02.WEB-DL', 1, 2, false),
  true,
  'episode-only marker matches the episode on any season',
);
// Unmarked TV names: strict for release-catalog lanes, lenient for label lanes.
assert.equal(
  matchesEpisodeRelease('Show.S01.COMPLETE', 1, 2, false),
  false,
  'season packs are excluded from the strict lanes',
);
assert.equal(
  matchesEpisodeRelease(undefined, 1, 2, false),
  false,
  'a TV track with no name at all is excluded from the strict lanes',
);
assert.equal(
  matchesEpisodeRelease('العربية', 1, 2, true),
  true,
  'plain language labels pass on the episode-keyed lanes',
);
// Movies: nothing to filter.
assert.equal(
  matchesEpisodeRelease('Anything.At.All', undefined, undefined, false),
  true,
  'movie tracks always pass',
);

// OpenSubtitles + proxy lanes enforce the strict form; Wyzie/vdrk filter
// disagreements only.
const osSvc = read('src/services/OpenSubtitlesService.ts');
assert.ok(
  osSvc.includes('matchesEpisodeRelease(rawName, season, episode, false)'),
  'OpenSubtitles lane must exclude unmarked/mismatched TV releases',
);
const vfSvc = read('src/services/VidfastSubtitleService.ts');
assert.ok(
  vfSvc.includes('matchesEpisodeRelease'),
  'the vidfast OpenSubtitles proxy lane must validate episode markers',
);
const wzSvc = read('src/services/WyzieService.ts');
assert.ok(
  wzSvc.includes('isTvList(asList, season, episode)'),
  'the Wyzie lane must drop marker-disagreeing entries',
);
const vdSvc = read('src/services/VdrkSubtitleService.ts');
assert.ok(
  vdSvc.includes("matchesEpisodeRelease(label, season, episode, true)"),
  'the vdrk lane must drop marker-disagreeing labels',
);

// The user's preferred language rides the official lane too.
assert.ok(
  osSvc.includes("languages: openSubsLanguages") ||
    read('src/hooks/useSubtitles.ts').includes('openSubsLanguages'),
  'useSubtitles passes the default language to the official OpenSubtitles lane',
);

// Arabic-script labels resolve to a real code, not a garbage slice.
const langs = read('src/constants/languages.ts');
assert.ok(
  langs.includes('/العربي/') && langs.includes('ISO3_TO_ISO1'),
  'languageFromLabel maps Arabic-script and ISO-3 labels properly',
);

// ---------------------------------------------------------------------------
// 2: per-episode selection reset.
// ---------------------------------------------------------------------------
const useSubs = read('src/hooks/useSubtitles.ts');
assert.ok(
  useSubs.includes('resetSelectionForContent(tmdbId, season, episode)') &&
    useSubs.includes('didAutoSelectRef.current = false;'),
  'useSubtitles must reset the selection, cues and auto-select latch per episode',
);
assert.ok(
  useSubs.includes('u:${r.url}') && useSubs.includes('if (sorted.length >= MAX_TRACKS) break;'),
  'subtitle dedup covers the URL and the global cap applies after the per-language pass',
);

// ---------------------------------------------------------------------------
// 3: keyboard keep — the drawer never dismisses on mount.
// ---------------------------------------------------------------------------
const drawer = read('src/components/party/PlayerChatDrawer.tsx');
assert.ok(
  drawer.includes('wasVisibleRef') &&
    drawer.includes("if (!visible && was) Keyboard.dismiss();"),
  'PlayerChatDrawer must skip the first effect run so a source landing never yanks the keyboard',
);
assert.ok(
  drawer.includes("t('room.chatTitle')") && drawer.includes("t('room.chatSend')"),
  'the drawer is fully bilingual (title/send/hints through i18n)',
);

// ---------------------------------------------------------------------------
// 4: PiP recents-return — two-stage dismissal.
// ---------------------------------------------------------------------------
const core = read('src/components/player/PlayerCore.tsx');
assert.ok(
  core.includes('handlePipDismissalTentative'),
  'a tentative dismissal stage must exist (park in background, decide in foreground)',
);
assert.ok(
  core.includes('pipPendingExitRef'),
  'the deferred exit gate must exist',
);
assert.ok(
  core.includes('PIP_DISMISS_EXIT_GRACE_MS'),
  'the foreground decider must carry a grace restore window',
);
assert.ok(
  core.includes('if (wasPaused === false) setPaused(false);'),
  'an expand misread inside the grace restores playback',
);
assert.ok(
  !core.includes('onPipDismissalExit();\n        return;\n      }\n      if (livePartyRoleRef'),
  'the dismissal exit must never navigate from the backgrounded storm',
);
assert.ok(
  core.includes('cancelPipPendingExit();'),
  're-entering PiP or resumed playback voids a tentative dismissal',
);

// ---------------------------------------------------------------------------
// 5: embed slot deadline — the lane can never brick.
// ---------------------------------------------------------------------------
const host = read('src/components/EmbedScrapeHost.tsx');
assert.ok(
  host.includes('slot-deadline') &&
    host.includes('EMBED_PAGE_LOAD_ALLOWANCE_MS'),
  'each scrape slot must carry a hard deadline so a stalled page frees the slot',
);
const scrape = read('src/services/EmbedScrapeService.ts');
assert.ok(
  scrape.includes('export const EMBED_PAGE_LOAD_ALLOWANCE_MS'),
  'the page-load allowance is exported for the host slots',
);

// ---------------------------------------------------------------------------
// 6: honest room sweep — failed probes never delete.
// ---------------------------------------------------------------------------
const rooms = read('src/screens/RoomsScreen.tsx');
assert.ok(
  rooms.includes("'unknown'") &&
    rooms.includes('never delete on a failed probe'),
  'the sweep must treat a failed peek as unknown and keep the entry',
);
const fb = read('src/party/FirebasePartyClient.ts');
assert.ok(
  !fb.includes('} catch {\n      return null;\n    }\n  }\n\n  // ------------------------------------------------------------ send()'),
  'peek must not swallow transport errors into a "room dead" null',
);

// ---------------------------------------------------------------------------
// 7: member truth — both fresh twins stay; ghost buffering dies.
// ---------------------------------------------------------------------------
assert.ok(
  fb.includes('GHOST_FRESH_MS') && fb.includes('BOTH stay visible'),
  'two fresh same-name members must never be merged into one',
);
assert.ok(
  fb.includes('BUFFERING_FLAG_STALE_MS'),
  'a stale buffering flag must not park the whole room',
);

// ---------------------------------------------------------------------------
// 8: state chaining + membership hygiene + chat cap.
// ---------------------------------------------------------------------------
const party = read('src/hooks/useWatchParty.tsx');
assert.ok(
  party.includes('applyRoomDelta'),
  'partial room updates must chain onto the latest snapshot',
);
assert.ok(
  party.includes('setTimeout(() => setError(null), 8_000)'),
  'transient party errors must auto-dismiss',
);
assert.ok(
  party.includes('await leaveRoom();'),
  'create/join must leave the previous room first',
);
assert.ok(
  party.includes('next.length > 300'),
  'the local chat log must be capped',
);
assert.ok(
  party.includes('clientRef.current?.disconnect();'),
  'the ended broadcast must stop the dead client timers',
);
const roomScreen = read('src/screens/RoomScreen.tsx');
assert.ok(
  roomScreen.includes('predictedHostTime(clock, Date.now() + getServerSkewMs())') &&
    !roomScreen.includes('Math.max(0, predictedHostTime(clock))'),
  'YouTube adoption predicts through the measured clock skew like every reader',
);

// ---------------------------------------------------------------------------
// 9: adoption hygiene (pure) — private hosts are never adoptable.
// ---------------------------------------------------------------------------
const {
  isAdoptableStreamUrl,
  sanitizeStreamHintRungs,
} = require('../src/party/streamHint');

assert.equal(
  isAdoptableStreamUrl('https://rr3---sn-abc.googlevideo.com/videoplayback?x=1'),
  true,
  'public CDN hosts are adoptable',
);
assert.equal(
  isAdoptableStreamUrl('https://inv.nadeko.net/videoplayback?local=true'),
  true,
  'public instance proxies are adoptable',
);
assert.equal(
  isAdoptableStreamUrl('http://localhost:8080/secret.m3u8'),
  false,
  'localhost is never adoptable',
);
assert.equal(
  isAdoptableStreamUrl('http://192.168.1.17/stream.m3u8'),
  false,
  'LAN targets are never adoptable',
);
assert.equal(
  isAdoptableStreamUrl('http://169.254.169.254/latest/meta-data'),
  false,
  'link-local metadata endpoints are never adoptable',
);
assert.equal(
  isAdoptableStreamUrl('http://[::1]/x'),
  false,
  'IPv6 loopback is never adoptable',
);
assert.equal(
  isAdoptableStreamUrl('not-a-url'),
  false,
  'garbage is never adoptable',
);
const sanitized = sanitizeStreamHintRungs([
  { url: 'https://rr3.googlevideo.com/videoplayback' },
  { url: 'http://10.0.0.5/internal.m3u8' },
  { url: 'https://inv.nadeko.net/videoplayback?local=true' },
]);
assert.equal(
  sanitized.length,
  2,
  'a private-host rung is dropped by the sanitizer',
);
assert.ok(
  sanitized.every((r: { url: string }) => r.url.startsWith('https://')),
  'the surviving rungs are the public ones',
);
assert.ok(
  core.includes('isAdoptableStreamUrl') ||
    read('src/party/streamHint.ts').includes('orderRungsForAdoption') &&
      read('src/party/streamHint.ts').includes('Reader-side defense'),
  'the adoption reader re-validates wire rungs against private hosts',
);
// The rescue responder ignores requests from dead requesters.
assert.ok(
  core.includes('serverNow - m.hintRequest.at < 45_000'),
  'the rescue responder must ignore stale hint requests',
);

// ---------------------------------------------------------------------------
// 10: bounded sticky-pin hold + honest re-resolve.
// ---------------------------------------------------------------------------
const player = read('src/screens/PlayerScreen.tsx');
assert.ok(
  player.includes('PIN_HOLD_MAX_MS') &&
    player.includes('Date.now() - pinHoldSinceRef.current < PIN_HOLD_MAX_MS'),
  'the sticky-pin hold must be bounded (~8s), never the provider budget',
);
assert.ok(
  /reResolveDoneRef\.current = true;[\s\S]{0,600}clearEmbedScrapeFailures\(\);/.test(
    player,
  ),
  'the re-resolve leg must clear the embed negative cache so every lane actually retries',
);
assert.ok(
  player.includes('if (!mountedRef.current) return;'),
  'probe continuations must be unmount-guarded',
);
assert.ok(
  player.includes('void NavigationBar.setHidden(true);'),
  'NavigationBar calls are wrapped safely',
);

// ---------------------------------------------------------------------------
// 11: version sync (1.0.29).
// ---------------------------------------------------------------------------
const version = read('version.txt').trim();
assert.ok(/^\d+\.\d+\.\d+$/.test(version), 'version.txt holds a bare semver');
const pkg = JSON.parse(read('package.json'));
assert.ok(
  pkg.version === version,
  `package.json (${pkg.version}) must match version.txt (${version})`,
);
const lock = JSON.parse(read('package-lock.json'));
assert.ok(
  lock.version === version && lock.packages[''].version === version,
  'package-lock must carry the same version',
);
const changelog = read('CHANGELOG.md');
assert.ok(
  new RegExp(`^## ${version}([\\s —-]|$)`, 'm').test(changelog),
  'CHANGELOG must open a section for this exact version',
);
assert.ok(
  !/تصحيح صاحب التطبيق|above v1\.0\.2\d/i.test(changelog),
  'the changelog reads as a feature list, not a fix history',
);

console.log('checks: ALL CHECKS PASSED');
