'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { mergeRedirects } = require('../lib/redirects-merge');

const doc = (redirects) => JSON.stringify({ version: 1, redirects }, null, 2) + '\n';
const routes = (live, drafts = []) => ({
  targetExists: (to) => !to.startsWith('/') || live.includes(to) || drafts.includes(to),
  isLiveArticle: (from) => live.includes(from),
});
const out = (r) => JSON.parse(r.content).redirects;

test('stale working copy cannot revert a move pushed to the repo (the 1da5f958 case)', () => {
  // Repo moved /m/features/x -> /m/assign/x after the working copy was seeded.
  const local = doc([{ from: '/old/x', to: '/m/features/x' }]);
  const branch = doc([
    { from: '/old/x', to: '/m/assign/x' },
    { from: '/m/features/x', to: '/m/assign/x' },
  ]);
  const r = mergeRedirects(local, branch, routes(['/m/assign/x']));
  assert.deepEqual(out(r), [
    { from: '/old/x', to: '/m/assign/x' },
    { from: '/m/features/x', to: '/m/assign/x' },
  ]);
  assert.deepEqual(r.tookBranch, ['/old/x']);
  assert.deepEqual(r.added, ['/m/features/x']);
});

test('a move made in this batch survives, and the repo cannot undo it', () => {
  // The author moved /m/faq/y -> /m/assign/y; the repo still says the reverse.
  const local = doc([{ from: '/old/y', to: '/m/assign/y' }, { from: '/m/faq/y', to: '/m/assign/y' }]);
  const branch = doc([{ from: '/old/y', to: '/m/faq/y' }]);
  const r = mergeRedirects(local, branch, routes(['/m/assign/y']));
  assert.equal(r.changed, false);
  assert.equal(r.content, local);
});

test('an entry redirecting FROM a page that is live again is dropped', () => {
  const local = doc([{ from: '/m/assign/z', to: '/m/create/z' }]);
  const branch = doc([{ from: '/m/create/z', to: '/m/assign/z' }]);
  const r = mergeRedirects(local, branch, routes(['/m/assign/z']));
  assert.deepEqual(out(r), [{ from: '/m/create/z', to: '/m/assign/z' }]);
  assert.deepEqual(r.dropped, ['/m/assign/z']);
});

test('a target vacated on the other side is followed through its redirect', () => {
  // Working copy added /old/q -> /m/a/q; the repo then moved /m/a/q -> /m/b/q.
  const local = doc([{ from: '/old/q', to: '/m/a/q' }]);
  const branch = doc([{ from: '/m/a/q', to: '/m/b/q' }]);
  const r = mergeRedirects(local, branch, routes(['/m/b/q']));
  assert.deepEqual(out(r), [{ from: '/old/q', to: '/m/b/q' }, { from: '/m/a/q', to: '/m/b/q' }]);
  assert.deepEqual(r.followed, ['/old/q']);
});

test('both targets exist: the working copy wins', () => {
  const local = doc([{ from: '/old/p', to: '/m/new/p' }]);
  const branch = doc([{ from: '/old/p', to: '/m/other/p' }]);
  const r = mergeRedirects(local, branch, routes(['/m/new/p', '/m/other/p']));
  assert.equal(r.changed, false);
});

test('an entry this batch created and orphaned soft-lands on the module landing', () => {
  const local = doc([{ from: '/modules/sp/reports/old-slug', to: '/modules/sp/reports/New-Slug' }]);
  const r = mergeRedirects(local, doc([]), routes(['/modules/sp', '/home']));
  assert.deepEqual(out(r), [{ from: '/modules/sp/reports/old-slug', to: '/modules/sp' }]);
  assert.deepEqual(r.softLanded, ['/modules/sp/reports/old-slug']);
  // no module landing -> /home; no landing at all -> dropped
  assert.deepEqual(out(mergeRedirects(local, doc([]), routes(['/home']))), [{ from: '/modules/sp/reports/old-slug', to: '/home' }]);
  assert.deepEqual(out(mergeRedirects(local, doc([]), routes([]))), []);
});

test('a truly dangling entry is left for the pre-flight to report', () => {
  const local = doc([{ from: '/old/gone', to: '/m/nowhere' }]);
  const r = mergeRedirects(local, doc([{ from: '/old/gone', to: '/m/nowhere' }]), routes([]));
  assert.equal(r.changed, false);
  assert.deepEqual(out(r), [{ from: '/old/gone', to: '/m/nowhere' }]);
});

test('draft and external targets count as existing; loops do not hang', () => {
  const local = doc([
    { from: '/a', to: '/draft' },
    { from: '/b', to: 'https://example.com/x' },
    { from: '/c', to: '/d' },
    { from: '/d', to: '/c' },
  ]);
  const r = mergeRedirects(local, local, routes([], ['/draft']));
  assert.equal(r.changed, false);
});

test('no branch copy, or identical copies: unchanged', () => {
  const local = doc([{ from: '/a', to: '/b' }]);
  assert.equal(mergeRedirects(local, null, routes(['/b'])).content, local);
  assert.equal(mergeRedirects(local, local, routes(['/b'])).changed, false);
});

test('invalid JSON on either side throws', () => {
  assert.throws(() => mergeRedirects('{', doc([]), routes([])), /queued copy/);
  assert.throws(() => mergeRedirects(doc([]), '{', routes([])), /publish-branch copy/);
  assert.throws(() => mergeRedirects('{"redirects":{}}', doc([]), routes([])), /no "redirects" list/);
});
