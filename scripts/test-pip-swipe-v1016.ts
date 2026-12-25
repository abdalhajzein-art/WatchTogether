/**
 * v1.0.16 regression tests:
 *  1. Readable PiP subtitle size (was 2px — invisible on Android PiP).
 *  2. Silent heads-up popup triggers during PiP even if AppState stays 'active'
 *     and requests POST_NOTIFICATIONS permission on Android 13+.
 *  3. Presence timeout extended to 90s so PiP users do not vanish from the member list.
 *  4. WhatsApp-style swipe-to-reply row (PanResponder + Animated) wired in RoomScreen.
 *  5. RoomScreen upperBlockHeight & headerHeight ignore PiP / tiny transient layouts.
 *  6. Chat FlatList preserves keyboard focus (keyboardShouldPersistTaps="always")
 *     and composerInputRef refocuses on reply.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel: string) => readFileSync(rel, 'utf8');

// 1. PiP subtitle size
const sub = read('src/components/player/SubtitleOverlay.tsx');
const pipFontMatch = sub.match(/export const PIP_SUBTITLE_FONT_SIZE\s*=\s*(\d+)/);
assert.ok(pipFontMatch, 'PIP_SUBTITLE_FONT_SIZE must be exported');
assert.ok(
  Number(pipFontMatch[1]) >= 12,
  `PIP_SUBTITLE_FONT_SIZE should be readable (>= 12), got ${pipFontMatch[1]}`,
);

// 2. PartyChatNotifier PiP mirror + permission request
const notifier = read('src/services/PartyChatNotifier.ts');
assert.ok(
  notifier.includes('setGlobalPipActive') && notifier.includes('isGlobalPipActive'),
  'PartyChatNotifier must export global PiP state helpers',
);
assert.ok(
  notifier.includes('requestPermission()'),
  'PartyChatNotifier must request notification permission for Android 13+',
);
assert.ok(
  notifier.includes("PARTY_CHAT_CHANNEL_ID = 'w2g-party-chat-silent'"),
  'Silent heads-up channel ID must remain intact',
);

const pc = read('src/components/player/PlayerCore.tsx');
assert.ok(
  pc.includes('setGlobalPipActive(!!e.isActive)'),
  'PlayerCore must mirror PiP status to PartyChatNotifier',
);

const hook = read('src/hooks/useWatchParty.tsx');
assert.ok(
  hook.includes('isGlobalPipActive()'),
  'useWatchParty must trigger heads-up popup when PiP is active',
);

// 3. Presence timeout >= 90s
const fb = read('src/party/FirebasePartyClient.ts');
const timeoutMatch = fb.match(/const PRESENCE_TIMEOUT_MS\s*=\s*([0-9_]+)/);
assert.ok(timeoutMatch, 'PRESENCE_TIMEOUT_MS must be defined');
assert.ok(
  Number(timeoutMatch[1].replace(/_/g, '')) >= 90_000,
  `PRESENCE_TIMEOUT_MS must be >= 90_000ms for PiP stability, got ${timeoutMatch[1]}`,
);

// 4. Swipe-to-reply + PiP layout guards + keyboard focus
const room = read('src/screens/RoomScreen.tsx');
assert.ok(
  room.includes('SwipeableChatRow') && room.includes('PanResponder.create'),
  'RoomScreen must include PanResponder-based SwipeableChatRow',
);
assert.ok(
  room.includes('!isGlobalPipActive()') && room.includes('h < 120') && room.includes('h < 28'),
  'RoomScreen must guard upperBlockHeight and headerHeight against PiP layouts',
);
assert.ok(
  room.includes('keyboardShouldPersistTaps="always"'),
  'Chat FlatList must keep keyboard focus on taps',
);
assert.ok(
  room.includes('ref={composerInputRef}'),
  'Composer InputField must attach composerInputRef for reply refocus',
);

console.log('test-pip-swipe-v1016: ALL 6 CHECKS PASSED');
