/**
 * v1.0.10 REGRESSION SUITE — THE LOW RUNGS + THE DEEP PROBE
 * (the «تمنيت لو كنت استطعت الحصول على الجودات المنخفضة ايضا» report and
 *  the «سبع أو ثماني محاولات تشغيل… يبحث بين ١٣ نطاق — أليست مبالغة؟»
 *  report).
 *
 * THE v1.0.10 LAWS UNDER TEST:
 *   1. THE WHOLE LADDER RIDES THE LINK — the resolve-time peek keeps
 *      every rung's height (`ladderHeights`), so the quality sheet can
 *      offer the LOW rungs as pickable rows (Lucy's Nova carried 360
 *      all along; the sheet showed 720/4K only).
 *   2. THE RUNG PIN — a ladder-row pick maps onto the real ladder with
 *      `pickRungForPin` (closest rung at-or-below the ask, else the
 *      floor; never a HIGHER rung when one at-or-below exists).
 *   3. THE DEEP HLS PROBE — "healthy" now means "the first media byte
 *      of the first segment of the first rung actually serves": master
 *      → child playlist → segment headers, BEFORE any player is
 *      mounted. A master that answers while its children/segments are
 *      corpses is the false-healthy that fed ExoPlayer 7–8 failed
 *      mounts in a row; it is now a definitive 'dead'. A network error
 *      or the 6s budget running out is 'timeout' (unknown) — never
 *      cached, exactly as the v3.8.2 laws demand.
 *   4. IN-FLIGHT DEDUP + THE WHOLE-LIST RACE — concurrent probes of the
 *      same url share one promise (one wire chain), and
 *      probeFirstHealthy with budget = the whole list reaches the
 *      healthy candidate that the old slices-of-4 walk kept for a
 *      later round (the 13-tier walk is now ONE round).
 *
 * Run: npx tsx scripts/test-ladder-rungs-v1010.ts
 */

/* ── the repo-standard Node harness dance (copied from the v109 suite):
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

const { vidrockProvider } = require('../src/providers/english/vidrock');
const linkHealth = require('../src/providers/linkHealth');
const {
  peekHlsQuality,
  pickRungForPin,
  parseMasterPlaylist,
} = require('../src/utils/hlsVariants');
import type {
  ExtractorLink,
  TmdbMeta,
} from '../src/providers/types';
import type { Variant } from '../src/utils/hlsVariants';

let failed = 0;
let passed = 0;
const expect = (label: string, got: unknown, want: unknown) => {
  const ok = got === want;
  if (ok) passed += 1;
  else failed += 1;
  console.log(
    `${ok ? '  ✔' : '  ✘'} ${label}${ok ? '' : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`,
  );
};
const sleep = (ms: number): Promise<void> =>
  new Promise((r) => setTimeout(r, ms));

/* ── vidrock wire fakes (the v109 suite's recipe) ─────────────────── */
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

/* ── the fake XHR (Node has none; the deep probe is XHR-based) ────── */
interface Route {
  status?: number;
  ct?: string;
  body?: string;
  deferMs?: number;
  error?: boolean;
}
class FakeXHR {
  static instances: FakeXHR[] = [];
  static handler: ((url: string) => Route | undefined) | null = null;
  onreadystatechange: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  readyState = 0;
  status = 0;
  responseText = '';
  url = '';
  aborted = false;
  sentHeaders: Record<string, string> = {};
  private headers: Record<string, string> = {};
  open(_method: string, url: string): void {
    this.url = url;
    FakeXHR.instances.push(this);
  }
  setRequestHeader(name: string, value: string): void {
    this.sentHeaders[name] = value;
  }
  getResponseHeader(name: string): string | null {
    return this.headers[name.toLowerCase()] ?? null;
  }
  abort(): void {
    if (this.aborted) return;
    this.aborted = true;
    this.readyState = 0;
    if (this.onabort) this.onabort();
  }
  send(_body?: unknown): void {
    const route = FakeXHR.handler?.(this.url) ?? {};
    const go = (): void => {
      if (this.aborted) return;
      const r = FakeXHR.handler?.(this.url) ?? {};
      if (r.error) {
        if (this.onerror) this.onerror();
        return;
      }
      this.status = r.status ?? 200;
      this.headers = { 'content-type': r.ct ?? 'application/vnd.apple.mpegurl' };
      this.responseText = r.body ?? '';
      this.readyState = 2;
      if (this.onreadystatechange) this.onreadystatechange();
      if (this.aborted) return; // a readyState-2 verdict aborted the request
      this.readyState = 4;
      if (this.onreadystatechange) this.onreadystatechange();
    };
    if (route.deferMs) setTimeout(go, route.deferMs);
    else go();
  }
}
const installFakeXhr = (handler: (url: string) => Route | undefined): (() => void) => {
  const orig = globalThis.XMLHttpRequest;
  FakeXHR.instances = [];
  FakeXHR.handler = handler;
  globalThis.XMLHttpRequest = FakeXHR as unknown as typeof XMLHttpRequest;
  return () => {
    globalThis.XMLHttpRequest = orig;
    FakeXHR.handler = null;
  };
};
const hlsLink = (url: string, extra: Partial<ExtractorLink> = {}): ExtractorLink =>
  ({
    source: 'vidrock',
    name: url,
    url,
    type: 'hls',
    quality: 0,
    language: 'en',
    ...extra,
  }) as ExtractorLink;

/* ═══════════════════════════════════════════════════════════════════ */

const main = async (): Promise<void> => {
  /* ── A. THE WHOLE LADDER RIDES THE LINK (peek + providers) ─────── */
  console.log('\n--- A. THE WHOLE LADDER RIDES THE LINK ---');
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
        }),
      },
      'https://cdn-a.example/nova.m3u8': { body: MASTER_NOVA },
      'https://cdn-b.example/astra.m3u8': { body: MASTER_808 },
      'https://cdn-c.example/hls/abc/720/index_287.m3u8': { body: MEDIA_720 },
    });
    const links: ExtractorLink[] = [];
    await vidrockProvider.resolveTmdb(lucyMeta, (l) => links.push(l));
    const peek = await peekHlsQuality('https://cdn-a.example/nova.m3u8');
    restoreWire();

    const nova = links.find((l) => l.name.startsWith('Nova'));
    const astra = links.find((l) => l.name.startsWith('Astra'));
    const lyra = links.find((l) => l.name.startsWith('Lyra'));
    expect('A1 Nova resolved', !!nova, true);
    expect(
      'A2 Nova carries the whole ladder, tallest first',
      JSON.stringify(nova?.ladderHeights),
      JSON.stringify([2160, 1080, 720, 360]),
    );
    expect(
      'A3 Nova keeps its floor (1.0.9 law intact)',
      nova?.ladderMinHeight,
      360,
    );
    expect(
      'A4 Astra (single-rung master) carries NO ladderHeights',
      astra?.ladderHeights,
      undefined,
    );
    expect(
      'A5 Lyra (media playlist → URL hint) carries NO ladderHeights',
      lyra?.ladderHeights,
      undefined,
    );

    expect(
      'A6 peek exposes heights directly',
      JSON.stringify(peek?.heights),
      JSON.stringify([2160, 1080, 720, 360]),
    );
  }

  /* ── B. THE RUNG PIN (pure) ─────────────────────────────────────── */
  console.log('\n--- B. THE RUNG PIN (pickRungForPin) ---');
  {
    const ladder: Variant[] = parseMasterPlaylist(
      MASTER_NOVA,
      'https://cdn-a.example/nova.m3u8',
    );
    expect('B1 ladder parsed with 4 rungs', ladder.length, 4);
    expect(
      'B2 pin 360 lands on the 360 rung',
      pickRungForPin(ladder, 360)?.height,
      360,
    );
    expect(
      'B3 pin 720 lands on the 720 rung',
      pickRungForPin(ladder, 720)?.height,
      720,
    );
    expect(
      'B4 pin 480 (no such rung) lands on the rung below, never above',
      pickRungForPin(ladder, 480)?.height,
      360,
    );
    expect(
      'B5 pin 5000 (above the ladder) lands on the tallest rung',
      pickRungForPin(ladder, 5000)?.height,
      2160,
    );
    expect(
      'B6 pin 300 (below the floor) lands on the floor',
      pickRungForPin(ladder, 300)?.height,
      360,
    );
    expect('B7 empty ladder pins nothing', pickRungForPin([], 720), null);
    expect('B8 zero pin pins nothing', pickRungForPin(ladder, 0), null);
    // The pin must survive a re-pin at a different rung on the same
    // ladder without touching the master URI (the audio-group law).
    expect(
      'B9 the pinned rung rides the MASTER playlist (its own uri is a child)',
      pickRungForPin(ladder, 720)?.uri.includes('720p/index.m3u8'),
      true,
    );
  }

  /* ── C. THE DEEP HLS PROBE (fake XHR) ───────────────────────────── */
  console.log('\n--- C. THE DEEP HLS PROBE ---');
  const NOVA = 'https://cdn-a.example/nova.m3u8';
  const NOVA_CHILD = 'https://cdn-a.example/2160p/index.m3u8';
  const NOVA_SEG = 'https://cdn-a.example/2160p/seg-1.ts';

  // C1 — the full healthy chain.
  {
    const restoreXhr = installFakeXhr((url) => {
      if (url === NOVA) return { body: MASTER_NOVA };
      if (url === NOVA_CHILD) return { body: MEDIA_720 };
      if (url === NOVA_SEG) return { status: 206, ct: 'video/mp2t' };
      return undefined;
    });
    const v = await linkHealth.probeLinkDetailed(hlsLink(NOVA));
    expect('C1 healthy chain → ok', v.reason, 'ok');
    const chainXhrs = FakeXHR.instances.length;
    expect('C1b the chain walked master → child → segment (3 XHRs)', chainXhrs, 3);
    expect(
      'C1c the segment probe carried the Range header',
      FakeXHR.instances.some((x) => x.url === NOVA_SEG && x.sentHeaders.Range === 'bytes=0-2047'),
      true,
    );
    // The verdict is cached — a second probe costs no wire.
    const again = await linkHealth.probeLinkDetailed(hlsLink(NOVA));
    expect('C1d cached verdict stays ok', again.reason, 'ok');
    expect('C1e no new XHR for the cached verdict', FakeXHR.instances.length, chainXhrs);
    // markLinkDead forces a fresh deep verdict.
    linkHealth.markLinkDead(NOVA);
    const refreshed = await linkHealth.probeLinkDetailed(hlsLink(NOVA));
    expect('C1f markLinkDead re-verdicts from the wire', refreshed.reason, 'ok');
    expect('C1g the re-verdict paid the chain again', FakeXHR.instances.length, chainXhrs + 3);
    linkHealth.clearProbeVerdicts();
    restoreXhr();
  }

  // C2 — THE false-healthy corpse: master answers, child 404s.
  {
    const restoreXhr = installFakeXhr((url) => {
      if (url === NOVA) return { body: MASTER_NOVA };
      if (url === NOVA_CHILD) return { status: 404, body: 'gone' };
      return undefined;
    });
    const v = await linkHealth.probeLinkDetailed(hlsLink(NOVA));
    expect('C2 master-alive/child-dead → dead (was the false-healthy)', v.reason, 'dead');
    linkHealth.clearProbeVerdicts();
    restoreXhr();
  }

  // C3 — master and child answer, the SEGMENT is the corpse.
  {
    const restoreXhr = installFakeXhr((url) => {
      if (url === NOVA) return { body: MASTER_NOVA };
      if (url === NOVA_CHILD) return { body: MEDIA_720 };
      if (url === NOVA_SEG) return { status: 404, body: 'gone' };
      return undefined;
    });
    const v = await linkHealth.probeLinkDetailed(hlsLink(NOVA));
    expect('C3 master+child alive/segment dead → dead', v.reason, 'dead');
    linkHealth.clearProbeVerdicts();
    restoreXhr();
  }

  // C4 — the master answers HTML (the challenge-page shape).
  {
    const restoreXhr = installFakeXhr((url) => {
      if (url === NOVA) return { ct: 'text/html', body: '<html>challenge</html>' };
      return undefined;
    });
    const v = await linkHealth.probeLinkDetailed(hlsLink(NOVA));
    expect('C4 HTML master → dead', v.reason, 'dead');
    linkHealth.clearProbeVerdicts();
    restoreXhr();
  }

  // C5 — a segment answering HTML behind 200/206.
  {
    const restoreXhr = installFakeXhr((url) => {
      if (url === NOVA) return { body: MASTER_NOVA };
      if (url === NOVA_CHILD) return { body: MEDIA_720 };
      if (url === NOVA_SEG) return { ct: 'text/html', body: '<html>parked</html>' };
      return undefined;
    });
    const v = await linkHealth.probeLinkDetailed(hlsLink(NOVA));
    expect('C5 HTML segment → dead', v.reason, 'dead');
    linkHealth.clearProbeVerdicts();
    restoreXhr();
  }

  // C6 — a network error anywhere is UNKNOWN, never cached as dead.
  {
    const restoreXhr = installFakeXhr((url) => {
      if (url === NOVA) return { error: true };
      return undefined;
    });
    const v = await linkHealth.probeLinkDetailed(hlsLink(NOVA));
    expect('C6 network error → timeout (unknown)', v.reason, 'timeout');
    // A timeout is never cached: fix the wire, the same link answers ok.
    FakeXHR.handler = (url) => {
      if (url === NOVA) return { body: MASTER_NOVA };
      if (url === NOVA_CHILD) return { body: MEDIA_720 };
      if (url === NOVA_SEG) return { status: 206, ct: 'video/mp2t' };
      return undefined;
    };
    const retry = await linkHealth.probeLinkDetailed(hlsLink(NOVA));
    expect('C6b the timeout was not cached — the retry answers from the wire', retry.reason, 'ok');
    linkHealth.clearProbeVerdicts();
    restoreXhr();
  }

  // C7 — the link URL is itself a MEDIA playlist: its first segment is
  // probed directly (no child hop).
  {
    const MEDIA_URL = 'https://cdn-c.example/hls/abc/720/index_287.m3u8';
    const MEDIA_SEG = 'https://cdn-c.example/hls/abc/720/seg-1.ts';
    const restoreXhr = installFakeXhr((url) => {
      if (url === MEDIA_URL) return { body: MEDIA_720 };
      if (url === MEDIA_SEG) return { status: 206, ct: 'video/mp2t' };
      return undefined;
    });
    const v = await linkHealth.probeLinkDetailed(hlsLink(MEDIA_URL));
    expect('C7 media-playlist link probes its own segment → ok', v.reason, 'ok');
    expect('C7b two XHRs only (playlist + segment)', FakeXHR.instances.length, 2);
    linkHealth.clearProbeVerdicts();
    restoreXhr();
  }

  // C8 — a nested master gets ONE extra hop; a third level is dead.
  {
    const restoreXhr = installFakeXhr((url) => {
      if (url === NOVA) return { body: MASTER_NOVA };
      if (url === NOVA_CHILD) {
        // A nested master: its own first variant is the media playlist.
        return { body: MASTER_808.replace('index.m3u8', 'nested/index.m3u8') };
      }
      if (url === 'https://cdn-a.example/2160p/nested/index.m3u8') {
        return { body: MEDIA_720 };
      }
      if (url === NOVA_SEG) return { status: 206, ct: 'video/mp2t' };
      if (url === 'https://cdn-a.example/2160p/nested/seg-1.ts') {
        return { status: 206, ct: 'video/mp2t' };
      }
      return undefined;
    });
    const v = await linkHealth.probeLinkDetailed(hlsLink(NOVA));
    expect('C8 nested master resolves through its own variant → ok', v.reason, 'ok');
    linkHealth.clearProbeVerdicts();
    restoreXhr();
  }

  // C9 — the direct-file lane is untouched (verdict at HEADERS, abort
  // before the body; the v2.6.26 law).
  {
    const MP4 = 'https://cdn.example/movie.mp4';
    const restoreXhr = installFakeXhr((url) => {
      if (url === MP4) return { status: 206, ct: 'video/mp4' };
      return undefined;
    });
    const v = await linkHealth.probeLinkDetailed(
      ({ source: 'x', name: MP4, url: MP4, type: 'mp4', quality: 720, language: 'en' }) as ExtractorLink,
    );
    expect('C9 direct file → ok at HEADERS', v.reason, 'ok');
    expect('C9b one XHR for the file lane', FakeXHR.instances.length, 1);
    linkHealth.clearProbeVerdicts();
    restoreXhr();
  }

  /* ── D. IN-FLIGHT DEDUP + THE WHOLE-LIST RACE ───────────────────── */
  console.log('\n--- D. DEDUP + THE WHOLE-LIST RACE ---');
  // D1 — concurrent probes of the same url share ONE wire chain.
  {
    const restoreXhr = installFakeXhr((url) => {
      if (url === NOVA) return { body: MASTER_NOVA, deferMs: 25 };
      if (url === NOVA_CHILD) return { body: MEDIA_720, deferMs: 25 };
      if (url === NOVA_SEG) return { status: 206, ct: 'video/mp2t', deferMs: 25 };
      return undefined;
    });
    const p1 = linkHealth.probeLinkDetailed(hlsLink(NOVA));
    const p2 = linkHealth.probeLinkDetailed(hlsLink(NOVA));
    const p3 = linkHealth.probeLinkDetailed(hlsLink(NOVA));
    const [v1, v2, v3] = await Promise.all([p1, p2, p3]);
    expect('D1 shared chain answers ok for all callers', `${v1.reason}/${v2.reason}/${v3.reason}`, 'ok/ok/ok');
    expect('D1b exactly ONE master XHR served three callers', FakeXHR.instances.filter((x) => x.url === NOVA).length, 1);
    expect('D1c the whole chain ran once (3 XHRs total)', FakeXHR.instances.length, 3);
    linkHealth.clearProbeVerdicts();
    restoreXhr();
  }

  // D2 — the walk's whole-list race: the healthy candidate at the END
  // of a 13-link list is reached in ONE round (budget = list length),
  // while the old slices-of-4 budget never sees it.
  {
    const healthyIdx = 12;
    // Every master's first child is distinguishable per link
    // (c<i>/2160p/…) so the healthy one's chain can serve while every
    // other link's child 404s — the C2 false-healthy corpse shape.
    const masterFor = (i: number): string =>
      MASTER_NOVA.replace('2160p/index.m3u8', `c${i}/2160p/index.m3u8`);
    const restoreXhr = installFakeXhr((url) => {
      const child = /^https:\/\/cdn\.example\/c(\d+)\/2160p\/(index\.m3u8|seg-1\.ts)$/.exec(url);
      if (child) {
        const i = Number(child[1]);
        if (child[2] === 'index.m3u8') {
          return i === healthyIdx ? { body: MEDIA_720 } : { status: 404, body: 'gone' };
        }
        return { status: 206, ct: 'video/mp2t' };
      }
      const m = /^https:\/\/cdn\.example\/(\d+)\.m3u8$/.exec(url);
      if (m) {
        return { body: masterFor(Number(m[1])) };
      }
      return undefined;
    });
    const links: ExtractorLink[] = Array.from({ length: 13 }, (_, i) =>
      hlsLink(`https://cdn.example/${i}.m3u8`, { ladderHeights: [720, 360] }),
    );
    const whole = await linkHealth.probeFirstHealthy(links, links.length);
    expect('D2 whole-list race finds the tail healthy candidate', whole?.url, `https://cdn.example/${healthyIdx}.m3u8`);
    const sliced = await linkHealth.probeFirstHealthy(links, 4);
    expect('D3 the old slices-of-4 budget still never sees it', sliced, null);
    expect(
      'D4 the healthy verdicts cache — the second race cost no child XHRs for it',
      FakeXHR.instances.filter((x) => x.url === `https://cdn.example/${healthyIdx}.m3u8`).length,
      1,
    );
    linkHealth.clearProbeVerdicts();
    restoreXhr();
  }

  console.log(
    `\n${failed === 0 ? '✅' : '❌'} v1.0.10 suite: ${passed} passed, ${failed} failed`,
  );
  if (failed > 0) process.exit(1);
};

void main();
