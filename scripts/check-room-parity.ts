/**
 * Offline regression checks — host/guest parity + peer rescue.
 * Part of the `npm test` suite: pure logic and source-contract
 * assertions, no device or network required.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel: string) => readFileSync(rel, 'utf8');

const protocol = read('src/party/protocol.ts');
assert.ok(protocol.includes('export interface PartyStreamHint'), 'protocol must declare PartyStreamHint');
assert.ok(
  protocol.includes('streamHint?: PartyStreamHint | null'),
  'PartyMember must carry streamHint',
);
assert.ok(
  protocol.includes('playbackFailed?: { contentKey: string; at?: number } | null'),
  'PartyMember must carry playbackFailed',
);
assert.ok(
  protocol.includes("type: 'streamHint'") && protocol.includes("type: 'playbackFailed'"),
  'ClientMessage must carry streamHint + playbackFailed variants',
);

const client = read('src/party/FirebasePartyClient.ts');
assert.ok(
  client.includes("case 'streamHint'") && client.includes("case 'playbackFailed'"),
  'Firebase client must handle both member-state messages',
);
assert.ok(
  client.includes('/^[A-Za-z0-9_-]{5,20}$/'),
  'streamHint videoId must be sanitized against the videoId shape',
);
assert.ok(
  client.includes('streamHint: (entry.m as { streamHint?: PartyStreamHint | null })'),
  'buildRoom must pass the surviving member streamHint through the dedup',
);

const core = read('src/components/player/PlayerCore.tsx');
assert.ok(
  core.includes('const peerHintStreams = useCallback('),
  'PlayerCore must expose the peer rescue reader',
);
assert.ok(
  core.includes("sendParty({\n      type: 'streamHint',"),
  'PlayerCore must publish its resolved direct stream as a hint',
);
assert.ok(
  core.includes('const off = subscribeParty(adopt);'),
  'the peer rescue watcher must listen for room updates while armed',
);
assert.ok(
  core.includes('adoptedHintUrlsRef.current = new Set();'),
  'burned peer URLs must reset when the videoId changes',
);
assert.ok(
  !/adoptedHintUrlsRef\.current\.delete/.test(core),
  'burned peer URLs must never be resurrected within one videoId',
);

const room = read('src/screens/RoomScreen.tsx');
assert.ok(
  room.includes('const hostEngineSourceUri =') &&
    room.includes('adoptedHostEngineKeyRef.current === key'),
  'guests must adopt the host published engine source ONCE on despair',
);
assert.ok(
  room.includes('if (src.referer) headers.Referer = src.referer;') &&
    room.includes('if (src.origin) headers.Origin = src.origin;'),
  'host source adoption must honor Referer/Origin',
);
assert.ok(
  room.includes("type: 'playbackFailed',\n        failed: true,"),
  'RoomScreen must broadcast its honest no-source state',
);
assert.ok(
  room.includes('peersFailedOnContent') && room.includes("tt('room.peerFailed'"),
  'the amber peer-failure chip must render for peers stuck on this content',
);
assert.ok(
  room.includes('const ChatComposer = memo('),
  'the chat composer must be an isolated memoized component',
);
assert.ok(
  room.includes('<ChatComposer') && room.includes('onTyping={sendTypingState}'),
  'RoomScreen must mount the isolated composer with stable plumbing',
);
const draftDeclarations = room.match(/const \[draft, setDraft\] = useState\(''\)/g) ?? [];
assert.equal(
  draftDeclarations.length,
  1,
  'the draft state must exist exactly once — inside ChatComposer, not RoomScreen',
);
const draftHandlers = room.match(/const handleDraftChange = useCallback\(/g) ?? [];
const sendDraftHandlers = room.match(/const sendDraft = useCallback\(/g) ?? [];
assert.equal(
  draftHandlers.length,
  1,
  'the draft change handler must exist exactly once — inside ChatComposer',
);
assert.equal(
  sendDraftHandlers.length,
  1,
  'the send handler must exist exactly once — inside ChatComposer',
);
assert.ok(
  !room.includes('typingActiveRef = useRef(false);\n  const QUICK_REACTIONS'),
  'the typing throttle must have moved out of the RoomScreen body',
);

const i18n = read('src/i18n/index.tsx');
assert.ok(
  i18n.includes("'room.peerFailed'") && i18n.includes('{names}'),
  'the peer failure chip must have its localized string with {names}',
);

const versionTxt = read('version.txt').trim();
const pkgVersion = JSON.parse(read('package.json')).version as string;
const changelog = read('CHANGELOG.md');
const newestChangelog = (changelog.match(/^## (\d+\.\d+\.\d+)/m) ?? [])[1];
// v1.0.22 — the exact-version pin (1.0.21) broke on the next release, the
// same way v1018's and v1020's did before it. Format check instead
// (semver, length>=5); cross-file sync stays enforced below.
assert.ok(
  /^\d+\.\d+\.\d+$/.test(versionTxt),
  'version.txt must be a clean semver string',
);
assert.equal(pkgVersion, versionTxt, `package.json (${pkgVersion}) == version.txt (${versionTxt})`);
assert.equal(
  newestChangelog,
  versionTxt,
  `CHANGELOG's newest section (${newestChangelog}) matches both`,
);
assert.ok(
  JSON.parse(read('package.json')).scripts.test.includes('check-room-parity.ts'),
  'the v1021 suite must be wired into the npm test chain',
);

console.log('checks: ALL 12 CHECKS PASSED');
