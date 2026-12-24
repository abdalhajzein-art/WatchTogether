/**
 * LIVE E2E — «حاكِ التطبيق، لا الكود» (the user's directive, 2026-12-24:
 * «ليش ما تجرب تتحاكي التطبيق ذاته… المشغل يحاول الالتقاط بعدها يفشل»).
 *
 * This script runs the APP'S OWN PIPELINE, over the real network, for
 * سلمى E85/E88 (+ a control episode), through every phase the device
 * lives — nothing is mocked except the React Native shell:
 *
 *   PHASE 1 — THE WALK: the real resolveAllLinks with the real three
 *     Arabic lanes (عرب سيد / Dailymotion / YouTube), real budgets,
 *     real hedge timing, real quarantine door.
 *   PHASE 2 — THE AUTO-PLAY PROBE: the player's own probe semantics
 *     (4.5s ranged-GET, status+content-type verdict at headers) over
 *     the START-LOW ladder, YouTube identities excluded (manual-only).
 *   PHASE 3 — PLAYABILITY: what ExoPlayer would actually live — a
 *     256KB ranged download with throughput measurement, plus a URL
 *     shape comparison against the control episode's working link.
 *   PHASE 4 — THE RESCUE: exactly what runYoutubeRescue does — the real
 *     YouTube search/match pass (identities + their titles/channels),
 *     then the real native resolver lanes on the first identity.
 *
 * Run: npx tsx scripts/diag-salma-player.ts [episodes…]
 * (defaults: 88 85 42)
 */

/* ── the repo-standard Node harness dance ────────────────────────────── */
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

/* App modules — AFTER the shims. */
const registry = require('../src/providers/registry');
const { arabseedProvider } = require('../src/providers/arabic/arabseed');
const { dailymotionProvider } = require('../src/providers/arabic/dailymotion');
const { youtubeProvider } = require('../src/providers/arabic/youtube');
const { getArabseedTrace } = require('../src/providers/arabic/arabseed');
const { getYoutubeTrace } = require('../src/providers/arabic/youtube');
const { resolveYoutubeNativeStreams, getYoutubeNativeTrace } =
  require('../src/providers/arabic/youtubeNative');
const { autoPlayableLinks } = require('../src/providers/strategy');
const { orderForStart } = require('../src/providers/registry');
const { youtubeVideoIdOf } = require('../src/utils/youtubeVideoId');
import type {
  ExtractorLink,
  TmdbMeta,
} from '../src/providers/types';
import { linkHeaders } from '../src/providers/types';
import { PROVIDER_UA } from '../src/providers/http';

/* ── logging with timestamps, so every phase's cost is visible ──────── */
const T0 = Date.now();
const log = (...a: unknown[]) =>
  console.log(`[${String(Math.round((Date.now() - T0) / 100) / 10).padStart(6)}s]`, ...a);

/* ── PHASE 2's probe: the app's own semantics (linkHealth.ts), on
 *    Node fetch (resolves at headers, like XHR readyState 2). ───────── */
const PROBE_TIMEOUT_MS = 4_500;
const isMediaBody = (contentType: string, body: string): boolean => {
  const ct = contentType.toLowerCase();
  if (ct.includes('mpegurl')) return true;
  if (/text\/html|application\/json|application\/xhtml/.test(ct)) return false;
  if (ct.startsWith('text/')) return body.trimStart().startsWith('#EXTM3U');
  return true;
};
const probeLikeTheApp = (
  link: ExtractorLink,
): Promise<{ ok: boolean; reason: 'ok' | 'dead' | 'timeout'; status?: number; ct?: string; ms: number }> =>
  new Promise((resolve) => {
    const started = Date.now();
    if (link.type === 'youtube' || !/^https?:\/\//i.test(link.url)) {
      resolve({ ok: true, reason: 'ok', ms: 0 });
      return;
    }
    const isHls = link.type === 'hls';
    const ctrl = new AbortController();
    let done = false;
    const finish = (
      ok: boolean,
      reason: 'ok' | 'dead' | 'timeout',
      status?: number,
      ct?: string,
    ) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        ctrl.abort(); // void in Node — never a promise
      } catch {
        // already aborted
      }
      resolve({ ok, reason, status, ct, ms: Date.now() - started });
    };
    const timer = setTimeout(() => finish(false, 'timeout'), PROBE_TIMEOUT_MS);
    fetch(link.url, {
      headers: {
        ...linkHeaders(link),
        'User-Agent': PROVIDER_UA,
        ...(isHls ? {} : { Range: 'bytes=0-2047' }),
      },
      signal: ctrl.signal,
    })
      .then(async (res) => {
        const ct = res.headers.get('content-type') ?? '';
        if (isHls) {
          if (ct.toLowerCase().includes('mpegurl')) {
            finish(true, 'ok', res.status, ct);
            return;
          }
          const body = await res.text().catch(() => '');
          const okStatus = res.status === 200 || res.status === 206;
          const bodyOk = okStatus && isMediaBody(ct, body);
          finish(bodyOk, bodyOk ? 'ok' : 'dead', res.status, ct);
          return;
        }
        const okStatus = res.status === 200 || res.status === 206;
        const mediaOk = okStatus && isMediaBody(ct, '');
        finish(mediaOk, mediaOk ? 'ok' : 'dead', res.status, ct);
        // drain nothing — abort in finish() already released it
      })
      .catch(() => finish(false, 'timeout'));
  });

/* ── PHASE 3: what ExoPlayer lives — a real 256KB ranged download ───── */
const playability = async (
  link: ExtractorLink,
): Promise<void> => {
  const started = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15_000);
  try {
    const res = await fetch(link.url, {
      headers: {
        ...linkHeaders(link),
        'User-Agent': PROVIDER_UA,
        Range: 'bytes=0-262143',
      },
      signal: ctrl.signal,
    });
    const cl = res.headers.get('content-length');
    const cr = res.headers.get('content-range');
    const ct = res.headers.get('content-type');
    const reader = res.body?.getReader();
    let bytes = 0;
    let firstChunkMs: number | null = null;
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (firstChunkMs === null) firstChunkMs = Date.now() - started;
        bytes += value.byteLength;
        if (bytes >= 262_144) break;
      }
    }
    clearTimeout(timer);
    try {
      ctrl.abort(); // release the connection
    } catch {
      // already aborted
    }
    const ms = Date.now() - started;
    const kbps = Math.round((bytes * 8) / Math.max(1, ms));
    log(
      `    PLAYABILITY: http=${res.status} type=${ct ?? '?'} len=${cl ?? '?'} range=${cr ? 'yes' : 'no'} | ${bytes} bytes in ${ms}ms (first chunk ${firstChunkMs ?? '?'}ms, ~${kbps} kbps)`,
    );
  } catch {
    clearTimeout(timer);
    log(`    PLAYABILITY: FAILED to download even 256KB in 15s (${Date.now() - started}ms)`);
  }
};

/* ── the URL shape, for the E85/E88 vs control comparison ───────────── */
const urlShape = (link: ExtractorLink): string => {
  try {
    const u = new URL(link.url);
    const params = [...u.searchParams.keys()];
    return `${u.host}${u.pathname.split('/').slice(0, 3).join('/')}…${params.length ? `?${params.join(',')}` : ''}`;
  } catch {
    return link.url.slice(0, 80);
  }
};

/* ── the meta (complete, exactly like the app's enriched one) ───────── */
const salmaMeta = (episode: number): TmdbMeta =>
  ({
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
    episode,
    seasonName: 'الموسم الأول',
    altTitles: ['سلمى'],
    castNames: ['ممثل'],
  }) as TmdbMeta;

/* ── one episode's full app journey ─────────────────────────────────── */
const runEpisode = async (episode: number): Promise<void> => {
  const meta = salmaMeta(episode);
  console.log(`\n${'═'.repeat(72)}`);
  log(`EPISODE S1E${episode} — the app's own journey begins`);

  /* PHASE 1 — THE WALK (the real resolveAllLinks, real lanes) ──────── */
  const walkStarted = Date.now();
  const links: ExtractorLink[] = [];
  let lastProgress: { providerId: string; status: string; linkCount: number }[] = [];
  const result = await registry.resolveAllLinks(meta, {
    userLang: 'ar',
    onLink: (l: ExtractorLink) => links.push(l),
    onProgress: (p: { providerId: string; status: string; linkCount: number }[]) => {
      lastProgress = p;
    },
  });
  log(
    `PHASE 1 — THE WALK settled in ${Math.round((Date.now() - walkStarted) / 100) / 10}s`,
  );
  log(
    `  providers: ${lastProgress
      .map((p) => `${p.providerId}=${p.linkCount}(${p.status})`)
      .join(' · ')}`,
  );
  const quarantined = registry.getLastQuarantinedLanes() as {
    providerId: string;
    detail?: string;
  }[];
  log(
    `  quarantine: ${quarantined.length ? quarantined.map((q) => `${q.providerId}${q.detail ? ` (${q.detail})` : ''}`).join(', ') : 'none'}`,
  );
  const lastResort = registry.getLastResortNote() as string | null;
  if (lastResort) log(`  last-resort: ${lastResort}`);
  const asTrace = getArabseedTrace();
  if (asTrace) {
    log(
      `  arabseed trace: search=${asTrace.search} host=${asTrace.searchHost ?? '?'} lane=${asTrace.lane ?? '?'} matched=${asTrace.matched} load=${asTrace.load ?? '?'} resolve=${asTrace.resolve ?? '?'} watch=${asTrace.watch ?? '?'} links=${asTrace.links}`,
    );
  }
  const ytTrace = getYoutubeTrace();
  log(
    ytTrace
      ? `  youtube trace: results=${ytTrace.results} matched=${ytTrace.matched} identities=${ytTrace.embeds}`
      : `  youtube trace: not run`,
  );
  for (const l of result.links) {
    log(
      `  LINK [${l.source}] ${String(l.name).slice(0, 50)} q=${String(l.quality)} type=${l.type} ${urlShape(l)}`,
    );
  }

  /* PHASE 2 — THE AUTO-PLAY PROBE (the player's own ladder) ────────── */
  log(`PHASE 2 — AUTO-PLAY PROBE (4.5s ranged-GET, START-LOW ladder)`);
  const auto = autoPlayableLinks(result.links, meta) as ExtractorLink[];
  if (!auto.length) {
    log(`  no auto-playable links (YouTube manual-only + nothing else)`);
  }
  const ordered = orderForStart(auto, 'ar') as ExtractorLink[];
  for (const l of ordered.slice(0, 6)) {
    const v = await probeLikeTheApp(l);
    log(
      `  PROBE [${l.source}] → ${v.reason.toUpperCase()}${v.status ? ` http=${v.status}` : ''}${v.ct ? ` type=${v.ct}` : ''} in ${v.ms}ms ${urlShape(l)}`,
    );
  }

  /* PHASE 3 — PLAYABILITY (what ExoPlayer would actually live) ─────── */
  log(`PHASE 3 — PLAYABILITY (256KB ranged download of the walk's links)`);
  for (const l of ordered.slice(0, 3)) {
    if (l.type === 'youtube') continue;
    await playability(l);
  }

  /* PHASE 4 — THE RESCUE (exactly what runYoutubeRescue runs) ──────── */
  log(`PHASE 4 — THE RESCUE (real YouTube search → match → native resolve)`);
  const rescued: ExtractorLink[] = [];
  await youtubeProvider.resolveTmdb(meta, (l: ExtractorLink) => rescued.push(l));
  const rescueTrace = getYoutubeTrace();
  if (rescueTrace) {
    log(
      `  rescue search: queries=${rescueTrace.queries.length} results=${rescueTrace.results} matched=${rescueTrace.matched} identities=${rescueTrace.embeds}`,
    );
  }
  for (const l of rescued) {
    const vid = youtubeVideoIdOf(l.url) ?? '?';
    log(`  RESCUED IDENTITY ${vid}: ${String(l.name).slice(0, 60)}`);
  }
  if (rescued.length) {
    const vid = youtubeVideoIdOf(rescued[0].url) ?? '';
    log(`  resolving identity ${vid} through the native lanes…`);
    const streams = await resolveYoutubeNativeStreams(vid, 9_000).catch(() => []);
    const nt = getYoutubeNativeTrace();
    if (nt) {
      log(
        `  native lanes: ${Object.entries(nt.lanes)
          .map(([lane, verdict]) => `${lane}=${verdict}`)
          .join(' ')}`,
      );
    }
    log(`  native streams: ${streams.length}`);
    for (const s of streams.slice(0, 3)) {
      log(
        `    STREAM ${String(s.mimeType ?? '?').slice(0, 40)} q=${String(s.qualityLabel ?? s.height ?? '?')} via ${s.via} ${String(s.url).slice(0, 70)}…`,
      );
    }
    if (streams.length) {
      const probe = await probeLikeTheApp({
        ...(streams[0] as unknown as ExtractorLink),
        type: 'mp4',
        url: streams[0].url,
      } as ExtractorLink);
      log(
        `    stream probe: ${probe.reason.toUpperCase()}${probe.status ? ` http=${probe.status}` : ''} in ${probe.ms}ms`,
      );
    }
  }
};

/* ── main ────────────────────────────────────────────────────────────── */
const main = async (): Promise<void> => {
  // Node has NO XMLHttpRequest, so the app's own linkHealth probes (the
  // wave gate's probeFirstHealthy and — v1.0.8 — the content-blind
  // door's probeLinkDetailed) cannot run here. Install fetch-based
  // equivalents through the registry's own seams: same verdict
  // semantics (status + content-type at headers, 4.5s cap, the
  // identity shortcut), real wire. This is what the DEVICE's XHR does.
  registry.setGateProbeForTests(async (links: ExtractorLink[], budget = 4) => {
    const candidates = links.slice(0, budget);
    const verdicts = await Promise.all(
      candidates.map((l) => probeLikeTheApp(l)),
    );
    const idx = verdicts.findIndex((v) => v.ok);
    return idx >= 0 ? candidates[idx] : null;
  });
  registry.setVerdictProbeForTests(async (link: ExtractorLink) => {
    const v = await probeLikeTheApp(link);
    return { ok: v.ok, reason: v.reason } as {
      ok: boolean;
      reason: 'ok' | 'dead' | 'timeout';
    };
  });

  const episodes = (process.argv.slice(2).length
    ? process.argv.slice(2)
    : ['88', '85', '42']
  )
    .map(Number)
    .filter((n) => Number.isFinite(n) && n > 0);

  registry.setActiveProvidersForTest([
    arabseedProvider,
    dailymotionProvider,
    youtubeProvider,
  ]);

  for (const ep of episodes) {
    await runEpisode(ep);
  }

  registry.setActiveProvidersForTest(null);
  console.log(`\nDONE in ${Math.round((Date.now() - T0) / 100) / 10}s`);
};

/* Hard global ceiling: never hang the sandbox. */
setTimeout(() => {
  console.error('GLOBAL TIMEOUT — printing what we have and exiting');
  process.exit(2);
}, 9 * 60 * 1000);

void main().catch((err) => {
  console.error('E2E CRASHED:', err);
  process.exit(1);
});
