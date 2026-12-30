/**
 * Offline regression checks — room + player stability.
 * Part of the `npm test` suite: pure logic and source-contract
 * assertions, no device or network required.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel: string) => readFileSync(rel, 'utf8');

// 1. Firebase hiccup suppression + calm pill
const fb = read('src/party/FirebasePartyClient.ts');
assert.ok(
  fb.includes('const isQuiet') && fb.includes("msg.type === 'typing'"),
  'FirebasePartyClient must suppress hiccup banners for non-critical writes',
);

const room = read('src/screens/RoomScreen.tsx');
assert.ok(
  room.includes('border-amber-500/40 bg-zinc-900/90') &&
    !room.includes("partyError ? 'bg-destructive/90'"),
  'RoomScreen must render partyError as a calm pill, not a full-width red banner',
);

// 2. Brightness in portrait + yield to system shade
const controls = read('src/components/player/PlayerControls.tsx');
assert.ok(
  !controls.includes('!compact &&\n    brightness != null'),
  'PlayerControls must show brightness slider in portrait/compact mode too',
);
assert.ok(
  controls.includes("compact ? 'bottom-12 left-1' : 'bottom-30 left-12'"),
  'PlayerControls must position compact brightness slider cleanly on the left',
);

const levels = read('src/hooks/useDevicePlaybackLevels.ts');
assert.ok(
  levels.includes('restoreSystemBrightnessAsync') &&
    levels.includes('userOverrodeRef.current = false'),
  'useDevicePlaybackLevels must yield window brightness lock back to Android',
);

// 3. Fullscreen -> portrait guard
assert.ok(
  room.includes('if (winHeight < winWidth) return;') &&
    room.includes('navBarRestoreTimerRef'),
  'RoomScreen must ignore stale landscape onLayout and defer NavigationBar restore',
);

// 4. Single-variant HLS phantom rung guard
const quality = read('src/utils/unifiedQuality.ts');
assert.ok(
  quality.includes('variants.length >= 1 && opt.pinHeight != null && opt.pinHeight > 0'),
  'unifiedQuality must block phantom #rung rows on single-variant HLS streams',
);

// 5. Subtitle trust/release ranking
const wyzie = read('src/services/WyzieService.ts');
assert.ok(wyzie.includes('isTrusted?: boolean'), 'WyzieSubtitle must support isTrusted');
const vidfastSub = read('src/services/VidfastSubtitleService.ts');
assert.ok(
  vidfastSub.includes('isTrusted: !!raw.isTrusted') && vidfastSub.includes('fileName: raw.fileName'),
  'VidfastSubtitleService must preserve isTrusted and fileName',
);
const useSubs = read('src/hooks/useSubtitles.ts');
assert.ok(
  useSubs.includes('releaseScore') && useSubs.includes('web-dl'),
  'useSubtitles must rank trusted WEB-DL releases above HDTV/25fps',
);

// 6. YouTube guest backed-off retry + ghost focus pause guard
const pc = read('src/components/player/PlayerCore.tsx');
assert.ok(
  pc.includes('[450, 1_100]') && pc.includes('clearYoutubeNativeCache(youtubeVideoId)'),
  'PlayerCore must retry YouTube resolution with backoff for guests',
);
assert.ok(
  pc.includes('if (!focusLostRef.current) return;') && pc.includes('4_500'),
  'PlayerCore must ignore stale audio-focus pause timers after focus returns',
);

console.log('checks: ALL 6 CHECKS PASSED');
