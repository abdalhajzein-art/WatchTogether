/**
 * MANUAL LIVE DIAGNOSTIC (not part of `npm test`): runs the app's REAL
 * vidrock provider against the live wire for the exact titles the user
 * reported (Lucy, Click, The Gifted, Titanic), printing per-stage timings
 * and the old-vs-new pipeline cost math. global.fetch is bridged through
 * curl because this sandbox's Node fetch is Cloudflare-blocked (the
 * device's OkHttp is unaffected).
 *
 * Run: npx tsx scripts/sim-foreign-live.ts
 */
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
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
} as unknown as NodeJS.Module;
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
} as unknown as NodeJS.Module;

const curlFetch = (url: string, init?: RequestInit): Promise<Response> =>
  new Promise((resolve, reject) => {
    const headers = ((init?.headers ?? {}) as Record<string, string>) ?? {};
    const args = ['-s', '--max-time', '25', '-w', '\n__S__%{http_code}'];
    for (const [k, v] of Object.entries(headers)) args.push('-H', `${k}: ${v}`);
    args.push(url);
    execFile('curl', args, { maxBuffer: 20 * 1024 * 1024 }, (err, out) => {
      if (err) return reject(err);
      const m = out.lastIndexOf('__S__');
      const s = Number(out.slice(m + 5).trim());
      resolve(
        new Response(out.slice(0, m - 1), {
          status: s >= 200 && s <= 599 ? s : 502,
        }),
      );
    });
  });
// @ts-expect-error curl bridge for the sandbox only
globalThis.fetch = (u: unknown, i?: unknown) =>
  curlFetch(String(u), i as RequestInit | undefined);

const main = async (): Promise<void> => {
const { vidrockProvider } = await import(
  '../src/providers/english/vidrock'
);

const TITLES = [
  { name: 'Lucy (2014)', tmdbId: 240832, tv: false },
  { name: 'Click (2006)', tmdbId: 878, tv: false },
  { name: 'Titanic (1997)', tmdbId: 597, tv: false },
  { name: 'The Gifted S1E1', tmdbId: 71426, tv: true },
];

console.log("════ LIVE SIMULATION — the app's real vidrock lane ════\n");
for (const t of TITLES) {
  const t0 = Date.now();
  const arrivals: Array<{
    at: string;
    name: string;
    quality: number;
    type: string;
    verified: boolean;
  }> = [];
  await vidrockProvider.resolveTmdb(
    {
      tmdbId: t.tmdbId,
      mediaType: t.tv ? 'tv' : 'movie',
      season: 1,
      episode: 1,
      originalLanguage: 'en',
    } as never,
    (l: {
      name: string;
      quality: number;
      type: string;
      ladderHeights?: number[];
      ladderMinHeight?: number;
    }) =>
      arrivals.push({
        at: ((Date.now() - t0) / 1000).toFixed(1),
        name: l.name,
        quality: l.quality,
        type: l.type,
        verified:
          (l.ladderHeights?.length ?? 0) > 0 || l.ladderMinHeight != null,
      }),
  );
  const total = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(`▶ ${t.name}`);
  if (!arrivals.length) {
    console.log(
      `   ✗ EMPTY — vidrock does not carry this title (total ${total}s paid to the origin)\n`,
    );
  } else {
    for (const a of arrivals)
      console.log(
        `   +${a.at}s  ${a.type === 'hls' ? 'HLS' : 'MP4'}  q=${a.quality}  ${
          a.verified ? '✔ verified-at-resolve' : '?'
        }  ${a.name}`,
      );
    console.log(`   → ${arrivals.length} links, lane total ${total}s\n`);
  }
}

console.log('════ vidfast.vc reachability (The Gifted embed) ════');
await new Promise<void>((r) => {
  execFile(
    'curl',
    [
      '-s',
      '--max-time',
      '20',
      '-o',
      '/dev/null',
      '-w',
      '%{http_code} %{time_total}s',
      'https://vidfast.vc/embed/movie/71426',
    ],
    (e, out) => {
      console.log(`   ${e ? 'ERR ' + e.code : out}`);
      r();
    },
  );
});

console.log(`
════ PIPELINE MATH (from the code constants) — Lucy-class title ════
OLD (1.0.35): vidrock lane (0.4–15s) → wave-gate probe rounds [0+4.5s, +0.8+4.5s, +1.6+4.5s] ≈ up to 20s
             → all probe-timeout → wave 2 (vidfast scrape, 60s budget, ~40s typical)
             → room auto-pick probe (4.5s+) → play            ≈ 60–75s  ← the user's 74s
NEW (1.0.36): all lanes parallel from t=0 → first VERIFIED link plays instantly
             → walk settles 2.5s after the last arrival; no probes, no waves
             Lucy: ~15s cold / ~0.4s warm. The Gifted: vidfast's own scrape (~40s) — the domain's cost.`);
};
void main();
