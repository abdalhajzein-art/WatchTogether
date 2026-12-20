/**
 * v1.0.1 REGRESSION SUITE — «الغرفة عم تتلف وتنتهي أول ما يحاول الضيف
 * الدخول» (the room dies the moment a guest tries to enter it).
 *
 * Root cause (traced in FirebasePartyClient.ts): every room-liveness
 * gate compares a SERVER-stamped `lastSeen` against the READING device's
 * raw `Date.now()` — and on "host silent > 3 minutes" the code DELETED
 * the room node. But on Android a backgrounded app's JS timers are
 * FROZEN: the invite flow (host creates the room → shares the password
 * over WhatsApp → guest installs the APK → guest opens the app and
 * types the password) leaves the host's presence silent for many
 * minutes while the room itself is perfectly fine. The guest's very
 * first join then murdered the node:
 *
 *   • join() saw the quiet host → DELETED the room → threw
 *     «لا توجد غرفة بهذه الكلمة السر» — the room ended exactly when
 *     the guest tried to enter it.
 *   • handleSnapshot() (a guest already inside, host crossed the grace
 *     line) → stopped the poller + DELETED the node + 'ended' for all.
 *   • The connect()-time janitor (30 s after connect — while the guest
 *     was still TYPING the password) reaped any room whose members were
 *     all silent > 3 min.
 *   • peek() answered null for a quiet host → the Rooms-tab history
 *     sweep deleted the node (asHost=true deletes unconditionally) and
 *     the host's one-tap return banner vanished.
 *   • create() with the same password DELETED a member-quiet room even
 *     with a LIVE guest inside it.
 *   • deleteRoom(asHost=false) (the guest trash button) deleted rooms
 *     whose host was merely quiet.
 *   • Device-clock skew made it worse: serverSkewMs is measured but was
 *     never applied to ANY liveness read, and the sampler DISCARDED
 *     samples beyond ±2 min — a 5-minute-off handset read every fresh
 *     member as long-gone and killed LIVE rooms.
 *
 * v1.0.1 law: a room dies ONLY by explicit end, by the last live member
 * leaving, or after ROOM_ABANDONED_MS (1 h) of TOTAL member silence. A
 * single guest's join/poll must NEVER delete anything, and every
 * liveness read converts device time through the measured skew.
 *
 * This suite drives the REAL FirebasePartyClient (no mocks of the code
 * under test) against an in-memory Firebase RTDB REST emulator with a
 * controllable server clock, frozen JS timers and a fakeable device
 * clock, through the exact user flows above.
 *
 * Run: npx tsx scripts/test-room-survival-v101.ts
 */

import { readFileSync } from 'node:fs';

// The repo's standard Node harness dance (scripts/test-polish-v470.ts):
// AsyncStorage and react-native must be shimmed in require.cache BEFORE
// any app module is required — protocol.ts → i18n → react-native, whose
// Flow-typed index.js Node/esbuild cannot parse. All app modules load
// through RUNTIME require() below.
const asStore = new Map<string, string>();
const asShim = {
  getItem: async (k: string) => asStore.get(k) ?? null,
  setItem: async (k: string, v: string) => void asStore.set(k, v),
  removeItem: async (k: string) => void asStore.delete(k),
};
const asPath = require.resolve('@react-native-async-storage/async-storage');
require.cache[asPath] = {
  id: asPath,
  filename: asPath,
  loaded: true,
  exports: asShim,
} as unknown as (typeof require.cache)[string];

const rnPath = require.resolve('react-native');
require.cache[rnPath] = {
  id: rnPath,
  filename: rnPath,
  loaded: true,
  exports: new Proxy(
    {},
    {
      get: () => () => ({
        addEventListener: () => ({ remove: () => {} }),
        removeEventListener: () => {},
      }),
    },
  ),
} as unknown as (typeof require.cache)[string];

const { FirebasePartyClient } = require('../src/party/FirebasePartyClient');
const { roomKeyFromPassword } = require('../src/party/protocol');

/* ============================================================= harness */

/** The client's own base for member stamps — must stay reachable. */
const REAL_BASE = 1_700_000_000_000;

let fakeNow = REAL_BASE;
const deviceNow = (): number => fakeNow;
/** Advance BOTH the fake device clock and the server clock together. */
const advance = (ms: number): void => {
  fakeNow += ms;
  serverNowMs += ms;
};

/** The emulator's server clock (what {'.sv':'timestamp'} resolves to). */
let serverNowMs = REAL_BASE;

/* --- freeze JS timers: the suite drives poll/heartbeat/sweep by hand -- */
const deadTimer = () => 0 as unknown as ReturnType<typeof setInterval>;
(globalThis as unknown as Record<string, unknown>).setInterval = deadTimer;
(globalThis as unknown as Record<string, unknown>).setTimeout = deadTimer;
const DateNow = Date.now.bind(Date);
Date.now = deviceNow as () => number;

/* ------------------------- in-memory RTDB REST emulator --------------- */

type Json = Record<string, unknown> | null | string | number | boolean;

const db: Record<string, Json> = {};
let pushCounter = 0;
const etagVersions = new Map<string, number>();
let writeCounter = 0;

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

const segments = (path: string): string[] => path.split('/').filter(Boolean);

const readNode = (path: string): Json => {
  let node: Json = db;
  for (const seg of segments(path)) {
    if (node == null || typeof node !== 'object') return null;
    node = (node as Record<string, Json>)[seg] ?? null;
  }
  return node == null ? null : clone(node);
};

const writeNode = (path: string, value: Json, merge: boolean): void => {
  const segs = segments(path);
  if (!segs.length) return;
  const last = segs.pop() as string;
  let node: Record<string, Json> = db;
  for (const seg of segs) {
    const next = node[seg];
    if (next == null || typeof next !== 'object') {
      node[seg] = {};
    }
    node = node[seg] as Record<string, Json>;
  }
  if (value === null) {
    delete node[last];
    return;
  }
  if (merge && typeof node[last] === 'object' && node[last] !== null &&
      typeof value === 'object' && value !== null) {
    const deep = (into: Record<string, Json>, from: Record<string, Json>) => {
      for (const [k, v] of Object.entries(from)) {
        if (v === null) delete into[k];
        else if (typeof v === 'object' && v !== null &&
                 typeof into[k] === 'object' && into[k] !== null) {
          deep(into[k] as Record<string, Json>, v as Record<string, Json>);
        } else {
          into[k] = clone(v);
        }
      }
    };
    deep(node[last] as Record<string, Json>, value as Record<string, Json>);
  } else {
    node[last] = clone(value);
  }
};

/** Resolves `{'.sv':'timestamp'}` leaves against the emulator's clock. */
const resolveServerValues = <T>(value: T): T => {
  if (Array.isArray(value)) return value.map(resolveServerValues) as unknown as T;
  if (value && typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    if (rec['.sv'] === 'timestamp') return serverNowMs as unknown as T;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rec)) out[k] = resolveServerValues(v);
    return out as T;
  }
  return value;
};

const etagOf = (path: string): string =>
  `W/"v${etagVersions.get(path) ?? 0}"`;

const makeResponse = (
  status: number,
  body: string,
  etag?: string,
): Response =>
  ({
    ok: status >= 200 && status < 300,
    status,
    url: 'emulator',
    headers: { get: (k: string) => (k.toLowerCase() === 'etag' ? (etag ?? null) : null) },
    text: async () => body,
  }) as unknown as Response;

const DB_URL = 'https://test-project.firebaseio.com';

globalThis.fetch = (async (
  input: unknown,
  init?: RequestInit,
): Promise<Response> => {
  const url = String(input);
  if (!url.startsWith(`${DB_URL}/`)) {
    return makeResponse(404, 'null');
  }
  const raw = url.slice(DB_URL.length);
  const [pathAndJson, query = ''] = raw.split('?');
  const method = (init?.method ?? 'GET').toUpperCase();
  const bodyText = typeof init?.body === 'string' ? (init.body as string) : undefined;
  const body = bodyText ? resolveServerValues(JSON.parse(bodyText)) : undefined;
  const nodePath = pathAndJson.replace(/\.json$/, '').replace(/^\//, '');
  // Client paths already carry their full node route ('parties/<key>/…',
  // 'parties' for the sweeper's shallow probe); only connect()'s direct
  // root probe ('/.json?shallow=true') arrives with an empty path.
  const full = nodePath;

  const requestEtag = (() => {
    const headers = init?.headers as Record<string, string> | undefined;
    return headers?.['If-None-Match'] ?? headers?.['if-none-match'] ?? null;
  })();
  const wantsEtag = (() => {
    const headers = init?.headers as Record<string, string> | undefined;
    return !!(headers?.['X-Firebase-ETag'] ?? headers?.['x-firebase-etag']);
  })();

  if (method === 'GET') {
    if (query.includes('shallow=true')) {
      const node = readNode(full);
      const keys: Record<string, boolean> = {};
      if (node && typeof node === 'object') {
        for (const k of Object.keys(node as Record<string, unknown>)) keys[k] = true;
      }
      return makeResponse(200, JSON.stringify(keys));
    }
    const etag = etagOf(full);
    if (requestEtag && requestEtag === etag) {
      return makeResponse(304, '', etag);
    }
    const node = readNode(full);
    return makeResponse(200, node === null ? 'null' : JSON.stringify(node), wantsEtag ? etag : undefined);
  }

  writeCounter += 1;
  etagVersions.set(full, writeCounter);
  if (method === 'PUT') {
    writeNode(full, body as Json, false);
  } else if (method === 'PATCH') {
    if (body && typeof body === 'object') {
      for (const [k, v] of Object.entries(body as Record<string, Json>)) {
        writeNode(`${full}/${k}`, v, true);
      }
    }
  } else if (method === 'POST') {
    pushCounter += 1;
    writeNode(`${full}/-N${pushCounter}`, body as Json, false);
  } else if (method === 'DELETE') {
    writeNode(full, null, false);
  }
  return makeResponse(200, 'null');
}) as typeof fetch;

/** Raw node read for assertions. */
const roomNode = (password: string): Record<string, unknown> | null => {
  const node = readNode(`parties/${roomKeyFromPassword(password)}`);
  return node && typeof node === 'object' ? (node as Record<string, unknown>) : null;
};

/* ---------------------------------------------------------------- ledger */

let failed = 0;
let passed = 0;
const expect = (label: string, ok: boolean, detail = '') => {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${label}${detail ? ` — ${detail}` : ''}`);
};
const sleep = () => new Promise<void>((resolve) => setImmediate(resolve));
/** Lets the immediate poll() cycle inside create/join settle. */
const settle = async () => {
  for (let i = 0; i < 5; i += 1) await sleep();
};

type FirebasePartyClientCtor = typeof import('../src/party/FirebasePartyClient').FirebasePartyClient;
type ClientInner = {
  poll: () => Promise<void>;
  heartbeatPresence: () => Promise<void>;
  sweepDeadRooms: () => Promise<void>;
};

const newClient = (): FirebasePartyClientCtor =>
  new FirebasePartyClient(DB_URL) as FirebasePartyClientCtor;
const inner = (client: FirebasePartyClientCtor): ClientInner =>
  client as unknown as ClientInner;

const main = async (): Promise<void> => {
/* ==================================================== 1. THE REPORTED BUG */

console.log('\n1) INVITE FLOW — guest joins a room whose host is backgrounded');
{
  const host = newClient();
  await host.connect();
  const created = await host.create(
    'سينما الجمعة',
    'المضيف',
    undefined,
    'player',
    undefined,
    'pass1234',
  );
  // The host backgrounds the app (WhatsApp invite) — JS timers freeze,
  // presence stops. The node keeps its frozen lastSeen.
  host.disconnect();
  advance(4 * 60_000); // 4 minutes later the guest opens the app…

  const guest = newClient();
  await guest.connect();
  let joinError: string | null = null;
  let joined: Awaited<ReturnType<typeof guest.join>> | null = null;
  try {
    joined = await guest.join('الضيف', 'player', undefined, 'pass1234');
    await settle();
  } catch (e) {
    joinError = e instanceof Error ? e.message : String(e);
  }

  expect(
    'guest join SUCCEEDS against a host-quiet room (old code deleted the node and threw «لا توجد غرفة»)',
    joinError === null && joined !== null,
    joinError ?? `memberId=${joined?.type}`,
  );
  expect(
    'the room node is STILL ALIVE after the join (old code: DELETED)',
    roomNode('pass1234') !== null,
  );
  expect(
    'the guest landed inside the host’s room (right host, right name)',
    joined !== null &&
      joined.room.hostId === created.memberId &&
      joined.room.name === 'سينما الجمعة',
  );
  // The frozen host must still be joinable-back: peek (restore banner).
  const peeked = await host.peek('pass1234');
  expect(
    'peek keeps answering while the node exists (the host’s one-tap return banner survives)',
    peeked !== null && peeked.name === 'سينما الجمعة',
  );
}

/* ============================================ 2. A GUEST'S POLL NEVER KILLS */

console.log('\n2) GUEST POLL — host goes quiet AFTER the guest is inside');
{
  const host = newClient();
  await host.connect();
  await host.create('غرفة', 'المضيف', undefined, 'player', undefined, 'pass2222');
  const guest = newClient();
  await guest.connect();
  await guest.join('الضيف', 'player', undefined, 'pass2222');
  await settle();

  host.disconnect(); // backgrounded mid-session
  advance(4 * 60_000); // past the old 3-minute host grace

  const events: string[] = [];
  guest.subscribe((msg) => events.push(msg.type));
  await inner(guest).poll();
  await inner(guest).poll();

  expect(
    'the guest’s poll does NOT delete the room (old code: DELETE + «انتهت الغرفة»)',
    roomNode('pass2222') !== null,
  );
  expect(
    'no «ended» was broadcast to the guest',
    !events.includes('ended'),
    `events=${JSON.stringify(events)}`,
  );
  expect(
    'the guest’s poller is still running (not stopped)',
    (guest as unknown as { connected: boolean }).connected === true,
  );
}

/* ==================================================== 3. THE JANITOR GATE */

console.log('\n3) JANITOR — a member-silent room is only dead after 1 hour');
{
  const host = newClient();
  await host.connect();
  await host.create('غرفة', 'المضيف', undefined, 'player', undefined, 'pass3333');
  host.disconnect();
  advance(10 * 60_000); // 10 min of total silence (mid-invite!)

  const stranger = newClient(); // any client that connects schedules this sweep
  await stranger.connect();
  await inner(stranger).sweepDeadRooms();
  expect(
    'a 10-minute-quiet room SURVIVES the sweeper (old code: reaped at 3 min)',
    roomNode('pass3333') !== null,
  );

  advance(51 * 60_000); // total silence now 61 min
  await inner(stranger).sweepDeadRooms();
  expect(
    'a 1-hour-abandoned room IS reaped (janitor still works)',
    roomNode('pass3333') === null,
  );
}

/* ================================================== 4. GUEST TRASH-DELETE */

console.log('\n4) GUEST TRASH — a guest-side delete cannot kill a quiet-host room');
{
  const host = newClient();
  await host.connect();
  await host.create('غرفة', 'المضيف', undefined, 'player', undefined, 'pass4444');
  host.disconnect();
  advance(5 * 60_000); // host quiet 5 min, node alive

  const guest = newClient();
  await guest.connect();
  expect(
    'deleteRoom(asHost=false) refuses at 5 min of quiet (old code: deleted the live node)',
    (await guest.deleteRoom('pass4444', false)) === false,
  );
  expect('the room node survived the guest trash attempt', roomNode('pass4444') !== null);

  advance(56 * 60_000); // total silence now 61 min
  expect(
    'deleteRoom(asHost=false) cleans a truly abandoned room',
    (await guest.deleteRoom('pass4444', false)) === true,
  );
}

/* ========================================== 5. CREATE OVER A LIVE-ISH ROOM */

console.log('\n5) PASSWORD TAKEOVER — a room with a live guest is not stealable');
{
  const host = newClient();
  await host.connect();
  await host.create('غرفة', 'المضيف', undefined, 'player', undefined, 'pass5555');
  host.disconnect();

  const guest = newClient();
  await guest.connect();
  await guest.join('الضيف', 'player', undefined, 'pass5555'); // LIVE member
  await settle();

  advance(4 * 60_000); // host quiet 4 min, guest just joined
  await inner(guest).heartbeatPresence(); // guest presence stays fresh

  const third = newClient();
  await third.connect();
  let tookOver = false;
  let errorMessage: string | null = null;
  try {
    await third.create('غرفة ثانية', 'مستخدم ثالث', undefined, 'player', undefined, 'pass5555');
    tookOver = true;
  } catch (e) {
    errorMessage = e instanceof Error ? e.message : String(e);
  }
  expect(
    'create() with a taken password refuses while ANY member is live (old code: deleted the node out from under the guest)',
    tookOver === false,
  );
  // The Node harness has no RN locale, so i18n serves English; both
  // phrasings are the same passTaken message.
  expect(
    'the refusal is the «مستخدمة / live room» passTaken message',
    !!errorMessage && (errorMessage.includes('مستخدمة') || errorMessage.includes('live room')),
    errorMessage ?? '',
  );
  const node = roomNode('pass5555');
  expect(
    'the original room node is intact (host + guest untouched)',
    node !== null && typeof (node as { hostId?: string }).hostId === 'string',
  );
}

/* ================================================= 6. HOST-LEAVE HEIR WINDOW */

console.log('\n6) HOST LEAVES — a 40-second-quiet guest inherits instead of dying');
{
  const host = newClient();
  await host.connect();
  const created = await host.create('غرفة', 'المضيف', undefined, 'player', undefined, 'pass6666');
  const guest = newClient();
  await guest.connect();
  const joined = await guest.join('الضيف', 'player', undefined, 'pass6666');
  await settle();

  advance(40_000); // the guest backgrounded 40 s (old heir window: 30 s)
  await host.leave(); // host steps out

  const node = roomNode('pass6666');
  expect(
    'the room SURVIVED the host leave (old code: no heir within 30 s → node deleted)',
    node !== null,
  );
  expect(
    'the quiet guest INHERITED the host seat',
    node !== null && (node as { hostId?: string }).hostId === joined.memberId,
  );
}

/* ==================================================== 7. CLOCK-SKEWED GUEST */

console.log('\n7) CLOCK SKEW — a 5-minute-off handset must not kill, and must LEARN its skew');
{
  serverNowMs = fakeNow - 5 * 60_000; // server 5 min behind this device
  const host = newClient();
  await host.connect();
  await host.create('غرفة', 'المضيف', undefined, 'player', undefined, 'pass7777');
  await inner(host).heartbeatPresence(); // LIVE host — but server-stamped

  const guest = newClient();
  await guest.connect();
  let joinError: string | null = null;
  try {
    await guest.join('الضيف', 'player', undefined, 'pass7777');
    await settle();
  } catch (e) {
    joinError = e instanceof Error ? e.message : String(e);
  }
  expect(
    'a 5-min-skewed guest joins a LIVE host fine (old code: fresh host read as dead → node DELETED)',
    joinError === null,
    joinError ?? '',
  );
  expect('the room node is still alive', roomNode('pass7777') !== null);

  await inner(guest).heartbeatPresence();
  await inner(guest).poll();
  const skew = guest.getServerSkewMs();
  expect(
    'the guest LEARNED its skew (old sampler discarded samples beyond ±2 min)',
    Math.abs(Math.abs(skew) - 5 * 60_000) <= 30_000,
    `skew=${skew}ms`,
  );
  serverNowMs = fakeNow; // restore lockstep for later checks
}

/* ======================================================= 8. SOURCE LAWS */

console.log('\n8) SOURCE LAWS — the v1.0.1 law is pinned in the source');
{
  const src = readFileSync('src/party/FirebasePartyClient.ts', 'utf8');
  const slice = (from: string, to: string): string => {
    const a = src.indexOf(from);
    const b = src.indexOf(to, a);
    return a >= 0 && b > a ? src.slice(a, b) : '';
  };

  expect(
    'the abandonment window constant exists (1 hour)',
    /ROOM_ABANDONED_MS\s*=\s*60 \* 60 \* 1000/.test(src),
  );
  expect(
    'join() no longer deletes the room on a quiet host',
    !slice('async join(', 'async peek(').includes("'DELETE'"),
  );
  expect(
    'handleSnapshot() no longer deletes the room on a quiet host',
    !slice('private handleSnapshot(', 'private maxChatAt(').includes("'DELETE'"),
  );
  expect(
    'the skew sampler no longer discards big samples',
    !slice('SERVER-CLOCK SKEW MEASUREMENT', 'if (snap == null)').includes('120_000'),
  );
  expect(
    'every liveness read runs on skew-corrected server time (serverNowMs used across the gates)',
    (src.match(/this\.serverNowMs\(\)/g) ?? []).length >= 6,
  );
  expect(
    'host-leave heirs are searched within HOST_GRACE_MS (not the 30 s presence window)',
    slice('private async leaveRoom(', 'async endRoom(').includes('HOST_GRACE_MS'),
  );
}

/* ---------------------------------------------------------------- wrap-up */
};

void main().then(() => {
  Date.now = DateNow;
  console.log(
    `\n${failed === 0 ? 'ALL PASSED' : 'FAILURES'} (${passed} passed, ${failed} failed)`,
  );
  if (failed > 0) process.exit(1);
});
