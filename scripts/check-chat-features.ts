/**
 * Offline regression checks — room chat features.
 * Part of the `npm test` suite: pure logic and source-contract
 * assertions, no device or network required.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

const protocol = read('src/party/protocol.ts');
const firebase = read('src/party/FirebasePartyClient.ts');
const hook = read('src/hooks/useWatchParty.tsx');
const room = read('src/screens/RoomScreen.tsx');
const notifier = read('src/services/PartyChatNotifier.ts');

// 1. Typing indicator
assert.ok(protocol.includes('typing?: boolean;'), 'PartyMember must support typing');
assert.ok(protocol.includes("type: 'typing'"), 'ClientMessage must include typing');
assert.ok(firebase.includes("case 'typing':"), 'FirebasePartyClient must handle typing');
assert.ok(
  room.includes("tt('room.typingNow'") && room.includes('typingMembers'),
  'RoomScreen must render the live typing indicator through i18n',
);
assert.ok(room.includes('handleDraftChange'), 'RoomScreen must send debounced typing updates');

// 2. Reply to specific message
assert.ok(protocol.includes('export interface PartyChatReply'), 'protocol must define PartyChatReply');
assert.ok(protocol.includes('replyTo?: PartyChatReply;'), 'PartyChatLine must support replyTo');
assert.ok(firebase.includes('...(msg.replyTo ? { replyTo: msg.replyTo } : {})'), 'FirebasePartyClient must persist replyTo');
assert.ok(
  room.includes("t('room.chatReplyPrefix', { from: replyingTo.from })"),
  'RoomScreen must render the reply preview bar through i18n',
);
assert.ok(room.includes('line.replyTo ?'), 'RoomScreen must render quoted reply inside chat bubble');
// v1.0.34 — EVERY bubble names its sender: own rows read «أنت» (room.you),
// everyone else their display name (the «المرسل ليس له اسم في الرسالة» report).
assert.ok(
  room.includes("tt('room.you') : line.from"),
  'every chat bubble must carry its sender name (own rows read room.you)',
);
assert.ok(
  read('src/i18n/index.tsx').includes("'room.you': { ar: 'أنت', en: 'You' }"),
  'i18n must define room.you',
);

// 3. Per-message reactions
assert.ok(protocol.includes("type: 'messageReaction'"), 'ClientMessage must support messageReaction');
assert.ok(protocol.includes("type: 'chatReaction'"), 'ServerMessage must support chatReaction');
assert.ok(firebase.includes("case 'messageReaction':"), 'FirebasePartyClient must toggle per-message reactions');
assert.ok(firebase.includes('lastReactionsJson'), 'FirebasePartyClient must diff reactions on existing messages');
assert.ok(hook.includes("if (msg.type === 'chatReaction')"), 'useWatchParty must update reactions on matching message');
assert.ok(room.includes('QUICK_REACTIONS'), 'RoomScreen must show quick reaction bar on long-press');

// 4. Silent floating heads-up popup while in PiP / backgrounded
assert.ok(notifier.includes("PARTY_CHAT_CHANNEL_ID = 'w2g-party-chat-silent'"), 'PartyChatNotifier must use dedicated silent channel');
assert.ok(notifier.includes('AndroidImportance.HIGH'), 'PartyChatNotifier must use HIGH importance for heads-up popup');
assert.ok(notifier.includes('vibration: false'), 'PartyChatNotifier must disable vibration');
assert.ok(notifier.includes('sound: undefined'), 'PartyChatNotifier must be silent (no sound)');
assert.ok(hook.includes('notifyIncomingPartyChat'), 'useWatchParty must trigger silent popup for background/PiP messages');
assert.ok(hook.includes("AppState.currentState !== 'active'"), 'Popup must only fire when not in foreground chat view');

console.log('checks: ALL ASSERTIONS PASSED');
