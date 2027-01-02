'use strict';

/**
 * Deploy-time guard for data/redirects.json.
 *
 * The server edits a working copy of that file on its own disk for the whole
 * time a batch is open (loadRedirectsBase is disk-first), then ships the WHOLE
 * file. If the publish branch's copy changes meanwhile - articles moved by a
 * commit pushed to the repo - the working copy is stale: shipping it reverts
 * those redirects and leaves entries pointing at the vacated routes. The
 * pre-flight then (rightly) refuses every deploy, and no author can fix it
 * from the authoring tool. That is how 1da5f958 (nine articles moved into
 * assign-and-schedule) blocked publishing for two weeks.
 *
 * There is no recorded common ancestor, so this is not a three-way merge. It
 * uses the one fact the pre-flight already has - which routes will exist
 * after this deploy - to decide, per `from`:
 *
 *   - same target on both sides           -> keep
 *   - targets differ                      -> the side whose target will exist
 *                                            wins; both or neither -> local
 *                                            (the newest author intent)
 *   - only in the working copy            -> keep (a move made in this batch)
 *   - only on the branch                  -> add (a move pushed to the repo)
 *   - `from` is itself a live article     -> drop (it would shadow the page;
 *                                            the build refuses it)
 *   - target gone, but another entry
 *     redirects from that target          -> follow it (A->B, B->C => A->C)
 *   - only in the working copy, and its
 *     target exists nowhere               -> soft-land on the module landing
 *                                            (/modules/<m>), else /home - the
 *                                            same place a deleted article's
 *                                            old URL is sent; dropped when
 *                                            even that is not a route
 *
 * The last rule covers an entry this batch created and then orphaned (a slug
 * rename in the raw editor followed by the article going away). The publish
 * branch never carried it, so no working link is lost. An entry the branch
 * DOES carry and that still dangles is left for the pre-flight to report:
 * that one was live until this batch, and a human should decide.
 *
 * @param {string} localRaw   the queued (server-disk) file content
 * @param {string|null} branchRaw  the publish branch's content, null if absent
 * @param {{targetExists: (to: string) => boolean, isLiveArticle: (from: string) => boolean}} routes
 *   targetExists  - may a redirect point here after this deploy (published,
 *                   draft or non-doc route; external URLs count as existing)
 *   isLiveArticle - will a real page be served at this route after this deploy
 * @returns {{content: string, changed: boolean, tookBranch: string[], added: string[], dropped: string[], followed: string[], softLanded: string[]}}
 *   each list holds `from` routes
 * @throws if either side is not valid JSON - the caller aborts the deploy
 */
function mergeRedirects(localRaw, branchRaw, routes) {
  const local = parseRedirects(localRaw, 'queued');
  const noop = { content: localRaw, changed: false, tookBranch: [], added: [], dropped: [], followed: [], softLanded: [] };
  if (branchRaw == null) return noop;
  const branch = parseRedirects(branchRaw, 'publish-branch');
  const { targetExists, isLiveArticle } = routes;
  const usable = (r) => r && typeof r.from === 'string' && typeof r.to === 'string';

  const branchByFrom = new Map();
  for (const r of branch.redirects || []) if (usable(r)) branchByFrom.set(r.from, r);

  const before = JSON.stringify(local.redirects || []);
  const tookBranch = [];
  const added = [];
  const dropped = [];
  const followed = [];
  const softLanded = [];
  const seen = new Set();
  let list = [];
  for (const r of local.redirects || []) {
    if (!usable(r)) { list.push(r); continue; }
    seen.add(r.from);
    const b = branchByFrom.get(r.from);
    if (b && b.to !== r.to && !targetExists(r.to) && targetExists(b.to)) {
      list.push({ ...r, to: b.to });
      tookBranch.push(r.from);
    } else {
      list.push({ ...r }); // a copy: the passes below rewrite `to` in place
    }
  }
  for (const [from, b] of branchByFrom) {
    if (seen.has(from)) continue;
    list.push({ ...b });
    added.push(from);
  }

  // A -> B where B is gone but B -> C exists: point A at C. Bounded, so a
  // redirect loop in the data cannot spin here.
  const byFrom = new Map();
  for (const r of list) if (usable(r)) byFrom.set(r.from, r);
  for (const r of list) {
    if (!usable(r)) continue;
    let to = r.to;
    for (let hop = 0; hop < 10 && !targetExists(to); hop++) {
      const next = byFrom.get(to);
      if (!next || next === r || next.to === to) break;
      to = next.to;
    }
    if (to !== r.to && targetExists(to)) {
      r.to = to;
      followed.push(r.from);
    }
  }

  for (const r of list) {
    if (!usable(r) || branchByFrom.has(r.from) || targetExists(r.to)) continue;
    const m = /^\/modules\/([^/]+)\//.exec(r.to);
    const landing = [m && `/modules/${m[1]}`, '/home'].find((l) => l && targetExists(l));
    r.to = landing || r.from; // from === to is dropped just below
    softLanded.push(r.from);
  }

  list = list.filter((r) => {
    if (!usable(r)) return true;
    if (r.from === r.to || isLiveArticle(r.from)) {
      dropped.push(r.from);
      return false;
    }
    return true;
  });

  const changed = JSON.stringify(list) !== before;
  if (!changed) return noop;
  return {
    content: JSON.stringify({ ...local, redirects: list }, null, 2) + '\n',
    changed,
    tookBranch,
    added,
    dropped,
    followed,
    softLanded,
  };
}

function parseRedirects(raw, which) {
  let doc;
  try {
    doc = JSON.parse(raw);
  } catch {
    throw new Error(`data/redirects.json (${which} copy) is not valid JSON`);
  }
  if (!doc || typeof doc !== 'object' || (doc.redirects != null && !Array.isArray(doc.redirects))) {
    throw new Error(`data/redirects.json (${which} copy) has no "redirects" list`);
  }
  return doc;
}

module.exports = { mergeRedirects };
