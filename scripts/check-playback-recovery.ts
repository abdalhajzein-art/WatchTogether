/**
 * Offline regression checks — playback recovery.
 * Part of the `npm test` suite: pure logic and source-contract
 * assertions, no device or network required.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

// 1. Unified quality: live HLS variants MUST suppress fake engine rungs (1000558358.jpg)
const uq = read('src/utils/unifiedQuality.ts');
assert.ok(
  uq.includes('const hasVariantLadder = variants.length > 1;'),
  'unifiedQuality must compute hasVariantLadder before merging engine qualities',
);
assert.ok(
  uq.includes('if (hasVariantLadder) {'),
  'unifiedQuality must skip synthetic engine rungs when live HLS ladder exists',
);

// 2. PlayerCore: calm slow-source pill + stricter starvation threshold
const pc = read('src/components/player/PlayerCore.tsx');
assert.ok(pc.includes('fill.ema < 0.85'), 'slowSource EMA threshold must be tightened to 0.85');
assert.ok(pc.includes('cushionSec < 15'), 'slowSource must require low buffer cushion (< 15s)');
assert.ok(
  pc.includes("backgroundColor: 'rgba(24, 24, 27, 0.86)'"),
  'slowSource pill must use calm translucent dark styling instead of alarming red',
);
assert.ok(
  pc.includes("borderColor: 'rgba(245, 158, 11, 0.55)'"),
  'slowSource pill must use subtle amber border',
);
assert.ok(
  pc.includes('engineServers.find((g) => !g.active)'),
  'existing v4.7.0 slowSource switch law must stay intact',
);

// 3. PlayerCore: AudioFocus recovery after Messenger / voice calls
assert.ok(pc.includes('focusLostRef'), 'PlayerCore must track audio focus loss');
assert.ok(pc.includes('triggerAudioRecovery'), 'PlayerCore must trigger audio recovery on regain/foreground');
assert.ok(pc.includes('videoVolumeRef'), 'PlayerCore must use videoVolumeRef (no stray undefined refs)');
assert.ok(!pc.includes('mutedRef'), 'PlayerCore must not reference undefined mutedRef');
assert.ok(!pc.includes('volumeRef'), 'PlayerCore must not reference undefined volumeRef');

// 4. PlayerCore: auto-select original Arabic audio track + YouTube retry
assert.ok(pc.includes('userPickedAudioRef'), 'PlayerCore must respect manual audio track picks');
assert.ok(pc.includes('[\\u0600-\\u06FF]'), 'PlayerCore must detect Arabic titles for auto-Arabic audio');
assert.ok(pc.includes('clearYoutubeNativeCache(youtubeVideoId)'), 'PlayerCore must retry YouTube resolve once after clearing cache');
assert.ok(pc.includes('12_000'), 'PlayerCore must give YouTube cold resolve 12s');

// 5. RoomScreen & PlayerChatDrawer: smooth chat + keyboard stability
const rs = read('src/screens/RoomScreen.tsx');
assert.ok(rs.includes('submitBehavior="submit"'), 'RoomScreen composer must keep keyboard open on send');
assert.ok(rs.includes('blurOnSubmit={false}'), 'RoomScreen composer must set blurOnSubmit={false}');
assert.ok(rs.includes('useKeyboardHandler'), 'RoomScreen must use frame-synced useKeyboardHandler for keyboard metrics');
assert.ok(rs.includes('prev === rounded ? prev : rounded'), 'RoomScreen must deduplicate Android keyboardHeight events');
assert.ok(
  rs.includes('kbFocused.value') &&
    rs.includes('scheduleKeyboardHideHold') &&
    rs.includes('commitHeldKeyboardHide'),
  'RoomScreen must HOLD zero-height IME events while a chat input holds focus (video-surface insets flutter)',
);
assert.ok(
  rs.includes('keyboardHeight > 0 || composerFocusedRef.current'),
  'RoomScreen must freeze layout measurements while the keyboard is open or a chat input holds focus',
);
assert.ok(
  rs.includes('onChatInputFocusChange={handleChatDrawerFocusChange}'),
  'RoomScreen must mirror the player chat drawer input focus into its flutter guard',
);
assert.ok(rs.includes('`${line.at ?? 0}-${line.from}-${index}`'), 'RoomScreen FlatList keyExtractor must not collide on duplicate texts');

const cd = read('src/components/party/PlayerChatDrawer.tsx');
assert.ok(cd.includes('submitBehavior="submit"'), 'PlayerChatDrawer composer must keep keyboard open on send');
assert.ok(
  cd.includes("KeyboardAvoidingView,\n  useKeyboardHandler,\n} from 'react-native-keyboard-controller'"),
  'PlayerChatDrawer must ride the keyboard via keyboard-controller KeyboardAvoidingView',
);
assert.ok(
  cd.includes('scheduleKeyboardHideHold') && cd.includes('onInputFocusChange'),
  'PlayerChatDrawer must hold the IME flutter with its input focus reported to the host',
);

// 6. i18n calm copy & youtubeNative Arabic header
const i18n = read('src/i18n/index.tsx');
assert.ok(i18n.includes('الاتصال بهذا المصدر بطيء'), 'i18n must use calm Arabic slow-source copy');
assert.ok(i18n.includes('Slow connection to source'), 'i18n must use calm English slow-source copy');

const yt = read('src/providers/arabic/youtubeNative.ts');
assert.ok(yt.includes("'Accept-Language': 'ar,en;q=0.7'"), 'youtubeNative proxy lanes must prefer Arabic');

console.log('checks: ALL ASSERTIONS PASSED');

// ── v1.0.35 — NO-REMOUNT FAILOVER ──────────────────────────────────────
// The «التطبيق ثقيل + يحاول كثيراً» report: every failover candidate used
// to remount the WHOLE PlayerCore (surface teardown, buffer loss, drawer
// rebuild, subtitle loss). Direct-link swaps now ride the source prop —
// only the inner <Video> remounts; identities and content switches keep
// the full remount; the same-link replay rides reconnectNonce.
const rs2 = read('src/screens/RoomScreen.tsx');
assert.ok(
  rs2.includes("playerSourceIsIdentity\n                  ? `${activeLinkId ?? 'auto'}-${playerSourceUri}`\n                  : 'direct'"),
  'RoomScreen: direct-link failovers must NOT remount PlayerCore',
);
const ps = read('src/screens/PlayerScreen.tsx');
assert.ok(
  ps.includes("isYoutubeIdentityUri(source.uri)\n            ? `${activeLinkId ?? 'auto'}`\n            : 'direct'"),
  'PlayerScreen: direct-link swaps must NOT remount PlayerCore',
);
assert.ok(
  ps.includes('reconnectNonce={replayNonce}'),
  'PlayerScreen: the same-link replay must rebuild the native player via reconnectNonce',
);
const pc2 = read('src/components/player/PlayerCore.tsx');
assert.ok(
  pc2.includes('reconnectNonce = 0'),
  'PlayerCore: reconnectNonce prop must default safely',
);
assert.ok(
  pc2.includes('didResumeRef.current = false;\n  }, [playbackUri]);'),
  'PlayerCore: a swapped source must re-arm the resume seek',
);
assert.ok(
  pc2.includes('${reconnectNonce ? `#c${reconnectNonce}` : \'\'}'),
  'PlayerCore: reconnectNonce must ride the inner <Video> key',
);

console.log('checks: ALL ASSERTIONS PASSED');
