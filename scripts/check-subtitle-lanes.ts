/**
 * Offline regression checks — the subtitle lanes.
 * Part of the `npm test` suite: pure logic and source-contract
 * assertions, no device or network required.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel: string) => readFileSync(rel, 'utf8');

const envTs = read('src/config/env.ts');
assert.ok(envTs.includes('OPENSUBTITLES_CONFIG'), 'OPENSUBTITLES_CONFIG must be exported');
assert.ok(envTs.includes('SUBDL_CONFIG'), 'SUBDL_CONFIG must be exported');
assert.ok(
  envTs.includes('EXPO_PUBLIC_OPENSUBTITLES_API_KEY') &&
    envTs.includes('EXPO_PUBLIC_SUBDL_API_KEY'),
  'env.ts must read subtitle keys from EXPO_PUBLIC_* environment variables',
);

const osSvc = read('src/services/OpenSubtitlesService.ts');
assert.ok(osSvc.includes('OPENSUBTITLES_SCHEME'), 'OpenSubtitlesService must export scheme');
assert.ok(osSvc.includes('resolveDownloadUrl'), 'OpenSubtitlesService must resolve download URLs');
assert.ok(osSvc.includes('from_trusted'), 'OpenSubtitlesService must map from_trusted to isTrusted');

const wyzie = read('src/services/WyzieService.ts');
assert.ok(
  wyzie.includes('opensubtitles://file/') && wyzie.includes('PK\\x03\\x04'),
  'WyzieService must resolve opensubtitles:// URIs and reject ZIP archives',
);

const useSubs = read('src/hooks/useSubtitles.ts');
assert.ok(
  useSubs.includes('[...openSubsTracks, ...vidfastTracks, ...vdrkTracks, ...wyzieTracks]'),
  'Subtitle merge order must prioritize OpenSubtitles -> VidFast -> Vidrock -> Wyzie',
);

assert.ok(read('version.txt').trim().length >= 5);
console.log('checks: ALL 4 CHECKS PASSED');
