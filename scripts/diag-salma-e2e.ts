/**
 * Live E2E — run the REAL arabseed provider code (search → load → loadLinks)
 * against the live site for سلمى S1E42, exactly as the app's walk does.
 * Run: npx tsx scripts/diag-salma-e2e.ts
 */
import {
  queriesFor,
  scoreResult,
  findProviderMatches,
  resolveWatchUrl,
} from '../src/providers/tmdbBridge';
import { arabseedProvider } from '../src/providers/arabic/arabseed';
import type { TmdbMeta } from '../src/providers/types';

const meta: TmdbMeta = {
  id: 0,
  title: 'سلمى',
  arabicTitle: 'سلمى',
  mediaType: 'tv',
  season: 1,
  episode: 42,
  year: 2026,
};

const log = (...a: unknown[]) => console.log(...a);

const main = async (): Promise<void> => {
log('queries:', JSON.stringify(queriesFor(meta)));

const matches = await findProviderMatches(meta, [arabseedProvider]);
log(`matched: ${matches.length}`);
for (const m of matches) {
  log(
    `  score=${m.score} type=${m.result.type} «${m.result.title}»\n    ${m.result.url}`,
  );
}

for (const match of matches) {
  log(`\n--- resolveWatchUrl for «${match.result.title}»`);
  const watch = await resolveWatchUrl(match, meta);
  if (!watch) {
    log('  resolveWatchUrl → null (this is where the lane died)');
    continue;
  }
  log(`  → ${watch.url}`);
  const links: unknown[] = [];
  await arabseedProvider.loadLinks?.(watch.url, (link) => {
    links.push(link);
    log(`  LINK: ${String(link.name)} | ${String(link.url).slice(0, 90)} | q=${String(link.quality)} type=${String(link.type)}`);
  });
  log(`  loadLinks emitted: ${links.length}`);
}
};

main().catch((e) => {
  console.error('E2E FAILED:', e);
  process.exit(1);
});
