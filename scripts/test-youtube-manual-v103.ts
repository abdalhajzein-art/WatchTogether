/**
 * v1.0.3 REGRESSION SUITE — THE MANUAL-ONLY YOUTUBE LAW
 * (the «مسلسل سلمى» fake-upload report).
 *
 * The field report: سلمى S1E41 — the episode exists and plays on عرب سيد,
 * yet the player served a YouTube upload titled «مسلسل سلمى الحلقة 41»
 * from the عالمة TV channel: a different video with the real show's
 * name, the real episode number, the real cover and an in-range
 * duration (55:12). Every metadata gate honestly passed; the content
 * was fake. No metadata filter can separate that class of bait uploads
 * from faithful ones — only POLICY can.
 *
 * The law this suite pins (strategy.ts + both player screens):
 *
 *  1. PURE LAW — `youtubeManualOnlyContent` is true for Arabic-origin
 *     metas AND for bare metas (missing originalLanguage = the Arabic
 *     fleet, the registry's own routing law); `autoPlayableLinks`
 *     removes YouTube identities for manual-only content and leaves
 *     every other list untouched (foreign metas keep their links).
 *  2. SOLO PLAYER — the auto-play probe, the failover walk (both
 *     remaining-lists) and the rescue leg all route through the filter
 *     / the manual-only gate; the no-sources card explains the
 *     manual-only lane when YouTube rows exist.
 *  3. ROOM — the engine auto-pick filters candidates, the failover walk
 *     (tryNextLink) filters its pool, the rescue never auto-plays for
 *     manual-only content, and the no-stream card carries a conscious
 *     «تجربة يوتيوب» button with the honest hint.
 *  4. i18n — the hint/button keys exist in BOTH languages.
 *
 * Run: npx tsx scripts/test-youtube-manual-v103.ts
 */

import { readFileSync } from 'node:fs';
import {
  autoPlayableLinks,
  youtubeManualOnlyContent,
} from '../src/providers/strategy';
import type { ExtractorLink, TmdbMeta } from '../src/providers/types';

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

const meta = (over: Partial<TmdbMeta> = {}): TmdbMeta => ({
  tmdbId: 1,
  title: 'سلمى',
  mediaType: 'tv',
  season: 1,
  episode: 41,
  ...over,
});

const link = (type: ExtractorLink['type']): ExtractorLink =>
  ({
    source: type === 'youtube' ? 'youtube' : 'arabseed',
    name: 'x',
    url: `https://example/${type}`,
    type,
    quality: 720,
  }) as ExtractorLink;

console.log('\n--- 1. THE PURE LAW (strategy.ts) ---');

// Arabic-origin content → manual-only.
expect(
  'Arabic-origin meta is manual-only',
  youtubeManualOnlyContent(meta({ originalLanguage: 'ar' })),
  true,
);
// A bare meta (the screens never carry originalLanguage — enrichment
// happens inside resolveAllLinks) routes to the Arabic fleet, exactly
// like the registry's own `isArabicOriginContent(meta) || !meta.originalLanguage`.
expect(
  'bare meta (no originalLanguage) is manual-only',
  youtubeManualOnlyContent(meta()),
  true,
);
// Foreign content → NOT manual-only (YouTube never joins those walks
// anyway; the filter is a no-op there).
expect(
  'foreign meta is not manual-only',
  youtubeManualOnlyContent(meta({ originalLanguage: 'en' })),
  false,
);

const yt = link('youtube');
const mp4 = link('mp4' as ExtractorLink['type']);
const hls = link('hls');
expect(
  'autoPlayableLinks removes YouTube for Arabic content',
  autoPlayableLinks([yt, mp4, hls], meta({ originalLanguage: 'ar' })).includes(
    yt,
  ),
  false,
);
expect(
  'autoPlayableLinks keeps the native links for Arabic content',
  autoPlayableLinks([yt, mp4, hls], meta({ originalLanguage: 'ar' })).length,
  2,
);
expect(
  'autoPlayableLinks keeps the WHOLE list for foreign content',
  autoPlayableLinks([yt, mp4, hls], meta({ originalLanguage: 'en' })).length,
  3,
);
expect(
  'autoPlayableLinks on an empty list is empty',
  autoPlayableLinks([], meta()).length,
  0,
);

console.log('\n--- 2. THE SOLO PLAYER (PlayerScreen.tsx) ---');

const player = readFileSync('src/screens/PlayerScreen.tsx', 'utf8');

// The auto-play probe feeds through the filter.
expect(
  'auto-play effect filters through autoPlayableLinks',
  player.includes('autoPlayableLinks(providerLinksState.links, providerMeta)'),
  true,
);
// The empty-filtered branch surfaces the honest no-sources state.
expect(
  'only-YouTube lists surface noSource when settled',
  /if \(!autoCandidates\.length\) \{[\s\S]*?if \(allSettledNow\) setNoSource\(true\);[\s\S]*?return;/.test(
    player,
  ),
  true,
);
// The failover walk's BOTH remaining-lists filter YouTube identities.
expect(
  'failover walk remaining-list filters YouTube',
  player.match(/autoPlayableLinks\(/g)?.length ?? 0,
  3,
);
// The rescue leg never auto-plays a rescued identity for manual-only
// content. v1.0.8: the finds MERGE into the sheet first (manual picks),
// then the honest no-source state — still never playProviderLink.
expect(
  'rescue leg has the manual-only gate before playProviderLink',
  /if \(meta && youtubeManualOnlyContent\(meta\)\) \{\s*if \(rescued\.length\) \{\s*providerLinksState\.mergeLinks\(rescued\);\s*\}\s*setNoSource\(true\);\s*return;\s*\}\s*setEffectiveResumeFrom/.test(
    player,
  ),
  true,
);
// The no-sources card explains the manual-only lane.
expect(
  'no-sources card carries the ytManualHint',
  player.includes("tt('src.ytManualHint')"),
  true,
);

console.log('\n--- 3. THE ROOM (RoomScreen.tsx) ---');

const room = readFileSync('src/screens/RoomScreen.tsx', 'utf8');

// The engine auto-pick filters its candidates.
expect(
  'room auto-pick filters candidates',
  room.includes('autoPlayableLinks(result.links, meta)'),
  true,
);
// The failover walk (tryNextLink) filters its pool.
expect(
  'room tryNextLink filters its pool',
  /const pool = roomMeta\s*\?\s*autoPlayableLinks\(/.test(room),
  true,
);
// The rescue leg: links stay visible, but no auto-play for manual-only.
expect(
  'room rescue never auto-plays for manual-only content',
  /if \(youtubeManualOnlyContent\(meta\)\) \{\s*setNoSource\(true\);\s*return;\s*\}/.test(
    room,
  ),
  true,
);
expect(
  'room rescue still surfaces the rescued links for manual picks',
  /\/\/ The rescued identities stay visible[\s\S]*?setEngineLinks\(\(prev\) => \[\.\.\.prev, \.\.\.rescued\]\);\s*\/\/ v1\.0\.3/.test(
    room,
  ),
  true,
);
// The no-stream card offers the conscious YouTube button + hint.
expect(
  'no-stream card carries the YouTube manual button',
  room.includes("tt('room.ytManualButton'"),
  true,
);
expect(
  'no-stream card carries the manual-only hint',
  room.includes("tt('room.ytManualHint')"),
  true,
);
// The guest-adoption law is UNTOUCHED (a conscious host pick still
// reaches every guest — v4.3.0 same-upload law).
expect(
  'guest adoption of the host identity still exists',
  room.includes('youtubeNativeLinkFromUri(hostYoutubeUri)'),
  true,
);

console.log('\n--- 4. i18n ---');

const i18n = readFileSync('src/i18n/index.tsx', 'utf8');
for (const key of [
  'src.ytManualHint',
  'room.ytManualHint',
  'room.ytManualButton',
]) {
  expect(`i18n defines ${key}`, i18n.includes(`'${key}':`), true);
}

console.log(
  `\n${failed === 0 ? 'ALL PASSED' : 'FAILED'} (${passed} passed, ${failed} failed)`,
);
process.exit(failed === 0 ? 0 : 1);
