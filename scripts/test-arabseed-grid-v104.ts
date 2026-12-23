/**
 * v1.0.4 REGRESSION SUITE — THE PAGINATED SEASON GRID
 * (the «مسلسل سلمى الحلقة 42» source report: `matched=1 links=0` with
 * NO `watch=` bit).
 *
 * The field report's story, verified live against myseed.sbs: the lane
 * matched the season container (score 100), then died BETWEEN the match
 * and loadLinks. MySeed slices a season's episode grid into 40-episode
 * pages chained by `<link rel="next">` (سلمى's 90 episodes = 3 pages);
 * load() only ever parsed page 1, so resolveWatchUrl's exact gate found
 * neither episode 42 (page 2) nor any fallback → null → the lane
 * reported a silent zero and the walk fell through to manual-YouTube.
 *
 * This suite pins the fix offline (fixture pages, no network):
 *
 *  1. relNextOf — WordPress's canonical chain link: the live shape,
 *     attribute order swapped, entity-encoded hrefs, and pages without
 *     one.
 *  2. collectGridAnchors — the walk: chain merge + dedupe, the loop
 *     guard (a page that adds nothing ends the walk), dead pages,
 *     empty grids, and the MAX_GRID_PAGES cap.
 *  3. pickSeasonContainer — THE WRONG-CONTENT GUARD. An episode page's
 *     static 1–40 window is completed from its season container
 *     backlink ONLY when the container's core name is the page's own
 *     show AND its season matches. A related show's container, or
 *     another season's, must never be picked.
 *  4. seasonOf/episodeNumberOf — the live label shapes («مسلسل سلمى –
 *     الحلقة 42» with the en-dash, the ordinal tails, bare season
 *     digits).
 *  5. THE TRACE — the source report's arabseed line now carries
 *     `load=` and `resolve=` bits, and every new resolution resets
 *     them (no bleed from a previous episode's walk).
 *
 * Run: npx tsx scripts/test-arabseed-grid-v104.ts
 */

import {
  collectGridAnchors,
  episodeNumberOf,
  getArabseedTrace,
  pickSeasonContainer,
  relNextOf,
  seasonOf,
  setArabseedMatched,
  setArabseedResolve,
  type GridAnchor,
  type GridFetcher,
} from '../src/providers/arabic/arabseed';
import { parse } from '../src/providers/html';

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

// ── fixtures ─────────────────────────────────────────────────────────────

/** A selary grid page: N episode anchors + optional rel=next chain. */
const gridPage = (
  from: number,
  to: number,
  next?: string,
): { html: string; anchors: GridAnchor[] } => {
  const anchors: GridAnchor[] = [];
  let items = '';
  for (let i = from; i <= to; i += 1) {
    const url = `https://myseed.sbs/ep-${i}/`;
    items += `<li><a href="${url}"><span class="epi__num">مسلسل سلمى – الحلقة ${i}</span></a></li>`;
    anchors.push({ url, label: `مسلسل سلمى – الحلقة ${i}` });
  }
  const head = next
    ? `<link rel="next" href="${next}" />`
    : '<link rel="canonical" href="https://myseed.sbs/selary/x/" />';
  return { html: `<html><head>${head}</head><body><ul class="episodes__list">${items}</ul></body></html>`, anchors };
};

/** An episode page with season-container backlinks (the breadcrumb). */
const episodePage = (backlinks: [string, string][]): string => {
  const as = backlinks
    .map(([href, text]) => `<a href="${href}">${text}</a>`)
    .join('');
  return `<html><body><ul class="episodes__list"><li><a href="https://myseed.sbs/ep-42/"><span class="epi__num">مسلسل سلمى – الحلقة 42</span></a></li></ul><nav>${as}</nav></body></html>`;
};

const SHOW = 'https://myseed.sbs/selary/salma/';
const SEASON1 = 'https://myseed.sbs/selary/salma-season-1/';
const SEASON2 = 'https://myseed.sbs/selary/salma-season-2/';
const RELATED = 'https://myseed.sbs/selary/salma-tonight/';

const main = async (): Promise<void> => {
  // ── 1. relNextOf ─────────────────────────────────────────────────────────

  console.log('\n--- 1. relNextOf: the canonical chain link ---');

  expect(
    'live selary shape extracts page/2',
    relNextOf(
      '<link rel="canonical" href="X" /><link rel="next" href="https://myseed.sbs/selary/salma/page/2/" />',
    ),
    'https://myseed.sbs/selary/salma/page/2/',
  );
  expect(
    'attribute order swapped still matches',
    relNextOf('<link href="https://x/page/3/" rel="next" />'),
    'https://x/page/3/',
  );
  expect(
    'single-quoted attributes match',
    relNextOf("<link rel='next' href='https://x/2/' />"),
    'https://x/2/',
  );
  expect(
    'entity-encoded href is decoded',
    relNextOf('<link rel="next" href="https://x/page/2/?a=1&amp;b=2" />'),
    'https://x/page/2/?a=1&b=2',
  );
  expect(
    'an episode page (no rel=next) reads null',
    relNextOf('<link rel="canonical" href="Y" /><link rel="stylesheet" href="s.css" />'),
    null,
  );
  expect(
    'other rel values never match',
    relNextOf('<link rel="prev" href="https://x/page/1/" />'),
    null,
  );

  // ── 2. collectGridAnchors — the walk ─────────────────────────────────────

  console.log('\n--- 2. collectGridAnchors: the pagination walk ---');

  const fixtureFetcher =
    (pages: Record<string, string>): GridFetcher =>
    async (url) => {
      const html = pages[url];
      return html != null ? { ok: true, text: html } : { ok: false, text: '' };
    };

  // The سلمى shape: page1 (1–40) → page2 (41–80) → page3 (81–90), the
  // exact live chain. Fixture scales it down: 3+2+1 anchors.
  {
    const p1 = gridPage(1, 3, 'https://x/page/2/');
    const p2 = gridPage(4, 5, 'https://x/page/3/');
    const p3 = gridPage(6, 6);
    const { anchors, pages } = await collectGridAnchors(
      p1.html,
      p1.anchors,
      fixtureFetcher({
        'https://x/page/2/': p2.html,
        'https://x/page/3/': p3.html,
      }),
    );
    expect('three-page chain merges every episode', anchors.length, 6);
    expect('three-page chain counts its pages', pages, 3);
    expect(
      'merge keeps page order (last anchor is ep 6)',
      anchors[anchors.length - 1]?.label.includes('6'),
      true,
    );
  }

  {
    // A looping chain (page 2 links itself): the walk must END, not hang.
    const p1 = gridPage(1, 2, 'https://x/page/2/');
    const p2 = gridPage(1, 2, 'https://x/page/2/');
    const { anchors, pages } = await collectGridAnchors(
      p1.html,
      p1.anchors,
      fixtureFetcher({ 'https://x/page/2/': p2.html }),
    );
    expect('a looping chain stops without duplicating', anchors.length, 2);
    expect('a looping chain counts the pages it consumed', pages, 2);
  }

  {
    // Overlapping pages (page 2 repeats one anchor, adds one).
    const p1 = gridPage(1, 2, 'https://x/page/2/');
    const p2 = gridPage(2, 3);
    const { anchors } = await collectGridAnchors(
      p1.html,
      p1.anchors,
      fixtureFetcher({ 'https://x/page/2/': p2.html }),
    );
    expect('overlapping pages dedupe by URL', anchors.length, 3);
  }

  {
    // A dead page (404) ends the walk with what page 1 had.
    const p1 = gridPage(1, 40, 'https://x/page/2/');
    const { anchors, pages } = await collectGridAnchors(
      p1.html,
      p1.anchors,
      fixtureFetcher({}),
    );
    expect('a dead next page keeps page 1', anchors.length, 40);
    expect('a dead next page counts one page', pages, 1);
  }

  {
    // A next page whose grid is empty (a 404 shell) ends the walk.
    const p1 = gridPage(1, 2, 'https://x/page/2/');
    const { anchors, pages } = await collectGridAnchors(
      p1.html,
      p1.anchors,
      fixtureFetcher({
        'https://x/page/2/': '<html><head><title>الصفحة غير موجودة</title></head><body></body></html>',
      }),
    );
    expect('an empty next grid keeps page 1', anchors.length, 2);
    expect('an empty next grid counts one page', pages, 1);
  }

  {
    // A runaway chain stops at the cap (8 pages).
    const chain: Record<string, string> = {};
    for (let n = 2; n <= 30; n += 1) {
      const page = gridPage((n - 1) * 5 + 1, n * 5, `https://x/page/${n + 1}/`);
      chain[`https://x/page/${n}/`] = page.html;
    }
    const p1 = gridPage(1, 5, 'https://x/page/2/');
    const { anchors, pages } = await collectGridAnchors(
      p1.html,
      p1.anchors,
      fixtureFetcher(chain),
    );
    expect('a runaway chain caps at 8 pages', pages, 8);
    expect('the capped walk still merged its episodes', anchors.length, 40);
  }

  {
    // A throwing fetcher never rejects the walk.
    const p1 = gridPage(1, 2, 'https://x/page/2/');
    const { anchors, pages } = await collectGridAnchors(p1.html, p1.anchors, async () => {
      throw new Error('net');
    });
    expect('a throwing fetcher keeps page 1', anchors.length, 2);
    expect('a throwing fetcher counts one page', pages, 1);
  }

  {
    // The episode-page window: no rel=next of its own → pages=1, the
    // window as-is (the rescue completes it separately).
    const win = gridPage(1, 40);
    const { anchors, pages } = await collectGridAnchors(
      win.html,
      win.anchors,
      fixtureFetcher({}),
    );
    expect('a static window passes through unchanged', anchors.length, 40);
    expect('a static window counts one page', pages, 1);
  }

  // ── 3. pickSeasonContainer — the wrong-content guard ─────────────────────

  console.log('\n--- 3. pickSeasonContainer: the backlink gates ---');

  const pickOn = (html: string, title: string, season: number) =>
    pickSeasonContainer(parse(html), title, season);

  // The live سلمى E42 page: the show container + the season container,
  // both legit. The SEASON-marked one wins (its grid is provably S1).
  expect(
    'the season-marked container wins on a live-shaped page',
    pickOn(
      episodePage([
        [SHOW, 'مسلسل سلمى'],
        [SEASON1, 'مسلسل سلمى الموسم الاول'],
      ]),
      'سلمى الحلقة 42 الثانية والاربعون',
      1,
    ),
    SEASON1,
  );

  expect(
    'a related show\'s container is never picked (name gate)',
    pickOn(
      episodePage([
        [RELATED, 'مسلسل سلمى الليلة'],
        [SEASON1, 'مسلسل سلمى الموسم الاول'],
      ]),
      'سلمى الحلقة 42 الثانية والاربعون',
      1,
    ),
    SEASON1,
  );

  expect(
    'a related-show-only page picks nothing',
    pickOn(
      episodePage([[RELATED, 'مسلسل سلمى الليلة']]),
      'سلمى الحلقة 42 الثانية والاربعون',
      1,
    ),
    null,
  );

  expect(
    'another season\'s marked container is rejected (season gate)',
    pickOn(
      episodePage([[SEASON2, 'مسلسل سلمى الموسم الثاني']]),
      'سلمى الحلقة 42 الثانية والاربعون',
      1,
    ),
    null,
  );

  expect(
    'a season-less container vouches for a season-1 page',
    pickOn(
      episodePage([[SHOW, 'مسلسل سلمى']]),
      'سلمى الحلقة 42 الثانية والاربعون',
      1,
    ),
    SHOW,
  );

  expect(
    'a season-less container never vouches for a season-2 page',
    pickOn(
      episodePage([
        [SHOW, 'مسلسل سلمى'],
        [SEASON1, 'مسلسل سلمى الموسم الاول'],
      ]),
      'سلمى الحلقة 5',
      2,
    ),
    null,
  );

  expect(
    'the matching season\'s marked container wins on multi-season pages',
    pickOn(
      episodePage([
        [SEASON1, 'مسلسل سلمى الموسم الاول'],
        [SEASON2, 'مسلسل سلمى الموسم الثاني'],
      ]),
      'سلمى الحلقة 5',
      2,
    ),
    SEASON2,
  );

  expect(
    'the bare-digit season shape (باب الحارة 13) passes the season gate',
    pickOn(
      episodePage([
        ['https://myseed.sbs/selary/bab-13/', 'مسلسل باب الحارة 13'],
      ]),
      'باب الحارة 13 الحلقة 30',
      13,
    ),
    'https://myseed.sbs/selary/bab-13/',
  );

  expect(
    'a page without selary backlinks picks nothing',
    pickOn(episodePage([]), 'سلمى الحلقة 42', 1),
    null,
  );

  expect(
    'duplicate backlinks are deduped (no crash, one verdict)',
    pickOn(
      episodePage([
        [SEASON1, 'مسلسل سلمى الموسم الاول'],
        [SEASON1, 'مسلسل سلمى الموسم الاول'],
        [SEASON1, 'مسلسل سلمى الموسم الاول'],
      ]),
      'سلمى الحلقة 42',
      1,
    ),
    SEASON1,
  );

  expect(
    'an unparseable page title picks nothing (no proof, no merge)',
    pickOn(episodePage([[SHOW, 'مسلسل سلمى']]), '', 1),
    null,
  );

  // ── 4. seasonOf / episodeNumberOf — the live label shapes ────────────────

  console.log('\n--- 4. the live label shapes ---');

  expect(
    'epi__num label with en-dash reads the episode',
    episodeNumberOf('مسلسل سلمى – الحلقة 42'),
    42,
  );
  expect(
    'the ordinal tail never hides the digit',
    episodeNumberOf('مسلسل سلمى الحلقة 90 التسعون والاخيرة'),
    90,
  );
  expect(
    'the season container\'s title reads season 1',
    seasonOf('مسلسل سلمى الموسم الاول'),
    1,
  );
  expect(
    'the bare season digit before الحلقة reads 13 (باب الحارة)',
    seasonOf('باب الحارة 13 الحلقة 30'),
    13,
  );
  expect(
    'the selary slug digit reads the season',
    seasonOf('https://myseed.sbs/selary/bab-13/'),
    13,
  );
  expect(
    'a season-1 episode slug stays season-null (defaults to 1 downstream)',
    seasonOf(
      'https://myseed.sbs/%d9%85%d8%b3%d9%84%d8%b3%d9%84-%d8%b3%d9%84%d9%85%d9%89-%d8%a7%d9%84%d8%ad%d9%84%d9%82%d8%a9-42-%d8%a7%d9%84%d8%ab%d8%a7%d9%86%d9%8a%d8%a9-%d9%88%d8%a7%d9%84%d8%a7%d8%b1%d8%a8%d8%b9%d9%88%d9%86/',
    ),
    null,
  );

  // ── 5. the trace contract ────────────────────────────────────────────────

  console.log('\n--- 5. the trace: load= and resolve= reach the report ---');

  setArabseedMatched(1);
  setArabseedResolve('ok:S1E42');
  {
    const t = getArabseedTrace();
    expect('matched is recorded', t?.matched, 1);
    expect('resolve verdict is recorded', t?.resolve, 'ok:S1E42');
    expect('load starts null (nothing claimed it yet)', t?.load, null);
  }
  setArabseedResolve('no-url');
  expect(
    'a later verdict overwrites the earlier one',
    getArabseedTrace()?.resolve,
    'no-url',
  );

  // The report renderer concatenates the new bits — the source contract
  // the next pasted report depends on (rendered as a source-shape check;
  // the component itself is React Native and stays out of Node).
  const fs = await import('node:fs');
  const diagnostics = fs.readFileSync('src/components/SourceDiagnostics.tsx', 'utf8');
  expect(
    'the report line renders load=',
    diagnostics.includes('`load=${arabseed.load}`'),
    true,
  );
  expect(
    'the report line renders resolve=',
    diagnostics.includes('`resolve=${arabseed.resolve}`'),
    true,
  );


};

main()
  .then(() => {
console.log(
  `\n${failed === 0 ? 'ALL PASSED' : 'FAILED'} (${passed} passed, ${failed} failed)`,
);
process.exit(failed === 0 ? 0 : 1);
  })
  .catch((e) => {
    console.error('SUITE CRASHED:', e);
    process.exit(1);
  });
