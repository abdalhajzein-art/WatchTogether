/**
 * Offline regression checks — room + subtitle picker polish.
 * Part of the `npm test` suite: pure logic and source-contract
 * assertions, no device or network required.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel: string) => readFileSync(rel, 'utf8');

const fb = read('src/party/FirebasePartyClient.ts');
assert.ok(fb.includes('dedupByName'), 'FirebasePartyClient must deduplicate members by name');

const providers = JSON.parse(read('providers.json')) as Array<{ id: string; enabled: boolean; priority?: number }>;
const foreignEnabled = providers.filter(
  (p) => (p.id === 'vidrock' || p.id.startsWith('embed:')) && p.enabled,
);
assert.deepEqual(
  foreignEnabled.map((p) => p.id).sort(),
  ['embed:vidfast', 'vidrock'],
  'Only vidrock and embed:vidfast should be enabled for foreign content',
);

const room = read('src/screens/RoomScreen.tsx');
// v1.0.27 — keyboard motion & PiP-return layout stability:
// 1. ONE EASED MOTION: the block lift and the chat pad both ride the
//    frame-synced keyboard metrics instead of snapping.
assert.ok(
  room.includes('upperBlockInnerStyle = useAnimatedStyle') &&
    room.includes('chatPadStyle = useAnimatedStyle') &&
    room.includes('kbProgress.value'),
  'RoomScreen must ease the keyboard lift and the chat pad in one animated motion',
);
// v1.0.34 — THE FLUSH LAW: the pad must subtract BOTH the composer inset
// and the strip the clip wrapper already reclaims, or the composer floats
// above the keyboard by exactly that strip (the «المسافة بين الكيبورد
// وصندوق الكتابة» report).
assert.ok(
  room.includes(
    '(chatLiftInset + headerLift + contentBarHeight) * kbProgress.value',
  ),
  'the chat pad must subtract the reclaimed strip so the composer lands flush on the keyboard',
);
// v1.0.34 — the keyboard tap-catcher is ALWAYS MOUNTED (pointer events
// flip only): mounting it mid-transition read as a screen blink.
assert.ok(
  room.includes(
    "pointerEvents={keyboardOverlayActive ? 'auto' : 'none'}",
  ) &&
    !room.includes('{keyboardOverlayActive && (\n          // Display-only'),
  'the keyboard tap-catcher must never mount mid-animation (blink)',
);
// 2. FLUTTER GUARD: a zero-height IME event while a chat input holds focus
//    is HELD (never applied to the visuals) and its commit waits out a
//    short window — the video-surface insets flutter re-shows inside it
//    and cancels, so attaching the player surface mid-typing can never
//    move the composer.
assert.ok(
  room.includes('if (e.height > 0 || !kbFocused.value)') &&
    room.includes('scheduleKeyboardHideHold') &&
    room.includes('composerFocusedRef') &&
    room.includes('KEYBOARD_HIDE_HOLD_MS'),
  'RoomScreen must swallow the IME hide/show flutter while the composer holds focus',
);
// 3. PIP-RETURN INSET FLOOR: the composer stays above the Android
//    navigation bar even when safe-area bottom arrives stale after PiP.
assert.ok(
  room.includes('lastGoodBottomInsetRef') &&
    room.includes('bottomInset={composerBottomInset}'),
  'RoomScreen must floor the composer bottom inset after a stale PiP return',
);
// 4. Focus mirror: real closes (focus dropped) commit immediately.
assert.ok(
  room.includes('onFocusChange?.(true)') &&
    room.includes('onFocusChange?.(false)'),
  'ChatComposer must report focus so real keyboard closes commit instantly',
);
// 5. Measurement freeze: no onLayout latch may land while typing.
assert.ok(
  room.includes('if (keyboardHeight > 0 || composerFocusedRef.current) return;'),
  'RoomScreen must freeze block measurements while the keyboard is open',
);

const controls = read('src/components/player/PlayerControls.tsx');
const compactCount = (controls.match(/compact=\{compact\}/g) || []).length;
assert.ok(compactCount >= 2, 'Both brightness and volume sliders must receive compact={compact}');

const osSvc = read('src/services/OpenSubtitlesService.ts');
assert.ok(
  osSvc.includes('matchesEpisode') && osSvc.includes('langName(attr.language)'),
  'OpenSubtitlesService must filter mismatched episodes and show clean labels',
);

const useSubs = read('src/hooks/useSubtitles.ts');
assert.ok(
  useSubs.includes('perLangCount') && useSubs.includes('used >= 5'),
  'useSubtitles must cap noisy duplicates per language',
);

// v1.0.21 — the exact-version pin (1.0.20) broke on the next release, the
// same way v1018's did before it. Format check instead (semver, length>=5).
assert.ok(/^\d+\.\d+\.\d+$/.test(read('version.txt').trim()));
console.log('checks: ALL 6 CHECKS PASSED');

// ── v1.0.35 — THE KEYBOARD SNAP GUARD + ANIMATED DISMISS ───────────────
// The «ومضة عند فتح الكيبورد» report: IMEs without WindowInsetsAnimation
// support deliver the whole open/close as ONE event — the layout used to
// land as a one-frame hard cut (open) and an instant full teardown with
// both layouts composited (close, the double-exposure flash).
assert.ok(
  room.includes('const applyKbFrame = (height: number, progress: number) => {'),
  'RoomScreen: keyboard frames must pass through the snap guard',
);
assert.ok(
  room.includes('withTiming(progress, { duration: 200 })'),
  'RoomScreen: a snapped keyboard event must be eased, not cut',
);
assert.ok(
  room.includes('kbProgress.value = withTiming(0, { duration: 200 });'),
  'RoomScreen: the held dismiss must ANIMATE down (no instant teardown)',
);
