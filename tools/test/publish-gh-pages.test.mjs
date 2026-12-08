import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'publish-gh-pages.sh');
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

/** A work repo with site/ committed, and an empty bare "origin". */
function makeRepos() {
  const base = mkdtempSync(join(tmpdir(), 'ghp-'));
  const origin = join(base, 'origin.git');
  const work = join(base, 'work');
  execFileSync('git', ['init', '-q', '--bare', origin]);
  mkdirSync(join(work, 'site', 'assets'), { recursive: true });
  git(work, 'init', '-q');
  git(work, 'config', 'user.name', 'Test User');
  git(work, 'config', 'user.email', 'test@example.com');
  git(work, 'remote', 'add', 'origin', origin);
  writeFileSync(join(work, 'site', 'index.html'), 'v1');
  writeFileSync(join(work, 'site', 'assets', 'app.js'), 'js');
  writeFileSync(join(work, 'README.md'), 'not deployed');
  git(work, 'add', '.');
  git(work, 'commit', '-q', '-m', 'init');
  return { work, origin };
}

const publish = (work) => execFileSync('bash', [SCRIPT, 'site', 'origin', 'gh-pages'], { cwd: work, encoding: 'utf8' });

test('publishes the content of site/ at the root of gh-pages, with .nojekyll', () => {
  const { work, origin } = makeRepos();
  publish(work);
  const files = git(origin, 'ls-tree', '-r', '--name-only', 'gh-pages').split('\n').sort();
  assert.deepEqual(files, ['.nojekyll', 'assets/app.js', 'index.html']);
  assert.equal(git(origin, 'log', '-1', '--format=%an', 'gh-pages'), 'Test User');
});

test('publishing an unchanged site adds no commit', () => {
  const { work, origin } = makeRepos();
  publish(work);
  const first = git(origin, 'rev-parse', 'gh-pages');
  publish(work);
  assert.equal(git(origin, 'rev-parse', 'gh-pages'), first);
});

test('a changed site is published as a new commit on top of the previous one (no force push)', () => {
  const { work, origin } = makeRepos();
  publish(work);
  const first = git(origin, 'rev-parse', 'gh-pages');
  writeFileSync(join(work, 'site', 'index.html'), 'v2');
  git(work, 'commit', '-q', '-am', 'v2');
  publish(work);
  assert.equal(git(origin, 'rev-parse', 'gh-pages^'), first);
  assert.equal(git(origin, 'show', 'gh-pages:index.html'), 'v2');
});
