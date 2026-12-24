/**
 * v1.0.9 REGRESSION SUITE — THE REAL QUALITY (الجودة الحقيقة)
 * (the «الاجنبي بينجلب و لكن في ركاكة بالبحث… ما بحصل دائماً على جودات
 *  متعددة، و لا أدري إن كانت ميزة التحميل للأمام تعمل» report, Lucy
 *  screenshot: Vidrock ×5, a single 808p row + one anonymous Auto row).
 *
 * The live Lucy audit (scripts/diag-english-e2e.ts, 2026-12-24) found the
 * truth on the wire: vidrock served FIVE HLS entries and one of them
 * (Nova) hid a 2160/1080/720/360 ladder — but every entry surfaced as a
 * quality-0 "Auto" row, so neither the sheet nor the drawer could tell
 * the user which server carried 4K. The auto-play probe then took the
 * first tie-break winner (a single-808p master) and the user lived on
 * one quality.
 *
 * THE v1.0.9 LAWS UNDER TEST:
 *   1. THE LADDER PEEK — every HLS link's playlist is read once at
 *      resolve time; the link carries its real best rung (`quality`) and
 *      its ladder floor (`ladderMinHeight`); a media playlist falls to
 *      the URL height hint; a silent peek stays Auto (vidrock.ts,
 *      embedServers.ts, hlsVariants.ts).
 *   2. THE LADDER FLOOR — orderForStart sorts a peeked master by its
 *      LOWEST rung (ABR starts conservative and climbs: «البدء
 *      بالمنخفضة» honored while the whole ladder rides along).
 *   3. THE FOREIGN BACKGROUND HARVEST — a foreign walk that gates
 *      healthy at wave 1 keeps filling the sheet from the never-run
 *      wave-2 lanes AFTER the walk returns (playback never waits);
 *      Arabic content never harvests.
 *   4. THE PAUSE-CUSHION LAW — ExoPlayer's maxBufferMs (the ceiling it
 *      reads ahead to while paused) is RAM-aware and NEVER inverts
 *      below the forward-buffer setting (the old cap made every setting
 *      above 75s a silent lie).
 *
 * Run: npx tsx scripts/test-foreign-quality-v109.ts
 */

/* ── the repo-standard Node harness dance (test-room-survival-v101):
 * AsyncStorage and react-native must be shimmed in require.cache
 * BEFORE any app module is required. ──────────────────────────────────── */
const asStore = new Map<string, string>();
const asShim = {
  getItem: async (k: string) => asStore.get(k) ?? null,
  setItem: async (k: string, v: string) => void asStore.set(k, v),
  removeItem: async (k: string) => void asStore.delete(k),
};
const asPath = require.resolve('@react-native-async-storage/async-storage');
require.cache[asPath] = {
  id: asPath, filename: asPath, loaded: true, exports: asShim,
} as unknown as (typeof require.cache)[string];
const rnPath = require.resolve('react-native');
require.cache[rnPath] = {
  id: rnPath, filename: rnPath, loaded: true,
  exports: new Proxy(
    {},
    { get: () => () => ({ addEventListener: () => ({ remove: () => {} }), removeEventListener: () => {} }) },
  ),
} as unknown as (typeof require.cache)[string];

const registry = require('../src/providers/registry');
const { vidrockProvider } = require('../src/providers/english/vidrock');
const { orderForStart } = registry;
const {
  toAndroidBufferConfig,
} = require('../src/utils/playerBufferConfig');
const {
  getPauseCushionCapSeconds,
} = require('../src/utils/deviceRecommendations');
const {
  peekHlsQuality,
  qualityHintFromUrl,
} = require('../src/utils/hlsVariants');
import type {
  ExtractorLink,
  TmdbMeta,
  Provider,
} from '../src/providers/types';

let failed = 0;
let passed = 0;
const expect = (label: string, got: unknown, want: unknown) => {
  const ok = got === want;
  if (ok) passed += 1;
  else failed += 1;
  console.log(
    `${ok ? 'PASS' : 'FAIL'} | ${label} => ${String(got)} (want ${String(want)})`,
  );
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/* ── the gate probe fake ─────────────────────────────────────────────── */
let probePlan: (
  links: ExtractorLink[],
  callIndex: number,
) => ExtractorLink | null = () => null;
registry.setGateProbeForTests(
  async (links: ExtractorLink[], _budget?: number) =>
    probePlan(links, 0) as Promise<ExtractorLink | null>,
);

/* ═══════════════════════════════════════════════════════════════════════
 * A. THE LADDER PEEK — the real vidrock code against a fake wire
 * ═══════════════════════════════════════════════════════════════════ */

/** Encrypt a URL the way vidrock's API does (AES-256-GCM, the real key,
 *  urlsafe base64 of nonce||ciphertext||tag). */
const { gcm } = require('@noble/ciphers/aes.js');
const { utf8ToBytes, randomBytes } = require('@noble/ciphers/utils.js');
const encryptLikeVidrock = (url: string): string => {
  const key = Buffer.from(
    '7f3e9c2a8b5d1f4e6a9c3b7d2e5f8a1c4b6d9e2f5a8c1b4d7e9f2a5c8b1d4e7f',
    'hex',
  );
  const nonce = randomBytes(12);
  const ct = gcm(key, nonce).encrypt(utf8ToBytes(url));
  const packed = Buffer.concat([nonce, ct]);
  return packed
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
};

const MASTER_NOVA = [
  '#EXTM3U',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aac",URI="audio.m3u8"',
  '#EXT-X-STREAM-INF:BANDWIDTH=15000000,RESOLUTION=3840x2160,CODECS="avc1.640033,mp4a.40.2",AUDIO="aac"',
  '2160p/index.m3u8',
  '#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2",AUDIO="aac"',
  '1080p/index.m3u8',
  '#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1280x720,CODECS="avc1.64001f,mp4a.40.2",AUDIO="aac"',
  '720p/index.m3u8',
  '#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360,CODECS="avc1.64000d,mp4a.40.2",AUDIO="aac"',
  '360p/index.m3u8',
].join('\n');

const MASTER_808 = [
  '#EXTM3U',
  '#EXT-X-STREAM-INF:BANDWIDTH=2200000,RESOLUTION=1436x808,CODECS="avc1.64001f"',
  'index.m3u8',
].join('\n');

const MEDIA_720 = [
  '#EXTM3U',
  '#EXT-X-TARGETDURATION:6',
  '#EXTINF:6.0,',
  'seg-1.ts',
  '#EXT-X-ENDLIST',
].join('\n');

/** Fake the WHOLE wire (the API + the peeks) by swapping global fetch. */
const installFakeWire = (
  routes: Record<string, { status?: number; body: string }>,
): (() => void) => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL | Request) => {
    const u = typeof url === 'string' ? url : url.toString();
    for (const [prefix, route] of Object.entries(routes)) {
      if (u.startsWith(prefix)) {
        return new Response(route.body, {
          status: route.status ?? 200,
        }) as unknown as Response;
      }
    }
    return new Response('not found', { status: 404 }) as unknown as Response;
  }) as typeof fetch;
  return () => {
    globalThis.fetch = origFetch;
  };
};

const lucyMeta: TmdbMeta = {
  tmdbId: 240832,
  imdbId: null,
  title: 'Lucy',
  englishTitle: 'Lucy',
  originalTitle: 'Lucy',
  originalLanguage: 'en',
  year: 2014,
  mediaType: 'movie',
  seasonName: '',
  altTitles: ['Lucy'],
  castNames: [],
} as unknown as TmdbMeta;

const salmaMeta: TmdbMeta = {
  tmdbId: 250213,
  imdbId: null,
  title: 'سلمى',
  arabicTitle: 'سلمى',
  englishTitle: 'Salma',
  originalTitle: 'سلمى',
  originalLanguage: 'ar',
  year: 2026,
  mediaType: 'tv',
  season: 1,
  episode: 88,
  seasonName: 'الموسم الأول',
  altTitles: ['سلمى'],
  castNames: ['ممثل'],
} as unknown as TmdbMeta;

/* ── the fake fleet (the walk tests) ─────────────────────────────────── */
const executed = new Set<string>();
const fakeProvider = (
  id: string,
  kind: Provider['kind'],
  resolveTmdb: (
    meta: TmdbMeta,
    onLink: (link: ExtractorLink) => void,
  ) => Promise<void>,
): Provider =>
  ({
    id,
    name: id,
    lang: 'en',
    mainUrl: 'https://fake.example',
    priority: 9,
    ...(kind ? { kind } : {}),
    search: async () => [],
    load: async () => null,
    loadLinks: async () => {},
    resolveTmdb,
  }) as Provider;

const lane = (
  id: string,
  kind: Provider['kind'],
  ms: number,
  links: () => ExtractorLink[],
): Provider =>
  fakeProvider(id, kind, async (_meta, onLink) => {
    executed.add(id);
    await sleep(ms);
    for (const l of links()) onLink(l);
  });

const link = (
  source: string,
  quality: number,
  extra: Partial<ExtractorLink> = {},
): ExtractorLink =>
  ({
    source,
    name: source,
    url: `https://fake.example/${source}-${quality}.mp4`,
    type: 'mp4',
    quality,
    language: 'en',
    ...extra,
  }) as ExtractorLink;

const runWalk = async (opts: {
  meta: TmdbMeta;
  providers: Provider[];
  plan: (links: ExtractorLink[]) => ExtractorLink | null;
  settleMs: number;
  hedgeMs?: number;
}): Promise<{
  result: { links: ExtractorLink[] };
  lastAll: ExtractorLink[];
  lastProgress: { providerId: string; status: string; linkCount: number }[];
}> => {
  executed.clear();
  probePlan = opts.plan;
  registry.setActiveProvidersForTest(opts.providers);
  registry.setProviderBudgetsForTests(null);
  registry.setHedgeDelayForTests(opts.hedgeMs ?? 60_000);
  let lastAll: ExtractorLink[] = [];
  let lastProgress: {
    providerId: string;
    status: string;
    linkCount: number;
  }[] = [];
  const result = await registry.resolveAllLinks(opts.meta, {
    onLink: (_l: ExtractorLink, all: ExtractorLink[]) => {
      lastAll = all;
    },
    onProgress: (p: typeof lastProgress) => {
      lastProgress = p;
    },
  });
  await sleep(opts.settleMs);
  return { result, lastAll, lastProgress };
};

/* ═══════════════════════════════════════════════════════════════════ */

const main = async (): Promise<void> => {
  console.log('\n--- A. THE LADDER PEEK (the real vidrock code, fake wire) ---');
  {
    const restoreWire = installFakeWire({
      'https://vidrock.net/api/movie/240832': {
        body: JSON.stringify({
          Nova: {
            url: encryptLikeVidrock('https://cdn-a.example/nova.m3u8'),
            language: 'English',
            flag: 'us',
          },
          Astra: {
            url: encryptLikeVidrock('https://cdn-b.example/astra.m3u8'),
            language: 'English',
            flag: 'us',
          },
          Lyra: {
            url: encryptLikeVidrock(
              'https://cdn-c.example/hls/abc/720/index_287.m3u8?Expires=1798136469',
            ),
            language: 'English',
            flag: 'us',
          },
          Elara: {
            url: encryptLikeVidrock('https://cdn-d.example/elara.m3u8'),
            language: 'German',
            flag: 'de',
          },
        }),
      },
      'https://cdn-a.example/nova.m3u8': { body: MASTER_NOVA },
      'https://cdn-b.example/astra.m3u8': { body: MASTER_808 },
      // Lyra's media playlist: a single rendition, no ladder to read.
      'https://cdn-c.example/hls/abc/720/index_287.m3u8': {
        body: MEDIA_720,
      },
      // Elara's CDN is down: the peek stays silent.
      'https://cdn-d.example/elara.m3u8': { status: 404, body: 'gone' },
    });
    const links: ExtractorLink[] = [];
    await vidrockProvider.resolveTmdb(lucyMeta, (l) => links.push(l));
    restoreWire();

    const nova = links.find((l) => l.name.startsWith('Nova'));
    const astra = links.find((l) => l.name.startsWith('Astra'));
    const lyra = links.find((l) => l.name.startsWith('Lyra'));
    const elara = links.find((l) => l.name.startsWith('Elara'));

    expect('A1. Nova surfaces with its REAL best rung (2160)', nova?.quality, 2160);
    expect('A2. Nova carries the ladder floor (360) for START-LOW', nova?.ladderMinHeight, 360);
    expect('A3. Nova’s name tells the range', nova?.name, 'Nova (Vidrock) · 360–2160p');
    expect('A4. Astra’s single non-standard rung is read from RESOLUTION (808)', astra?.quality, 808);
    expect('A5. a single-rung master has no ladder floor', astra?.ladderMinHeight, undefined);
    expect('A6. Lyra’s media playlist falls to the URL height hint (720)', lyra?.quality, 720);
    expect('A7. the silent peek (dead CDN) stays Auto — no lie', elara?.quality, 0);
    expect('A8. Elara keeps the Auto name (تلقائي)', elara?.name, 'Elara (Vidrock) · تلقائي');
  }

  console.log('\n--- B. THE URL HINT — standard rungs only, query stripped ---');
  {
    expect(
      'B1. …/720/index_287.m3u8 → 720',
      qualityHintFromUrl('https://x.example/hls/abc/720/index_287.m3u8?Expires=1'),
      720,
    );
    expect(
      'B2. _480p.m3u8 → 480',
      qualityHintFromUrl('https://x.example/movie_480p.m3u8'),
      480,
    );
    expect(
      'B3. no standard rung in the path → 0 (never a guess)',
      qualityHintFromUrl('https://x.example/bigtits.m3u8'),
      0,
    );
    expect(
      'B4. 808 in the path is NOT a standard rung → 0 (the peek reads it instead)',
      qualityHintFromUrl('https://x.example/808/index.m3u8'),
      0,
    );
  }

  console.log(
    '\n--- C. THE LADDER FLOOR (START-LOW kept: ladders order by their lowest rung) ---',
  );
  {
    const novaLadder = link('vidrock', 2160, {
      type: 'hls',
      url: 'https://x.example/nova.m3u8',
      ladderMinHeight: 360,
    });
    const single808 = link('astra', 808, {
      type: 'hls',
      url: 'https://x.example/astra.m3u8',
    });
    const single720 = link('lyra', 720, {
      type: 'hls',
      url: 'https://x.example/lyra.m3u8',
    });
    const unknown = link('elara', 0, {
      type: 'hls',
      url: 'https://x.example/elara.m3u8',
    });
    const ordered = orderForStart(
      [single808, novaLadder, unknown, single720],
      'ar',
    );
    expect(
      'C1. the 360-floor ladder leads — ABR starts low, the whole ladder rides',
      ordered[0]?.url,
      novaLadder.url,
    );
    expect('C2. then the concrete 720 single', ordered[1]?.url, single720.url);
    expect('C3. then the 808 single', ordered[2]?.url, single808.url);
    expect('C4. the unread master still sinks below every rung', ordered[3]?.url, unknown.url);
  }

  console.log(
    '\n--- D. THE FOREIGN BACKGROUND HARVEST (never-run wave 2 fills the sheet after the walk) ---',
  );
  {
    // vidrock answers healthy in 30ms — faster than the hedge (disabled:
    // hedgeMs 60s), so wave 2 never even stages. The harvest must run the
    // embed lane LIVE after the walk returns.
    const outcome = await runWalk({
      meta: lucyMeta,
      providers: [
        lane('vidrock', undefined, 30, () => [link('vidrock', 2160)]),
        lane('embed:rive', 'embed-server', 120, () => [link('embed:rive', 1080)]),
        lane('open:archive', undefined, 50, () => [link('open:archive', 480)]),
      ],
      plan: (links) => links.find((l) => l.source === 'vidrock') ?? null,
      settleMs: 300,
    });

    expect(
      'D1. the walk returned vidrock alone (playback never waits for the fleet)',
      outcome.result.links.length,
      1,
    );
    expect(
      'D2. THE HARVEST: the embed lane ran AFTER the walk (sheet keeps filling)',
      executed.has('embed:rive'),
      true,
    );
    expect(
      'D3. its row merged into the live list via onLink',
      outcome.lastAll.some((l) => l.source === 'embed:rive'),
      true,
    );
    expect(
      'D4. wave 3 (open hosts) is deliberately NOT harvested — content-blind by title',
      executed.has('open:archive'),
      false,
    );
    expect(
      'D5. the returned snapshot keeps ONE link (the harvest is background-only)',
      outcome.result.links.length,
      1,
    );
    expect(
      'D6. the harvested lane settles done (no stuck counter)',
      outcome.lastProgress.find((p) => p.providerId === 'embed:rive')?.status,
      'done',
    );
  }

  console.log(
    '\n--- E. THE ARABIC GUARD — the quarantine world never harvests ---',
  );
  {
    const outcome = await runWalk({
      meta: salmaMeta,
      providers: [
        lane('arabseed', undefined, 30, () => [link('arabseed', 720)]),
        lane('dailymotion', undefined, 120, () => [link('dailymotion', 480)]),
        lane('youtube', undefined, 50, () => []),
      ],
      plan: (links) => links.find((l) => l.source === 'arabseed') ?? null,
      settleMs: 300,
    });
    expect(
      'E1. Arabic happy path: walk ends with عرب سيد alone',
      outcome.result.links.length,
      1,
    );
    expect(
      'E2. NO harvest behind a healthy wave 1 — Dailymotion never ran',
      executed.has('dailymotion'),
      false,
    );
    expect(
      'E3. YouTube never ran either (the airtight law, untouched)',
      executed.has('youtube'),
      false,
    );
  }

  console.log(
    '\n--- F. THE PAUSE-CUSHION LAW (the «التحميل للأمام» report) ---',
  );
  {
    const gb = (n: number) => n * 1024 ** 3;
    expect('F1. pause cushion cap: unknown RAM → 5 min', getPauseCushionCapSeconds(null), 300);
    expect('F2. pause cushion cap: 2 GB → 3 min', getPauseCushionCapSeconds(gb(2)), 180);
    expect('F3. pause cushion cap: 4 GB → 5 min', getPauseCushionCapSeconds(gb(4)), 300);
    expect('F4. pause cushion cap: 8 GB → 10 min', getPauseCushionCapSeconds(gb(8)), 600);

    const c30 = toAndroidBufferConfig(30, false, 180);
    expect('F5. 30s setting on a 2 GB device: cushion 120s (×4 under the cap)', c30.maxBufferMs, 120_000);
    const c60 = toAndroidBufferConfig(60, false, 300);
    expect('F6. 60s setting on a 4 GB device: cushion 240s (×4 under the cap)', c60.maxBufferMs, 240_000);
    const c100 = toAndroidBufferConfig(100, false, 300);
    expect('F7. 100s setting: cushion capped at 300s', c100.maxBufferMs, 300_000);
    // THE INVERSION FIX — the old law returned max(300s, 50s) = 300s
    // here: BELOW the 600s setting, so nobody could ever buffer more
    // than 5 minutes ahead whatever the setting said.
    const c600 = toAndroidBufferConfig(600, false, 180);
    expect('F8. THE FIX: a 600s setting is honored in full (was silently 300s)', c600.maxBufferMs, 600_000);
    expect('F9. min ≤ max always (600s setting)', c600.minBufferMs <= c600.maxBufferMs, true);
    const c10 = toAndroidBufferConfig(10, false, 180);
    expect('F10. the smallest setting (10s) still cushions ×4 (40s)', c10.maxBufferMs, 40_000);
    const live = toAndroidBufferConfig(60, true, 300);
    expect('F11. the LIVE law survives: live never rides the disk cache', live.cacheSizeMB, 0);
    expect('F12. VOD keeps the disk cache', toAndroidBufferConfig(60, false, 300).cacheSizeMB, 200);
    expect(
      'F13. the v4.6.3 load-control equality: live and VOD share the load numbers',
      live.maxBufferMs === toAndroidBufferConfig(60, false, 300).maxBufferMs,
      true,
    );
  }

  /* ── teardown ─────────────────────────────────────────────────────── */
  registry.setActiveProvidersForTest(null);
  registry.setGateProbeForTests(null);
  registry.setHedgeDelayForTests(4_000);

  console.log(
    `\n${failed === 0 ? 'ALL PASS' : 'FAILURES'} | ${passed} passed, ${failed} failed\n`,
  );
  if (failed > 0) process.exit(1);
};

void main().catch((err) => {
  console.error('SUITE CRASHED:', err);
  process.exit(1);
});
