/**
 * Offline regression checks — PiP chat interactions.
 * Part of the `npm test` suite: pure logic and source-contract
 * assertions, no device or network required.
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
  room.includes('SwipeableChatRow') && room.includes('Gesture.Pan()'),
  'RoomScreen must include gesture-handler-based SwipeableChatRow',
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

console.log('checks: ALL 6 CHECKS PASSED');
