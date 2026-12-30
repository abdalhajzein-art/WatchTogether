/**
 * Offline regression checks — the splash cap.
 * Part of the `npm test` suite: pure logic and source-contract
 * assertions, no device or network required.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel: string) => readFileSync(rel, 'utf8');

const splash = read('src/screens/SplashScreen.tsx');

assert.ok(
  splash.includes('const SPLASH_MAX_WAIT_MS = 2800;'),
  'splash cap constant must be 2800ms',
);

const capBody = splash.slice(
  splash.indexOf('const capTimer = setTimeout'),
  splash.indexOf('}, SPLASH_MAX_WAIT_MS);'),
);
assert.ok(
  capBody.includes('bootDoneRef.current = true') &&
    capBody.includes('maybeExitRef.current();'),
  'cap timer must force bootDone and trigger exit',
);

assert.ok(
  (splash.match(/exitedByCap/g) ?? []).length >= 4,
  'exitedByCap must guard every post-await branch (cap/async race)',
);
assert.ok(
  /if \(info\?\.hasUpdate\) \{[\s\S]*?if \(cancelled \|\| exitedByCap\) return;/.test(splash),
  'update modal must stay closed when the cap already exited',
);

assert.ok(
  (splash.match(/clearTimeout\(capTimer\)/g) ?? []).length >= 2,
  'capTimer must be cleared on success AND in cleanup',
);

const pkg = read('package.json');
assert.ok(
  pkg.includes('tsx scripts/check-splash-cap.ts'),
  'this suite must run in the npm test chain',
);

console.log('checks: ALL 5 CHECKS PASSED');
