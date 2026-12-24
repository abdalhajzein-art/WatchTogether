/**
 * Live test: E88's five embed servers — decode + run the REAL
 * loadExtractor on each, exactly as arabseed loadLinks does.
 */
const asStore = new Map<string, string>();
const asShim = {
  getItem: async (k: string) => asStore.get(k) ?? null,
  setItem: async (k: string, v: string) => void asStore.set(k, v),
  removeItem: async (k: string) => void asStore.delete(k),
};
const asPath = require.resolve('@react-native-async-storage/async-storage');
require.cache[asPath] = { id: asPath, filename: asPath, loaded: true, exports: asShim } as unknown as (typeof require.cache)[string];
const rnPath = require.resolve('react-native');
require.cache[rnPath] = {
  id: rnPath, filename: rnPath, loaded: true,
  exports: new Proxy({}, { get: () => () => ({ addEventListener: () => ({ remove: () => {} }), removeEventListener: () => {} }) }),
} as unknown as (typeof require.cache)[string];

const { findExtractor, loadExtractor } = require('../src/providers/extractors');
const { findProviderMatches, resolveWatchUrl } = require('../src/providers/tmdbBridge');
const { arabseedProvider } = require('../src/providers/arabic/arabseed');
const { httpGet } = require('../src/providers/http');
const { parse } = require('node-html-parser');
import type { TmdbMeta, ExtractorLink } from '../src/providers/types';

/** Same decode the provider uses (arabseed.ts decodeIdParam). */
const decodeIdParam = (raw: string): string | null => {
  try {
    const b64 = raw.replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const out = Buffer.from(padded, 'base64').toString('utf8');
    return /^https?:\/\//.test(out) ? out : null;
  } catch {
    return null;
  }
};

const salmaMeta = (episode: number): TmdbMeta =>
  ({
    tmdbId: 250213, imdbId: null, title: 'سلمى', arabicTitle: 'سلمى',
    englishTitle: 'Salma', originalTitle: 'سلمى', originalLanguage: 'ar',
    year: 2026, mediaType: 'tv', season: 1, episode,
    seasonName: 'الموسم الأول', altTitles: ['سلمى'], castNames: ['ممثل'],
  }) as TmdbMeta;

const main = async (): Promise<void> => {
  const ep = Number(process.argv[2] ?? 88);
  const meta = salmaMeta(ep);
  const matches = await findProviderMatches(meta, [arabseedProvider]);
  const watch = await resolveWatchUrl(matches[0], meta);
  const watchUrl = `${watch.url.replace(/\/+$/, '')}/watch/`;
  const page = await httpGet(watchUrl, { referer: watch.url, timeoutMs: 15_000 });
  const root = parse(page.text);
  const serverNodes = root.querySelectorAll('li[data-link]');
  console.log(`E${ep}: ${serverNodes.length} servers\n`);
  for (const li of serverNodes) {
    const raw = li.getAttribute('data-link') ?? '';
    const name = li.getAttribute('data-server-name') ?? '';
    const native = li.getAttribute('data-direct-arabseed') === '1' || /^\/vids\.php/.test(raw);
    if (native) { console.log(`[${name}] NATIVE (cdn.makeup — checked separately)`); continue; }
    const idParam = /[?&]id=([^&]+)/.exec(raw)?.[1];
    if (!idParam) { console.log(`[${name}] no id param: ${raw.slice(0, 60)}`); continue; }
    const decoded = decodeIdParam(decodeURIComponent(idParam));
    if (!decoded) { console.log(`[${name}] decode FAILED: ${idParam.slice(0, 40)}`); continue; }
    const host = (() => { try { return new URL(decoded).host; } catch { return '?'; } })();
    const extractor = findExtractor(decoded);
    console.log(`[${name}] → ${host}  (${decoded.slice(0, 70)})`);
    console.log(`  extractor: ${extractor ? (extractor as { name?: string }).name ?? 'matched' : 'NO MATCH (silently skipped)'}`);
    const links: ExtractorLink[] = [];
    const started = Date.now();
    if (extractor) {
      const ok = await loadExtractor(decoded, watchUrl, (l: ExtractorLink) => links.push(l));
      console.log(`  loadExtractor: ${ok ? 'ran' : 'threw'} in ${Date.now() - started}ms → ${links.length} links`);
      for (const l of links) {
        console.log(`    LINK [${l.source}] ${String(l.name).slice(0, 40)} q=${String(l.quality)} type=${l.type} ${String(l.url).slice(0, 80)}`);
      }
    }
  }
  process.exit(0);
};

setTimeout(() => { console.error('GLOBAL TIMEOUT'); process.exit(2); }, 4 * 60 * 1000);
void main().catch((e) => { console.error('CRASHED:', e); process.exit(1); });
