/**
 * Focused probe — full URLs + deep CDN forensics for سلمى episodes.
 * Prints the COMPLETE native <source> URL per episode, then checks:
 *   - full file size (bytes=0-0 → content-range total)
 *   - mid-file range (truncation detection)
 *   - referer sensitivity
 * Run: npx tsx scripts/diag-salma-forensics.ts [eps…]  (default: 88 85 42 86 87)
 */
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
  exports: new Proxy({}, { get: () => () => ({ addEventListener: () => ({ remove: () => {} }), removeEventListener: () => {} }) }),
} as unknown as (typeof require.cache)[string];

const { findProviderMatches, resolveWatchUrl } = require('../src/providers/tmdbBridge');
const { arabseedProvider, getArabseedTrace } = require('../src/providers/arabic/arabseed');
const { httpGet } = require('../src/providers/http');
const { parse } = require('node-html-parser');
import type { TmdbMeta, ExtractorLink } from '../src/providers/types';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

const salmaMeta = (episode: number): TmdbMeta =>
  ({
    tmdbId: 250213, imdbId: null, title: 'سلمى', arabicTitle: 'سلمى',
    englishTitle: 'Salma', originalTitle: 'سلمى', originalLanguage: 'ar',
    year: 2026, mediaType: 'tv', season: 1, episode,
    seasonName: 'الموسم الأول', altTitles: ['سلمى'], castNames: ['ممثل'],
  }) as TmdbMeta;

const probeRange = async (url: string, referer: string | null, range: string) => {
  const started = Date.now();
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': UA,
        Range: range,
        ...(referer ? { Referer: referer } : {}),
      },
    });
    const cl = res.headers.get('content-length');
    const cr = res.headers.get('content-range');
    const ct = res.headers.get('content-type') ?? '?';
    const ms = Date.now() - started;
    return `http=${res.status} type=${ct} len=${cl ?? '?'} content-range=${cr ?? '-'} (${ms}ms)`;
  } catch (e) {
    return `ERR ${String(e).slice(0, 60)}`;
  }
};

const main = async (): Promise<void> => {
  const eps = (process.argv.slice(2).length ? process.argv.slice(2) : ['88', '85', '42', '86', '87'])
    .map(Number).filter((n) => Number.isFinite(n) && n > 0);

  for (const ep of eps) {
    console.log(`\n═══ E${ep} ═══`);
    const meta = salmaMeta(ep);
    const matches = await findProviderMatches(meta, [arabseedProvider]);
    if (!matches.length) { console.log('  no matches'); continue; }
    const watch = await resolveWatchUrl(matches[0], meta);
    if (!watch) { console.log('  resolveWatchUrl → null'); continue; }
    console.log(`  watch: ${watch.url}`);
    // Load the watch page and extract the native server's <source> (what
    // loadLinks does), WITHOUT emitting — we want the RAW url.
    const watchUrl = `${watch.url.replace(/\/+$/, '')}/watch/`;
    let page;
    try {
      page = await httpGet(watchUrl, { referer: watch.url, timeoutMs: 15_000 });
    } catch {
      console.log('  watch page: NET FAIL');
      continue;
    }
    const root = parse(page.text);
    const serverNodes = root.querySelectorAll('li[data-link]');
    console.log(`  servers on page: ${serverNodes.length}`);
    let printed = 0;
    for (const li of serverNodes) {
      if (printed >= 3) break;
      const raw = li.getAttribute('data-link') ?? '';
      const name = li.getAttribute('data-server-name') ?? '';
      const native = li.getAttribute('data-direct-arabseed') === '1' || /^\/vids\.php/.test(raw);
      if (!native) { console.log(`  [${name}] (embed/extractor: ${raw.slice(0, 50)})`); printed++; continue; }
      const absolute = /^https?:\/\//.test(raw) ? raw : `https://myseed.sbs${raw}`;
      try {
        const srcPage = await httpGet(absolute, { referer: watchUrl, timeoutMs: 12_000 });
        let src = parse(srcPage.text).querySelector('source')?.getAttribute('src') ?? null;
        if (!src) {
          const gateway = parse(srcPage.text).querySelector('iframe')?.getAttribute('src');
          if (gateway) {
            const gPage = await httpGet(gateway.replace(/&amp;/g, '&'), { referer: absolute, timeoutMs: 10_000 });
            src = parse(gPage.text).querySelector('source')?.getAttribute('src') ?? null;
          }
        }
        if (!src) { console.log(`  [${name}] native but NO <source> found`); printed++; continue; }
        console.log(`  [${name}] FULL URL:\n    ${src}`);
        console.log(`    size probe:    ${await probeRange(src, watchUrl, 'bytes=0-0')}`);
        console.log(`    head probe:    ${await probeRange(src, watchUrl, 'bytes=0-2047')}`);
        console.log(`    mid probe:     ${await probeRange(src, watchUrl, 'bytes=50000000-50000255')}`);
        console.log(`    no-referer:    ${await probeRange(src, null, 'bytes=0-0')}`);
        printed++;
      } catch (e) {
        console.log(`  [${name}] native fetch FAILED: ${String(e).slice(0, 80)}`);
        printed++;
      }
    }
  }
  process.exit(0);
};

setTimeout(() => { console.error('GLOBAL TIMEOUT'); process.exit(2); }, 6 * 60 * 1000);
void main().catch((e) => { console.error('CRASHED:', e); process.exit(1); });
