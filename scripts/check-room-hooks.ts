/**
 * Offline regression checks — watch-party hooks.
 * Part of the `npm test` suite: pure logic and source-contract
 * assertions, no device or network required.
 */
import { readFileSync } from 'node:fs';

const ROOM_PATH = 'src/screens/RoomScreen.tsx';
const CLIENT_PATH = 'src/party/FirebasePartyClient.ts';
const I18N_PATH = 'src/i18n/index.tsx';

const room = readFileSync(ROOM_PATH, 'utf8');
const client = readFileSync(CLIENT_PATH, 'utf8');
const i18n = readFileSync(I18N_PATH, 'utf8');

let failed = 0;
let passed = 0;
const expect = (label: string, got: unknown, want: unknown) => {
  const ok = got === want;
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${label} => ${String(got)} (want ${String(want)})`);
};

/** Line number (1-based) of the first match, or Infinity. */
const lineOf = (src: string, re: RegExp): number => {
  const lines = src.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (re.test(lines[i])) return i + 1;
  }
  return Infinity;
};

/* ------------------------------------------------ 1. HOOKS ABOVE RETURNS */

console.log('\n--- 1. EVERY HOOK PRECEDES THE EARLY RETURNS (RoomScreen) ---');

// The component's own early returns (top-level `if (...) return` on the
// three guards). We locate them by their exact source lines so a rename
// fails loudly instead of silently passing.
const enabledReturn = lineOf(room, /^  if \(!enabled\) \{$/);
const needsEntryReturn = lineOf(room, /^  if \(needsEntry\) \{$/);
const noRoomReturn = lineOf(room, /^  if \(!room\) \{$/);
expect('`!enabled` guard found', enabledReturn < Infinity, true);
expect('`needsEntry` guard found', needsEntryReturn < Infinity, true);
expect('`!room` guard found', noRoomReturn < Infinity, true);

const firstReturn = Math.min(enabledReturn, needsEntryReturn, noRoomReturn);

// Hook calls at the component level: a top-level `const x = use…(` —
// indented exactly two spaces (inside the component body, NOT inside an
// effect callback or a nested function).
const hookLines: { n: number; text: string }[] = [];
room.split('\n').forEach((line, i) => {
  const m = line.match(/^  \w+.*\buse(State|Effect|Callback|Memo|Ref)\(/);
  if (m) hookLines.push({ n: i + 1, text: line.trim() });
});
const below = hookLines.filter((h) => h.n >= firstReturn);
expect('hooks declared below the early returns', below.length, 0);
if (below.length) {
  for (const h of below) console.log(`      ${h.n}: ${h.text}`);
}

/* --------------------------------------- 2. THE MOVED renderChatLine HOOK */

console.log('\n--- 2. renderChatLine DECLARED ABOVE THE RETURNS ---');

const renderChatLineLine = lineOf(room, /^  const renderChatLine = useCallback\($/);
expect('renderChatLine hook found', renderChatLineLine < Infinity, true);
expect(
  'renderChatLine above the first early return',
  renderChatLineLine < firstReturn,
  true,
);
// And it is still used by the chat list (the move must not orphan it).
expect('chat list still renders through it', room.includes('renderItem={renderChatLine}'), true);

/* ------------------------------ 3. LIVENESS READS (v1.0.1 supersession) */

console.log('\n--- 3. LIVENESS NEVER KILLS A QUIET-HOST ROOM (client) ---');

// v4.7.1 pinned `asTime` inside a HOST-ALIVE check in handleSnapshot
// (a missing stamp read as "just now", not 0). v1.0.1 removed that
// entire gate — a quiet host no longer kills a room at all (Android
// freezes a backgrounded host's timers; the invite flow sits quiet for
// 10+ minutes while the room is fine). The stronger law is pinned here:
// handleSnapshot never deletes the room, and every remaining liveness
// read still goes through asTime so a missing stamp is "just now".
const snapshotBody = (() => {
  const a = client.indexOf('private handleSnapshot(');
  const b = client.indexOf('private maxChatAt(', a);
  return a >= 0 && b > a ? client.slice(a, b) : '';
})();
expect(
  'handleSnapshot NEVER deletes the room on a quiet host (v1.0.1)',
  snapshotBody !== '' && !snapshotBody.includes("'DELETE'"),
  true,
);
expect(
  'every remaining liveness read goes through asTime (missing stamp ≠ dead member)',
  /asTime\(m\.lastSeen \?\? 0, now\)/.test(client) &&
    /asTime\(m\.lastSeen, now\)/.test(client),
  true,
);

/* --------------------------------------------- 4. ARABIC-FIRST FAILURES */

console.log('\n--- 4. CONNECTION FAILURES ARE ARABIC-FIRST ---');

expect(
  "client throws t('party.err.network') on connection failure",
  client.includes("t('party.err.network')") &&
    !client.includes('Could not reach the watch party database.') &&
    !client.includes('Watch party database error (HTTP') &&
    !client.includes('Watch party connection hiccup.'),
  true,
);
expect(
  'i18n carries party.err.network (ar + en)',
  /'party\.err\.network':\s*\{\s*ar: '[^']+',\s*en: '[^']+',/.test(i18n),
  true,
);
expect(
  'i18n carries party.err.database (ar + en)',
  /'party\.err\.database':\s*\{\s*ar: '[^']+',\s*en: '[^']+',/.test(i18n),
  true,
);
expect(
  'i18n carries party.err.hiccup (ar + en)',
  /'party\.err\.hiccup':\s*\{\s*ar: '[^']+',\s*en: '[^']+',/.test(i18n),
  true,
);

/* ------------------------------------------------------------------ verdict */

console.log(
  `\n${failed === 0 ? 'ALL PASSED' : 'FAILED'} (${passed + failed} checks)`,
);
process.exit(failed === 0 ? 0 : 1);
