#!/usr/bin/env node

require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { v4: uuidv4 } = require('uuid');
const path = require('path');
const { spawn } = require('child_process');
const axios = require('axios');
const { ChromaClient } = require('chromadb');

const { initAuth } = require('./auth');
const { requireRole } = require('./auth/requireRole');
const { COOKIE_NAME, verifySessionToken } = require('./auth/jwt');
const chatLogger = require('./db/chat-logger');
const feedbackLogger = require('./db/feedback-logger');
const digestStore = require('./db/digest-store');
const { sendDigest, previewDigest, urlForRegion } = require('./db/digest-send');
const { gradeMarkdown } = require('./db/article-audit');
const { isAllowed } = require('./shared/access-policy.cjs');
const { resolveLlmModels, chatCompletionBody, describeLlmModels } = require('./lib/llm-config');
const matter = require('gray-matter');
const fsSync = require('fs');
// Shared docs-path -> live-route resolver (also used by the internal indexer).
const docRoutes = require('./lib/doc-routes');
const { normRoute, resolveLiveUrl } = docRoutes;
const { setFrontmatterRoles, removeFrontmatterPrivilege, setLastUpdate, setFrontmatterOwner, getFrontmatterOwner } = require('./lib/frontmatter');
const { toIndexableText, toSnippet } = require('./lib/doc-text');
const { isKnownAuthor, recordAuthor } = require('./lib/authors-registry');
const releaseEvents = require('./db/release-events');
const {
  deterministicVerdict, buildRelevanceMessages, parseRelevanceVerdict,
  parseRelevanceComment, stripRelevanceComments, injectRelevanceComment,
} = require('./lib/release-relevance');
const {
  splitFrontmatter, listHeadings, parsePatchReply, applyPatch, buildPatchMessages,
  parseUpdateComments, stripUpdateComments, injectUpdateComments, lineDiff, diffStats, NEW_ARTICLE_NOTE, changeRevision,
} = require('./lib/release-merge');
const { isEmailApproved, listApprovedEmails, addApprovedEmail, removeApprovedEmail } = require('./lib/email-allowlist');
const { mergeModuleOverviews } = require('./lib/module-overviews-merge');
const { mergeRedirects } = require('./lib/redirects-merge');

const PRIVACY_NOTICE_VERSION = '1.0';

const app = express();
const PORT = process.env.PORT || 3001;
// const PORT = 3001; // Dev

// Basic middleware setup
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// CORS setup for API routes only
app.use('/api/*', cors({
  origin: true, // Allow all origins
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
  optionsSuccessStatus: 200
}));

// Health check endpoint (public - before auth middleware)
app.get('/api/health', (req, res) => {
  res.json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
    service: 'docusaurus-integrated-api',
    version: '1.0.0'
  });
});

// External 301s for URLs retired in the 2026-03 IA/marketing consolidation.
// Pre-auth so Googlebot and old bookmarks get a real 301 instead of
// bouncing through /auth/login. Data-driven from lib/external-redirects.json.
// Deliberately NOT under data/ - that directory is shadowed at runtime by
// the Railway volume mounted at /app/data (see RAILWAY_DEPLOYMENT.md), so a
// file read only at server startup (not build time, unlike data/redirects.json)
// would silently go missing on deploy.
const externalRedirectsPath = path.join(__dirname, 'lib', 'external-redirects.json');
const externalRedirectMap = new Map();
try {
  const raw = JSON.parse(fsSync.readFileSync(externalRedirectsPath, 'utf8'));
  for (const { from, to } of raw.redirects || []) {
    const key = from === '/' ? '/' : from.replace(/\/+$/, '');
    externalRedirectMap.set(key, to);
  }
} catch (e) {
  console.error('[external-redirects] failed to load lib/external-redirects.json:', e.message);
}

// This middleware runs before cookie-parser (initAuth below sets that up),
// so parse the session cookie by hand rather than via req.cookies.
function hasValidSession(req) {
  const header = req.headers.cookie;
  if (!header) return false;
  const prefix = `${COOKIE_NAME}=`;
  const raw = header.split(';').map((part) => part.trim()).find((part) => part.startsWith(prefix));
  if (!raw) return false;
  try {
    verifySessionToken(decodeURIComponent(raw.slice(prefix.length)));
    return true;
  } catch {
    return false;
  }
}

// The site root is NOT in the redirect map above - it needs asymmetric
// behavior the generic map can't express. The homepage now lives at /home,
// so nothing is built at /; a signed-in user falling through here would get
// a 404 rather than their homepage.
//
//   anonymous (incl. Googlebot) -> 301 to the marketing site. This is the
//     whole point: / carries more inbound links than any other URL on the
//     subdomain, and robots.txt has an explicit `Allow: /$` so Google can
//     fetch it and observe the move.
//   signed-in -> 302 to /home, preserving the query string (a superadmin
//     hitting /?as=user must keep the preview; maybeApplyPreview runs later,
//     inside requireAuth, and hasValidSession ignores `as`).
//
// Staff who are logged out reach sign-in at /login, which is why redirecting
// / is safe now when it was not before (see lib/external-redirects.json).
app.get('/', (req, res) => {
  // Response varies by cookie, so it must never be cached - a stored 301
  // would keep ejecting a since-signed-in user without re-asking the server.
  // no-store does not weaken the 301 for SEO: Google doesn't use cache
  // headers for canonicalization, and recrawls observe the move sooner.
  res.set('Cache-Control', 'no-store');
  res.set('Vary', 'Cookie');
  if (hasValidSession(req)) {
    const qs = req.originalUrl.indexOf('?');
    return res.redirect(302, '/home' + (qs === -1 ? '' : req.originalUrl.slice(qs)));
  }
  return res.redirect(301, 'https://smartwinnr.com/platform');
});

app.use((req, res, next) => {
  if (req.path.startsWith('/api/') || req.path.startsWith('/auth/')) return next();
  const key = req.path === '/' ? '/' : req.path.replace(/\/+$/, '');
  const target = externalRedirectMap.get(key);
  if (!target) return next();
  // Only bounce anonymous visitors (search engines, stale bookmarks, logged-
  // out users) to the marketing site. A signed-in user landing on one of
  // these retired paths should still get the normal gated behavior for the
  // site, not get yanked out to smartwinnr.com.
  if (hasValidSession(req)) return next();
  // The redirect is conditional on login state, so browsers must never
  // cache it - a cached 301 would keep bouncing a since-logged-in user
  // without ever re-checking the server. Search engines don't rely on
  // this header for indexing, so it costs nothing for SEO.
  res.set('Cache-Control', 'no-store');
  return res.redirect(301, target);
});

// ---------------------------------------------------------------------------
// Release-pipeline draft intake (smartwinnr_prd's tools/release/push-article-
// drafts.js). Machine-authenticated (shared secret, not a superadmin
// session) - it calls generateHandler/saveHandler in-process so a
// release-triggered draft goes through the exact same LLM prompt and save
// rules a human editor gets, just with a synthetic service "user".
//
// Payload contract (matches push-article-drafts.js's header doc):
//   POST /api/release-drafts   header: x-release-shared-secret
//   { tag, deployedAt, deployer, audience, changes: [
//       { issueId, issueUrl, changeType, subject, sections, body, files } ] }
//
// v1 scope: audience must be "client" (the only destination this repo is
// today); always creates a fresh draft (no existing-article matching yet -
// that needs the Chroma index wired in as a second step); no Teams
// notification yet (documented as the next increment, not built here).
// ---------------------------------------------------------------------------

const RELEASE_DRAFTS_SECRET = process.env.RELEASE_DRAFTS_SECRET;
const RELEASE_DRAFTS_MAX_CHANGES = 20; // defensive cap - one deploy should never trigger runaway LLM spend

function requireReleaseSecret(req, res, next) {
  const provided = req.headers['x-release-shared-secret'];
  // constantTimeEq (defined later in this file, resolved at call time) -
  // a plain !== comparison leaks the match length through timing.
  if (!RELEASE_DRAFTS_SECRET || !provided || !constantTimeEq(String(provided), RELEASE_DRAFTS_SECRET)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
}

const RELEASE_SERVICE_USER = { email: 'release-pipeline@smartwinnr.com', roles: ['superadmin'], name: 'Release Pipeline' };

/** Minimal heuristic map from the code module a commit touched to a real
 *  Docusaurus module + sub-folder. Deliberately small and explicit rather
 *  than a fuzzy guess - an unmapped module is reported back as
 *  skipped-no-module rather than silently misfiled. Extend this table as real deploys
 *  surface modules it doesn't cover yet. */
// Which real Docusaurus module a code module maps to. Deliberately small
// and explicit - an unmapped module is reported back as skipped-no-module
// rather than silently misfiled. subFolder is NOT hardcoded here
// any more (see subFolderForChangeType) - it used to force every article
// into "features" regardless of what kind of change it actually was.
const RELEASE_MODULE_MAP = {
  'modules/quiz': 'quiz',
  'modules/coaching': 'ai-coaching',
  'modules/field-coaching': 'field-coaching',
  'modules/smartpath': 'smartpath',
  'modules/smartfeed': 'smartfeed',
  'modules/survey': 'survey',
  'modules/competition': 'competition',
  'modules/notifications': 'notifications',
  'modules/forms': 'forms',
  'modules/knowledge-hub': 'knowledge-hub',
};

// RELEASE_MODULE_MAP above uses generic/singular names that don't match
// smartwinnr_9543's actual modules/<dir> names (confirmed live - a commit
// touching modules/quizzes failed with "No module mapping for files" since
// no "modules/quiz" directory exists there). Rather than rewrite that map,
// this is a SEPARATE alias layer: real source directory -> destination doc
// module slug, consulted first in mapChangeToDestination, falling back to
// RELEASE_MODULE_MAP unchanged. Several source directories legitimately
// share one destination (quizzes + questions + quiztakenbyusers -> quiz).
const RELEASE_SOURCE_ALIASES = {
  'modules/quizzes': 'quiz',
  'modules/questions': 'quiz',
  'modules/quiztakenbyusers': 'quiz',
  // modules/coachings has no clean file-path split between AI-coaching and
  // video-coaching code (ai-personas/ai-voices/ai-coaching-auto-generator
  // sit next to coaching-instances/video-converter with no separate
  // directory) - routed to video-coaching per explicit call, not a guess.
  'modules/coachings': 'video-coaching',
  'modules/smartpaths': 'smartpath',
  // SmartFeed's real source directory is modules/contents (its controllers
  // are smartFeed-restapi.server.controller.js / smartFeedInstance...),
  // not a "modules/smartfeed" directory - none exists.
  'modules/contents': 'smartfeed',
  'modules/surveys': 'survey',
  'modules/surveytakenbyusers': 'survey',
  'modules/competitions': 'competition',
  'modules/k-hub': 'knowledge-hub',
  'modules/conversation-intelligence': 'conversation-intelligence',
  'modules/content-center': 'content-center',
  'modules/authoringTools': 'authoringtools',
};

/** The house style's own title-shape table distinguishes "How to..."
 *  (create-and-manage) from "What is..." (features) from "Troubleshooting
 *  ..." (faqs-and-troubleshooting) - Change-Type is the signal we have for
 *  which of those a release-drafted article actually is. `feature` is
 *  something new to do, so it gets a how-to home; `bug` is naturally a
 *  troubleshooting/FAQ entry, not an instructional walkthrough (this also
 *  discourages the model from inventing a padded "Steps" section for a fix
 *  with no real user action - see the bug-specific note in
 *  buildRoughExplanation); `enhancement` explains an existing capability
 *  that got better. `refactor` shouldn't reach here at all (audience=client
 *  + Change-Type=refactor is already flagged as a contract smell) but
 *  falls back to `features` defensively rather than throwing. */
function subFolderForChangeType(changeType) {
  if (changeType === 'feature') return 'create-and-manage';
  if (changeType === 'bug') return 'faqs-and-troubleshooting';
  return 'features'; // enhancement, refactor (defensive), anything else
}

// Modules whose articles overlap in subject matter enough that a change
// routed to one should also SEARCH the other for an existing article to
// update. modules/coachings code (routed to video-coaching) regularly
// touches features documented under ai-coaching (e.g. coaching reports
// live in ai-coaching/reports-and-analytics) - searching only the mapped
// module made those updates impossible and every such change drafted a
// duplicate-topic article. Affects match scope ONLY, never where a fresh
// article is created.
const RELATED_SEARCH_MODULES = {
  'video-coaching': ['ai-coaching'],
  'ai-coaching': ['video-coaching'],
};

function mapChangeToDestination(change) {
  const files = Array.isArray(change.files) ? change.files : [];
  // Collect EVERY mapped module (ordered, unique), not just the first hit -
  // a multi-module commit used to land wherever its first listed file
  // pointed, and the match search never saw the other modules at all.
  const modules = [];
  for (const f of files) {
    const module = RELEASE_SOURCE_ALIASES[f] || RELEASE_MODULE_MAP[f];
    if (module && !modules.includes(module)) modules.push(module);
  }
  if (modules.length === 0) return null;
  const searchModules = [...modules];
  for (const m of modules) {
    for (const related of RELATED_SEARCH_MODULES[m] || []) {
      if (!searchModules.includes(related)) searchModules.push(related);
    }
  }
  return {
    // Where a FRESH article is created: the first mapped module (unchanged
    // contract). Where the matcher LOOKS: all of them, plus related modules.
    module: modules[0],
    subFolder: subFolderForChangeType(change.changeType),
    searchModules,
  };
}

function releaseSlugify(s) {
  return String(s || '').toLowerCase()
    .replace(/['‘’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
}

function buildRoughExplanation(change) {
  const sections = change.sections || {};
  const order = ['What changed', 'Why', 'How to use', 'Notes'];
  const parts = [];
  for (const label of order) {
    const value = sections[label];
    if (value && String(value).trim()) parts.push(`${label}: ${String(value).trim()}`);
  }
  // The commit's "How to use" legitimately names privileges/permissions for
  // internal readers, but customers must never see permission or role
  // names - if a feature isn't visible to them, the answer is "contact
  // support", not "you're missing privilege X" (an internal identifier).
  // Live-verified failure mode (#9551): the original wording only covered
  // whether a FEATURE is visible at all - it didn't stop the model from
  // naming a role for WHO may perform one action inside an already-visible
  // feature ("If you have Org Admin privileges, you can perform Reindex
  // all"). Both are the same rule from the reader's side: never learn an
  // internal role/permission name either way.
  parts.push('Editorial note: never name a specific role or permission anywhere in the article - neither for whether a feature is visible at all, nor for who is allowed to perform one particular action inside a feature everyone can otherwise see. Do not write things like "Org Admin", "if you have X privileges", or "restricted to admins". These two cases get different treatment: a fully-gated FEATURE still gets a line saying the option may not be visible to everyone, and to contact SmartWinnr support if it is missing - the article is about that feature, so it cannot simply omit it. A single ACTION restricted to a role within an otherwise-visible feature (e.g. an admin-only "Reindex all" button on a page everyone can open) is different: leave that step out of the article entirely - do not describe it, do not hint it exists, do not say it "requires the right permissions". Role-restricted operational actions like this are handled by SmartWinnr support, not documented for customers to attempt themselves. Only include the actions a general user/editor of the feature can actually take.');
  // Live-verified failure mode (#9551): "Notes" is written for engineers -
  // the commit contract itself describes it as "limits, migrations,
  // follow-ups" - and got reflected into the article almost verbatim,
  // including a raw script path + CLI flag ("run
  // scripts/reindex_role_play_inventory.js --execute") presented as
  // something the reader should do, and a raw internal field name
  // ("is_indexed") in a warning box. The reader cannot run a script in
  // this codebase, and a one-time migration the team already performed at
  // deploy time is not a step for them to take - it directly contradicted
  // the article's own Steps section, which (correctly, from "How to use")
  // already described the real customer-facing action as clicking a
  // button in the UI.
  parts.push('Editorial note: never write a raw file path, script name, CLI command or flag, or internal field/flag/index name into the article (e.g. a script under scripts/, a flag like --execute, a field like is_indexed) - these are implementation detail for engineers, not something the reader can run or inspect. If "Notes" describes a one-time deploy-time or migration step the team already carried out, that is NOT an instruction for the reader - leave it out of the article entirely. If it explains a real, currently-visible limitation the reader might notice, describe only the visible symptom in plain language (e.g. "newly-added items may take a short time to become searchable") without naming how it works internally. "How to use" is the authoritative source for what the reader actually does - never let "Notes" override or duplicate it.');
  // Live-verified failure mode: a bug fix has no real user action, but the
  // canonical article structure still expects a Steps section - left to
  // its own judgment, the model invents padded busywork ("gather feedback
  // from learners", "monitor how it behaves") to fill it. A fix is
  // evergreen-describable without pretending it's a walkthrough.
  if (change.changeType === 'bug') {
    parts.push('Editorial note: this is a bug fix, not a feature - there is likely no real action for the reader to take. Do NOT invent a Steps section with made-up actions like "monitor", "gather feedback", or "review your settings" just to fill the template. Instead, briefly describe the correct behavior now (a short paragraph or 2-3 bullets is enough) - the reader is here to confirm the fix, not to follow a procedure. Only include Steps if there is a genuine action, such as a setting the reader must now configure.');
  }
  return parts.join('\n\n');
}

/** Release-draft provenance comments trace an article back to every commit
 *  that produced or refined it - one comment per absorbed issue, stacked
 *  right after the closing frontmatter fence. The SERVER is the sole owner
 *  of these comments: they are stripped before markdown is sent to the LLM
 *  and the merged set is re-injected after generation, so the model can
 *  never drop or garble them (it used to - refine buried older issue ids
 *  and the matcher then missed them).
 *  `tag=(\S*?)` (not \S+) so a legacy malformed `tag= issue=...` comment
 *  from an empty deploy tag still parses instead of being invisible.
 *  `rev=` fingerprints the commit message that produced the comment (see
 *  changeRevision); comments written before it existed have none. */
const PROVENANCE_RE = /\{\/\*\s*release-draft:\s*tag=(\S*?)\s+issue=(\S+)\s+url=(\S+?)(?:\s+rev=(\S+?))?\s*\*\/\}/g;

/** ALL provenance comments in the article, in file order (newest first by
 *  construction - injectProvenanceComments writes them that way). */
function parseProvenanceComments(markdown) {
  const out = [];
  for (const m of String(markdown || '').matchAll(PROVENANCE_RE)) {
    out.push({ tag: m[1] || null, issueId: m[2], url: m[3], rev: m[4] || null });
  }
  return out;
}

/** The newest provenance comment, or null - kept with its original
 *  single-comment signature for the drafts list and the publish log. */
function parseProvenanceComment(markdown) {
  return parseProvenanceComments(markdown)[0] || null;
}

/** Removes every provenance comment (and its trailing newline) so the LLM
 *  never sees machine-managed metadata it might copy, move, or mangle. */
function stripProvenanceComments(markdown) {
  return String(markdown || '').replace(new RegExp(PROVENANCE_RE.source + '[ \\t]*\\n?', 'g'), '');
}

/** Injects the full provenance set (deduped by issue id, first entry wins -
 *  callers pass newest first) right after the closing frontmatter fence.
 *  MDX has no HTML-comment syntax - <!-- --> is a build-breaking parse
 *  error there, not a no-op like in plain markdown. {/* *\/} is the MDX form. */
function injectProvenanceComments(markdown, provenances) {
  const seen = new Set();
  const lines = [];
  for (const p of provenances || []) {
    const id = String(p.issueId);
    if (seen.has(id)) continue;
    seen.add(id);
    // Normalize an empty tag to 'untagged' so the comment always parses.
    lines.push(`{/* release-draft: tag=${p.tag || 'untagged'} issue=${p.issueId} url=${p.url}${p.rev ? ` rev=${p.rev}` : ''} */}`);
  }
  if (lines.length === 0) return markdown;
  const fenceEnd = markdown.indexOf('\n---', markdown.indexOf('---') + 3);
  if (fenceEnd === -1) return markdown;
  const insertAt = fenceEnd + 4;
  return markdown.slice(0, insertAt) + '\n' + lines.join('\n') + markdown.slice(insertAt);
}

const PUBLISH_LOG_PATH = path.join(__dirname, 'release-publish-log.jsonl');

/** Placeholder for the release-notes step that doesn't exist yet: every
 *  publish appends one durable, structured line here (article path, who
 *  approved it, who owned it before, and - when the article originated
 *  from the release pipeline - the tag/issue that produced it). This is
 *  NOT a release-notes system; it's the data a future aggregator would
 *  need, captured now rather than lost, so building that aggregator later
 *  doesn't require reconstructing history. Append-only, gitignored,
 *  best-effort - a logging failure must never block a publish. */
function appendPublishLogEntry(target, preSaveMarkdown, publisherEmail, previousOwner) {
  try {
    const provenance = parseProvenanceComment(preSaveMarkdown);
    const entry = {
      publishedAt: new Date().toISOString(),
      path: path.relative(__dirname, target),
      publisher: publisherEmail || null,
      previousOwner: previousOwner || null,
      provenance: provenance || null,
    };
    fsSync.appendFileSync(PUBLISH_LOG_PATH, JSON.stringify(entry) + '\n', 'utf8');
  } catch (e) {
    console.error('publish-log: failed to append (publish itself unaffected):', e.message);
  }
}

/** Minimal in-memory Express res stand-in so generateHandler/saveHandler
 *  (real route handlers) can be called in-process without an HTTP round-trip. */
function makeResShim() {
  const shim = { statusCode: 200, body: null };
  shim.status = function (code) { shim.statusCode = code; return shim; };
  shim.json = function (obj) { shim.body = obj; return shim; };
  return shim;
}

/** Words that are frequent in BOTH commit subjects and article titles but
 *  carry no topical signal - counting them produced shared-word scores
 *  that meant nothing. Small and explicit on purpose. */
const MATCH_STOPWORDS = new Set([
  'with', 'from', 'when', 'that', 'this', 'those', 'these', 'then', 'than',
  'after', 'before', 'into', 'onto', 'over', 'under', 'between', 'their',
  'your', 'allow', 'allows', 'show', 'shows', 'make', 'makes', 'made',
  'user', 'users', 'page', 'pages', 'view', 'views', 'using', 'what',
  'where', 'which', 'while', 'will', 'should', 'does', 'have', 'been',
  'each', 'every', 'more', 'also', 'only',
]);

/** Cheap suffix stemmer so `reports` matches `report` and `scheduling`
 *  matches `schedule`-ish forms. Exactness doesn't matter - only that BOTH
 *  sides of a comparison pass through the same function. */
function stemWord(w) {
  let s = w;
  if (s.length > 5 && s.endsWith('ing')) s = s.slice(0, -3);
  else if (s.length > 4 && s.endsWith('ed')) s = s.slice(0, -2);
  if (s.length > 3 && s.endsWith('s') && !s.endsWith('ss')) s = s.slice(0, -1);
  return s;
}

/** Words scored for the keyword-overlap shortlist - not real semantic
 *  search (that's the LLM pick's job; the Chroma index is a further
 *  upgrade path), but deterministic and explainable. Lowercased, stripped
 *  of punctuation, stopworded, and stemmed. */
function titleWords(text) {
  return new Set(
    String(text || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/)
      .filter((w) => w.length > 3 && !MATCH_STOPWORDS.has(w))
      .map(stemWord),
  );
}

/** Significant words of a module's slug and registry label (e.g.
 *  field-coaching -> {field, coaching}). */
function moduleNameWords(moduleSlug) {
  let label = '';
  try {
    const doc = JSON.parse(fsSync.readFileSync(path.join(__dirname, 'static', 'module-overviews.json'), 'utf8'));
    label = (doc.modules && doc.modules[moduleSlug] && doc.modules[moduleSlug].label) || '';
  } catch { /* slug words alone still apply */ }
  return titleWords(`${String(moduleSlug).replace(/-/g, ' ')} ${label}`);
}

/**
 * Finds an existing article this change should UPDATE rather than duplicate.
 * Three tiers, most-confident first:
 *   1. Provenance - a prior pipeline dispatch already created/updated an
 *      article for this exact issue id. Always correct when found.
 *   2. Keyword shortlist - stemmed-word overlap between the change's
 *      subject and each article's title/description builds a candidate
 *      list. This tier no longer auto-matches (commit-style subjects and
 *      help-style titles share too few literal words - live data showed it
 *      essentially never fired); it feeds tier 3.
 *   3. LLM pick - one small AUTHORING_MODEL call decides which candidate
 *      (if any) documents the same user-facing feature. On LLM failure or
 *      RELEASE_MATCH_LLM_DISABLED=1 the old strict keyword gate
 *      (overlap >= 0.4 && shared >= 2) is the fail-safe, preserving the
 *      previous behavior exactly.
 * Searches every sub-folder of every module in dest.searchModules - not
 * just the Change-Type's target sub-folder, because subFolderForChangeType
 * can route the same issue to different sub-folders across commits, and
 * related modules (e.g. video-coaching/ai-coaching) share subject matter.
 * Returns { match: {path, markdown, previousOwner} | null,
 *           decision: {method, score?, candidatesConsidered, llm?} }.
 */
async function findMatchingArticle(change, dest) {
  const decision = { method: 'none', candidatesConsidered: 0 };
  const searchModules = (Array.isArray(dest.searchModules) && dest.searchModules.length > 0)
    ? dest.searchModules
    : [dest.module];
  // The (#NNNN) suffix on commit subjects is noise that can never match a
  // title word - strip it before tokenizing (same strip the handler uses
  // for the article title).
  const cleanedSubject = String(change.subject || '').replace(/\s*\(#\d+\)\s*$/, '').trim();

  const candidates = [];
  var conservative = null;
  var conservativeOverlap = 0;

  for (const moduleSlug of searchModules) {
    const moduleDir = path.join(MODULES_ROOT, moduleSlug);
    if (!fsSync.existsSync(moduleDir)) continue;

    // Every title in a module tends to name the module ("field coaching"), so
    // those words are shared by construction and prove nothing. Counting them
    // matched a star-ratings bug fix to "How to create Field Coaching
    // Template" and overwrote that published article.
    const moduleWords = moduleNameWords(moduleSlug);
    const withoutModuleWords = (words) => new Set([...words].filter((w) => !moduleWords.has(w)));
    const changeWords = withoutModuleWords(titleWords(cleanedSubject));
    // Commit subjects name the change, not the screen, so a candidate that
    // only shares words with What changed still reaches the LLM. These words
    // rank below subject words and never feed the conservative fallback.
    const detailWords = withoutModuleWords(titleWords(String((change.sections || {})['What changed'] || '')));

    var subFolders;
    try {
      subFolders = fsSync.readdirSync(moduleDir).filter((d) => isModuleSubfolder(moduleSlug, d));
    } catch (e) {
      continue;
    }

    for (const sf of subFolders) {
      const dir = path.join(moduleDir, sf);
      var files;
      try {
        files = fsSync.readdirSync(dir).filter((f) => f.endsWith('.md'));
      } catch (e) {
        continue;
      }
      for (const file of files) {
        const full = path.join(dir, file);
        var markdown;
        try {
          markdown = fsSync.readFileSync(full, 'utf8');
        } catch (e) {
          continue;
        }
        // Tier 1: ANY absorbed issue id matches (an article refined across
        // several releases carries one provenance comment per issue).
        if (parseProvenanceComments(markdown).some((p) => String(p.issueId) === String(change.issueId))) {
          decision.method = 'provenance';
          return {
            match: { path: full, markdown, previousOwner: getFrontmatterOwner(markdown) },
            decision,
          };
        }
        // Tier 2: score against the title AND the frontmatter description
        // (descriptions are prose and overlap commit subjects far more
        // often than titles do) - take the better of the two.
        const titleMatch = /^title:\s*"?(.*?)"?\s*$/m.exec(markdown);
        const descMatch = /^description:\s*["']?(.*?)["']?\s*$/m.exec(markdown);
        var bestShared = 0;
        var bestOverlap = 0;
        var detailShared = 0;
        for (const fieldText of [titleMatch ? titleMatch[1] : file, descMatch ? descMatch[1] : '']) {
          const existingWords = withoutModuleWords(titleWords(fieldText));
          if (changeWords.size === 0 || existingWords.size === 0) continue;
          var shared = 0;
          changeWords.forEach((w) => { if (existingWords.has(w)) shared++; });
          const overlap = shared / Math.min(changeWords.size, existingWords.size);
          if (shared > bestShared || (shared === bestShared && overlap > bestOverlap)) {
            bestShared = shared;
            bestOverlap = overlap;
          }
          var fieldDetail = 0;
          detailWords.forEach((w) => { if (existingWords.has(w)) fieldDetail++; });
          detailShared = Math.max(detailShared, fieldDetail);
        }
        if (bestShared >= 1 || detailShared >= 2) {
          candidates.push({ path: full, markdown, shared: bestShared, detailShared, score: bestOverlap });
        }
        // Live-verified false positive: a short real title ("How to edit a
        // question" - 2 significant words) only needs ONE shared word
        // ("question") to clear a 40%-of-the-shorter-title ratio, which
        // false-matched and nearly overwrote unrelated real content. The
        // strict gate (kept as the LLM-failure fallback) requires a
        // minimum absolute overlap too.
        if (bestOverlap >= 0.4 && bestShared >= 2 && bestOverlap > conservativeOverlap) {
          conservativeOverlap = bestOverlap;
          conservative = { path: full, markdown };
        }
      }
    }
  }

  candidates.sort((a, b) => (b.shared - a.shared) || (b.detailShared - a.detailShared) || (b.score - a.score));
  const shortlist = candidates.slice(0, 10);
  decision.candidatesConsidered = shortlist.length;

  if (shortlist.length > 0) {
    const llm = await llmPickMatchingArticle(change, cleanedSubject, shortlist);
    decision.llm = {
      confidence: llm.confidence,
      reason: llm.reason,
      error: llm.error,
      skipped: llm.skipped || undefined,
    };
    if (llm.picked) {
      decision.method = 'llm';
      decision.score = llm.picked.score;
      return {
        match: { path: llm.picked.path, markdown: llm.picked.markdown, previousOwner: getFrontmatterOwner(llm.picked.markdown) },
        decision,
      };
    }
    // The LLM confidently said "none": trust it over the keyword gate. Only
    // when the LLM was unavailable (error/disabled) does the old strict
    // keyword match apply - that preserves pre-LLM behavior as the fail-safe.
    if ((llm.error || llm.skipped) && conservative) {
      decision.method = 'keyword-fallback';
      decision.score = conservativeOverlap;
      return {
        match: { path: conservative.path, markdown: conservative.markdown, previousOwner: getFrontmatterOwner(conservative.markdown) },
        decision,
      };
    }
  }

  return { match: null, decision };
}

/**
 * One small LLM call that decides whether this change updates one of the
 * shortlisted candidate articles or is a genuinely new topic. Never throws
 * and never blocks a dispatch: every failure path returns an object the
 * caller treats as "LLM unavailable, use the conservative fallback".
 * RELEASE_MATCH_LLM_DISABLED=1 is the kill switch (and the clean way to
 * exercise the fallback path in tests).
 */
async function llmPickMatchingArticle(change, cleanedSubject, candidates) {
  if (process.env.RELEASE_MATCH_LLM_DISABLED === '1') return { picked: null, skipped: true };
  try {
    const list = candidates.map((c, i) => {
      const body = stripUpdateComments(stripRelevanceComments(stripProvenanceComments(c.markdown)));
      const titleMatch = /^title:\s*"?(.*?)"?\s*$/m.exec(body);
      const descMatch = /^description:\s*["']?(.*?)["']?\s*$/m.exec(body);
      const articleBody = splitFrontmatter(body).body;
      const excerpt = articleBody.trim().slice(0, 1200);
      return {
        id: i + 1,
        title: titleMatch ? titleMatch[1] : path.basename(c.path),
        description: descMatch ? descMatch[1] : '',
        folder: path.relative(MODULES_ROOT, path.dirname(c.path)).replace(/\\/g, '/'),
        headings: listHeadings(articleBody).map((h) => h.text).slice(0, 25),
        excerpt,
      };
    });
    const messages = [
      {
        role: 'system',
        content:
          'You decide whether a code change to the SmartWinnr platform is an update to an EXISTING help article or a NEW topic. ' +
          'Match only if one candidate already documents the exact screen, report, or workflow the change modifies, so that a reader of that article would be affected by the change. ' +
          'A shared module, a shared verb such as "download", or vague thematic similarity is NOT a match: an article on downloading videos does not cover a change to a report download. ' +
          'Use "high" confidence only when the candidate names the same screen, report, or setting as the change. If unsure, answer "none". ' +
          'Respond with ONLY a JSON object: {"match": <candidate id number or "none">, "confidence": "high"|"medium"|"low", "reason": "<one sentence>"}.',
      },
      {
        role: 'user',
        content: JSON.stringify({
          change: { subject: cleanedSubject, changeType: change.changeType, sections: change.sections || {} },
          candidates: list,
        }, null, 2),
      },
    ];
    const response = await axios.post(
      'https://api.openai.com/v1/chat/completions',
      chatCompletionBody({ model: AUTHORING_MODEL, messages, temperature: 0, maxOutputTokens: 300 }),
      { headers: { Authorization: `Bearer ${getOpenAIKey()}`, 'Content-Type': 'application/json' }, timeout: 20000 },
    );
    let text = (response.data?.choices?.[0]?.message?.content || '').trim()
      .replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
    const parsed = JSON.parse(text);
    const idx = Number(parsed.match); // "none" -> NaN -> falls through
    if (Number.isInteger(idx) && idx >= 1 && idx <= candidates.length && parsed.confidence === 'high') {
      return { picked: candidates[idx - 1], confidence: parsed.confidence, reason: parsed.reason };
    }
    return { picked: null, confidence: parsed.confidence, reason: parsed.reason };
  } catch (e) {
    console.error('release-drafts: match-LLM failed, using conservative fallback:', e.message);
    return { picked: null, error: e.message };
  }
}

/**
 * Applies a change to a matched article as a patch (lib/release-merge.js).
 * Invalid replies get one retry. Returns one of:
 *   { markdown, summary, applied }  - patched
 *   { noChange: true, reason }      - the article needs no edit
 *   { rejected: true, error }       - the model could not produce a valid patch
 *   { failed: true, error }         - the LLM was unreachable; retry next deploy
 */
async function llmPatchArticle(change, title, article) {
  const { body } = splitFrontmatter(article);
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let text;
    try {
      const response = await axios.post(
        'https://api.openai.com/v1/chat/completions',
        chatCompletionBody({
          model: AUTHORING_MODEL,
          messages: buildPatchMessages(change, title, body, lastError),
          temperature: 0,
          maxOutputTokens: 2000,
        }),
        { headers: { Authorization: `Bearer ${getOpenAIKey()}`, 'Content-Type': 'application/json' }, timeout: 60000 },
      );
      text = response.data?.choices?.[0]?.message?.content;
    } catch (e) {
      console.error('release-drafts: patch-LLM failed:', e.message);
      return { failed: true, error: e.message };
    }
    const reply = parsePatchReply(text);
    if (!reply) { lastError = 'the reply was not valid JSON'; continue; }
    if (reply.operations.length === 0) return { noChange: true, reason: reply.summary };
    const result = applyPatch(article, reply.operations);
    if (result.ok) return { markdown: result.markdown, summary: reply.summary, applied: result.applied };
    lastError = result.error;
  }
  return { rejected: true, error: lastError };
}

/**
 * Classifies a dispatched change as customer-relevant article material vs
 * internal noise, BEFORE any drafting spend. Same never-throw contract as
 * llmPickMatchingArticle: every failure path returns an object the caller
 * treats as "unknown - draft as usual" (fail open; the human drafts queue
 * is the backstop). Pure logic lives in lib/release-relevance.js.
 *
 * Returns { verdict, confidence, reason, source } | { skipped: true } |
 * { error }.
 */
async function llmClassifyRelevance(change, title) {
  // Deterministic checks cost nothing and hold even when the LLM is
  // disabled: a refactor, or a change touching only non-product areas,
  // is internal by construction.
  const det = deterministicVerdict(change);
  if (det) return det;
  if (process.env.RELEASE_RELEVANCE_LLM_DISABLED === '1') return { skipped: true };
  try {
    const response = await axios.post(
      'https://api.openai.com/v1/chat/completions',
      chatCompletionBody({
        model: AUTHORING_MODEL,
        messages: buildRelevanceMessages(change, title),
        temperature: 0,
        maxOutputTokens: 200,
      }),
      { headers: { Authorization: `Bearer ${getOpenAIKey()}`, 'Content-Type': 'application/json' }, timeout: 20000 },
    );
    const verdict = parseRelevanceVerdict(response.data?.choices?.[0]?.message?.content);
    if (!verdict) return { error: 'unparseable relevance verdict' };
    return verdict;
  } catch (e) {
    console.error('release-drafts: relevance-LLM failed, drafting anyway:', e.message);
    return { error: e.message };
  }
}

/**
 * Goes to the shared distribution address (RELEASE_OWNER_NOTIFY_DISTRO_EMAIL),
 * not the owner's personal inbox - the owner's manager and anyone else on
 * that list sees it too, and the article's owner is named in the body
 * (ownerEmail) rather than being the sole recipient. Makes a pending
 * review observable to more than one person instead of sitting silently
 * in one inbox.
 */
function relOwnerNotifyPayload(change, dest, articlePath, previousOwner, distroEmail) {
  return {
    templateName: 'article-owner-notify',
    to: [distroEmail],
    subject: `Article may need an update: ${change.subject.replace(/\s*\(#\d+\)\s*$/, '')}`,
    fromName: 'SmartWinnr Releases',
    data: {
      articleTitle: change.subject.replace(/\s*\(#\d+\)\s*$/, ''),
      ownerEmail: previousOwner,
      articlePath: path.relative(__dirname, articlePath),
      issueId: change.issueId,
      issueUrl: change.issueUrl,
      changeType: change.changeType,
    },
  };
}

/**
 * A one-time notice sent the FIRST time an email becomes an article
 * owner (see lib/authors-registry.js) - transparency for whoever's about
 * to start getting "your article needs review" emails they've never seen
 * before, and it doubles as a cheap validity check: a real person who
 * didn't expect this can say so immediately, before their email becomes
 * the permanent owner of record for anything.
 *
 * Gated on RELEASE_OWNER_EMAILS_ENABLED=true (default off) so the release
 * pipeline can be exercised end-to-end during testing without emailing
 * real people, and on isEmailApproved (lib/email-allowlist.js) - anyone
 * on the smartwinnr.com domain qualifies outright, anyone else needs an
 * admin to add them at /admin/approved-emails first.
 */
function notifyNewAuthor(email) {
  if (process.env.RELEASE_OWNER_EMAILS_ENABLED !== 'true') return;
  if (!isEmailApproved(email)) {
    console.error('author-welcome notify skipped - not an approved recipient:', email);
    return;
  }
  const appUrl = urlForRegion('global');
  const secret = process.env.MAIN_APP_SHARED_SECRET;
  if (!appUrl || !secret) return;
  const payload = {
    templateName: 'author-welcome',
    to: [email],
    subject: 'Your email is now used for SmartWinnr help-article ownership',
    fromName: 'SmartWinnr Releases',
    data: { email },
  };
  axios.post(appUrl.replace(/\/$/, '') + '/api/help-auth/send-digest', payload, {
    headers: { 'x-help-shared-secret': secret },
    timeout: 10000,
  }).catch((e) => console.error('author-welcome notify failed (publish unaffected):', e.message));
}

/** Fail-open notification helpers - a notification failure must never
 *  affect whether a draft got created/updated. The email leg goes to
 *  RELEASE_OWNER_NOTIFY_DISTRO_EMAIL (a shared team/manager address),
 *  tagging the owner in the body rather than mailing them personally -
 *  keeps a pending review visible to more than one person. Requires
 *  RELEASE_OWNER_EMAILS_ENABLED=true (see notifyNewAuthor). The Teams
 *  leg (notifyExistingOwnerTeams) already posts to a shared channel and
 *  is unaffected by either setting. */
function notifyExistingOwner(change, dest, articlePath, previousOwner) {
  const emailsOn = process.env.RELEASE_OWNER_EMAILS_ENABLED === 'true';
  const appUrl = urlForRegion('global');
  const secret = process.env.MAIN_APP_SHARED_SECRET;
  const distroEmail = process.env.RELEASE_OWNER_NOTIFY_DISTRO_EMAIL;
  if (emailsOn && appUrl && secret && distroEmail && previousOwner) {
    const payload = relOwnerNotifyPayload(change, dest, articlePath, previousOwner, distroEmail);
    axios.post(appUrl.replace(/\/$/, '') + '/api/help-auth/send-digest', payload, {
      headers: { 'x-help-shared-secret': secret },
      timeout: 10000,
    }).catch((e) => console.error('owner-notify (email) failed (draft unaffected):', e.message));
  }
  notifyExistingOwnerTeams(change, articlePath, previousOwner);
}

/**
 * A Teams post naming the owner, on the SAME channel webhook the
 * new-article summary uses.
 *
 * LIVE-TESTED AND CONFIRMED NOT A REAL MENTION (2026-09-03): the
 * `msteams.entities` mention block below is silently ignored by the
 * Workflows "Post card in a chat or channel" action - it does not
 * resolve into a clickable, notifying @mention chip. Worse, the
 * `<at>...</at>` placeholder text got stripped from the rendered card
 * with nothing put in its place, so a naive version of this produced a
 * message that just started with the bare email and no visual emphasis.
 * A genuine Teams mention needs the underlying Workflow to look up the
 * user and insert a mention token in its own designer at build time -
 * not achievable from an arbitrary webhook POST, so this function does
 * NOT attempt one. It posts a plainly-worded, addressed message instead
 * ("For: <owner>") and relies on the paired email notification
 * (notifyExistingOwner's email leg, gated on MAIN_APP_SHARED_SECRET
 * being set - the same secret db/digest-send.js already uses) as the
 * channel that actually guarantees the owner is reached.
 */
function notifyExistingOwnerTeams(change, articlePath, previousOwner) {
  const webhook = process.env.RELEASE_DRAFTS_TEAMS_WEBHOOK;
  if (!webhook || !previousOwner) return;
  const title = change.subject.replace(/\s*\(#\d+\)\s*$/, '');
  // Authors need the article and that it needs review - nothing about the
  // engineering trail (no issue number/link, no file path).
  const card = {
    type: 'AdaptiveCard',
    '$schema': 'http://adaptivecards.io/schemas/adaptive-card.json',
    version: '1.4',
    body: [
      { type: 'TextBlock', text: 'Article may need a review', weight: 'Bolder', size: 'Medium', wrap: true },
      { type: 'TextBlock', text: `For: ${previousOwner}`, wrap: true, spacing: 'Small' },
      { type: 'TextBlock', text: title, wrap: true, spacing: 'Small' },
    ],
  };
  axios.post(webhook, card, { timeout: 10000 })
    .catch((e) => console.error('owner-notify (Teams) failed (draft unaffected):', e.message));
}

function notifyNewArticleChannel(created) {
  const webhook = process.env.RELEASE_DRAFTS_TEAMS_WEBHOOK;
  if (!webhook || created.length === 0) return;
  // Authors need to know what to review, not the engineering trail behind
  // it - no issue numbers/links here, just the article title.
  const lines = created.map((c) => `- ${c.title}`);
  const card = {
    type: 'AdaptiveCard',
    '$schema': 'http://adaptivecards.io/schemas/adaptive-card.json',
    version: '1.4',
    body: [
      { type: 'TextBlock', text: `${created.length} new help-site draft(s) ready for review`, weight: 'Bolder', size: 'Medium', wrap: true },
      { type: 'TextBlock', text: lines.join('\n\n'), wrap: true, spacing: 'Small' },
    ],
  };
  axios.post(webhook, card, { timeout: 10000 })
    .catch((e) => console.error('new-article channel notify failed (draft unaffected):', e.message));
}

/**
 * True when at least one real article exists anywhere under this module -
 * i.e. any .md file inside one of its canonical sub-folders. Deliberately
 * does NOT count the module's own root index.mdx overview page: every
 * module gets that scaffolded automatically by `npm run module:new`
 * (see CLAUDE.md's "Creating a new module"), so counting it would make
 * this always return true and never actually catch a documented-nowhere
 * module. A module directory that doesn't exist at all - the common case
 * for something release-drafted for the first time - also returns false.
 */
function moduleHasAnyArticles(moduleSlug) {
  const moduleDir = path.join(MODULES_ROOT, moduleSlug);
  if (!fsSync.existsSync(moduleDir)) return false;
  var subFolders;
  try {
    subFolders = fsSync.readdirSync(moduleDir).filter((d) => isModuleSubfolder(moduleSlug, d));
  } catch (e) {
    return false;
  }
  for (const sf of subFolders) {
    const dir = path.join(moduleDir, sf);
    try {
      if (fsSync.readdirSync(dir).some((f) => f.endsWith('.md'))) return true;
    } catch (e) { /* unreadable leaf - keep checking the rest */ }
  }
  return false;
}

/**
 * A distinct notice for changes that were deliberately NOT drafted because
 * their module has no existing article at all - see moduleHasAnyArticles.
 * Fires every dispatch these stay pending (same pattern as the
 * "destination not configured" skip in push-article-drafts.js) since
 * nothing here resolves it automatically; an editor has to actually write
 * the foundational article before this same change gets picked up and
 * drafted normally on a later run.
 */
function notifyMissingFoundationalArticle(pending) {
  const webhook = process.env.RELEASE_DRAFTS_TEAMS_WEBHOOK;
  if (!webhook || pending.length === 0) return;
  const lines = pending.map((c) => `- ${c.module}: ${c.title}`);
  const card = {
    type: 'AdaptiveCard',
    '$schema': 'http://adaptivecards.io/schemas/adaptive-card.json',
    version: '1.4',
    body: [
      { type: 'TextBlock', text: `${pending.length} change(s) held back - no article exists for their module yet`, weight: 'Bolder', size: 'Medium', wrap: true },
      { type: 'TextBlock', text: lines.join('\n\n'), wrap: true, spacing: 'Small' },
      { type: 'TextBlock', text: 'Write a foundational article for the module first, then these will draft normally on the next deploy.', wrap: true, spacing: 'Small', isSubtle: true },
    ],
  };
  axios.post(webhook, card, { timeout: 10000 })
    .catch((e) => console.error('missing-foundational-article channel notify failed (draft unaffected):', e.message));
}

/**
 * The human-rescue path for the relevance classifier: a change rejected as
 * not customer-relevant is NOT drafted and will NOT retry (its marker
 * advances), so this card is the only push notification a false negative
 * gets. Unlike the author-facing cards it deliberately includes issue ids
 * and reasons - whoever reads it needs enough to judge each rejection.
 */
function notifyRejectedChanges(rejected, headline = 'skipped - classified not customer-relevant') {
  const webhook = process.env.RELEASE_DRAFTS_TEAMS_WEBHOOK;
  if (!webhook || rejected.length === 0) return;
  const shown = rejected.slice(0, 10);
  const lines = shown.map((c) => `- #${c.issueId} ${c.title}: ${c.reason}`);
  if (rejected.length > shown.length) lines.push(`…and ${rejected.length - shown.length} more`);
  const card = {
    type: 'AdaptiveCard',
    '$schema': 'http://adaptivecards.io/schemas/adaptive-card.json',
    version: '1.4',
    body: [
      { type: 'TextBlock', text: `${rejected.length} release change(s): ${headline}`, weight: 'Bolder', size: 'Medium', wrap: true },
      { type: 'TextBlock', text: lines.join('\n\n'), wrap: true, spacing: 'Small' },
      { type: 'TextBlock', text: 'These were not drafted and will not retry. If one is genuinely customer-facing, author it manually at /admin/authoring or re-ship it with a corrected commit message.', wrap: true, spacing: 'Small', isSubtle: true },
    ],
  };
  axios.post(webhook, card, { timeout: 10000 })
    .catch((e) => console.error('rejected-changes channel notify failed (dispatch unaffected):', e.message));
}

// ---------------------------------------------------------------------------
// Async dispatch. POST validates and answers 202 at once; the batch then runs
// on a serial in-process chain and GET /api/release-drafts/:dispatchId serves
// progress and, at the end, the same per-change results[] the deployer used
// to get synchronously. Why: a dispatch is up to 20 changes x 3 LLM calls,
// far past any sane request timeout (the deployer's curl once gave up at
// 20 s while this handler kept drafting). Why serial: the deployer sends a
// large deploy as several chunks, and chunk 2's provenance match needs chunk
// 1's files on disk - interleaved runs would draft duplicates. One durable
// 'dispatch' row per job (queued at enqueue, terminal at the end) means a
// restart mid-run shows up as 'lost' instead of a job that never answers.
// ---------------------------------------------------------------------------
const RELEASE_DISPATCH_MAX_QUEUED = parseInt(process.env.RELEASE_DISPATCH_MAX_QUEUED || '10', 10);
const RELEASE_DISPATCH_RETAIN_MS = 60 * 60 * 1000; // finished jobs stay in memory this long; the DB row answers after
const RELEASE_DISPATCH_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const releaseDispatchJobs = new Map();
let releaseDispatchChain = Promise.resolve();

function releaseDispatchCounts(results) {
  const counts = {};
  let rateLimited = 0;
  for (const r of results || []) {
    counts[r.status] = (counts[r.status] || 0) + 1;
    if (r.rateLimited) rateLimited++;
  }
  return { counts, rateLimited };
}

function releaseDispatchMeta(job) {
  const { counts, rateLimited } = releaseDispatchCounts(job.results);
  return {
    deployedAt: job.deployedAt, changesCount: job.changes.length, chunk: job.chunk || null,
    counts, rateLimited, completed: job.completed,
    queuedAt: new Date(job.queuedAt).toISOString(),
    startedAt: job.startedAt ? new Date(job.startedAt).toISOString() : null,
    finishedAt: job.finishedAt ? new Date(job.finishedAt).toISOString() : null,
  };
}

function dispatchStatusPayload(job) {
  const { counts, rateLimited } = releaseDispatchCounts(job.results);
  return {
    ok: true,
    dispatchId: job.dispatchId,
    status: job.status,
    tag: job.tag, deployedAt: job.deployedAt, deployer: job.deployer, audience: job.audience,
    changesCount: job.changes.length,
    progress: { completed: job.completed, total: job.changes.length },
    queuedAt: new Date(job.queuedAt).toISOString(),
    startedAt: job.startedAt ? new Date(job.startedAt).toISOString() : null,
    finishedAt: job.finishedAt ? new Date(job.finishedAt).toISOString() : null,
    durationMs: job.startedAt && job.finishedAt ? job.finishedAt - job.startedAt : null,
    counts, rateLimited,
    error: job.error || null,
    results: job.results,
  };
}

// Answer from the durable row when the in-memory job is gone: evicted after
// RELEASE_DISPATCH_RETAIN_MS, or the process restarted. A row still marked
// in flight with no job behind it can only mean a restart, so it reads as
// lost (the boot sweep stamps that too; this covers the window before it).
function dispatchStatusFromRow(row) {
  const meta = row.meta || {};
  let status;
  if (row.status === 'ok') status = 'done';
  else if (row.status === 'queued' || row.status === 'running') status = 'lost';
  else if (row.status === 'lost') status = 'lost';
  else status = 'failed';
  const { counts, rateLimited } = releaseDispatchCounts(row.results);
  const total = Number.isFinite(meta.changesCount) ? meta.changesCount : row.results.length;
  return {
    ok: true,
    dispatchId: row.dispatchId,
    status,
    tag: row.tag, deployedAt: meta.deployedAt || null, deployer: row.deployer, audience: row.audience,
    changesCount: total,
    progress: { completed: Number.isFinite(meta.completed) ? meta.completed : row.results.length, total },
    queuedAt: meta.queuedAt || row.createdAt,
    startedAt: meta.startedAt || null,
    finishedAt: meta.finishedAt || null,
    durationMs: row.durationMs,
    counts, rateLimited,
    error: row.error || (status === 'lost' ? 'server restarted mid-dispatch' : null),
    results: row.results,
  };
}

function enqueueReleaseDispatch(job) {
  releaseDispatchJobs.set(job.dispatchId, job);
  releaseEvents.recordEvent({
    dispatchId: job.dispatchId, kind: 'dispatch', tag: job.tag, deployer: job.deployer, audience: job.audience,
    status: 'queued', meta: releaseDispatchMeta(job),
  });
  // The chain never rejects (runReleaseDispatchSafely is total), the trailing
  // catch is belt and braces so one bad link can never stall every later job.
  releaseDispatchChain = releaseDispatchChain
    .then(() => runReleaseDispatchSafely(job))
    .catch(() => {});
}

async function runReleaseDispatchSafely(job) {
  job.status = 'running';
  job.startedAt = Date.now();
  releaseEvents.updateDispatch(job.dispatchId, { status: 'running', meta: releaseDispatchMeta(job) });
  try {
    await runReleaseDispatch(job);
    job.status = 'done';
  } catch (error) {
    console.error('release-drafts dispatch failed:', error.message);
    job.status = 'failed';
    job.error = error.message;
  } finally {
    job.finishedAt = Date.now();
    releaseEvents.updateDispatch(job.dispatchId, {
      status: job.status === 'done' ? 'ok' : 'failed',
      durationMs: job.finishedAt - job.startedAt,
      error: job.error,
      meta: releaseDispatchMeta(job),
      results: job.results,
      tag: job.tag, deployer: job.deployer, audience: job.audience,
    });
    setTimeout(() => releaseDispatchJobs.delete(job.dispatchId), RELEASE_DISPATCH_RETAIN_MS).unref();
  }
}

app.post('/api/release-drafts', requireReleaseSecret, (req, res) => {
  // Everything below writes release_events rows (db/release-events.js) -
  // the durable audit trail behind /admin/release-events. Event writes
  // never throw and never fail a dispatch.
  const dispatchId = uuidv4();
  const { tag, deployedAt, deployer, audience, changes, chunk } = req.body || {};
  const badRequest = (error) => {
    releaseEvents.recordEvent({ dispatchId, kind: 'dispatch', tag, deployer, audience, status: 'bad-request', error });
    return res.status(400).json({ error });
  };
  if (audience !== 'client') {
    return badRequest(`This destination only accepts audience "client" (got "${audience}")`);
  }
  if (!Array.isArray(changes) || changes.length === 0) {
    return badRequest('changes must be a non-empty array');
  }
  if (changes.length > RELEASE_DRAFTS_MAX_CHANGES) {
    return badRequest(`Too many changes in one dispatch (${changes.length} > ${RELEASE_DRAFTS_MAX_CHANGES})`);
  }
  let queued = 0;
  for (const j of releaseDispatchJobs.values()) if (j.status === 'queued' || j.status === 'running') queued++;
  if (queued >= RELEASE_DISPATCH_MAX_QUEUED) {
    return res.status(503).json({ error: `dispatch queue full (${queued} in flight)`, queued });
  }
  const job = {
    dispatchId, tag, deployedAt, deployer, audience, changes,
    chunk: chunk && typeof chunk === 'object' ? { index: chunk.index, total: chunk.total } : null,
    status: 'queued', results: [], completed: 0,
    queuedAt: Date.now(), startedAt: null, finishedAt: null, error: null,
  };
  enqueueReleaseDispatch(job);
  res.status(202).json({
    ok: true, dispatchId, status: 'queued', queuePosition: queued + 1,
    statusUrl: `/api/release-drafts/${dispatchId}`, pollAfterMs: 3000,
    tag, deployedAt, deployer, changesCount: changes.length,
  });
});

app.get('/api/release-drafts/:dispatchId', requireReleaseSecret, (req, res) => {
  const { dispatchId } = req.params;
  if (!RELEASE_DISPATCH_UUID_RE.test(dispatchId)) return res.status(400).json({ error: 'dispatchId must be a UUID' });
  const job = releaseDispatchJobs.get(dispatchId);
  if (job) return res.json(dispatchStatusPayload(job));
  const row = releaseEvents.getDispatch(dispatchId);
  if (!row) return res.status(404).json({ error: 'Unknown dispatchId' });
  return res.json(dispatchStatusFromRow(row));
});

/** issueId -> {path, rev} for every article carrying a provenance comment,
 *  drafts and published alike. The first comment for an issue wins, which is
 *  the newest by construction. */
function indexDraftedIssues() {
  const index = new Map();
  const walk = (dir) => {
    for (const entry of fsSync.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.name.endsWith('.md')) {
        for (const p of parseProvenanceComments(fsSync.readFileSync(full, 'utf8'))) {
          if (!index.has(String(p.issueId))) index.set(String(p.issueId), { path: path.relative(__dirname, full), rev: p.rev });
        }
      }
    }
  };
  walk(MODULES_ROOT);
  return index;
}

async function runReleaseDispatch(job) {
  const { dispatchId, tag, deployer, audience, changes, results } = job;
  // Mirror the /api/admin/authoring journal gate: never scan the disk for
  // existing articles before the boot reconcile has re-materialized
  // journaled drafts - a dispatch arriving seconds after a restart would
  // otherwise miss them and create duplicates. Both settle paths proceed.
  await journalBootPromise.catch(() => {});
  {
    const newlyCreated = [];
    const missingFoundational = [];
    const rejectedNotRelevant = [];
    const rejectedBugs = [];
    const rejectedNoModule = [];
    const needsHumanUpdate = [];
    // Rebuilt per dispatch, so chunk 2 sees what chunk 1 wrote.
    const drafted = indexDraftedIssues();
    // One 'change' event row per change, sharing the dispatch's identity.
    const recordChangeEvent = (change, fields) => releaseEvents.recordEvent({
      dispatchId, kind: 'change', tag, deployer, audience,
      issueId: change.issueId, issueUrl: change.issueUrl,
      changeType: change.changeType, subject: change.subject,
      ...fields,
    });
    for (const change of changes) {
      job.completed = results.length; // every path below pushes exactly one result, so this is "changes finished so far"
      const changeStartedAt = Date.now();
      const title = String(change.subject || '').replace(/\s*\(#\d+\)\s*$/, '').trim();
      const revision = changeRevision(change);

      // The dispatcher re-sends its whole unconfirmed range on every deploy,
      // so a change already drafted must cost nothing and write nothing: no
      // LLM call, no rate token, and the pending draft (with any hand edits)
      // stays as it is. Checked first for that reason. A comment with no rev
      // predates fingerprints and counts as drafted; a different rev is a
      // newer commit on the issue and carries on to update the article.
      const existing = drafted.get(String(change.issueId));
      if (existing && (!existing.rev || existing.rev === revision)) {
        const reason = `Already drafted in ${existing.path}.`;
        results.push({ issueId: change.issueId, status: 'already-drafted', path: existing.path, reason });
        recordChangeEvent(change, { status: 'already-drafted', articlePath: existing.path, durationMs: Date.now() - changeStartedAt });
        continue;
      }

      // Final, like not-relevant: a code area with no doc module fails the
      // same way on every deploy, so as an error it held the marker forever
      // and the whole range was re-sent each time. The Teams card is the
      // human-rescue path, and a new alias can't reach a change already past.
      const dest = mapChangeToDestination(change);
      if (!dest) {
        const reason = `No module mapping for files: ${(change.files || []).join(', ') || '(none)'}`;
        results.push({ issueId: change.issueId, status: 'skipped-no-module', reason });
        rejectedNoModule.push({ title, issueId: change.issueId, issueUrl: change.issueUrl, reason });
        recordChangeEvent(change, { status: 'skipped-no-module', durationMs: Date.now() - changeStartedAt });
        continue;
      }

      // Relevance gate - BEFORE the matcher, so a high-confidence rejection
      // skips the match-LLM and generate spend too. Confidence-tiered:
      // high-confidence not-relevant skips drafting entirely (Teams card +
      // event are the human-rescue path); medium/low drafts but flags the
      // article for the drafts queue; classifier error/disabled drafts as
      // usual (fail open - the human review queue is the backstop).
      const relevance = await llmClassifyRelevance(change, title);
      if (relevance.verdict === 'not-relevant' && relevance.confidence === 'high') {
        console.log(`release-drafts: issue ${change.issueId} -> SKIPPED not-relevant (${relevance.source}): ${relevance.reason}`);
        // A deliberately NEW status: the dispatcher's failure filter only
        // holds the marker for 'error'/'needs-foundational-article', so
        // this advances the marker and is never retried - correct, because
        // re-dispatching the same commit would be rejected again.
        results.push({ issueId: change.issueId, status: 'skipped-not-relevant', module: dest.module, reason: relevance.reason, relevance });
        rejectedNotRelevant.push({ title, issueId: change.issueId, issueUrl: change.issueUrl, reason: relevance.reason });
        recordChangeEvent(change, { status: 'skipped-not-relevant', module: dest.module, relevance, durationMs: Date.now() - changeStartedAt });
        continue;
      }
      const relevanceFlag = relevance.verdict === 'not-relevant' ? relevance : null;

      const { match, decision } = await findMatchingArticle(change, dest);
      if (match) {
        console.log(`release-drafts: issue ${change.issueId} -> MATCHED via ${decision.method}`
          + (decision.llm && decision.llm.confidence ? ` (confidence=${decision.llm.confidence})` : '')
          + ` ${path.relative(__dirname, match.path)}; ${decision.candidatesConsidered} candidate(s) considered`);
      } else {
        console.log(`release-drafts: issue ${change.issueId} -> NO MATCH (${decision.candidatesConsidered} candidate(s) considered`
          + (decision.llm && decision.llm.reason ? `; llm: "${decision.llm.reason}"` : '')
          + (decision.llm && decision.llm.error ? `; llm error: ${decision.llm.error}` : '')
          + ')');
      }
      // Additive decision record for the results payload - the dispatcher
      // (push-article-drafts.js) prints results, so match decisions become
      // visible at deploy time without any change on that side.
      const matchInfo = {
        method: decision.method,
        matchedPath: match ? path.relative(__dirname, match.path) : undefined,
        score: decision.score,
        candidatesConsidered: decision.candidatesConsidered,
        llm: decision.llm,
      };

      // A bug fix only reaches the help site by correcting an article that
      // already covers the area. On its own it describes a defect that no
      // longer exists, which is a release note, not a help topic (v3.60.08:
      // 11 of 21 new drafts). Declined for good, like not-relevant, and listed
      // on the Teams card. The exception is a failed match LLM: "no match" is
      // then unknown, so the marker holds and the next deploy retries.
      if (!match && change.changeType === 'bug') {
        if (decision.llm && decision.llm.error) {
          const error = `Could not check for an existing article: ${decision.llm.error}`;
          results.push({ issueId: change.issueId, status: 'error', error, match: matchInfo });
          recordChangeEvent(change, { status: 'error', module: dest.module, matchMethod: decision.method, match: matchInfo, relevance: relevanceFlag || relevance, error, durationMs: Date.now() - changeStartedAt });
          continue;
        }
        const reason = 'Bug fix with no existing article to correct - no standalone article drafted.';
        results.push({ issueId: change.issueId, status: 'skipped-bug-no-article', module: dest.module, reason, match: matchInfo });
        rejectedBugs.push({ title, issueId: change.issueId, issueUrl: change.issueUrl, reason });
        recordChangeEvent(change, { status: 'skipped-bug-no-article', module: dest.module, matchMethod: decision.method, match: matchInfo, relevance: relevanceFlag || relevance, durationMs: Date.now() - changeStartedAt });
        continue;
      }

      // No existing article to update AND the module has no article at
      // all - an incremental change like this would publish with nothing
      // giving a reader the context of what the module even is. Don't
      // draft it; flag it instead so an editor writes the foundational
      // article first (see moduleHasAnyArticles). This is a distinct
      // status from 'error', but the dispatcher treats it the same way
      // for marker purposes - held back and retried every deploy until
      // resolved, same pattern as an unconfigured destination.
      if (!match && !moduleHasAnyArticles(dest.module)) {
        const error = `No existing article documents the ${dest.module} module at all - write a foundational/overview article first, then this change will draft normally.`;
        results.push({
          issueId: change.issueId,
          status: 'needs-foundational-article',
          module: dest.module,
          error,
        });
        missingFoundational.push({ title, issueId: change.issueId, issueUrl: change.issueUrl, module: dest.module });
        recordChangeEvent(change, { status: 'needs-foundational-article', module: dest.module, error, relevance: relevanceFlag || relevance, durationMs: Date.now() - changeStartedAt });
        continue;
      }

      // The matched file's own real module AND sub-folder (both can differ
      // from dest - findMatchingArticle searches related modules and every
      // sub-folder); null when there's no match, in which case dest is
      // used to create.
      const matchedSubFolder = match ? path.basename(path.dirname(match.path)) : null;
      const matchedModule = match ? path.basename(path.dirname(path.dirname(match.path))) : null;

      // Provenance comments are machine-managed: capture the matched
      // article's absorbed issues, strip every comment before the LLM sees
      // the markdown, and re-inject the merged set after generation.
      const priorProvenances = match ? parseProvenanceComments(match.markdown) : [];

      // Updates are patches: the model proposes edits and the server applies
      // them, so the article's frontmatter, steps and images can't be lost.
      // The whole-article generate path below is for new articles only.
      var markdown;
      var updateSummary = null;
      var generatedTitle = title;
      if (match) {
        const rate = checkRate(RELEASE_SERVICE_USER.email);
        if (!rate.ok) {
          const error = 'Rate limit';
          results.push({ issueId: change.issueId, status: 'error', error, match: matchInfo, rateLimited: true, retryAfterMs: rate.retryAfterMs });
          recordChangeEvent(change, { status: 'rate-limited', module: dest.module, matchMethod: decision.method, match: matchInfo, relevance: relevanceFlag || relevance, error, durationMs: Date.now() - changeStartedAt });
          continue;
        }
        const clean = stripUpdateComments(stripRelevanceComments(stripProvenanceComments(match.markdown)));
        const patch = await llmPatchArticle(change, title, clean);
        if (patch.failed) {
          results.push({ issueId: change.issueId, status: 'error', error: patch.error, match: matchInfo });
          recordChangeEvent(change, { status: 'error', module: matchedModule, matchMethod: decision.method, match: matchInfo, relevance: relevanceFlag || relevance, error: patch.error, durationMs: Date.now() - changeStartedAt });
          continue;
        }
        if (patch.noChange || patch.rejected) {
          // Nothing is written, so a live article never turns into a pending
          // draft for a change it doesn't need. Both are final for this commit.
          const status = patch.noChange ? 'no-content-change' : 'update-rejected';
          const reason = patch.noChange ? (patch.reason || 'The article needs no edit for this change.') : `Could not build a valid patch: ${patch.error}`;
          const articlePath = path.relative(__dirname, match.path);
          console.log(`release-drafts: issue ${change.issueId} -> ${status} ${articlePath}: ${reason}`);
          results.push({ issueId: change.issueId, status, module: matchedModule, path: articlePath, reason, match: matchInfo });
          recordChangeEvent(change, { status, module: matchedModule, articlePath, matchMethod: decision.method, match: matchInfo, relevance: relevanceFlag || relevance, error: patch.rejected ? reason : undefined, durationMs: Date.now() - changeStartedAt });
          if (patch.rejected) needsHumanUpdate.push({ title, issueId: change.issueId, issueUrl: change.issueUrl, reason, articlePath });
          continue;
        }
        updateSummary = patch.summary;
        markdown = patch.markdown;
      } else {
        // No title input: the commit subject names the change, not the help
        // topic, so the model writes the title under the prompt's title rules.
        const genReq = {
          body: { inputs: { module: dest.module, subFolder: dest.subFolder, roughExplanation: buildRoughExplanation(change) } },
          user: RELEASE_SERVICE_USER,
        };
        const genRes = makeResShim();
        await generateHandler(genReq, genRes);
        if (genRes.statusCode !== 200 || !genRes.body || !genRes.body.markdown) {
          const error = (genRes.body && genRes.body.error) || 'generate failed';
          // rateLimited rides on the result so the deployer can say "deferred
          // by the hourly budget" instead of "broken"; status stays 'error'
          // because the marker must still hold.
          results.push({
            issueId: change.issueId, status: 'error', error, detail: genRes.body, match: matchInfo,
            ...(genRes.statusCode === 429 ? { rateLimited: true, retryAfterMs: genRes.body && genRes.body.retryAfterMs } : {}),
          });
          // The result stays 'error' so the dispatcher holds its marker and
          // retries next deploy - but the EVENT distinguishes rate-limit
          // exhaustion from real failures, so the dashboard can tell "burned
          // through the hourly generate budget" apart from "generation broke".
          recordChangeEvent(change, {
            status: genRes.statusCode === 429 ? 'rate-limited' : 'error',
            module: dest.module, matchMethod: decision.method, match: matchInfo,
            relevance: relevanceFlag || relevance, error, durationMs: Date.now() - changeStartedAt,
          });
          continue;
        }
        markdown = genRes.body.markdown;
        const titleLine = /^title:\s*"?(.*?)"?\s*$/m.exec(markdown);
        if (titleLine && titleLine[1]) generatedTitle = titleLine[1];
      }

      // Strip again before injecting - the model may have copied or invented
      // a provenance or relevance comment despite the overlay's instruction
      // not to. The relevance flag (medium/low-confidence not-relevant) is
      // injected alongside the provenance stack so the drafts queue can
      // badge the article until a human resolves it. Update notes stack per
      // issue, so an unpublished draft keeps what earlier dispatches added.
      const updateNotes = match
        ? [{ issueId: change.issueId, summary: updateSummary }, ...parseUpdateComments(match.markdown)]
        : [{ issueId: change.issueId, summary: NEW_ARTICLE_NOTE }];
      markdown = injectRelevanceComment(
        injectProvenanceComments(
          injectUpdateComments(stripUpdateComments(stripRelevanceComments(stripProvenanceComments(markdown))), updateNotes),
          [{ tag, issueId: change.issueId, url: change.issueUrl, rev: revision }, ...priorProvenances],
        ),
        relevanceFlag,
      );
      // saveHandler always computes its write target from module/subFolder/slug -
      // fromPath only enables the "editing an existing article" comparison
      // logic (concurrency check, skips the article-exists 409), it does NOT
      // redirect the write. For an update, slug AND subFolder must come
      // from the MATCHED file's own actual location, not dest.subFolder -
      // findMatchingArticle now searches every sub-folder in the module
      // (subFolderForChangeType can route the same issue to a different
      // sub-folder across separate commits), so the match can legitimately
      // live somewhere other than what this dispatch's Change-Type would
      // use. Getting this wrong writes a NEW file instead of updating the
      // matched one - the exact bug already fixed once today.
      // A generated title can collide with an existing article, which would
      // fail the save on every deploy, so a taken slug gets the issue id.
      var slug = match ? path.basename(match.path, '.md') : (releaseSlugify(generatedTitle) || `issue-${change.issueId}`);
      if (!match && fsSync.existsSync(path.join(MODULES_ROOT, dest.module, dest.subFolder, `${slug}.md`))) slug = `${slug}-${change.issueId}`;
      const saveReq = {
        body: match
          ? { markdown, module: matchedModule, subFolder: matchedSubFolder, slug, fromPath: path.relative(__dirname, match.path) }
          : { markdown, module: dest.module, subFolder: dest.subFolder, slug },
        user: RELEASE_SERVICE_USER,
      };
      const saveRes = makeResShim();
      await saveHandler(saveReq, saveRes);
      if (saveRes.statusCode !== 200) {
        const error = (saveRes.body && (saveRes.body.error || saveRes.body.message)) || 'save failed';
        results.push({ issueId: change.issueId, status: 'error', error, detail: saveRes.body, match: matchInfo });
        recordChangeEvent(change, {
          status: 'error', module: match ? matchedModule : dest.module,
          matchMethod: decision.method, match: matchInfo,
          relevance: relevanceFlag || relevance, error, durationMs: Date.now() - changeStartedAt,
        });
        continue;
      }

      const savedPath = saveRes.body && saveRes.body.path;
      if (match) {
        results.push({ issueId: change.issueId, status: 'updated', path: savedPath, module: matchedModule, subFolder: matchedSubFolder, previousOwner: match.previousOwner, match: matchInfo, ...(relevanceFlag ? { relevance: relevanceFlag } : {}) });
        if (match.previousOwner) notifyExistingOwner(change, dest, match.path, match.previousOwner);
      } else {
        results.push({ issueId: change.issueId, status: 'created', path: savedPath, module: dest.module, subFolder: dest.subFolder, slug, match: matchInfo, ...(relevanceFlag ? { relevance: relevanceFlag } : {}) });
        newlyCreated.push({ title: generatedTitle, issueId: change.issueId, issueUrl: change.issueUrl });
      }
      recordChangeEvent(change, {
        status: match ? 'updated' : 'created',
        module: match ? matchedModule : dest.module, articlePath: savedPath,
        matchMethod: decision.method, match: matchInfo,
        relevance: relevanceFlag || relevance, durationMs: Date.now() - changeStartedAt,
      });
    }

    job.completed = results.length;
    notifyNewArticleChannel(newlyCreated);
    notifyMissingFoundationalArticle(missingFoundational);
    notifyRejectedChanges(rejectedNotRelevant);
    notifyRejectedChanges(rejectedBugs, 'bug fixes skipped - no existing article covers them');
    notifyRejectedChanges(rejectedNoModule, 'skipped - no help module covers the code they touch');
    notifyRejectedChanges(needsHumanUpdate, 'updates need a person - the bot left the article unchanged');
  }
}

// Auth routes (public) + auth middleware (protects everything below)
initAuth(app);

// Current user - sole endpoint the React client calls on mount to hydrate
// UserContext for role/privilege-based sidebar gating.
app.get('/api/me', (req, res) => {
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  res.json({
    email: req.user.email,
    displayName: req.user.displayName || null,
    roles: req.user.roles || [],
    region: req.user.region || null,
    orgId: req.user.orgId || null,
    orgName: req.user.orgName || null,
    privileges: req.user.privileges || [],
  });
});

// In-memory conversation storage (replace with database in production).
// Entries are {owner, messages, touchedAt}. `owner` is what makes a
// conversation private: the id alone used to be enough to read or delete
// anyone's transcript. Bounded so a long-lived process can't grow forever -
// durable history lives in SQLite via db/chat-logger.js, this Map is only the
// working set for follow-up turns.
const conversations = new Map();
const CONVERSATION_TTL_MS = 24 * 60 * 60 * 1000; // 24h
const MAX_CONVERSATIONS = 500;

/** Stable identity for conversation ownership. */
function conversationOwner(user) {
  if (!user) return 'anonymous';
  return `${user.orgId || 'no-org'}:${(user.email || 'unknown').toLowerCase()}`;
}

/** Evict expired conversations, then the oldest if we're still over cap. */
function pruneConversations() {
  const cutoff = Date.now() - CONVERSATION_TTL_MS;
  for (const [id, c] of conversations) {
    if (!c || c.touchedAt < cutoff) conversations.delete(id);
  }
  if (conversations.size <= MAX_CONVERSATIONS) return;
  const byAge = [...conversations.entries()].sort((a, b) => a[1].touchedAt - b[1].touchedAt);
  for (const [id] of byAge.slice(0, conversations.size - MAX_CONVERSATIONS)) {
    conversations.delete(id);
  }
}

/** Fetch a conversation only if this user owns it. Returns null otherwise,
 *  so callers can 404 rather than confirm the id exists. */
function getOwnedConversation(convId, user) {
  const c = conversations.get(convId);
  if (!c) return null;
  return c.owner === conversationOwner(user) ? c : null;
}

// Per-user token bucket for the two expensive endpoints. Each /api/chat and
// /api/vector/search call costs an OpenAI embedding (and chat completion), and
// nothing else throttles them - a stuck client or a held-down key could spend
// real money in a loop.
const RATE_LIMIT_CAPACITY = 30;      // burst
const RATE_LIMIT_REFILL_PER_SEC = 1; // sustained
const rateBuckets = new Map();

function takeRateToken(user) {
  const key = conversationOwner(user);
  const now = Date.now();
  let b = rateBuckets.get(key);
  if (!b) {
    b = { tokens: RATE_LIMIT_CAPACITY, at: now };
    rateBuckets.set(key, b);
  }
  b.tokens = Math.min(
    RATE_LIMIT_CAPACITY,
    b.tokens + ((now - b.at) / 1000) * RATE_LIMIT_REFILL_PER_SEC
  );
  b.at = now;
  if (rateBuckets.size > 5000) {
    for (const [k, v] of rateBuckets) if (now - v.at > 3600_000) rateBuckets.delete(k);
  }
  if (b.tokens < 1) return false;
  b.tokens -= 1;
  return true;
}

/** Longest question / query we accept. Anything past this is a paste, not a
 *  question - and an over-length embedding request just errors out anyway. */
const MAX_QUERY_CHARS = 2000;

/** Generic "where to go next" links offered alongside a chat answer. Every one
 *  is route-checked and role-checked before it reaches the user (see the
 *  relatedLinks mapping in /api/chat), so a retired page drops out on its own. */
const RELATED_LINK_CANDIDATES = [
  {
    title: 'Getting Started',
    url: '/get-started/overview',
    description: 'Sign in, find your way around, and set up the basics',
  },
  {
    title: 'Quiz Module',
    url: '/modules/quiz',
    description: 'Create, assign, and report on quizzes',
  },
];

/** Thrown by searchDocuments when the index itself is unreachable, so callers
 *  can say "search is down" instead of "that article doesn't exist". */
class SearchUnavailableError extends Error {
  constructor(cause) {
    super('Documentation search is unavailable');
    this.name = 'SearchUnavailableError';
    this.cause = cause;
  }
}

// Initialize ChromaDB client
const CHROMA_HOST = process.env.CHROMA_HOST || 'localhost';
const CHROMA_PORT = Number(process.env.CHROMA_PORT || 8000);
const CHROMA_SSL = (process.env.CHROMA_SSL || 'false').toLowerCase() === 'true';

const chromaClient = new ChromaClient({
  host: CHROMA_HOST,
  port: CHROMA_PORT,
  ssl: CHROMA_SSL,
});

const COLLECTION_NAME = process.env.COLLECTION_NAME || 'smartwinnr_docs';
// All model names come from the environment via lib/llm-config.js
// (CHAT_MODEL, QUERY_CONDENSING_MODEL, AUTHORING_MODEL, EMBEDDING_MODEL).
const LLM_MODELS = resolveLlmModels();
const EMBEDDING_MODEL = LLM_MODELS.embedding;
const CHAT_MODEL = LLM_MODELS.chat;
const QUERY_CONDENSING_MODEL = LLM_MODELS.queryCondensing;

// Get OpenAI API key
const getOpenAIKey = () => {
  const apiKey = process.env.OPENAI_API_KEY || process.env.REACT_APP_OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error('OpenAI API key not found in environment variables');
  }
  return apiKey;
};

console.log('🚀 Starting SmartWinnr Help Center with integrated ChatBot API...');

// API Routes

// Longest text we'll embed in one call. Indexer chunks top out around 2,300
// chars plus a title prefix; anything much larger is a bug or an abuse
// attempt, and it would push the embedding model's token limit anyway.
const MAX_EMBED_CHARS = 10000;

/** True only for callers presenting the shared internal key. Checked against
 *  the header directly (not req.user.roles) so a session cookie - including a
 *  dev-login cookie with an arbitrary role - can never qualify. */
function isInternalServiceCall(req) {
  const internalKey = process.env.INTERNAL_API_KEY;
  const providedKey = req.headers['x-internal-api-key'];
  if (!internalKey || !providedKey) return false;
  const a = Buffer.from(internalKey);
  const b = Buffer.from(providedKey);
  return a.length === b.length && require('crypto').timingSafeEqual(a, b);
}

// OpenAI embedding endpoint - internal-only (indexer + searchDocuments' own
// self-call). No browser code calls it, and leaving it open to any signed-in
// session meant anyone could spend OpenAI credit through it: unlimited
// length, no rate limit, and a client-chosen (pricier) model.
app.post('/api/vector/embed', async (req, res) => {
  try {
    if (!isInternalServiceCall(req)) {
      return res.status(403).json({ error: 'Internal endpoint' });
    }

    const { text } = req.body;

    if (!text) {
      console.log('⚠️text: ', text);
      return res.status(400).json({ error: 'Text is required for embedding' });
    }
    if (typeof text !== 'string' || text.length > MAX_EMBED_CHARS) {
      return res.status(400).json({ error: `Text must be a string of at most ${MAX_EMBED_CHARS} characters` });
    }

    const openaiApiKey = getOpenAIKey();
    const response = await axios.post(
      'https://api.openai.com/v1/embeddings',
      {
        input: text,
        // Always the server's configured model, never the caller's: queries
        // and indexed docs must embed identically for search to work at all.
        model: EMBEDDING_MODEL
      },
      {
        headers: {
          'Authorization': `Bearer ${openaiApiKey}`,
          'Content-Type': 'application/json',
        },
        timeout: 30000
      }
    );

    const embedding = response.data.data[0].embedding;
    res.json({ embedding });
  } catch (error) {
    console.error('❌ Error generating embedding:', error.response?.data || error.message);
    res.status(500).json({ 
      error: 'Failed to generate embedding',
      message: error.response?.data?.error?.message || error.message
    });
  }
});

// Vector search endpoint (returns list of matching documents)
app.post('/api/vector/search', async (req, res) => {
  try {
    const { query, limit = 8 } = req.body;

    if (!query) {
      return res.status(400).json({ error: 'Query is required for search' });
    }
    if (typeof query !== 'string' || query.length > MAX_QUERY_CHARS) {
      return res.status(400).json({ error: `Query must be a string of at most ${MAX_QUERY_CHARS} characters` });
    }
    if (!takeRateToken(req.user)) {
      return res.status(429).json({ error: 'Too many searches - please slow down.' });
    }

    console.log(`🔍 Document search query: "${query}"`);
    
    // Search documents using the same function as chat, collapsed to one
    // result per article (vectors are per-chunk).
    const searchResults = await searchDocuments(query, limit, req.user, { uniqueByUrl: true });
    
    // Transform results to match the expected format for the search component.
    // Results whose URL no longer resolves are dropped rather than rendered as
    // a dead link (see resolveCitationUrl).
    // Hand the browser prose and a route - never the raw document body or the
    // repo file path. `snippet` is cleaned here rather than client-side so a
    // vector indexed before the sanitizer shipped still renders as text, not
    // as `import ModuleOverview from '@site/...'`.
    const results = searchResults
      .filter((doc) => doc.liveUrl)
      .map((doc) => ({
        // The route doubles as the result's identity. This used to be
        // metadata.source - the repo file path - which shipped to the browser
        // in every search payload even though only the UI's key attribute used it.
        id: doc.liveUrl,
        snippet: toSnippet(doc.content || '', 200) || (doc.metadata?.description || ''),
        metadata: {
          title: doc.metadata?.title || 'SmartWinnr Documentation',
          description: doc.metadata?.description || '',
          url: doc.liveUrl
        },
        distance: doc.distance || 0
      }));

    console.log(`📄 Found ${results.length} matching documents`);

    // Persist the search (zero-result searches are the cheapest content-gap
    // signal). Fire-and-forget, never blocks the response.
    process.nextTick(() => {
      chatLogger.logSearchQuery({
        query,
        resultsCount: results.length,
        userEmail: req.user?.email || null,
        orgId: req.user?.orgId || null,
      });
    });

    res.json({
      results,
      query,
      total: results.length
    });
  } catch (error) {
    if (error instanceof SearchUnavailableError) {
      // 503 so the client can say "search is down" instead of "no results".
      return res.status(503).json({ error: 'Documentation search is temporarily unavailable' });
    }
    console.error('❌ Error in vector search:', error);
    res.status(500).json({ error: 'Search failed' });
  }
});

// AI search function. Results are chunk-level: each hit is one ~1500-char
// chunk of an article. Pass uniqueByUrl to collapse to one hit per article
// (best chunk wins) - the search bar wants distinct articles, while chat
// benefits from multiple chunks of the same doc as extra context.
//
// Pass `trace` (an array) to collect the chunks the gate filter dropped, so the
// chat log can show what retrieval found but the viewer wasn't allowed to see.
async function searchDocuments(query, limit = 5, user = null, { uniqueByUrl = false, trace = null } = {}) {
  try {
    // Generate embedding for the query
    const embeddingResponse = await axios.post(`http://localhost:${PORT}/api/vector/embed`, {
      text: query,
      model: EMBEDDING_MODEL
    }, {
      headers: {
        'X-Internal-API-Key': process.env.INTERNAL_API_KEY,
      }
    });

    const queryEmbedding = embeddingResponse.data.embedding;

    // Get the collection
    const collection = await chromaClient.getCollection({ name: COLLECTION_NAME });
    collectionDistanceSpace = (collection.metadata && collection.metadata['hnsw:space']) || 'l2';

    // Over-fetch: gate-filtering drops results the viewer can't open, and
    // since each vector is one chunk, several results can be the same article
    // (the search endpoint dedupes to one row per article). The buffer keeps
    // either from starving callers; if filtering still leaves zero docs, the
    // chat handler emits its standard "no documentation" refusal.
    const fetchN = user ? Math.max(limit * 3, limit + 8) : limit * 2;

    const results = await collection.query({
      queryEmbeddings: [queryEmbedding],
      nResults: fetchN,
      include: ['documents', 'metadatas', 'distances']
    });

    // Format results. liveUrl is the URL callers may actually link to: the
    // stored metadata.url resolved against the current docs tree and repaired
    // through data/redirects.json, or null when it resolves to nothing. See
    // resolveCitationUrl below.
    const documents = [];
    if (results.documents && results.documents[0]) {
      for (let i = 0; i < results.documents[0].length; i++) {
        const metadata = results.metadatas[0][i];
        documents.push({
          content: results.documents[0][i],
          metadata,
          liveUrl: resolveCitationUrl(metadata && metadata.url, metadata && metadata.source),
          distance: results.distances[0][i]
        });
      }
    }

    // Gate filter - drops docs the viewer can't open so search + chat
    // citations stay consistent with what the URL guard would serve.
    // Gate the RESOLVED url: a stale/nonexistent path matches no exact gate
    // entry, so gating it directly would inherit only its ancestor prefixes
    // and wave it through. When user is null (internal indexer calls) the
    // filter is skipped.
    let filtered = user
      ? documents.filter((d) => {
          const url = d.liveUrl || (d.metadata && d.metadata.url);
          if (!url) return true; // no URL means we can't gate; pass through
          const allowed = isUrlAllowedForUser(url, user);
          if (!allowed && trace) trace.push(retrievalTraceEntry(d, 'gate'));
          return allowed;
        })
      : documents;

    if (uniqueByUrl) {
      const seen = new Set();
      filtered = filtered.filter((d) => {
        const url = d.liveUrl || (d.metadata && d.metadata.url);
        if (!url) return true;
        if (seen.has(url)) return false;
        seen.add(url);
        return true;
      });
    }

    return filtered.slice(0, limit);
  } catch (error) {
    // Do NOT swallow this into an empty array. An unreachable ChromaDB or a
    // failing embedding call used to look exactly like "no article matched",
    // so users were told the documentation didn't exist, and the exchange was
    // logged as a content gap. Callers turn this into an explicit outage
    // message (chat) or a 503 (search).
    console.error('❌ Error searching documents:', error.message);
    throw new SearchUnavailableError(error);
  }
}

// Calculate continuous relevance score for logging (0.1–1.0)
function calculateRelevanceScore(searchResults, citations) {
  if (searchResults.length === 0) return 0.1;
  const bestDistance = Math.min(...searchResults.map(r => r.distance));
  const distanceScore = Math.max(0, 1 - bestDistance);
  const citationBonus = Math.min(citations.length / 3, 1) * 0.2;
  const score = (distanceScore * 0.8) + citationBonus;
  return Math.round(score * 100) / 100;
}

// Ally's system prompt lives in prompts/ally.md so non-engineers can
// iterate on voice without touching server code. Cached at module init -
// changes require a process restart, same as other config.
const ALLY_PROMPT_PATH = require('path').join(__dirname, 'prompts', 'ally.md');
let _allyPromptTemplate = null;
function getAllyPromptTemplate() {
  if (_allyPromptTemplate) return _allyPromptTemplate;
  try {
    _allyPromptTemplate = require('fs').readFileSync(ALLY_PROMPT_PATH, 'utf8');
  } catch (e) {
    console.error('⚠️  Failed to read prompts/ally.md - falling back to inline prompt:', e.message);
    _allyPromptTemplate =
      'You are Ally, SmartWinnr\'s help assistant.\n\n' +
      'CONTEXT (retrieved from SmartWinnr documentation):\n{{CONTEXT}}\n\n' +
      'Answer using ONLY the context. Address the user as "you". If the context\n' +
      'is silent, say "I don\'t have docs on that yet" and suggest where to look.';
  }
  return _allyPromptTemplate;
}

// How many prior turns of conversation to forward to OpenAI. 6 turns
// (typically 3 user + 3 assistant) threads typical follow-ups
// ("step 2 didn't work") without ballooning prompt-token cost.
const CHAT_HISTORY_TURNS = 6;

// Answer-call knobs. The seed is the only determinism lever on models that
// force temperature 1 (gpt-6); CHAT_SEED=off sends none. The output cap was
// 750, which a reasoning model can spend before writing a word of the answer.
const CHAT_SEED = (() => {
  const raw = String(process.env.CHAT_SEED ?? '42').trim();
  if (/^(off|none)?$/i.test(raw)) return null;
  const n = Number(raw);
  return Number.isInteger(n) ? n : null;
})();
const CHAT_MAX_OUTPUT_TOKENS = Number(process.env.CHAT_MAX_OUTPUT_TOKENS) || 1500;

// Generate AI response using OpenAI. `history` is the running array of
// {role, content} turns for the conversation; we forward only the tail so
// follow-ups read as a thread instead of isolated answers.
async function generateAIResponse(query, context, history = []) {
  try {
    const openaiApiKey = getOpenAIKey();

    const systemPrompt = getAllyPromptTemplate().replace('{{CONTEXT}}', context);

    const priorTurns = Array.isArray(history)
      ? history
          .slice(-CHAT_HISTORY_TURNS)
          .filter((t) => t && (t.role === 'user' || t.role === 'assistant') && typeof t.content === 'string')
          .map((t) => ({ role: t.role, content: t.content }))
      : [];

    const response = await axios.post(
      'https://api.openai.com/v1/chat/completions',
      chatCompletionBody({
        model: CHAT_MODEL,
        messages: [
          { role: 'system', content: systemPrompt },
          ...priorTurns,
          { role: 'user', content: query }
        ],
        temperature: 0.5,
        maxOutputTokens: CHAT_MAX_OUTPUT_TOKENS,
        seed: CHAT_SEED,
      }),
      {
        headers: {
          'Authorization': `Bearer ${openaiApiKey}`,
          'Content-Type': 'application/json',
        },
        timeout: 30000
      }
    );

    return {
      message: response.data.choices[0].message.content,
      usage: response.data.usage || null,
    };
  } catch (error) {
    console.error('❌ Error generating AI response:', error.response?.data || error.message);
    throw error;
  }
}

// Retrieval embeds the user's message on its own, so a follow-up like "how do
// I create it?" carried none of the conversation - its embedding matched
// nothing, and Ally answered "I don't have docs on that" even though the LLM
// (which does get the history) knew what "it" meant. Condense history + latest
// message into a standalone question and embed THAT instead. Retrieval-only:
// the user's original words are what the model answers, the widget shows, and
// the logger records. Best-effort: any failure falls back to the raw message,
// which is exactly the pre-rewrite behavior.
//
// Long first messages get rewritten too. A customer pasting a 60-word
// business concern ("our PPT files exceed the 2 MB limit and compressing them
// is a pain for the team...") embeds as one vector dominated by the
// complaint, not the feature, so it matched nothing a keyword-phrased
// question would have found. Those are turned into up to
// CHAT_MAX_RETRIEVAL_QUERIES short capability questions, each searched
// separately alongside the original message (see retrieveChatContext).
// Short first messages skip the call.
const CONDENSE_TURN_CHARS = 500; // per-turn cap keeps the rewrite call cheap
const REWRITE_MIN_WORDS = Number(process.env.CHAT_REWRITE_MIN_WORDS) || 25;
const CHAT_MAX_RETRIEVAL_QUERIES = 2;

async function condenseQueryForRetrieval(message, priorTurns) {
  const turns = Array.isArray(priorTurns)
    ? priorTurns
        .slice(-CHAT_HISTORY_TURNS)
        .filter((t) => t && (t.role === 'user' || t.role === 'assistant') && typeof t.content === 'string')
    : [];
  const isFollowUp = turns.length > 0;
  const wordCount = message.trim().split(/\s+/).filter(Boolean).length;
  // A short first message is already standalone and keyword-dense.
  if (!isFollowUp && (wordCount < REWRITE_MIN_WORDS || process.env.CHAT_QUERY_REWRITE_DISABLED === '1')) {
    return [message];
  }

  try {
    const openaiApiKey = getOpenAIKey();
    const transcript = turns
      .map((t) => `${t.role === 'user' ? 'User' : 'Assistant'}: ${t.content.slice(0, CONDENSE_TURN_CHARS)}`)
      .join('\n');

    const systemPrompt = isFollowUp
      ? 'Rewrite the latest user message as one standalone question about SmartWinnr, ' +
        'resolving pronouns and references ("it", "that", "step 2") from the conversation. ' +
        'If it is already standalone, return it unchanged. ' +
        'Reply with the question only - no preamble, no quotes.'
      : 'The user message is a long question or concern about SmartWinnr, a sales training ' +
        'platform. Turn it into at most two short search questions (under 15 words each) ' +
        'about the SmartWinnr capability it asks about, e.g. "What is the file upload size ' +
        'limit?". Keep the user\'s own feature words; do not name a module the message ' +
        'does not mention, and drop their business context. ' +
        'One question per line - no numbering, no preamble, no quotes.';
    const userContent = isFollowUp
      ? `Conversation so far:\n${transcript}\n\nLatest user message: ${message}`
      : message;

    const response = await axios.post(
      'https://api.openai.com/v1/chat/completions',
      chatCompletionBody({
        model: QUERY_CONDENSING_MODEL,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userContent },
        ],
        temperature: 0,
        maxOutputTokens: 120,
      }),
      {
        headers: {
          'Authorization': `Bearer ${openaiApiKey}`,
          'Content-Type': 'application/json',
        },
        timeout: 10000,
      }
    );

    const rewritten = response.data.choices?.[0]?.message?.content?.trim();
    // An empty, refused, or runaway rewrite is worse than the original.
    if (!rewritten || rewritten.length > MAX_QUERY_CHARS) return [message];
    const queries = (isFollowUp ? [rewritten] : rewritten.split('\n'))
      .map((q) => q.replace(/^\s*(?:[-*\u2022]|\d+[.)])\s*/, '').replace(/^["']|["']$/g, '').trim())
      .filter(Boolean)
      .slice(0, CHAT_MAX_RETRIEVAL_QUERIES);
    if (!queries.length) return [message];
    // A first message is also searched as typed: the rewrites can only add
    // matches, never lose one the raw words would have found (a rewrite that
    // guessed the wrong module did exactly that in the eval).
    return isFollowUp ? queries : [...queries, message];
  } catch (error) {
    console.error(`⚠️  Query condense failed (model ${QUERY_CONDENSING_MODEL}), retrieving with raw message:`, error.message);
    return [message];
  }
}

// What reaches the model. Every chunk used to go in whatever its distance, so
// a weak match from an unrelated article sat beside the real answer and the
// model blended them; and one long article could fill all 8 slots with its
// own chunks. Distances are cosine (0 = identical); 0.8 is the same bar the
// citation and is_refusal logic already used.
const CHAT_CONTEXT_CHUNKS = 8;
const CHAT_MAX_DISTANCE = Number(process.env.CHAT_MAX_DISTANCE) || 0.8;
const CHAT_MAX_CHUNKS_PER_ARTICLE = Number(process.env.CHAT_MAX_CHUNKS_PER_ARTICLE) || 3;

// The cutoff is a cosine distance. A collection created before the indexer
// switched to cosine still uses Chroma's default squared-L2 (values well
// above 1 for good matches), where 0.8 would drop every chunk and turn every
// answer into a refusal - so it only applies once the collection is cosine
// (any FORCE_FULL_REINDEX recreates it that way). Set by searchDocuments.
let collectionDistanceSpace = null;
let warnedNonCosine = false;

function retrievalTraceEntry(doc, status) {
  return {
    source: doc.metadata?.source || null,
    chunk: Number(doc.metadata?.chunkIndex) || 0,
    distance: typeof doc.distance === 'number' ? Math.round(doc.distance * 1000) / 1000 : null,
    status,
  };
}

// Search once per retrieval query and fuse the rankings (reciprocal rank
// fusion: each list adds 1 / (RRF_K + rank) per chunk), then apply the
// distance cutoff and the per-article cap. Fusing by rank rather than by best
// distance means a chunk several queries agree on outranks one that a single
// rewrite happened to match closely (the eval's "tagging and grouping"
// question pulled user-Groups articles in that way). Returns the chunks for
// the model plus a trace of every chunk considered, for the chat log.
const RRF_K = 60;

async function retrieveChatContext(queries, user) {
  const trace = [];
  const perQuery = await Promise.all(
    queries.map((q) => searchDocuments(q, CHAT_CONTEXT_CHUNKS * 2, user, { trace }))
  );

  const byChunk = new Map();
  for (const results of perQuery) {
    results.forEach((doc, rank) => {
      const key = `${doc.metadata?.source || doc.liveUrl}::${doc.metadata?.chunkIndex ?? 0}`;
      const seen = byChunk.get(key) || { doc, score: 0 };
      if (doc.distance < seen.doc.distance) seen.doc = doc;
      seen.score += 1 / (RRF_K + rank + 1);
      byChunk.set(key, seen);
    });
  }
  const candidates = [...byChunk.values()]
    .sort((a, b) => b.score - a.score || a.doc.distance - b.doc.distance)
    .map((c) => c.doc);

  if (collectionDistanceSpace !== 'cosine' && !warnedNonCosine) {
    warnedNonCosine = true;
    console.warn(`⚠️  Collection ${COLLECTION_NAME} uses "${collectionDistanceSpace}" distance, not cosine - chat distance cutoff disabled until a FORCE_FULL_REINDEX recreates it`);
  }

  const used = [];
  const perArticle = new Map();
  for (const doc of candidates) {
    const article = doc.metadata?.source || doc.liveUrl;
    const count = perArticle.get(article) || 0;
    let status = 'used';
    if (collectionDistanceSpace === 'cosine' && typeof doc.distance === 'number' && doc.distance > CHAT_MAX_DISTANCE) status = 'distance';
    else if (count >= CHAT_MAX_CHUNKS_PER_ARTICLE) status = 'cap';
    else if (used.length >= CHAT_CONTEXT_CHUNKS) status = 'limit';
    if (status === 'used') {
      used.push(doc);
      perArticle.set(article, count + 1);
    }
    trace.push(retrievalTraceEntry(doc, status));
  }
  return { results: used, trace };
}

// Chat endpoint
app.post('/api/chat', async (req, res) => {
  const startTime = Date.now();
  try {
    const { message, conversationId, userContext = {} } = req.body;

    if (!message) {
      return res.status(400).json({ error: 'Message is required' });
    }
    if (typeof message !== 'string' || message.length > MAX_QUERY_CHARS) {
      return res.status(400).json({ error: `Message must be a string of at most ${MAX_QUERY_CHARS} characters` });
    }
    if (!takeRateToken(req.user)) {
      return res.status(429).json({ error: 'Too many messages - please slow down.' });
    }

    // Get or create conversation. A client-supplied conversationId is only
    // honored when this user owns it; otherwise we start a fresh conversation
    // rather than appending to (and later replying with) someone else's thread.
    const owned = conversationId ? getOwnedConversation(conversationId, req.user) : null;
    const convId = owned ? conversationId : uuidv4();
    const conversation = owned || { owner: conversationOwner(req.user), messages: [], touchedAt: Date.now() };
    const history = conversation.messages;

    // Add user message to history
    const userMessage = {
      id: uuidv4(),
      role: 'user',
      content: message,
      timestamp: new Date()
    };
    history.push(userMessage);

    // `history` already includes the just-pushed user message; the prior
    // turns are everything before it.
    const priorHistory = history.slice(0, -1);

    // Search for relevant documents. An index outage is NOT a content gap:
    // answer honestly instead of letting Ally say the docs don't cover it.
    // Follow-ups and long first messages retrieve with rewritten queries (see
    // condenseQueryForRetrieval); short first messages embed as-is.
    console.log('🔍 Searching for relevant documents...');
    const retrievalQueries = await condenseQueryForRetrieval(message, priorHistory);
    const retrievalQuery = retrievalQueries.join('\n');
    if (retrievalQuery !== message) {
      console.log(`🔁 Retrieval query rewritten to: ${JSON.stringify(retrievalQueries)}`);
    }
    // 8 chunks, not 5: modules with many sibling articles (coaching's
    // upload/share/record how-tos) crowd the top ranks, pushing the one
    // article that actually answers "how do I create X" out of a 5-slot
    // context. Chunks are ~1500 chars, so 8 still fits comfortably.
    let searchResults;
    let retrievalTrace = [];
    try {
      ({ results: searchResults, trace: retrievalTrace } = await retrieveChatContext(retrievalQueries, req.user));
    } catch (searchError) {
      if (!(searchError instanceof SearchUnavailableError)) throw searchError;
      const outageMessage = "I can't reach the documentation index right now, so I don't want to guess. Please try again in a moment - if it keeps happening, let your SmartWinnr admin know.";
      // Index outages are the failure mode most worth measuring - log the
      // exchange with is_error so the dashboard can see them instead of the
      // 503 vanishing without a trace.
      process.nextTick(() => {
        chatLogger.logExchange({
          conversationId: convId,
          isError: true,
          userQuery: message,
          aiResponse: outageMessage,
          confidence: 0,
          relevanceScore: 0,
          pageUrl: userContext.pageUrl || null,
          responseTimeMs: Date.now() - startTime,
          userEmail: req.user?.email || null,
          userDisplayName: req.user?.displayName || null,
          orgId: req.user?.orgId || null,
          orgName: req.user?.orgName || null,
          userRoles: Array.isArray(req.user?.roles) ? req.user.roles : null,
          userPrivileges: Array.isArray(req.user?.privileges) ? req.user.privileges : null,
          userAgent: req.headers['user-agent'] || null,
          chatModel: CHAT_MODEL,
          consentVersion: PRIVACY_NOTICE_VERSION,
        });
      });
      return res.status(503).json({
        conversationId: convId,
        message: { id: uuidv4(), role: 'assistant', timestamp: new Date() },
        response: {
          message: outageMessage,
          citations: [],
          relatedLinks: [],
          confidence: 0,
          relevanceScore: 0,
          unavailable: true,
        },
      });
    }

    // Build context from search results
    let context = '';
    const citations = [];

    if (searchResults.length > 0) {
      // Results are chunks, so two of them can come from the same article -
      // cite each article once (best-distance chunk wins; results arrive
      // sorted by distance).
      const citedUrls = new Set();
      context = searchResults.map((result, index) => {
        // Add to citations if it's a good match (distance < 0.8) AND its URL
        // still resolves to a live route. A doc with a dead URL still feeds
        // the LLM its context below - we just don't hand the user a link we
        // know is broken.
        // Prose, not raw markdown/MDX. This snippet is rendered verbatim in the
        // widget, so a bare substring showed readers `**bold**`, `> **At a
        // glance**` and - for the module landing pages - import statements.
        const clean = toIndexableText(result.content || '');
        if (result.distance < 0.8 && result.metadata && result.liveUrl && !citedUrls.has(result.liveUrl)) {
          citedUrls.add(result.liveUrl);
          citations.push({
            title: result.metadata.title || 'SmartWinnr Documentation',
            url: result.liveUrl,
            snippet: toSnippet(clean, 150) || (result.metadata.description || ''),
            source: result.metadata.source || 'help.smartwinnr.com'
          });
        }

        // The model gets the same cleaned text. Chunks are ~1500 chars, so the
        // whole retrieved passage fits; the cap only bites on whole-article
        // vectors indexed before chunking (which used to be cut at 750).
        const chunkCount = Number(result.metadata?.chunkCount) || 1;
        const partLabel = chunkCount > 1
          ? ` (part ${(Number(result.metadata?.chunkIndex) || 0) + 1} of ${chunkCount})`
          : '';
        // The section heading keeps a mid-article chunk tied to its topic:
        // without it, "Duplicating a scenario" and the paragraph above it
        // about the lifecycle page read as one instruction.
        const sectionLine = result.metadata?.heading ? `\nSection: ${result.metadata.heading}` : '';
        return `Document ${index + 1}:
Title: ${result.metadata?.title || 'Untitled'}${partLabel}${sectionLine}
Content: ${clean.substring(0, 2500)}
---`;
      }).join('\n\n');
    } else {
      context = 'No specific documentation found for this query.';
    }

    // Generate AI response
    console.log('🤖 Generating AI response...');
    let aiMessage;
    let aiUsage = null;
    let isFallback = false;
    try {
      // priorHistory excludes the just-pushed user message, so
      // generateAIResponse appends `query` once, not twice.
      const aiResult = await generateAIResponse(message, context, priorHistory);
      aiMessage = aiResult.message;
      aiUsage = aiResult.usage;
    } catch (aiError) {
      console.error('❌ AI generation failed, using fallback:', aiError.message);
      isFallback = true;
      aiMessage = `I'm sorry, I'm having trouble accessing my AI capabilities right now. However, I can help you find information in our SmartWinnr documentation. Try browsing our sections on getting started, quiz management, or competitions.`;
    }

    const topDocDistance = searchResults.length > 0
      ? Math.min(...searchResults.map(r => r.distance))
      : null;

    // V2: distinguish a documentation refusal (no useful context found) from
    // an isFallback (OpenAI itself errored, handled above). is_refusal=1 when
    // search returned no results OR every result was too distant to be useful.
    // The chat-handler doesn't know what "useful" means to the model, so we
    // approximate with the same 0.8 distance threshold used for citation
    // inclusion - if nothing crossed that bar, the answer is necessarily a
    // "sorry I don't have docs on that" refusal even if the LLM call succeeded.
    const isRefusal = !isFallback && (
      searchResults.length === 0
      || searchResults.every(r => typeof r.distance !== 'number' || r.distance >= 0.8)
    );

    const response = {
      message: aiMessage,
      citations: citations.slice(0, 3), // Limit to top 3 citations
      // Same two rules as citations: the URL must resolve to a live route, and
      // the viewer must be allowed to open it. The previous hardcoded pair
      // failed both - /administration is admin-gated (a `user` following it
      // gets a 403) and /quiz has never existed.
      relatedLinks: RELATED_LINK_CANDIDATES
        .map((l) => ({ ...l, url: resolveCitationUrl(l.url, 'relatedLinks') }))
        .filter((l) => l.url && isUrlAllowedForUser(l.url, req.user)),
      confidence: citations.length > 0 ? 0.8 : 0.4,
      relevanceScore: calculateRelevanceScore(searchResults, citations)
    };

    // Add AI response to history
    const assistantMessage = {
      id: uuidv4(),
      role: 'assistant',
      content: response.message,
      timestamp: new Date(),
      citations: response.citations
    };
    history.push(assistantMessage);

    // Store updated conversation (owner-tagged, TTL/size bounded)
    conversation.touchedAt = Date.now();
    conversations.set(convId, conversation);
    pruneConversations();

    // Async log to SQLite (never blocks the response)
    const responseTimeMs = Date.now() - startTime;
    const exchangeId = assistantMessage.id; // reuse as exchange ID
    process.nextTick(() => {
      chatLogger.logExchange({
        exchangeId,
        conversationId: convId,
        isRefusal,
        userQuery: message,
        aiResponse: aiMessage,
        confidence: response.confidence,
        relevanceScore: response.relevanceScore,
        citations: response.citations,
        numDocsRetrieved: searchResults.length,
        topDocDistance,
        pageUrl: userContext.pageUrl || null,
        responseTimeMs,
        isFallback,
        promptTokens: aiUsage?.prompt_tokens || null,
        completionTokens: aiUsage?.completion_tokens || null,
        userEmail: req.user?.email || null,
        userDisplayName: req.user?.displayName || null,
        orgId: req.user?.orgId || null,
        orgName: req.user?.orgName || null,
        userRoles: Array.isArray(req.user?.roles) ? req.user.roles : null,
        userPrivileges: Array.isArray(req.user?.privileges) ? req.user.privileges : null,
        userAgent: req.headers['user-agent'] || null,
        chatModel: CHAT_MODEL,
        consentVersion: PRIVACY_NOTICE_VERSION,
        retrievalQuery,
        retrieved: retrievalTrace,
      });
    });

    res.json({
      conversationId: convId,
      response: response,
      message: assistantMessage
    });

  } catch (error) {
    console.error('❌ Error in chat endpoint:', error);
    // Handler 500s used to be console-only; record them so error spikes
    // show up in analytics. Guard the body access - the throw may have
    // happened before destructuring.
    const failedQuery = typeof req.body?.message === 'string' ? req.body.message : null;
    if (failedQuery) {
      process.nextTick(() => {
        chatLogger.logExchange({
          conversationId: (typeof req.body?.conversationId === 'string' && req.body.conversationId) || uuidv4(),
          isError: true,
          userQuery: failedQuery,
          aiResponse: `[handler error] ${error.message || 'unknown'}`.slice(0, 500),
          responseTimeMs: Date.now() - startTime,
          userEmail: req.user?.email || null,
          userRoles: Array.isArray(req.user?.roles) ? req.user.roles : null,
          orgId: req.user?.orgId || null,
          orgName: req.user?.orgName || null,
          userAgent: req.headers['user-agent'] || null,
          chatModel: CHAT_MODEL,
          consentVersion: PRIVACY_NOTICE_VERSION,
        });
      });
    }
    res.status(500).json({
      error: 'Failed to process chat message',
      message: 'I apologize, but I encountered an error. Please try again.'
    });
  }
});

// Get conversation history. Owner-only: a conversation is a transcript of
// someone's own questions, and the id used to be the only thing standing
// between any signed-in user and any other user's session. 404 rather than 403
// so a non-owner can't even confirm the id exists.
app.get('/api/chat/:conversationId', (req, res) => {
  try {
    const { conversationId } = req.params;
    const conversation = getOwnedConversation(conversationId, req.user);
    if (!conversation) {
      return res.status(404).json({ error: 'Conversation not found' });
    }

    res.json({
      conversationId,
      messages: conversation.messages,
      messageCount: conversation.messages.length
    });
  } catch (error) {
    console.error('❌ Error getting conversation:', error);
    res.status(500).json({ error: 'Failed to get conversation' });
  }
});

// Clear conversation - owner-only, same reasoning as the GET above.
app.delete('/api/chat/:conversationId', (req, res) => {
  try {
    const { conversationId } = req.params;
    if (!getOwnedConversation(conversationId, req.user)) {
      return res.status(404).json({ error: 'Conversation not found' });
    }
    conversations.delete(conversationId);

    res.json({ message: 'Conversation cleared successfully' });
  } catch (error) {
    console.error('❌ Error clearing conversation:', error);
    res.status(500).json({ error: 'Failed to clear conversation' });
  }
});

// Rate a chat exchange (no auth required - any chat user can rate)
app.post('/api/chat/:exchangeId/rate', (req, res) => {
  try {
    const { exchangeId } = req.params;
    const { rating } = req.body;
    if (rating !== 1 && rating !== -1) {
      return res.status(400).json({ error: 'Rating must be 1 or -1' });
    }
    const updated = chatLogger.rateExchange(exchangeId, rating);
    if (!updated) {
      return res.status(404).json({ error: 'Exchange not found' });
    }
    res.json({ success: true });
  } catch (error) {
    console.error('❌ Error rating exchange:', error);
    res.status(500).json({ error: 'Failed to rate exchange' });
  }
});

// Record that a user clicked a citation URL from a chat exchange. V2 input
// to the Article Performance CTR column. Fire-and-forget from the client;
// no auth beyond the normal session cookie (same trust level as /rate).
app.post('/api/chat/:exchangeId/citation-click', (req, res) => {
  try {
    const { exchangeId } = req.params;
    const url = req.body && typeof req.body.url === 'string' ? req.body.url : null;
    if (!url || !url.startsWith('/')) {
      return res.status(400).json({ error: 'url must be a root-relative path' });
    }
    const ok = chatLogger.recordCitationClick(exchangeId, url);
    if (!ok) {
      return res.status(404).json({ error: 'Exchange not found or click not recorded' });
    }
    res.json({ success: true });
  } catch (error) {
    console.error('❌ Error recording citation click:', error);
    res.status(500).json({ error: 'Failed to record citation click' });
  }
});

// ---------------------------------------------------------------------------
// Admin chat-log endpoints (require superadmin role)
// ---------------------------------------------------------------------------

app.use('/api/admin/chat-logs', requireRole('superadmin'));

// Clamp an integer query param to [min, max]; NaN falls back to `def`.
// Unclamped parseInt used to turn `days=abc` into a 500 (RangeError from
// new Date(NaN).toISOString()) and NaN offsets into binding errors.
function clampIntParam(raw, def, min, max) {
  const n = parseInt(raw, 10);
  if (!Number.isFinite(n)) return def;
  return Math.min(Math.max(n, min), max);
}

// Paginated recent exchanges
app.get('/api/admin/chat-logs', (req, res) => {
  try {
    chatLogger.auditLog(req, 'view_logs');
    const limit = clampIntParam(req.query.limit, 50, 1, 200);
    const offset = clampIntParam(req.query.offset, 0, 0, Number.MAX_SAFE_INTEGER);
    const exchanges = chatLogger.getRecentExchanges(limit, offset);
    res.json({ exchanges, limit, offset });
  } catch (error) {
    console.error('❌ Error fetching chat logs:', error);
    res.status(500).json({ error: 'Failed to fetch chat logs' });
  }
});

// Low-confidence exchanges
app.get('/api/admin/chat-logs/low-confidence', (req, res) => {
  try {
    chatLogger.auditLog(req, 'view_low_confidence');
    const rawThreshold = parseFloat(req.query.threshold);
    const threshold = Number.isFinite(rawThreshold) ? Math.min(Math.max(rawThreshold, 0), 1) : 0.5;
    const limit = clampIntParam(req.query.limit, 50, 1, 200);
    const exchanges = chatLogger.getLowConfidenceExchanges(threshold, limit);
    res.json({ exchanges, threshold, limit });
  } catch (error) {
    console.error('❌ Error fetching low-confidence logs:', error);
    res.status(500).json({ error: 'Failed to fetch low-confidence logs' });
  }
});

// Retrieval preview: what Ally would put in front of the model for a first
// message, without the answer call. `as` previews another viewer's gates
// ({ roles, privileges }); omitted, it runs as the superadmin (no privilege
// filter). Used by scripts/eval-chat.js and for diagnosing "why did Ally say
// that" against the live index.
app.post('/api/admin/chat-logs/retrieval-preview', async (req, res) => {
  try {
    const { message, as } = req.body || {};
    if (typeof message !== 'string' || !message.trim() || message.length > MAX_QUERY_CHARS) {
      return res.status(400).json({ error: `message must be a non-empty string of at most ${MAX_QUERY_CHARS} characters` });
    }
    chatLogger.auditLog(req, 'retrieval_preview');
    const viewer = as && Array.isArray(as.roles)
      ? { ...req.user, roles: as.roles, privileges: Array.isArray(as.privileges) ? as.privileges : [] }
      : req.user;
    const queries = await condenseQueryForRetrieval(message, []);
    const { results, trace } = await retrieveChatContext(queries, viewer);
    res.json({
      queries,
      results: results.map((r) => ({
        title: r.metadata?.title || null,
        source: r.metadata?.source || null,
        heading: r.metadata?.heading || '',
        chunk: Number(r.metadata?.chunkIndex) || 0,
        distance: r.distance,
        url: r.liveUrl,
      })),
      trace,
    });
  } catch (error) {
    if (error instanceof SearchUnavailableError) {
      return res.status(503).json({ error: 'Documentation search is temporarily unavailable' });
    }
    console.error('❌ Error in retrieval preview:', error);
    res.status(500).json({ error: 'Retrieval preview failed' });
  }
});

// Summary stats
app.get('/api/admin/chat-logs/stats', (req, res) => {
  try {
    chatLogger.auditLog(req, 'view_stats');
    const days = clampIntParam(req.query.days, 30, 1, 365);
    const stats = chatLogger.getStats(days);
    const queryTypes = chatLogger.getQueryTypeStats(days);
    res.json({ stats, queryTypes, days });
  } catch (error) {
    console.error('❌ Error fetching stats:', error);
    res.status(500).json({ error: 'Failed to fetch stats' });
  }
});

// Aggregate dashboard data for /admin/analytics/chat - one round trip
// returns everything the page needs. Pulls existing helpers (getStats,
// getQueryTypeStats, getHealth) plus the two new aggregations
// (top unanswered queries, article performance from citations).
app.get('/api/admin/chat-logs/dashboard', (req, res) => {
  try {
    chatLogger.auditLog(req, 'view_dashboard');
    const days = Math.min(Math.max(parseInt(req.query.days || '30', 10), 1), 365);
    const minCitations = Math.max(parseInt(req.query.minCitations || '3', 10), 1);
    // V3 filters: optional. Empty string is treated as "no filter" so the
    // client can send a single param shape for both states.
    const role = (req.query.role && String(req.query.role).trim()) || undefined;
    const orgId = (req.query.orgId && String(req.query.orgId).trim()) || undefined;
    const filter = {role, orgId};
    res.json({
      ok: true,
      windowDays: days,
      filter: {role: role || null, orgId: orgId || null},
      stats: chatLogger.getStats(days, filter),
      queryTypes: chatLogger.getQueryTypeStats(days, filter),
      topUnanswered: chatLogger.getTopUnansweredQueries({days, limit: 25, ...filter}),
      articlePerformance: chatLogger.getArticlePerformance({days, minCitations, limit: 50, ...filter}),
      abandonment: chatLogger.getAbandonmentStats({days, ...filter}),
      availableOrgs: chatLogger.getAvailableOrgs({days}),
      health: chatLogger.getHealth(),
    });
  } catch (error) {
    console.error('❌ Error fetching chat dashboard:', error);
    res.status(500).json({ ok: false, error: 'Failed to fetch dashboard data' });
  }
});

// ---------------------------------------------------------------------------
// Release-pipeline event log (db/release-events.js): the audit trail behind
// /admin/release-events. Superadmin-only, same gating pattern as chat-logs.
// ---------------------------------------------------------------------------
app.use('/api/admin/release-events', requireRole('superadmin'));

app.get('/api/admin/release-events', (req, res) => {
  try {
    chatLogger.auditLog(req, 'view_release_events');
    const days = clampIntParam(req.query.days, 30, 1, 365);
    const limit = clampIntParam(req.query.limit, 50, 1, 200);
    const offset = clampIntParam(req.query.offset, 0, 0, Number.MAX_SAFE_INTEGER);
    const status = (req.query.status && String(req.query.status).trim()) || undefined;
    const tag = (req.query.tag && String(req.query.tag).trim()) || undefined;
    const kind = (req.query.kind && String(req.query.kind).trim()) || undefined;
    const issueId = (req.query.issueId && String(req.query.issueId).trim()) || undefined;
    res.json({ ok: true, events: releaseEvents.listEvents({ days, status, tag, kind, issueId, limit, offset }) });
  } catch (error) {
    console.error('❌ Error fetching release events:', error);
    res.status(500).json({ ok: false, error: 'Failed to fetch release events' });
  }
});

app.get('/api/admin/release-events/summary', (req, res) => {
  try {
    chatLogger.auditLog(req, 'view_release_events_summary');
    const days = clampIntParam(req.query.days, 30, 1, 365);
    res.json({
      ok: true,
      windowDays: days,
      summary: releaseEvents.getSummary({ days }),
      recent: releaseEvents.listEvents({ days, limit: 100 }),
      health: chatLogger.getHealth(),
    });
  } catch (error) {
    console.error('❌ Error fetching release events summary:', error);
    res.status(500).json({ ok: false, error: 'Failed to fetch release events summary' });
  }
});

// Health & metrics
app.get('/api/admin/chat-logs/health', (req, res) => {
  try {
    chatLogger.auditLog(req, 'view_health');
    const health = chatLogger.getHealth();
    res.json(health);
  } catch (error) {
    console.error('❌ Error fetching health:', error);
    res.status(500).json({ error: 'Failed to fetch health' });
  }
});

// Export (JSON)
app.get('/api/admin/chat-logs/export', (req, res) => {
  try {
    chatLogger.auditLog(req, 'export');
    const { from, to, anonymize } = req.query;
    if (!from || !to) {
      return res.status(400).json({ error: 'from and to query params required (ISO dates)' });
    }
    if (Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to))) {
      return res.status(400).json({ error: 'from and to must be valid ISO dates' });
    }
    const data = chatLogger.exportToJSON(from, to, anonymize === 'true');
    res.json({ data, count: data.length, from, to, anonymized: anonymize === 'true' });
  } catch (error) {
    console.error('❌ Error exporting chat logs:', error);
    res.status(500).json({ error: 'Failed to export chat logs' });
  }
});

// GDPR: Delete conversation
app.delete('/api/admin/chat-logs/:conversationId', (req, res) => {
  try {
    chatLogger.auditLog(req, 'delete_conversation');
    const deleted = chatLogger.deleteConversation(req.params.conversationId);
    if (!deleted) {
      return res.status(404).json({ error: 'Conversation not found' });
    }
    res.json({ success: true, conversationId: req.params.conversationId });
  } catch (error) {
    console.error('❌ Error deleting conversation:', error);
    res.status(500).json({ error: 'Failed to delete conversation' });
  }
});

// GDPR: Delete by email
app.delete('/api/admin/chat-logs/by-email/:email', (req, res) => {
  try {
    chatLogger.auditLog(req, 'delete_by_email');
    const count = chatLogger.deleteByEmail(req.params.email);
    // A GDPR deletion must clear both stores - feedback rows carry the same
    // viewer email.
    const feedbackCount = feedbackLogger.deleteByEmail(req.params.email);
    res.json({ success: true, deletedConversations: count, deletedFeedback: feedbackCount, email: req.params.email });
  } catch (error) {
    console.error('❌ Error deleting by email:', error);
    res.status(500).json({ error: 'Failed to delete by email' });
  }
});

// ---------------------------------------------------------------------------
// Article feedback ("Was this helpful?")
// ---------------------------------------------------------------------------

// Public - any signed-in viewer can vote.
app.post('/api/feedback', (req, res) => {
  try {
    const { slug, vote, comment } = req.body || {};
    if (!slug || (vote !== 'up' && vote !== 'down')) {
      return res.status(400).json({ error: 'Required: slug, vote ("up"|"down")' });
    }
    const result = feedbackLogger.recordVote({
      slug: String(slug).slice(0, 256),
      vote,
      viewerEmail: req.user && req.user.email,
      comment: comment ? String(comment).slice(0, 2000) : null,
      userAgent: req.get('user-agent'),
    });
    if (!result.ok) return res.status(500).json({ error: result.reason });
    res.json({ success: true });
  } catch (error) {
    console.error('❌ Error recording feedback:', error);
    res.status(500).json({ error: 'Failed to record feedback' });
  }
});

// Admin-only - superadmin sees the dashboard.
app.get('/api/admin/feedback-summary', requireRole('superadmin'), (req, res) => {
  chatLogger.auditLog(req, 'view_feedback_summary');
  const days = clampIntParam(req.query.days, 30, 1, 365);
  const result = feedbackLogger.summary(days);
  if (!result.ok) return res.status(500).json({ error: result.reason });
  res.json(result);
});

app.get('/api/admin/feedback', requireRole('superadmin'), (req, res) => {
  chatLogger.auditLog(req, 'view_feedback_comments');
  const slug = req.query.slug;
  if (!slug) return res.status(400).json({ error: 'slug query param required' });
  const limit = clampIntParam(req.query.limit, 100, 1, 500);
  // Optional window so the dashboard's comment drawer matches its selector.
  const days = req.query.days ? clampIntParam(req.query.days, null, 1, 365) : null;
  const result = feedbackLogger.forArticle(String(slug), limit, days);
  if (!result.ok) return res.status(500).json({ error: result.reason });
  res.json(result);
});

// ---------------------------------------------------------------------------
// Analytics digest emails (/admin/digests) - superadmin + cron
// ---------------------------------------------------------------------------
// Subscribe/unsubscribe + a send pipeline that POSTs the rendered MJML
// payload to the main SmartWinnr app's regional instance. See plan in
// .claude/plans/our-help-site-menus-parsed-kernighan.md.
//
//   GET    /api/admin/digests/subscriptions       - list subs
//   POST   /api/admin/digests/subscriptions       - add a sub
//   DELETE /api/admin/digests/subscriptions/:id   - remove a sub
//   GET    /api/admin/digests/log                 - recent sends
//   GET    /api/admin/digests/last-sent           - last send per type (admin cards)
//   POST   /api/admin/digests/send-now            - admin button (requireRole)
//   POST   /api/admin/digests/send                - cron (CRON_SECRET header)

function constantTimeEq(a, b) {
  const aStr = String(a || ''); const bStr = String(b || '');
  if (aStr.length !== bStr.length) return false;
  let diff = 0;
  for (let i = 0; i < aStr.length; i += 1) diff |= aStr.charCodeAt(i) ^ bStr.charCodeAt(i);
  return diff === 0;
}

app.get('/api/admin/digests/subscriptions', requireRole('superadmin'), (req, res) => {
  try {
    const digestType = req.query.type ? String(req.query.type) : undefined;
    res.json({ subscriptions: digestStore.listSubscriptions({ digestType }) });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/admin/digests/subscriptions', requireRole('superadmin'), (req, res) => {
  try {
    const { type, email, region } = req.body || {};
    const result = digestStore.addSubscription({
      digestType: type,
      email,
      region,
      addedBy: req.user && req.user.email,
    });
    if (!result.ok) return res.status(400).json({ error: result.error });
    res.json({ ok: true, id: result.id });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.delete('/api/admin/digests/subscriptions/:id', requireRole('superadmin'), (req, res) => {
  try {
    const result = digestStore.removeSubscription(req.params.id);
    if (!result.ok) return res.status(404).json({ error: 'Subscription not found' });
    res.json({ ok: true, removed: result.removed });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Non-@smartwinnr.com emails approved to receive release-pipeline
// owner-notify / author-welcome emails (see lib/email-allowlist.js).
// smartwinnr.com addresses need no entry here and won't appear in this list.
app.get('/api/admin/approved-emails', requireRole('superadmin'), (req, res) => {
  try {
    res.json({ approved: listApprovedEmails(), allowedDomain: 'smartwinnr.com' });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/admin/approved-emails', requireRole('superadmin'), (req, res) => {
  try {
    const result = addApprovedEmail((req.body || {}).email, req.user && req.user.email);
    if (!result.ok) return res.status(400).json({ error: result.error });
    res.json({ ok: true, id: result.id });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.delete('/api/admin/approved-emails/:id', requireRole('superadmin'), (req, res) => {
  try {
    const result = removeApprovedEmail(req.params.id);
    if (!result.ok) return res.status(404).json({ error: 'Approved email not found' });
    res.json({ ok: true, removed: result.removed });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/admin/digests/log', requireRole('superadmin'), (req, res) => {
  try {
    const digestType = req.query.type ? String(req.query.type) : undefined;
    const limit = Math.min(parseInt(req.query.limit || '50', 10), 500);
    res.json({ log: digestStore.getRecentSends({ digestType, limit }) });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/admin/digests/last-sent', requireRole('superadmin'), (req, res) => {
  try { res.json({ lastSent: digestStore.getLastSendByType() }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

/** Render the digest HTML through the main app's MJML pipeline WITHOUT
 *  sending. Returns text/html directly so the admin page can `window.open`
 *  the response into a new tab for visual inspection. */
app.get('/api/admin/digests/preview', requireRole('superadmin'), async (req, res) => {
  try {
    const type = String(req.query.type || '');
    if (!digestStore.isValidType(type)) {
      return res.status(400).send('Invalid type. Allowed: ' + digestStore.listValidTypes().join(', '));
    }
    const region = req.query.region ? String(req.query.region) : 'global';
    const result = await previewDigest(type, { region });
    if (!result.ok) return res.status(502).send('Preview failed: ' + result.error);
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.send(result.html || '<!doctype html><p>Empty render.</p>');
  } catch (e) {
    res.status(500).send('Preview failed: ' + e.message);
  }
});

app.post('/api/admin/digests/send-now', requireRole('superadmin'), async (req, res) => {
  try {
    const type = String(req.query.type || req.body?.type || '');
    if (!digestStore.isValidType(type)) {
      return res.status(400).json({ error: `Invalid type. Allowed: ${digestStore.listValidTypes().join(', ')}` });
    }
    const results = await sendDigest(type);
    res.json({ ok: true, results });
  } catch (e) {
    console.error('❌ digests/send-now failed:', e.message);
    res.status(500).json({ error: e.message });
  }
});

/** Cron trigger. Guarded by a constant-time CRON_SECRET check on the
 *  `x-cron-secret` header rather than requireRole, because the Railway
 *  cron service hits this without a session cookie. The secret lives in
 *  the cron service env and the help-site env; both must match. */
app.post('/api/admin/digests/send', async (req, res) => {
  const expected = process.env.CRON_SECRET || '';
  const got = req.get('x-cron-secret') || '';
  if (!expected || !constantTimeEq(got, expected)) {
    return res.status(401).json({ error: 'unauthorized' });
  }
  try {
    const type = String(req.query.type || '');
    if (!digestStore.isValidType(type)) {
      return res.status(400).json({ error: `Invalid type. Allowed: ${digestStore.listValidTypes().join(', ')}` });
    }
    const results = await sendDigest(type);
    // Surface any per-region failure as a non-2xx so the cron service marks
    // the run as failed and Railway flags it.
    const anyFailed = results.some((r) => r.status === 'failed');
    res.status(anyFailed ? 500 : 200).json({ ok: !anyFailed, results });
  } catch (e) {
    console.error('❌ digests/send (cron) failed:', e.message);
    res.status(500).json({ error: e.message });
  }
});

// ---------------------------------------------------------------------------
// Authoring skill (/admin/authoring) - superadmin only
// ---------------------------------------------------------------------------
//
// Four endpoints power the in-app authoring wizard. The editor fills two
// short forms + a brain-dump; the model handles structure. See plan §19.
//
//   POST /api/admin/authoring/generate    - LLM call, returns markdown+audit
//   POST /api/admin/authoring/save        - write the markdown as a draft
//   POST /api/admin/authoring/publish     - flip frontmatter draft flag
//   POST /api/admin/authoring/upload      - base64-encoded screenshot upload
//   GET  /api/admin/authoring/drafts      - list draft: true articles
//   GET  /api/admin/authoring/draft       - fetch one draft for editing
//   DELETE /api/admin/authoring/draft     - remove a draft
//
// All paths are sandboxed inside `docs/modules/<m>/<sub>/`. The model is
// reached via the same `getOpenAIKey()` + axios pattern the chat handler
// uses - no new dependency.

const DOCS_ROOT = path.join(__dirname, 'docs');
const MODULES_ROOT = path.join(DOCS_ROOT, 'modules');
const IMAGE_ROOT = path.join(__dirname, 'static', 'img', 'helpscout', 'authored');
const CANONICAL_SUBFOLDERS = new Set([
  'for-learners', 'for-managers', 'create-and-manage', 'assign-and-schedule',
  'features', 'reports-and-analytics', 'settings-and-permissions',
  'best-practices', 'faqs-and-troubleshooting',
]);
/** Reason string when a module sub-folder is not canonical, or null when it
 *  is. Modules draw ALL their leaves from CANONICAL_SUBFOLDERS - custom
 *  folders (e.g. `editors`, `reports-analytics`) are rejected so the tree
 *  stays uniform and audit-gates.js stays clean. Sections (docs/<section>/)
 *  are NOT subject to this - they may have arbitrary sub-folders. */
function canonicalSubfolderError(sub, moduleSlug) {
  if (isModuleSubfolder(moduleSlug, sub)) return null;
  const declared = moduleSubSections(moduleSlug).map((x) => x.slug);
  return `"${sub}" is not a standard module folder. Modules use a fixed set: ${[...CANONICAL_SUBFOLDERS, ...declared].join(', ')}.`;
}
/** Sections a module declares beside the canonical leaves
 *  (static/module-overviews.json modules.<m>.subSections[]: {slug, label,
 *  position?, roles?}) - e.g. Authoring Tools groups its articles per tool.
 *  Gate: `roles` (default editor+) + the module's privilege. Mirrors
 *  scripts/audit-gates.js declaredSectionGate(). */
function moduleSubSections(moduleSlug) {
  if (!moduleSlug) return [];
  try {
    const list = ((loadOverviews().modules || {})[moduleSlug] || {}).subSections;
    return Array.isArray(list) ? list.filter((x) => x && isValidSlug(x.slug) && x.label) : [];
  } catch {
    return [];
  }
}
function moduleSubSection(moduleSlug, sub) {
  return moduleSubSections(moduleSlug).find((x) => x.slug === sub) || null;
}
/** Canonical leaf, or a section this module declares. */
function isModuleSubfolder(moduleSlug, sub) {
  return CANONICAL_SUBFOLDERS.has(sub) || !!moduleSubSection(moduleSlug, sub);
}
/** SUBFOLDER_TEMPLATE-shaped entry for a canonical leaf or declared section. */
function subfolderTemplate(moduleSlug, sub) {
  const tmpl = SUBFOLDER_TEMPLATE.find((x) => x.slug === sub);
  if (tmpl) return tmpl;
  const d = moduleSubSection(moduleSlug, sub);
  if (!d) return null;
  return {
    slug: d.slug,
    label: d.label,
    position: typeof d.position === 'number' ? d.position : 1,
    roles: Array.isArray(d.roles) && d.roles.length ? d.roles : EDITOR_PLUS,
  };
}
const AUTHORING_MODEL = LLM_MODELS.authoring;
const AUTHOR_PROMPT_PATH = path.join(__dirname, 'prompts', 'author-article.md');
// Refine-only overlay. Appended AFTER the base prompt so its
// preserve-all-content rules dominate the base prompt's strip/compact rules
// (later instructions win). Without it, refine reuses the fresh-generate
// prompt and heavily shortens existing articles. See prompts/refine-overlay.md.
const REFINE_OVERLAY_PATH = path.join(__dirname, 'prompts', 'refine-overlay.md');

function readSystemPrompt() {
  return fsSync.readFileSync(AUTHOR_PROMPT_PATH, 'utf8');
}

function readRefineOverlay() {
  return fsSync.readFileSync(REFINE_OVERLAY_PATH, 'utf8');
}

function isValidSlug(s) { return /^[a-z0-9][a-z0-9-]{0,120}$/.test(String(s || '')); }

/** Strip bogus origins the model may prepend to root-relative image URLs.
 *  Our upload endpoint returns paths like `/img/helpscout/authored/X.png`;
 *  the model sometimes "helpfully" rewrites these as
 *  `https://example.com/img/...` or `https://help.smartwinnr.com/img/...`
 *  (sanitized by pass 1), OR mangles them into `https://img/helpscout/...`
 *  where `img` becomes a phantom hostname (sanitized by pass 2). Both
 *  shapes get reduced to the root-relative path Docusaurus actually serves.
 */
function stripBogusImageOrigins(markdown) {
  // Pass 0: JSON-style escaped slashes. e.g. ](\/img\/helpscout\/authored\/X.png)
  // Docusaurus unescapes these and requires the image, but every scanner
  // that bundles/journals screenshots keys on `/img/`, so an escaped article
  // once shipped without its images and broke the production build.
  let result = markdown.replace(
    /(!\[[^\]]*\]\(\s*)(\\?\/img\\\/[^\s)]+)/g,
    (_m, pre, url) => pre + url.replace(/\\\//g, '/'),
  );
  // Pass 1: well-formed bogus origin. e.g. https://help.smartwinnr.com/img/X.png
  result = result.replace(
    /!\[([^\]]*)\]\(https?:\/\/[^/)]+(\/img\/[^\s)]+)\)/g,
    '![$1]($2)',
  );
  // Pass 2: hostless bogus origin. e.g. https://img/helpscout/authored/X.png
  // The model prepends `https://` to a path that already starts with `/img/`,
  // so the leading slash gets eaten and `img` parses as the hostname. Reattach
  // the leading slash so the URL resolves against the site root.
  result = result.replace(
    /!\[([^\]]*)\]\(https?:\/\/(img\/[^\s)]+)\)/g,
    '![$1](/$2)',
  );
  // Pass 3: whitespace padding inside the parens. `]( /img/X.png )` is valid
  // CommonMark so Docusaurus renders it, but padded URLs are easy for
  // downstream scanners to miss - normalize to the canonical tight form.
  result = result.replace(
    /!\[([^\]]*)\]\(\s+(\/img\/[^\s)]+)\s*\)/g,
    '![$1]($2)',
  );
  return result;
}

/** Strip decorative emojis the model may have emitted. The
 *  no-decorative-emojis markdownlint rule (custom-markdownlint-rules.js)
 *  rejects any of these characters and the pre-commit hook then fails
 *  the publish, so we belt-and-suspenders the file before it lands on
 *  disk. Mirrors the lint rule's ranges plus the variation selector
 *  U+FE0F that often hangs off the codepoint. Also collapses the
 *  single trailing space so "📸 Screenshot" becomes "Screenshot", not
 *  " Screenshot". Returns the cleaned markdown. */
function stripDecorativeEmojis(markdown) {
  // Codepoint + optional VS16 + optional single trailing space.
  const re = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F1E0}-\u{1F1FF}]\u{FE0F}? ?/gu;
  let stripped = 0;
  const out = markdown.replace(re, () => { stripped += 1; return ''; });
  if (stripped > 0) {
    console.log(`[authoring] stripDecorativeEmojis: removed ${stripped} codepoint(s)`);
  }
  return out;
}

/** Overwrite `last_update.date` + `last_update.author` in an article's
 *  frontmatter with today's UTC date and the logged-in user's display
 *  name (or email if no display name). The model can't know either,
 *  so we stamp them server-side. */
function stampLastUpdate(markdown, user) {
  return setLastUpdate(markdown, {
    date: new Date().toISOString().slice(0, 10),
    author: (user && (user.displayName || user.email)) || 'Authoring Skill',
  });
}

/** Stamp `last_update` for a human content edit, but leave the existing
 *  stamp alone when the save changes nothing.
 *
 *  Comparing raw bytes cannot work: the stamp itself changes bytes, so every
 *  re-save of unmodified content would look like an edit and bump the date.
 *  Instead run BOTH the incoming text and the on-disk copy through the same
 *  stamp with the same clock and user - that cancels the last_update block
 *  out of the comparison. If what remains is identical the editor changed
 *  nothing, so we write `next` untouched and the file keeps its date.
 *
 *  Side effect worth keeping: when the ONLY difference is the date itself
 *  (an editor hand-typing one in the raw editor), the two stamped forms are
 *  equal too, so the hand-typed value is honored rather than overwritten.
 *
 *  A missing or unreadable baseline means a brand-new article - always stamp. */
function stampIfContentChanged(next, baselineAbs, user) {
  const stamped = stampLastUpdate(next, user);
  let base = null;
  try { base = fsSync.readFileSync(baselineAbs, 'utf8'); } catch { /* new file */ }
  if (base !== null && stampLastUpdate(base, user) === stamped) return next;
  return stamped;
}

/** Surgically set `sidebar_position` in the frontmatter, leaving everything
 *  else byte-identical. Returns null when the document has no frontmatter
 *  block (caller should refuse to reorder that file). */
function setSidebarPosition(markdown, position) {
  const fmMatch = /^---\n([\s\S]*?)\n---/.exec(markdown);
  if (!fmMatch) return null;
  const fm = fmMatch[1];
  const line = `sidebar_position: ${position}`;
  const nextFm = /^sidebar_position\s*:/m.test(fm)
    ? fm.replace(/^sidebar_position\s*:[^\n]*/m, line)
    : fm.trimEnd() + '\n' + line;
  return markdown.replace(fmMatch[0], `---\n${nextFm}\n---`);
}

/** Build the docs path for a draft, ensuring it sandboxes inside docs/modules/. */
function resolveDraftPath(moduleSlug, subFolder, articleSlug) {
  if (!isValidSlug(moduleSlug) || !isValidSlug(articleSlug) || !isValidSlug(subFolder)) {
    throw new Error('Invalid slug');
  }
  const target = path.join(MODULES_ROOT, moduleSlug, subFolder, `${articleSlug}.md`);
  const real = path.resolve(target);
  if (!real.startsWith(MODULES_ROOT + path.sep)) {
    throw new Error('Path escapes docs/modules/');
  }
  // Only canonical module sub-folders are allowed - reject anything else even
  // if a stray directory already exists on disk (belt-and-suspenders with the
  // /folders creation guard).
  const subErr = canonicalSubfolderError(subFolder, moduleSlug);
  if (subErr) throw new Error(subErr);
  return real;
}

// Per-user LLM rate limit. In-memory ring buffer keyed on email; resets on
// server restart (acceptable - the worst case is a fresh budget). 10/hour
// by default - override via AUTHORING_RATE_LIMIT. See plan §20.1.
const RATE_LIMIT = parseInt(process.env.AUTHORING_RATE_LIMIT || '10', 10);
const RATE_WINDOW_MS = 60 * 60 * 1000;
const generateHits = new Map();
// The release pipeline's service account gets its own, higher ceiling: a
// single dispatch can legitimately carry up to RELEASE_DRAFTS_MAX_CHANGES
// (20) generates, so the human limit of 10/hour would 429 half of every
// full dispatch. 30 keeps one full dispatch clean while still bounding a
// runaway marker loop; a second back-to-back deploy within the hour
// partially defers to the next deploy (the 'error' status holds the
// dispatcher's marker, so deferred changes retry).
const RELEASE_SERVICE_RATE_LIMIT = parseInt(process.env.RELEASE_SERVICE_RATE_LIMIT || '30', 10);

function checkRate(email) {
  const key = email || 'anon';
  const limit = key === RELEASE_SERVICE_USER.email ? RELEASE_SERVICE_RATE_LIMIT : RATE_LIMIT;
  const now = Date.now();
  const arr = (generateHits.get(key) || []).filter((t) => now - t < RATE_WINDOW_MS);
  if (arr.length >= limit) {
    return {ok: false, retryAfterMs: RATE_WINDOW_MS - (now - arr[0]), used: arr.length};
  }
  arr.push(now);
  generateHits.set(key, arr);
  return {ok: true, remaining: limit - arr.length};
}

// Hold authoring requests until the boot reconcile has put journaled content
// back on disk - otherwise an editor saving seconds after a restart writes
// onto pre-restore state and the journal then flushes a stale-base commit.
// Never blocks forever: the reconcile's GitHub calls carry their own
// timeouts, and both settle paths fall through to next().
app.use('/api/admin/authoring', (req, res, next) => {
  journalBootPromise.then(() => next(), () => next());
});

// Extracted to a named function (not an inline route closure) so
// /api/release-drafts can call it directly, in-process, with the same
// logic the human-triggered wizard uses - no HTTP round-trip, no
// duplicated LLM-calling code to drift out of sync.
async function generateHandler(req, res) {
  // Gate before the LLM call - stuck retry loops can burn tokens fast.
  const rate = checkRate(req.user && req.user.email);
  if (!rate.ok) {
    return res.status(429).json({
      error: 'Rate limit',
      message: `You've used ${rate.used} generates this hour (limit ${RATE_LIMIT}). Try again in ~${Math.ceil(rate.retryAfterMs / 60000)} min.`,
      retryAfterMs: rate.retryAfterMs,
      limit: RATE_LIMIT,
      used: rate.used,
    });
  }
  try {
    const { inputs = {}, refinement, previousMarkdown } = req.body || {};
    const isRefine = !!(refinement && previousMarkdown);
    if (isRefine) {
      // Refine mode: the previous markdown IS the source. Title + description
      // already live in its frontmatter; the editor's note plus that body are
      // what the LLM rewrites against. roughExplanation is a wizard-input
      // concept that doesn't survive into a saved article, so requiring it
      // here would break every edit-mode Refine.
      if (!String(previousMarkdown).trim()) {
        return res.status(400).json({ error: 'previousMarkdown must be non-empty when refining' });
      }
    } else {
      // Fresh-generate mode: the brain-dump + sub-folder are the only
      // signals the LLM strictly needs. Title + description are now
      // OPTIONAL - when empty, the prompt's sub-folder shape table
      // instructs the LLM to invent them, and the editor reviews +
      // edits the result on the preview step before saving.
      if (!inputs.roughExplanation) {
        return res.status(400).json({ error: 'Missing inputs: roughExplanation is required' });
      }
    }
    // Destination: either a dir (any docs section or module sub-folder -
    // the resolver enforces the deny-list and canonical module rules) or the
    // legacy module + subFolder pair.
    if (inputs.dir) {
      try {
        // A canonical module leaf with no articles yet is a valid destination -
        // scaffold it rather than dead-ending the author's brain dump.
        ensureCanonicalModuleLeaf(inputs.dir, req.user?.email);
        resolveAnyDocDir(inputs.dir);
      } catch (e) {
        return res.status(400).json({ error: "That folder doesn't exist any more - pick another destination." });
      }
    } else {
      if (!inputs.module || !inputs.subFolder) {
        return res.status(400).json({ error: 'Pick a destination folder first.' });
      }
      if (!isModuleSubfolder(inputs.module, inputs.subFolder)) {
        return res.status(400).json({ error: canonicalSubfolderError(inputs.subFolder, inputs.module) });
      }
    }

    // In refine mode, append the overlay so its preserve-all-content rules
    // override the base prompt's strip/compact rules. Fresh-generate uses the
    // base prompt unchanged.
    const systemPrompt = isRefine
      ? readSystemPrompt() + '\n\n' + readRefineOverlay()
      : readSystemPrompt();
    const messages = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: 'Generate the article from these inputs:\n\n' + JSON.stringify(inputs, null, 2) },
    ];
    if (isRefine) {
      messages.push({ role: 'assistant', content: previousMarkdown });
      messages.push({ role: 'user', content: `Refine the article above following REFINE MODE. Preserve all of its content, steps, and detail - apply only the editor's note plus grammar, wording, and formatting improvements. Do not shorten or drop anything.\n\nEditor's note:\n\n${refinement}` });
    }

    // Long articles must not be truncated when refine preserves their length.
    // Scale the cap to the source size (~/3 chars-per-token with headroom),
    // capped at 16000 output tokens (well under the configured model's ceiling
    // but enough for the longest articles). Fresh-generate keeps the 4000 cap.
    const maxTokens = isRefine
      ? Math.min(16000, Math.max(4000, Math.ceil(String(previousMarkdown).length / 3)))
      : 4000;

    const openaiApiKey = getOpenAIKey();
    const response = await axios.post(
      'https://api.openai.com/v1/chat/completions',
      chatCompletionBody({
        model: AUTHORING_MODEL,
        messages,
        temperature: 0.4,
        maxOutputTokens: maxTokens,
      }),
      {
        headers: { Authorization: `Bearer ${openaiApiKey}`, 'Content-Type': 'application/json' },
        timeout: 60000,
      },
    );

    let markdown = (response.data?.choices?.[0]?.message?.content || '').trim();

    // GPT-4o sometimes wraps the article in a ```markdown code fence even
    // when the system prompt forbids it. Strip a leading/trailing fence
    // before validating the frontmatter.
    const fenceMatch = /^```(?:markdown|md|mdx)?\s*\n([\s\S]*?)\n```\s*$/i.exec(markdown);
    if (fenceMatch) {
      markdown = fenceMatch[1].trim();
    }
    // Also strip a stray opening fence with no closing one (rare, but seen).
    markdown = markdown.replace(/^```(?:markdown|md|mdx)?\s*\n/i, '').replace(/\n```\s*$/, '');

    if (!markdown.startsWith('---')) {
      return res.status(502).json({
        error: 'Model output is not a markdown article (missing frontmatter)',
        preview: markdown.slice(0, 400),
      });
    }

    // Server-side truth for fields the model can't know: today's date,
    // the logged-in editor's name. Override whatever the model put in
    // `last_update` so we don't ship articles with stale or invented
    // values like "2023-10-11" / "Authoring Skill".
    markdown = stampLastUpdate(markdown, req.user);

    // Strip any bogus origins the model may have prepended to our
    // root-relative image paths (e.g. `https://example.com/img/...`).
    // The upload endpoint returns paths like `/img/helpscout/authored/X`
    // and that's the form Docusaurus expects in markdown.
    markdown = stripBogusImageOrigins(markdown);

    // Belt-and-suspenders: defang any decorative emojis the model
    // emitted despite the prompt. Same character class the markdownlint
    // no-decorative-emojis rule scans for, so the file lands clean and
    // the pre-commit hook doesn't fail the publish.
    markdown = stripDecorativeEmojis(markdown);

    const audit = gradeMarkdown(markdown, auditOpts());
    res.json({
      markdown,
      audit,
      tokens: {
        prompt: response.data?.usage?.prompt_tokens || 0,
        completion: response.data?.usage?.completion_tokens || 0,
      },
    });
  } catch (error) {
    console.error('❌ authoring/generate failed:', error.response?.data || error.message);
    res.status(500).json({ error: 'Generation failed', message: error.response?.data?.error?.message || error.message });
  }
}
app.post('/api/admin/authoring/generate', requireRole('superadmin'), generateHandler);

/** Per-field LLM suggestion. Lets editors regenerate just the title or
 *  just the description without rewriting the body or other fields. Body
 *  stays UNTOUCHED on the client - the response is a plain string and
 *  the wizard updates only state.inputs[field], no markdown re-splice.
 *
 *  Body: { field: 'title' | 'description', module, subFolder, body,
 *          brainDump?, currentValue? }
 *  Returns: { field, value, tokens }
 *
 *  Same per-superadmin rate limit as /generate (a per-field call costs a
 *  token call too, even if it's tiny). Tight output cap (200 tokens) so a misbehaving
 *  prompt can't burn budget.
 */
app.post('/api/admin/authoring/suggest-field', requireRole('superadmin'), async (req, res) => {
  const rate = checkRate((req.user || {}).email);
  if (!rate.ok) {
    return res.status(429).json({
      error: 'Rate limit',
      message: `You've used ${rate.used} generates this hour (limit ${RATE_LIMIT}). Try again in ~${Math.ceil(rate.retryAfterMs / 60000)} min.`,
      retryAfterMs: rate.retryAfterMs,
      limit: RATE_LIMIT,
      used: rate.used,
    });
  }
  try {
    const { field, dir, module: moduleSlug, subFolder, body = '', brainDump = '', currentValue = '' } = req.body || {};
    if (field !== 'title' && field !== 'description') {
      return res.status(400).json({ error: "field must be 'title' or 'description'" });
    }
    if (dir) {
      try {
        resolveAnyDocDir(dir);
      } catch (e) {
        return res.status(400).json({ error: "That folder doesn't exist any more." });
      }
    } else if (!moduleSlug || !subFolder) {
      return res.status(400).json({ error: 'A destination folder is required.' });
    }
    if (!body && !brainDump) {
      return res.status(400).json({ error: 'body or brainDump required for context' });
    }

    // Title-shape guide mirrors the wizard's TITLE_SHAPE_BY_SUBFOLDER
    // table and the per-sub-folder rules in prompts/author-article.md so
    // all three places agree on what a "good" title looks like.
    const titleShape = {
      'create-and-manage':        '"How to <verb> <object>" (e.g. "How to create a manual quiz")',
      'assign-and-schedule':      '"How to assign <object>" or "How to schedule <object>"',
      'for-learners':             '"How to <verb> <object>" in learner-facing tone',
      'for-managers':             '"How to <verb> <object> for your team" in manager-facing tone',
      'features':                 '"What is <feature>" or "Understanding <feature>"',
      'reports-and-analytics':    '"How to read the <report>" or "Understanding the <report> report"',
      'settings-and-permissions': '"Configure <thing>", "Set up <thing>", "Enable <thing>", or "Disable <thing>"',
      'best-practices':           '"Best practices for <topic>"',
      'faqs-and-troubleshooting': 'a question shape ("Why does X happen?", "Can I Y?") or "Troubleshooting <X>"',
    };

    const shapeHint = (subFolder && titleShape[subFolder]) || 'start with an action verb or question word';
    const sys = field === 'title'
      ? `You suggest one help-article title for SmartWinnr. Return ONE line containing JUST the title - no quotes, no markdown, no preamble, no explanation. ` +
        `Title shape: ${shapeHint}. ` +
        `Keep it short (under 80 chars), specific, and use lowercase except for proper nouns and the first word.`
      : `You suggest one help-article description for SmartWinnr. Return ONE line containing JUST the description - no quotes, no markdown, no preamble. ` +
        `Length must be between 60 and 160 characters. Stand-alone first sentence, no "we", no "we have updated", no "this article shows". ` +
        `Mirror the topic of the article body; complete the unspoken phrase "This article shows you how to ..." but without those leading words.`;

    // Provide all available context. Truncate the body so we don't blow
    // through the output cap on an edge-case 30-page draft.
    const userParts = [
      dir ? `Destination folder: ${dir}` : null,
      subFolder ? `Sub-folder: ${subFolder}` : null,
      moduleSlug ? `Module: ${moduleSlug}` : null,
      currentValue ? `Current ${field} (editor wants this regenerated): ${currentValue}` : null,
      brainDump ? `Editor's brain dump:\n${String(brainDump).slice(0, 2000)}` : null,
      body ? `Current article (frontmatter + body):\n${String(body).slice(0, 4000)}` : null,
    ].filter(Boolean);

    const openaiApiKey = getOpenAIKey();
    const response = await axios.post(
      'https://api.openai.com/v1/chat/completions',
      chatCompletionBody({
        model: AUTHORING_MODEL,
        messages: [
          { role: 'system', content: sys },
          { role: 'user', content: userParts.join('\n\n') },
        ],
        temperature: 0.4,
        maxOutputTokens: 200,
      }),
      {
        headers: { Authorization: `Bearer ${openaiApiKey}`, 'Content-Type': 'application/json' },
        timeout: 30000,
      },
    );

    // The model still likes to add quotes or markdown fences despite the
    // prompt; strip them. Take only the first line (title + description
    // are single-line).
    let value = String(response.data?.choices?.[0]?.message?.content || '').trim();
    value = value.replace(/^```[^\n]*\n?|\n?```$/g, '').trim();   // strip code fences
    value = value.split('\n')[0].trim();                          // first line only
    value = value.replace(/^["'`“‘]+|["'`”’]+$/g, '').trim();  // strip wrap-quotes

    res.json({
      field,
      value,
      tokens: {
        prompt: response.data?.usage?.prompt_tokens || 0,
        completion: response.data?.usage?.completion_tokens || 0,
      },
    });
  } catch (error) {
    console.error('❌ authoring/suggest-field failed:', error.response?.data || error.message);
    res.status(500).json({
      error: 'Suggest-field failed',
      message: error.response?.data?.error?.message || error.message,
    });
  }
});

// Extracted to a named function for the same reason as generateHandler
// above - /api/release-drafts calls it in-process to persist a draft
// with the exact same concurrency/path/frontmatter rules the wizard gets.
async function saveHandler(req, res) {
  try {
    const { markdown, dir, module: moduleSlug, subFolder, slug, baseHash, fromPath } = req.body || {};
    if (!markdown) return res.status(400).json({ error: 'markdown required' });

    // Saving always writes draft:true, so it must NOT block on content-quality
    // findings (empty description, <80-word body, missing headings). Those are
    // exactly what an unfinished draft looks like - refusing to save them lost
    // real in-progress work. Only refuse on build-physics findings (bad
    // MDX/YAML, unknown privilege keys) that would hard-fail the Railway build.
    // The full `blocking` quality gate still applies at /publish. Warnings are
    // returned via `audit` so the wizard can surface them without discarding work.
    const audit = gradeMarkdown(markdown, auditOpts());
    const buildBlockers = (audit.findings || []).filter((f) => f.buildBreaking);
    if (buildBlockers.length > 0) {
      return res.status(400).json({
        error: 'This content would break the production build - fix before saving',
        audit,
      });
    }

    // Destination: a dir (any docs section or module sub-folder) + slug, or
    // the legacy module + subFolder + slug triple.
    let target;
    if (dir) {
      if (!isValidSlug(slug)) return res.status(400).json({ error: 'Invalid slug' });
      // Materialize a canonical module leaf on first use so it isn't a dead end.
      ensureCanonicalModuleLeaf(dir, req.user?.email);
      target = path.join(resolveAnyDocDir(dir), `${slug}.md`);
    } else {
      target = resolveDraftPath(moduleSlug, subFolder, slug);
    }
    // The article this edit session opened, when the client told us. A title
    // change moves the route, and without this the save writes a SECOND file
    // and leaves the original live - the wizard seeds its slug from
    // frontmatter, which differs from the filename for ~a fifth of the corpus.
    let previous = null;
    if (fromPath) {
      try {
        previous = resolveAnyDocPath(fromPath);
      } catch {
        return res.status(400).json({ error: 'fromPath is not an editable article path' });
      }
      if (!fsSync.existsSync(previous)) previous = null;
    }

    // Refuse to write on top of an article this session didn't open. The
    // baseHash check below only fires when the client supplies one, and the
    // new-article flow never does - so two authors writing "How to create a
    // quiz" used to silently overwrite each other's live article and re-draft
    // it, with the original recoverable only from git history.
    if (!previous && fsSync.existsSync(target) && !baseHash) {
      return res.status(409).json({
        error: 'article-exists',
        message: `"${path.relative(__dirname, target)}" already exists. Open that article to edit it, or change the title so this one gets its own address.`,
        path: path.relative(__dirname, target),
      });
    }

    // Optimistic concurrency: when the client says which version it loaded
    // (baseHash from GET /draft), refuse to clobber a newer server copy -
    // another editor saved in between. Clients that omit baseHash keep the
    // old last-write-wins behavior (the wizard's new-article flow).
    const hashTarget = previous || target;
    if (baseHash && fsSync.existsSync(hashTarget)) {
      const current = fsSync.readFileSync(hashTarget, 'utf8');
      const currentHash = contentHash(current);
      if (currentHash !== baseHash) {
        return res.status(409).json({
          error: 'stale-base',
          message: 'This article changed on the server after you loaded it (another editor saved). Reload it, or save again to overwrite their version.',
          currentHash,
          markdown: current,
        });
      }
    }
    // Defang decorative emojis (the no-decorative-emojis markdownlint rule
    // rejects them on the deploy commit). /generate already runs the same
    // strip, but the edit-existing-draft flow may have loaded a legacy
    // file that carries them, and a Refine pass through the LLM that
    // sneaks one in would otherwise survive.
    const cleanedMarkdown = stripDecorativeEmojis(stripBogusImageOrigins(markdown));
    // Force draft:true in frontmatter - defensive override even if the model
    // emitted draft:false somehow.
    const text = cleanedMarkdown.replace(/^draft:\s*(true|false)\s*$/m, 'draft: true');
    const withDraft = /^draft:/m.test(text)
      ? text
      : text.replace(/^---/, '---').replace(/^(---[\s\S]*?\n)(---)/, (m, fm, end) => fm + 'draft: true\n' + end);

    // Two things the model must not be the authority on:
    //  - audience: reconcile customProps.roles against the destination
    //    folder's gate, exactly as /move does. An article stamped narrower
    //    than its folder is invisible to the readers the folder is for, and
    //    the superadmin author previewing it can never notice (privilege
    //    bypass). Article-level `privilege` is dropped - the folder gate owns it.
    //  - sidebar order: the prompt used to hardcode `sidebar_position: 999`,
    //    so every new article tied and Docusaurus fell back to alphabetical.
    const targetDirRel = path.relative(__dirname, path.dirname(target)).replace(/\\/g, '/');
    const destRoles = destinationRoles(targetDirRel);
    let staged = destRoles ? setFrontmatterRoles(withDraft, destRoles) : withDraft;
    staged = removeFrontmatterPrivilege(staged);
    staged = ensureSidebarPosition(staged, path.dirname(target), previous || target);
    // Server-side truth for "when was this last touched". /generate stamps the
    // AI's first draft, but every human edit since then landed here unstamped,
    // so the "Updated <date>" chip (src/components/Article/MetaChip.tsx, whose
    // only source is this frontmatter) kept advertising the draft date - in the
    // worst cases a 2021 date on an article edited this month. Runs last so the
    // roles/privilege/sidebar rewrites above are part of the changed-or-not
    // comparison, and before contentHash below so the hash the client keeps as
    // its next baseHash is the hash of the bytes we actually wrote.
    const finalText = stampIfContentChanged(staged, hashTarget, req.user);

    fsSync.mkdirSync(path.dirname(target), { recursive: true });
    // If this is the first article ever written into a MODULE sub-folder,
    // make sure the gate file lands too - otherwise audit-gates.js fails on
    // the next build because the sub-folder is ungated. Section folders
    // already exist with their own gates (resolveAnyDocDir enforces
    // existence), so this correctly no-ops for them.
    const targetRel = path.relative(__dirname, target).replace(/\\/g, '/');
    const modMatch = /^docs\/modules\/([a-z0-9-]+)\/([a-z0-9-]+)\//.exec(targetRel);
    const subfolderCreated = modMatch ? ensureSubfolderCategory(modMatch[1], modMatch[2], req.user?.email) : false;
    fsSync.writeFileSync(target, finalText, 'utf8');
    journalRecordUpsert(targetRel, req.user?.email);

    // The title changed enough to move the article: retire the old file and
    // leave a redirect behind, the way /save-raw already handles a slug edit.
    // Without this the wizard left the original published at its old URL and
    // a duplicate claiming the same doc id, which then 409s at publish.
    let renamedFrom = null;
    let redirectsUpdated = false;
    if (previous && path.resolve(previous) !== path.resolve(target)) {
      const prevRel = path.relative(__dirname, previous).replace(/\\/g, '/');
      const prevRaw = fsSync.readFileSync(previous, 'utf8');
      const wasPublished = !/^draft:\s*true\s*$/m.test(prevRaw);
      fsSync.unlinkSync(previous);
      journalRecordDelete(prevRel, req.user?.email);
      renamedFrom = prevRel;

      const oldRoute = docRoutes.resolveDocRoute(previous, DOCS_ROOT, prevRaw).route;
      const newRoute = docRoutes.resolveDocRoute(target, DOCS_ROOT, finalText).route;
      // Only a live article needs a redirect - a draft was never reachable.
      if (wasPublished && oldRoute !== newRoute) {
        redirectsUpdated = await updateRedirectsForMove(oldRoute, newRoute);
        enqueueDelete(prevRel);
        if (redirectsUpdated) {
          enqueueUpsert(path.relative(__dirname, REDIRECTS_PATH));
        }
        persistDeployState();
      }
    }

    res.json({
      ok: true,
      path: path.relative(__dirname, target),
      audit,
      subfolderCreated,
      renamedFrom,
      redirectsUpdated,
      hash: contentHash(finalText),
    });
  } catch (error) {
    console.error('❌ authoring/save failed:', error.message);
    res.status(500).json({ error: error.message });
  }
}
app.post('/api/admin/authoring/save', requireRole('superadmin'), saveHandler);

// ---------------------------------------------------------------------------
// Publish-to-deploy pipeline (plan §20.3 - §20.5)
// ---------------------------------------------------------------------------
//
// Publishing only flips draft:true → false in the file. To make the article
// actually visible to readers, we commit + push the change so Railway
// auto-redeploys. To avoid one-deploy-per-publish cost explosions, we:
//
//   • Batch publishes into a queue (in-memory Set, persisted to
//     data/deploy-state.json across restarts).
//   • Debounce: fire a deploy 30 min after the LAST publish in a burst
//     (resets on each new publish).
//   • Cap: never deploy more often than once per 60 min.
//   • Manual override: "Deploy now" button on /admin/authoring/drafts
//     triggers immediately, but still respects the 60 min minimum.
//
// Git push is done via the GitLab Commits API (POST /repository/commits)
// rather than the git CLI. The container has no .git directory, and the
// API takes a multi-action commit in one round-trip - one commit per
// batch = one Railway redeploy per batch.

const DEPLOY_STATE_PATH = path.join(__dirname, 'data', 'deploy-state.json');
const DEPLOY_DEBOUNCE_MS = parseInt(process.env.AUTHORING_DEPLOY_DEBOUNCE_MS || String(30 * 60 * 1000), 10);
const DEPLOY_MIN_INTERVAL_MS = parseInt(process.env.AUTHORING_DEPLOY_MIN_INTERVAL_MS || String(60 * 60 * 1000), 10);
const GIT_PUSH_ENABLED = process.env.AUTHORING_GIT_PUSH === 'true';
const GIT_PUSH_TOKEN = process.env.GIT_PUSH_TOKEN || '';
// Repo identity: "<owner>/<repo>" - e.g. "smartwinnr/smartwinnr-help-docusaurus".
const GITHUB_REPO = process.env.GITHUB_REPO || '';
const GIT_PUBLISH_BRANCH = process.env.GIT_PUBLISH_BRANCH || 'main';
const GITHUB_API = process.env.GITHUB_API || 'https://api.github.com';

// Write-through durability journal: every runtime file mutation is committed
// to a machine-owned branch within seconds of the save, so authored content
// survives restarts, redeploys, and even volume loss. Deploys to the publish
// branch are untouched - the journal is durability, not publishing.
const JOURNAL_BRANCH = process.env.AUTHORING_JOURNAL_BRANCH || 'authoring-wip';
const JOURNAL_DEBOUNCE_MS = parseInt(process.env.AUTHORING_JOURNAL_DEBOUNCE_MS || '5000', 10);
const JOURNAL_ENABLED = process.env.AUTHORING_JOURNAL === 'true'
  && process.env.AUTHORING_GIT_PUSH === 'true'
  && !!process.env.GIT_PUSH_TOKEN && !!process.env.GITHUB_REPO;
const JOURNAL_MANIFEST_PATH = '.authoring/journal.json';
// Tree entries per Trees POST during a journal write. GitHub times out on
// one big post; layering keeps every request small.
const JOURNAL_TREE_CHUNK = parseInt(process.env.AUTHORING_JOURNAL_TREE_CHUNK || '50', 10);
// How long an unreferenced authored image stays in the manifest before the
// rebase stops carrying it - long enough that an image uploaded just before
// its article body links it is never dropped mid-edit.
const JOURNAL_ORPHAN_TTL_MS = parseInt(process.env.AUTHORING_JOURNAL_ORPHAN_TTL_MS || String(24 * 60 * 60 * 1000), 10);

// deployQueue tracks per-path actions so the same pipeline that publishes
// an upserted article can also commit a delete. Map<relPath, 'upsert' | 'delete'>.
const deployQueue = new Map();
// Module slugs POST /api/admin/authoring/modules created that haven't shipped
// yet. The deploy-time module-overviews merge adds ONLY these to the publish
// branch's copy - any other key missing from the branch was removed there on
// purpose and must not be resurrected from this server's stale disk copy.
const pendingModuleAdds = new Set();
let lastDeployTs = 0;
let debounceTimer = null;
let deployInFlight = false;
// Rels captured by the in-flight deploy's snapshot. An unpublish for one of
// these must NOT just drop the queue entry - the snapshot ships the
// published version regardless, so the re-draft has to ship afterwards.
let inFlightSnapshotRels = new Set();

// Route hints for queued doc deletes: rel → route at deletion time
// (frontmatter-slug aware). The deploy pre-flight uses these to subtract
// vacated routes; the filename-derived fallback is wrong when the article
// carried a custom slug. Persisted alongside the queue in deploy-state.json.
const deletedRouteHints = new Map();

// Last pre-flight failure, surfaced via GET /deploy/state so the drafts UI
// can explain why an auto-deploy is stuck. Cleared on the next green push.
let lastValidationError = null;

// Articles the last deploy refused to ship (missing image, build-breaking
// markdown, route/doc-id collision). They stay queued awaiting an author fix,
// but until now the only record was a console.error on the container: the
// author saw a green "Publishing N update(s)" toast and their article silently
// never went live. Surfaced via GET /deploy/state; an entry clears when that
// article next ships or leaves the queue.
let lastHeldBack = [];

// Queued-but-unshipped content lives on the container's EPHEMERAL disk
// (docs/, static/img/) - only data/ sits on the Railway volume. Any restart
// before the batch ships (crash, env-var change, redeploy) resets those
// files to the image's last-committed state, so the queue would then commit
// stale bytes or skip vanished files. Snapshot every queued upsert (plus the
// authored images its body references) under data/pending-files/ at enqueue
// time and restore the snapshots over the fresh disk on boot.
const PENDING_FILES_DIR = path.join(__dirname, 'data', 'pending-files');
// Tolerate whitespace inside the parens - `]( /img/...)` is valid CommonMark
// (Docusaurus resolves it), so a scanner that misses it ships articles
// without their screenshots and breaks every subsequent production build.
// Same for `\/` escapes: `](\/img\/...)` also resolves in Docusaurus, so
// matches are unescaped before use (see imagesReferencedBy).
const AUTHORED_IMAGE_PATTERN = /!\[[^\]]*\]\(\s*(\\?\/img\\?\/helpscout\\?\/authored\\?\/[^)\s]+)\s*\)/g;

function snapshotQueuedFile(relPath) {
  try {
    const src = path.join(__dirname, relPath);
    if (!fsSync.existsSync(src)) return;
    const dst = path.join(PENDING_FILES_DIR, relPath);
    fsSync.mkdirSync(path.dirname(dst), { recursive: true });
    fsSync.copyFileSync(src, dst);
    if (/\.(md|mdx)$/i.test(relPath)) {
      const body = fsSync.readFileSync(src, 'utf8');
      for (const imgUrl of imagesReferencedBy(body)) {
        const imgRel = 'static' + imgUrl;
        const imgSrc = path.join(__dirname, imgRel);
        if (!fsSync.existsSync(imgSrc)) continue;
        const imgDst = path.join(PENDING_FILES_DIR, imgRel);
        fsSync.mkdirSync(path.dirname(imgDst), { recursive: true });
        fsSync.copyFileSync(imgSrc, imgDst);
      }
    }
  } catch (e) {
    console.warn(`[deploy] failed to snapshot ${relPath}:`, e.message);
  }
}

/** Copy pending-file snapshots back over the (fresh-from-image) disk for
 *  every queued upsert, plus any snapshotted authored images the disk is
 *  missing. Runs once on boot, before anything can prune or ship the queue. */
function restoreQueuedSnapshots() {
  let restored = 0;
  for (const [rel, action] of deployQueue) {
    if (action !== 'upsert') continue;
    try {
      const snap = path.join(PENDING_FILES_DIR, rel);
      if (!fsSync.existsSync(snap)) continue;
      const live = path.join(__dirname, rel);
      const snapBytes = fsSync.readFileSync(snap);
      if (fsSync.existsSync(live) && snapBytes.equals(fsSync.readFileSync(live))) continue;
      fsSync.mkdirSync(path.dirname(live), { recursive: true });
      fsSync.writeFileSync(live, snapBytes);
      restored += 1;
    } catch (e) {
      console.warn(`[deploy] failed to restore snapshot ${rel}:`, e.message);
    }
  }
  // Authored images: restore only what the disk lacks (identical names are
  // never re-uploaded with different bytes - uploads get random suffixes).
  const imgSnapRoot = path.join(PENDING_FILES_DIR, 'static');
  (function walk(dir) {
    if (!fsSync.existsSync(dir)) return;
    for (const entry of fsSync.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(p); continue; }
      const rel = path.relative(PENDING_FILES_DIR, p);
      const live = path.join(__dirname, rel);
      try {
        if (!fsSync.existsSync(live)) {
          fsSync.mkdirSync(path.dirname(live), { recursive: true });
          fsSync.copyFileSync(p, live);
          restored += 1;
        }
      } catch (e) {
        console.warn(`[deploy] failed to restore snapshot ${rel}:`, e.message);
      }
    }
  })(imgSnapRoot);
  if (restored > 0) console.log(`[deploy] restored ${restored} pending file(s) from data/pending-files/`);
}

/** Keep data/pending-files/ in step with the queue: drop snapshots for
 *  articles no longer queued, and wipe the whole tree (images included)
 *  once no upserts remain. Called from persistDeployState so every queue
 *  mutation path stays covered. */
function syncQueueSnapshots() {
  try {
    if (!fsSync.existsSync(PENDING_FILES_DIR)) return;
    if (![...deployQueue.values()].includes('upsert')) {
      fsSync.rmSync(PENDING_FILES_DIR, { recursive: true, force: true });
      return;
    }
    (function walk(dir) {
      for (const entry of fsSync.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, entry.name);
        if (entry.isDirectory()) { walk(p); continue; }
        const rel = path.relative(PENDING_FILES_DIR, p);
        // Images are shared across queued articles; they go with the final wipe.
        if (rel.replace(/\\/g, '/').startsWith('static/')) continue;
        if (deployQueue.get(rel) !== 'upsert') fsSync.unlinkSync(p);
      }
    })(PENDING_FILES_DIR);
  } catch (e) {
    console.warn('[deploy] failed to sync pending-file snapshots:', e.message);
  }
}

function enqueueUpsert(relPath) {
  deployQueue.set(relPath, 'upsert');
  snapshotQueuedFile(relPath);
}

function enqueueDelete(relPath) {
  // If the path was previously queued as an upsert (e.g. published-then-
  // deleted before the deploy fired), the delete supersedes - end state
  // on prod is "absent".
  deployQueue.set(relPath, 'delete');
}

/** Drop queued `upsert` entries whose target file no longer exists on disk -
 *  stale entries left by a prior session, a reverted file, or a branch switch
 *  (the persisted queue in data/deploy-state.json outlives the files). These
 *  can never deploy (fireDeploy skips missing upserts), so a phantom one keeps
 *  the "waiting to deploy" strip + Deploy now button up with nothing real
 *  behind it. `delete` entries are kept - they legitimately target an
 *  already-absent file. Returns how many were pruned; persists if any changed. */
function pruneStaleQueue() {
  // With the journal enabled, a missing file is only PROVABLY stale after a
  // clean boot reconcile - before that (or after a failed one) the file may
  // simply not have been restored yet, and pruning would destroy publish
  // intent that the journal could still recover.
  if (JOURNAL_ENABLED && (!journalStatus.bootCompleted || journalStatus.lastError)) return 0;
  let pruned = 0;
  for (const [rel, action] of [...deployQueue]) {
    if (action !== 'upsert') continue;
    if (!fsSync.existsSync(path.join(__dirname, rel))) {
      deployQueue.delete(rel);
      pruned += 1;
      console.warn(`[deploy] pruned stale upsert from queue: ${rel}`);
    }
  }
  if (pruned > 0) persistDeployState();
  return pruned;
}

function loadDeployState() {
  try {
    if (fsSync.existsSync(DEPLOY_STATE_PATH)) {
      const s = JSON.parse(fsSync.readFileSync(DEPLOY_STATE_PATH, 'utf8'));
      lastDeployTs = Number(s.lastDeployTs) || 0;
      for (const item of (s.queue || [])) {
        // Backwards-compat: the old persisted shape was an array of path
        // strings (upserts only). Accept either string or {path, action}.
        if (typeof item === 'string') deployQueue.set(item, 'upsert');
        else if (item && item.path) deployQueue.set(item.path, item.action === 'delete' ? 'delete' : 'upsert');
      }
      for (const [rel, route] of Object.entries(s.deletedRoutes || {})) {
        deletedRouteHints.set(rel, route);
      }
      lastValidationError = s.lastValidationError || null;
      for (const slug of (s.pendingModuleAdds || [])) pendingModuleAdds.add(slug);
      console.log(`📦 deploy-state: queue=${deployQueue.size}, lastDeployTs=${lastDeployTs ? new Date(lastDeployTs).toISOString() : 'never'}`);
    }
  } catch (e) {
    console.warn('[deploy] failed to load state:', e.message);
  }
}
function persistDeployState() {
  try {
    fsSync.mkdirSync(path.dirname(DEPLOY_STATE_PATH), { recursive: true });
    fsSync.writeFileSync(DEPLOY_STATE_PATH, JSON.stringify({
      lastDeployTs,
      queue: [...deployQueue].map(([p, action]) => ({ path: p, action })),
      deletedRoutes: Object.fromEntries(deletedRouteHints),
      lastValidationError,
      pendingModuleAdds: [...pendingModuleAdds],
    }, null, 2), 'utf8');
  } catch (e) {
    console.warn('[deploy] failed to persist state:', e.message);
  }
  syncQueueSnapshots();
}
loadDeployState();
// The queue survives restarts (volume) but its content and timer do not:
// put the queued bytes back on disk, then re-arm the auto-deploy timer -
// without this, a restart leaves the batch "waiting to deploy" forever
// (until the next publish or a manual Deploy now).
restoreQueuedSnapshots();
if (deployQueue.size > 0) scheduleDeploy();

function nextAutoDeployAt() {
  if (deployQueue.size === 0 || !debounceTimer) return null;
  // The actual timer references are opaque, so approximate from lastDeployTs + min-interval.
  return Math.max(
    Date.now() + 1000,  // never report "now or past"
    lastDeployTs + DEPLOY_MIN_INTERVAL_MS,
  );
}
function canDeployNow() {
  return (Date.now() - lastDeployTs) >= DEPLOY_MIN_INTERVAL_MS;
}

function scheduleDeploy() {
  if (debounceTimer) clearTimeout(debounceTimer);
  const minWait = DEPLOY_MIN_INTERVAL_MS - (Date.now() - lastDeployTs);
  const delay = Math.max(DEPLOY_DEBOUNCE_MS, minWait);
  console.log(`[deploy] scheduled in ${Math.round(delay / 60000)} min (queue: ${deployQueue.size})`);
  // Null the handle as the timer fires. nextAutoDeployAt() reports a countdown
  // whenever debounceTimer is truthy, and the paths that bail out of fireDeploy
  // (invalid redirects, dangling targets, everything held back) never re-arm -
  // so a stale handle left the drafts page promising a publish that would
  // never happen. fireDeploy re-arms itself when there's something to retry.
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    fireDeploy().catch((e) => console.error('[deploy] auto-fire failed:', e.message));
  }, delay);
}

/** GitHub Git Data API helpers - composes a single atomic commit out of
 *  N file changes by building blobs → tree → commit → ref update. The
 *  fine-grained PAT in GIT_PUSH_TOKEN must have Contents: Read & Write
 *  scoped to ONLY the configured repo. */
function ghHeaders() {
  return {
    Authorization: `Bearer ${GIT_PUSH_TOKEN}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'smartwinnr-help-authoring',
  };
}
// Fine-grained PATs report their expiry on every API response. Capture it
// so the UI can warn WEEKS before the token dies - an expired token silently
// froze all deploys (and would freeze journal backups) once already.
let ghTokenExpiresAt = null; // ms epoch, or null when unknown
function captureTokenExpiry(resp) {
  const h = resp?.headers?.['github-authentication-token-expiration'];
  if (!h) return;
  // Header format: "2027-07-16 07:20:50 UTC"
  const t = Date.parse(String(h).replace(' UTC', 'Z').replace(' ', 'T'));
  if (!Number.isNaN(t)) ghTokenExpiresAt = t;
}
async function ghGet(pathSuffix) {
  const resp = await axios.get(`${GITHUB_API}/repos/${GITHUB_REPO}${pathSuffix}`, {
    headers: ghHeaders(),
    timeout: 30000,
  });
  captureTokenExpiry(resp);
  return resp;
}
async function ghPost(pathSuffix, body) {
  const resp = await axios.post(`${GITHUB_API}/repos/${GITHUB_REPO}${pathSuffix}`, body, {
    headers: ghHeaders(),
    timeout: 60000,
  });
  captureTokenExpiry(resp);
  return resp;
}
async function ghPatch(pathSuffix, body) {
  const resp = await axios.patch(`${GITHUB_API}/repos/${GITHUB_REPO}${pathSuffix}`, body, {
    headers: ghHeaders(),
    timeout: 30000,
  });
  captureTokenExpiry(resp);
  return resp;
}

/** Fetch a file's content from the publish branch (or `ref`). Returns the
 *  utf-8 string, or null on 404; rethrows anything else (auth/rate-limit/
 *  network) so callers can distinguish "absent" from "unknown". */
async function ghFetchFile(rel, ref = GIT_PUBLISH_BRANCH) {
  try {
    const resp = await ghGet(`/contents/${rel.split('/').map(encodeURIComponent).join('/')}?ref=${ref}`);
    return Buffer.from(resp.data.content, 'base64').toString('utf8');
  } catch (e) {
    if (e.response?.status === 404) return null;
    throw e;
  }
}

// ---------------------------------------------------------------------------
// Authoring durability journal (write-through to the JOURNAL_BRANCH)
// ---------------------------------------------------------------------------
// docs/ and static/ are ephemeral container disk; only data/ is a volume.
// Durability used to arrive only when the batched deploy shipped to the
// publish branch - a restart inside that window destroyed authored work.
// The journal makes content durable at SAVE time: every mutation is recorded
// here and flushed (debounced a few seconds, coalesced) as a commit on
// JOURNAL_BRANCH. Invariant: the branch tip tree = publish-branch tree at
// `baseMainSha` + every runtime-dirty file + the manifest. The branch is
// MACHINE-OWNED: post-deploy rebases force-update it, clobbering any manual
// pushes. The in-branch manifest (.authoring/journal.json) records which
// paths are dirty, so recovery works even after total volume loss.

/** Resolve a branch's tip commit sha, or null when the branch doesn't exist. */
async function ghGetRef(branch) {
  try {
    const resp = await ghGet(`/git/refs/heads/${branch}`);
    return resp.data.object.sha;
  } catch (e) {
    if (e.response?.status === 404) return null;
    throw e;
  }
}

/** Create a branch at `sha`. A 422 "already exists" (racing create) is fine. */
async function ghCreateRef(branch, sha) {
  try {
    await ghPost('/git/refs', { ref: `refs/heads/${branch}`, sha });
  } catch (e) {
    if (e.response?.status !== 422) throw e;
  }
}

/** Full recursive tree of a commit as Map<path, blobSha>. */
async function ghGetTreeRecursive(commitSha) {
  const commitResp = await ghGet(`/git/commits/${commitSha}`);
  const treeResp = await ghGet(`/git/trees/${commitResp.data.tree.sha}?recursive=1`);
  if (treeResp.data.truncated) {
    console.warn(`[journal] tree listing for ${commitSha.slice(0, 7)} was truncated by GitHub - reconcile may miss paths`);
  }
  const map = new Map();
  for (const entry of treeResp.data.tree || []) {
    if (entry.type === 'blob') map.set(entry.path, entry.sha);
  }
  return map;
}

/** Raw blob bytes (handles binaries; the Contents API caps JSON at 1 MB). */
async function ghGetBlob(sha) {
  const resp = await ghGet(`/git/blobs/${sha}`);
  return Buffer.from(resp.data.content, 'base64');
}

/** Git's blob object id for a buffer - lets boot reconcile compare disk
 *  content against tree entries without downloading the blob. */
function gitBlobShaOf(buf) {
  return require('crypto').createHash('sha1')
    .update(`blob ${buf.length}\0`).update(buf).digest('hex');
}

/** Blob sha for a dirty file, reusing an existing object whenever one of the
 *  trees we already fetched lists that exact content. The rebase walks EVERY
 *  manifest entry, so without this it re-uploaded the full dirty set (tens of
 *  MB of screenshots) on every deploy - which is what pushed the Trees call
 *  past GitHub's request timeout. */
async function journalBlobSha(rel, buf, ...knownTrees) {
  const local = gitBlobShaOf(buf);
  for (const tree of knownTrees) {
    if (tree && tree.get(rel) === local) return local;
  }
  const isText = /\.(md|mdx|json)$/i.test(rel);
  const resp = await ghPost('/git/blobs', isText
    ? { content: buf.toString('utf8'), encoding: 'utf-8' }
    : { content: buf.toString('base64'), encoding: 'base64' });
  return resp.data.sha;
}

/** Build a tree from many entries in layers. GitHub answers a single large
 *  Trees POST with "your request timed out ... consider building the tree
 *  incrementally"; each chunk is based on the previous chunk's tree, so the
 *  result is identical to one big post. */
async function ghCreateTreeChunked(baseTreeSha, entries, chunkSize = JOURNAL_TREE_CHUNK) {
  let base = baseTreeSha;
  for (let i = 0; i < entries.length; i += chunkSize) {
    const resp = await ghPost('/git/trees', { base_tree: base, tree: entries.slice(i, i + chunkSize) });
    base = resp.data.sha;
  }
  return base;
}

/** Authored-image paths still referenced by an article on disk (drafts
 *  included). The wizard uploads a screenshot before the body links it, and
 *  an author who then removes or replaces it leaves an image nothing points
 *  at: never shipped, so never pruned from the manifest, dirty forever. */
function journalReferencedAuthoredImages() {
  const refs = new Set();
  const docsRoot = path.join(__dirname, 'docs');
  const walk = (dir) => {
    let items = [];
    try { items = fsSync.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const item of items) {
      const abs = path.join(dir, item.name);
      if (item.isDirectory()) { walk(abs); continue; }
      if (!/\.(md|mdx)$/i.test(item.name)) continue;
      let text = '';
      try { text = fsSync.readFileSync(abs, 'utf8'); } catch { continue; }
      // `\/`-tolerant: an escaped reference is still a live one, and missing
      // it drops the screenshot from the journal as "abandoned".
      for (const m of text.matchAll(/\\?\/img\\?\/helpscout\\?\/authored\\?\/([A-Za-z0-9._-]+)/g)) {
        refs.add(`static/img/helpscout/authored/${m[1]}`);
      }
    }
  };
  walk(docsRoot);
  // Module overview cards can point at an authored image too - a file only
  // referenced there is in use, not abandoned.
  try {
    const overviews = fsSync.readFileSync(path.join(__dirname, 'static', 'module-overviews.json'), 'utf8');
    for (const m of overviews.matchAll(/\/img\/helpscout\/authored\/([A-Za-z0-9._-]+)/g)) {
      refs.add(`static/img/helpscout/authored/${m[1]}`);
    }
  } catch { /* absent on a fresh volume - docs alone then */ }
  return refs;
}

/** When the wizard wrote an image, read back off its own filename: the
 *  upload route stamps Date.now().toString(36) into the name. mtime cannot
 *  answer this - the container disk is rebuilt on every deploy, so restored
 *  and image-baked files all carry a date from the last boot, which made
 *  every abandoned upload look minutes old. */
function authoredImageUploadedTs(name, fallbackMs) {
  const stamp = name.replace(/\.[a-z0-9]+$/i, '').split('-').pop();
  if (!/^[0-9a-z]{7,10}$/.test(stamp)) return fallbackMs;
  const ms = parseInt(stamp, 36);
  // Sanity-bound it: a slug tail that merely looks base36 must not pass as a
  // date. Anything outside "since 2024, not in the future" is not a stamp.
  if (!Number.isFinite(ms) || ms < 1704067200000 || ms > Date.now() + 86400000) return fallbackMs;
  return ms;
}

/** Wizard uploads no article points at any more. Computed from THIS disk on
 *  purpose: the volume holds drafts that never reach git, so the same scan
 *  run against a local checkout would call a draft's screenshots abandoned. */
function collectOrphanImages() {
  const referenced = journalReferencedAuthoredImages();
  let names = [];
  try { names = fsSync.readdirSync(IMAGE_ROOT); } catch { return { scanned: 0, referenced: 0, orphans: [] }; }
  const now = Date.now();
  const orphans = [];
  let scanned = 0;
  for (const name of names) {
    if (!/\.(png|jpe?g|gif|webp)$/i.test(name)) continue;
    scanned += 1;
    const rel = `static/img/helpscout/authored/${name}`;
    if (referenced.has(rel)) continue;
    let st;
    try { st = fsSync.statSync(path.join(IMAGE_ROOT, name)); } catch { continue; }
    if (!st.isFile()) continue;
    const uploadedTs = authoredImageUploadedTs(name, st.mtimeMs);
    orphans.push({
      path: rel,
      bytes: st.size,
      mtime: st.mtimeMs,
      uploadedTs,
      ageDays: +((now - uploadedTs) / 86400000).toFixed(1),
      queuedForDelete: deployQueue.get(rel) === 'delete',
      journaled: journalDirty.has(rel),
    });
  }
  orphans.sort((a, b) => b.bytes - a.bytes);
  return { scanned, referenced: referenced.size, orphans };
}

// rel → {action:'upsert'|'delete', ts, seq, author}. Entries leave the map
// only after the commit that carries them lands (seq-guarded, so a write
// racing an in-flight flush survives to the next one).
const journalDirty = new Map();
let journalSeq = 0;
let journalFlushTimer = null;
let journalRetryDelayMs = 0;
// Single promise-chain mutex over EVERY journal-branch ref mutation
// (flush, post-deploy rebase, boot repair) - they must never interleave.
let journalChain = Promise.resolve();
let journalBootPromise = Promise.resolve();
const journalStatus = {
  enabled: JOURNAL_ENABLED,
  lastCommitTs: 0,
  lastCommitSha: null,
  lastError: null,
  bootRestored: 0,
  conflicts: [],
  // True once the boot reconcile ran to completion. While false (still
  // running, or it failed - e.g. GitHub down), queue pruning is unsafe:
  // files may be "missing" only because they haven't been restored yet.
  bootCompleted: false,
};

/** Paths the journal will record AND materialize on restore. Enforced on
 *  both sides so a tampered manifest can't write outside authored trees. */
function journalPathAllowed(rel) {
  return /^docs\//.test(rel)
    || /^static\/img\/helpscout\/authored\//.test(rel)
    || rel === 'static/module-overviews.json'
    || rel === 'data/redirects.json'
    || rel === 'data/known-privileges.json';
}

function journalRecord(rel, action, author) {
  if (!JOURNAL_ENABLED) return;
  const norm = String(rel).replace(/\\/g, '/');
  if (!journalPathAllowed(norm)) {
    console.warn(`[journal] refusing to record path outside authored trees: ${norm}`);
    return;
  }
  journalDirty.set(norm, { action, ts: Date.now(), seq: ++journalSeq, author: author || null });
  scheduleJournalFlush();
}
function journalRecordUpsert(rel, author) { journalRecord(rel, 'upsert', author); }
function journalRecordDelete(rel, author) { journalRecord(rel, 'delete', author); }

function scheduleJournalFlush(delayMs = JOURNAL_DEBOUNCE_MS) {
  if (journalFlushTimer) clearTimeout(journalFlushTimer);
  journalFlushTimer = setTimeout(() => {
    journalFlushTimer = null;
    journalChain = journalChain
      .then(() => journalFlushOnce())
      .catch((e) => console.error('[journal] flush failed:', e.message));
  }, delayMs);
}

function parseJournalManifest(raw) {
  try {
    const doc = JSON.parse(raw);
    if (doc && typeof doc === 'object' && doc.entries && typeof doc.entries === 'object') return doc;
  } catch { /* fall through */ }
  return null;
}

/** Commit everything currently dirty onto the journal branch. Failures leave
 *  the entries in place and re-arm with backoff - a save is never blocked or
 *  failed by GitHub being down (disk + pending-files remain the floor). */
async function journalFlushOnce() {
  if (!JOURNAL_ENABLED || journalDirty.size === 0) return;
  const captured = [...journalDirty.entries()].map(([rel, e]) => [rel, { ...e }]);
  try {
    // Branch tip (create from the publish branch tip on first use).
    let tipSha = await ghGetRef(JOURNAL_BRANCH);
    if (!tipSha) {
      const mainSha = await ghGetRef(GIT_PUBLISH_BRANCH);
      if (!mainSha) throw new Error(`publish branch ${GIT_PUBLISH_BRANCH} not found`);
      await ghCreateRef(JOURNAL_BRANCH, mainSha);
      tipSha = (await ghGetRef(JOURNAL_BRANCH)) || mainSha;
    }
    const tipTree = await ghGetTreeRecursive(tipSha);

    // Current manifest (fresh one on first commit).
    let manifest = null;
    const manifestSha = tipTree.get(JOURNAL_MANIFEST_PATH);
    if (manifestSha) manifest = parseJournalManifest((await ghGetBlob(manifestSha)).toString('utf8'));
    if (!manifest) manifest = { version: 1, baseMainSha: tipSha, rebasedTs: Date.now(), entries: {} };

    const treeEntries = [];
    const slugs = [];
    for (const [rel, entry] of captured) {
      if (entry.action === 'upsert') {
        const abs = path.join(__dirname, rel);
        if (!fsSync.existsSync(abs)) {
          console.warn(`[journal] dirty upsert vanished from disk, skipping: ${rel}`);
          continue;
        }
        const buf = fsSync.readFileSync(abs);
        const sha = await journalBlobSha(rel, buf, tipTree);
        treeEntries.push({ path: rel, mode: '100644', type: 'blob', sha });
      } else if (tipTree.has(rel)) {
        // Trees API errors on sha:null for a path absent from base_tree.
        treeEntries.push({ path: rel, mode: '100644', type: 'blob', sha: null });
      }
      manifest.entries[rel] = { action: entry.action, ts: entry.ts, seq: entry.seq, author: entry.author };
      slugs.push((entry.action === 'delete' ? '-' : '') + path.basename(rel));
    }

    const manifestBlob = await ghPost('/git/blobs', {
      content: JSON.stringify(manifest, null, 2) + '\n',
      encoding: 'utf-8',
    });
    treeEntries.push({ path: JOURNAL_MANIFEST_PATH, mode: '100644', type: 'blob', sha: manifestBlob.data.sha });

    const tipCommit = await ghGet(`/git/commits/${tipSha}`);
    const treeSha = await ghCreateTreeChunked(tipCommit.data.tree.sha, treeEntries);
    const message = `journal: ${captured.length} file(s) (${slugs.slice(0, 3).join(', ')}${captured.length > 3 ? '...' : ''})`;
    const commitResp = await ghPost('/git/commits', { message, tree: treeSha, parents: [tipSha] });
    try {
      await ghPatch(`/git/refs/heads/${JOURNAL_BRANCH}`, { sha: commitResp.data.sha, force: false });
    } catch (e) {
      // Tip moved under us (manual push - the mutex rules out our own
      // writers). Leave entries dirty; the re-armed flush retries on the
      // new tip.
      throw new Error(`ref update rejected (${e.response?.status || e.message}) - will retry`);
    }

    for (const [rel, entry] of captured) {
      const current = journalDirty.get(rel);
      if (current && current.seq === entry.seq) journalDirty.delete(rel);
    }
    journalStatus.lastCommitTs = Date.now();
    journalStatus.lastCommitSha = commitResp.data.sha;
    journalStatus.lastError = null;
    journalRetryDelayMs = 0;
    console.log(`[journal] committed ${captured.length} file(s) → ${JOURNAL_BRANCH} (${commitResp.data.sha.slice(0, 7)})`);
    if (journalDirty.size > 0) scheduleJournalFlush();
  } catch (e) {
    const msg = e.response?.data?.message || e.message;
    journalStatus.lastError = { ts: Date.now(), message: msg };
    journalRetryDelayMs = Math.min(Math.max(journalRetryDelayMs * 2, 10000), 5 * 60 * 1000);
    console.error(`[journal] flush failed (${msg}) - retrying in ${Math.round(journalRetryDelayMs / 1000)}s`);
    scheduleJournalFlush(journalRetryDelayMs);
  }
}

/** After a green deploy to the publish branch: drop shipped paths from the
 *  manifest and rebuild the journal branch on the new tip, so its tree stays
 *  "new main + still-dirty files" instead of accumulating stale layers.
 *  Failure here is harmless - the stale branch still holds correct content,
 *  just with redundant entries; the next flush or rebase repairs it. */
async function journalRebaseAfterDeploy(newMainSha, shippedRels) {
  if (!JOURNAL_ENABLED) return;
  try {
    const tipSha = await ghGetRef(JOURNAL_BRANCH);
    if (!tipSha) return;
    const tipTree = await ghGetTreeRecursive(tipSha);
    const manifestSha = tipTree.get(JOURNAL_MANIFEST_PATH);
    let manifest = manifestSha
      ? parseJournalManifest((await ghGetBlob(manifestSha)).toString('utf8'))
      : null;
    if (!manifest) manifest = { version: 1, baseMainSha: newMainSha, rebasedTs: Date.now(), entries: {} };

    for (const rel of shippedRels) delete manifest.entries[rel.replace(/\\/g, '/')];
    manifest.baseMainSha = newMainSha;
    manifest.rebasedTs = Date.now();

    const mainCommit = await ghGet(`/git/commits/${newMainSha}`);
    const mainTree = await ghGetTreeRecursive(newMainSha);
    const referencedImages = journalReferencedAuthoredImages();
    const now = Date.now();
    const treeEntries = [];
    let orphaned = 0;
    let reconciled = 0;
    for (const [rel, entry] of Object.entries(manifest.entries)) {
      if (!journalPathAllowed(rel)) { delete manifest.entries[rel]; continue; }
      if (entry.action === 'upsert') {
        const abs = path.join(__dirname, rel);
        if (!fsSync.existsSync(abs)) {
          console.warn(`[journal] rebase: dirty upsert missing from disk, dropping: ${rel}`);
          delete manifest.entries[rel];
          continue;
        }
        // Uploaded image no article points at any more, and old enough that
        // it isn't a save still in flight: nothing will ever ship it, so stop
        // carrying it. The file stays on disk; only the backup entry goes.
        if (/^static\/img\/helpscout\/authored\//.test(rel)
            && !referencedImages.has(rel)
            && now - (entry.ts || 0) > JOURNAL_ORPHAN_TTL_MS) {
          delete manifest.entries[rel];
          orphaned++;
          continue;
        }
        const buf = fsSync.readFileSync(abs);
        const sha = await journalBlobSha(rel, buf, tipTree, mainTree);
        // Already byte-identical on the publish branch (shipped in a batch
        // this manifest didn't list): durable, no longer dirty.
        if (mainTree.get(rel) === sha) { delete manifest.entries[rel]; reconciled++; continue; }
        treeEntries.push({ path: rel, mode: '100644', type: 'blob', sha });
      } else if (mainTree.has(rel)) {
        treeEntries.push({ path: rel, mode: '100644', type: 'blob', sha: null });
      }
    }
    const manifestBlob = await ghPost('/git/blobs', {
      content: JSON.stringify(manifest, null, 2) + '\n',
      encoding: 'utf-8',
    });
    treeEntries.push({ path: JOURNAL_MANIFEST_PATH, mode: '100644', type: 'blob', sha: manifestBlob.data.sha });

    const treeSha = await ghCreateTreeChunked(mainCommit.data.tree.sha, treeEntries);
    const commitResp = await ghPost('/git/commits', {
      message: `journal: rebase onto ${newMainSha.slice(0, 7)}`,
      tree: treeSha,
      parents: [newMainSha],
    });
    // force: the branch is machine-owned; the rebase intentionally rewrites it.
    await ghPatch(`/git/refs/heads/${JOURNAL_BRANCH}`, { sha: commitResp.data.sha, force: true });
    // A rebase that succeeds clears the failure banner - otherwise a
    // transient GitHub error kept "backup is failing" up until the next save.
    journalStatus.lastError = null;
    console.log(`[journal] rebased ${JOURNAL_BRANCH} onto ${newMainSha.slice(0, 7)} (${Object.keys(manifest.entries).length} dirty file(s) kept${orphaned ? `, ${orphaned} unreferenced image(s) dropped` : ''}${reconciled ? `, ${reconciled} already on ${GIT_PUBLISH_BRANCH}` : ''})`);
  } catch (e) {
    const msg = e.response?.data?.message || e.message;
    journalStatus.lastError = { ts: Date.now(), message: `rebase: ${msg}` };
    console.error('[journal] post-deploy rebase failed:', msg);
  }
}

/** Boot reconcile: materialize every manifest entry from the journal branch
 *  onto the fresh-from-image disk. Runs AFTER the (sync, volume-local)
 *  pending-files restore - the journal is a superset with >= freshness, so
 *  layering it second converges and degrades safely when GitHub is down. */
async function journalBootReconcile() {
  if (!JOURNAL_ENABLED) return;
  const tipSha = await ghGetRef(JOURNAL_BRANCH);
  if (!tipSha) { journalStatus.bootCompleted = true; return; } // first boot: branch appears lazily on first flush
  const wipTree = await ghGetTreeRecursive(tipSha);
  const manifestSha = wipTree.get(JOURNAL_MANIFEST_PATH);
  if (!manifestSha) { journalStatus.bootCompleted = true; return; }
  const manifest = parseJournalManifest((await ghGetBlob(manifestSha)).toString('utf8'));
  if (!manifest) { journalStatus.bootCompleted = true; return; }

  const mainSha = await ghGetRef(GIT_PUBLISH_BRANCH);
  // Always fetch the publish-branch tree: the reconcile compares per-path
  // blobs against it, and the queue self-heal below needs it even when the
  // journal base is current.
  const mainTree = await ghGetTreeRecursive(mainSha);
  const prunable = [];
  const conflicts = [];
  let restored = 0;

  for (const [rel, entry] of Object.entries(manifest.entries)) {
    if (!journalPathAllowed(rel)) {
      console.warn(`[journal] boot: ignoring manifest entry outside authored trees: ${rel}`);
      continue;
    }
    try {
      const abs = path.join(__dirname, rel);
      if (entry.action === 'delete') {
        // Only unlink inside trees whose files the wizard alone owns.
        if ((/^docs\//.test(rel) || /^static\/img\/helpscout\/authored\//.test(rel)) && fsSync.existsSync(abs)) {
          fsSync.unlinkSync(abs);
          restored += 1;
        }
        if (mainTree && !mainTree.has(rel)) prunable.push(rel);
        continue;
      }
      const wipSha = wipTree.get(rel);
      if (!wipSha) {
        console.warn(`[journal] boot: manifest/tree drift for ${rel} - no blob on ${JOURNAL_BRANCH}`);
        continue;
      }
      {
        const mainBlobSha = mainTree.get(rel);
        if (mainBlobSha === wipSha) { prunable.push(rel); continue; } // already durable on main
        // A dirty file DIFFERING from main is the normal state of an
        // unshipped edit - only a publish branch that MOVED since the edit
        // was journaled can mean someone else changed it underneath.
        if (mainBlobSha && manifest.baseMainSha !== mainSha) conflicts.push(rel); // wip wins on disk, but surface it
      }
      if (fsSync.existsSync(abs) && gitBlobShaOf(fsSync.readFileSync(abs)) === wipSha) continue;
      const bytes = await ghGetBlob(wipSha);
      fsSync.mkdirSync(path.dirname(abs), { recursive: true });
      fsSync.writeFileSync(abs, bytes);
      restored += 1;
    } catch (e) {
      console.warn(`[journal] boot: failed to reconcile ${rel}:`, e.message);
    }
  }

  journalStatus.bootRestored = restored;
  journalStatus.conflicts = conflicts;
  console.log(`[journal] boot reconcile: restored=${restored}, prunable=${prunable.length}, conflicts=${conflicts.length}`);
  if (prunable.length > 0 || (mainSha && manifest.baseMainSha !== mainSha)) {
    journalChain = journalChain
      .then(() => journalRebaseAfterDeploy(mainSha, prunable))
      .catch((e) => console.error('[journal] boot rebase failed:', e.message));
  }

  // Queue self-heal: publish intent lives in data/deploy-state.json on the
  // volume - if that file is lost or corrupted, queued changes are forgotten
  // even though their content is safe here. Re-derive the queue from the
  // manifest: a published (draft:false) article, a gate file, or the
  // redirects doc whose journal blob differs from main should be queued;
  // a manifest delete whose path still exists on main should ship too.
  // Images and module-skeleton files are excluded - they ship bundled with
  // (or alongside) their articles, never on their own.
  const prunedSet = new Set(prunable);
  let requeued = 0;
  for (const [rel, entry] of Object.entries(manifest.entries)) {
    if (!journalPathAllowed(rel) || prunedSet.has(rel)) continue;
    try {
      if (entry.action === 'delete') {
        if (mainTree.has(rel) && !deployQueue.has(rel)) { enqueueDelete(rel); requeued += 1; }
        continue;
      }
      const isArticle = /^docs\/.+\.(md|mdx)$/i.test(rel);
      const isGateOrRedirects = /_category_\.json$/.test(rel) || rel === 'data/redirects.json';
      if (!isArticle && !isGateOrRedirects) continue;
      const abs = path.join(__dirname, rel);
      if (!fsSync.existsSync(abs)) continue;
      if (isArticle && /^draft:\s*true\b/m.test(fsSync.readFileSync(abs, 'utf8'))) continue; // drafts never ship
      const wipSha = wipTree.get(rel);
      if (wipSha && mainTree.get(rel) === wipSha) continue; // already durable on main
      if (!deployQueue.has(rel)) { enqueueUpsert(rel); requeued += 1; }
    } catch (e) {
      console.warn(`[journal] boot: queue self-heal skipped ${rel}:`, e.message);
    }
  }
  if (requeued > 0) {
    console.log(`[journal] boot: re-derived ${requeued} deploy-queue entr${requeued === 1 ? 'y' : 'ies'} from the manifest`);
    persistDeployState();
    scheduleDeploy();
  }
  journalStatus.bootCompleted = true;
}

// Any release dispatch still queued/running in the DB died with the previous
// process (single replica): stamp it lost before anything can poll it.
releaseEvents.markStaleDispatchesLost();

// Runs at module load, right after the pending-files restore above (file
// order), and before app.listen - the /api/admin/authoring gate awaits it.
journalBootPromise = journalBootReconcile().catch((e) => {
  journalStatus.lastError = { ts: Date.now(), message: `boot: ${e.message}` };
  console.error('[journal] boot reconcile failed:', e.message);
});

// ---------------------------------------------------------------------------
// Audit build-physics plumbing
// ---------------------------------------------------------------------------
// @mdx-js/mdx (a Docusaurus dep) is ESM-only, so CJS code loads it once via
// dynamic import and injects a sync compiler into gradeMarkdown. Until the
// import resolves (first moments of boot) the MDX check silently no-ops -
// the deploy pre-flight re-runs it, so nothing build-breaking slips through.
let compileMdx = null;
import('@mdx-js/mdx')
  .then((m) => { compileMdx = (src) => m.compileSync(src, { format: 'mdx' }); })
  .catch((e) => console.warn('[audit] @mdx-js/mdx unavailable - MDX pre-checks disabled:', e.message));

const KNOWN_PRIVILEGES_PATH = path.join(__dirname, 'data', 'known-privileges.json');

/** Known privilege keys as a Set, or an empty Set when unavailable. The
 *  Railway volume at /app/data shadows the repo's known-privileges.json, so
 *  ensureKnownPrivilegesSeeded() copies it down from the publish branch. */
function knownPrivilegesSet() {
  try {
    const doc = JSON.parse(fsSync.readFileSync(KNOWN_PRIVILEGES_PATH, 'utf8'));
    return new Set(doc.privileges || []);
  } catch {
    return new Set();
  }
}

async function ensureKnownPrivilegesSeeded() {
  if (fsSync.existsSync(KNOWN_PRIVILEGES_PATH)) {
    dropCaseDuplicatePrivileges();
    return;
  }
  if (!GIT_PUSH_ENABLED || !GIT_PUSH_TOKEN || !GITHUB_REPO) return;
  try {
    const content = await ghFetchFile('data/known-privileges.json');
    if (content === null) return;
    fsSync.mkdirSync(path.dirname(KNOWN_PRIVILEGES_PATH), { recursive: true });
    fsSync.writeFileSync(KNOWN_PRIVILEGES_PATH, content, 'utf8');
    console.log('[audit] seeded data/known-privileges.json from publish branch');
  } catch (e) {
    console.warn('[audit] could not seed known-privileges.json:', e.message);
  }
}
ensureKnownPrivilegesSeeded();

/** The volume copy is seeded once and never re-synced, so a key the repo
 *  has since deduped survives there: "authoringtools" outlived its July
 *  removal, passed the pre-flight privilege check, and got stamped onto five
 *  new modules. Drop any all-lowercase key that has a mixed-case sibling. */
function dropCaseDuplicatePrivileges() {
  try {
    const doc = JSON.parse(fsSync.readFileSync(KNOWN_PRIVILEGES_PATH, 'utf8'));
    const list = doc.privileges || [];
    const mixedLower = new Set(list.filter((k) => k !== k.toLowerCase()).map((k) => k.toLowerCase()));
    const kept = list.filter((k) => k !== k.toLowerCase() || !mixedLower.has(k));
    if (kept.length === list.length) return;
    console.log(`[audit] dropped case-duplicate privilege key(s): ${list.filter((k) => !kept.includes(k)).join(', ')}`);
    doc.privileges = kept;
    fsSync.writeFileSync(KNOWN_PRIVILEGES_PATH, JSON.stringify(doc, null, 2) + '\n', 'utf8');
  } catch (e) {
    console.warn('[audit] could not dedupe known-privileges.json:', e.message);
  }
}

/** Options bundle wiring the build-physics checks into gradeMarkdown. An
 *  empty privilege set disables that check rather than flagging everything. */
function auditOpts() {
  return { compileMdx, knownPrivileges: knownPrivilegesSet() };
}

// ---------------------------------------------------------------------------
// Deploy pre-flight validation
// ---------------------------------------------------------------------------
// The Railway build hard-fails on integrity violations (redirects targeting
// missing routes, uncompilable MDX, duplicate ids, unknown privilege keys) -
// and a broken production build also strands every subsequent server fix, so
// nothing may reach GitHub unvalidated. fireDeploy validates the exact
// content it is about to commit against the local docs tree, which every
// authoring endpoint keeps in sync with post-commit state.

// The docs-path -> live-route walk these two used to inline now lives in
// lib/doc-routes.js, shared with scripts/internal-indexer.js so the URL the
// chatbot cites is derived exactly like the route the site serves. Thin
// wrappers keep the deploy pre-flight call sites below unchanged.

/** Walk docs/ deriving every article's route the way Docusaurus does.
 *  Returns [{rel, route, dirRel, id, isDraft}], rel repo-relative. */
function buildLocalDocEntries() {
  return docRoutes.buildLocalDocEntries(__dirname);
}

/** Routes of published articles that exist on the publish branch but not on
 *  this server's disk, and that this deploy isn't deleting - they stay live
 *  after the commit, so a redirect targeting one is not dangling. Fetches
 *  only the few files missing locally. A GitHub error throws, which aborts
 *  the deploy with the queue intact (same policy as repoHasFile). */
async function publishBranchOnlyRoutes(localEntries, deletes) {
  const routes = new Set();
  const mainSha = await ghGetRef(GIT_PUBLISH_BRANCH);
  if (!mainSha) return routes;
  const mainTree = await ghGetTreeRecursive(mainSha);
  const local = new Set(localEntries.map((e) => e.rel));
  const deleting = new Set(deletes.map((d) => d.replace(/\\/g, '/')));
  for (const rel of mainTree.keys()) {
    if (!/^docs\/.+\.(md|mdx)$/i.test(rel) || local.has(rel) || deleting.has(rel)) continue;
    const content = await ghFetchFile(rel);
    if (content === null) continue;
    const resolved = docRoutes.resolveDocRoute(path.join(__dirname, rel), DOCS_ROOT, content);
    if (!resolved.isDraft) routes.add(resolved.route);
  }
  return routes;
}

/** Non-doc routes a redirect may legitimately target: custom pages under
 *  src/pages, category landings declared via _category_.json `link`, and
 *  the site root. Generated listings (tags, search) are deliberately
 *  absent - no redirect should target those. */
function buildNonDocRouteSet() {
  return docRoutes.buildNonDocRouteSet(__dirname);
}

/** Run a deploy: build a single commit out of every queued file via the
 *  GitHub Git Data API. Triggers Railway auto-deploy via the ref update.
 *  Best-effort - on failure the queue is preserved for the next attempt. */
async function fireDeploy() {
  if (deployInFlight) return { ok: false, reason: 'in-flight' };
  if (deployQueue.size === 0) return { ok: false, reason: 'empty-queue' };

  if (!GIT_PUSH_ENABLED) {
    // Local dev or feature off - clear queue without any git work.
    console.log('[deploy] AUTHORING_GIT_PUSH not set - clearing queue as no-op');
    deployQueue.clear();
    deletedRouteHints.clear();
    lastDeployTs = Date.now();
    persistDeployState();
    if (debounceTimer) { clearTimeout(debounceTimer); debounceTimer = null; }
    return { ok: true, mode: 'noop' };
  }
  if (!GIT_PUSH_TOKEN || !GITHUB_REPO) {
    return {
      ok: false,
      reason: 'missing-config',
      message: 'GIT_PUSH_TOKEN + GITHUB_REPO required',
    };
  }

  deployInFlight = true;
  // Snapshot the queue into [{rel, action}] so concurrent enqueues don't
  // perturb the in-flight set.
  const queueSnapshot = [...deployQueue].map(([rel, action]) => ({ rel, action }));
  inFlightSnapshotRels = new Set(queueSnapshot.map((q) => q.rel));
  try {
    // Read upsert contents into memory + drop any that have since vanished
    // (the file was deleted between enqueue and now - safe to skip; an
    // explicit delete would be in the queue with action='delete').
    const files = [];
    for (const item of queueSnapshot) {
      if (item.action !== 'upsert') continue;
      const abs = path.join(__dirname, item.rel);
      if (!fsSync.existsSync(abs)) {
        console.warn(`[deploy] skipping missing upsert file: ${item.rel}`);
        continue;
      }
      files.push({ rel: item.rel, content: fsSync.readFileSync(abs, 'utf8') });
    }
    const deletes = queueSnapshot.filter((q) => q.action === 'delete').map((q) => q.rel);

    if (files.length === 0 && deletes.length === 0) {
      deployQueue.clear();
      deletedRouteHints.clear();
      deployInFlight = false;
      persistDeployState();
      return { ok: false, reason: 'no-files' };
    }

    // Pass 0 - module registry. A stale server-disk copy of
    // module-overviews.json must not revert the publish branch (eaca9598
    // dropped `actionplanning` this way). Ship the branch's copy plus only
    // the modules this server added; see lib/module-overviews-merge.js.
    let overviewsRepair = null;
    let overviewsShipsAdds = [];
    {
      const ov = files.find((f) => f.rel.replace(/\\/g, '/') === 'static/module-overviews.json');
      if (ov) {
        let merged;
        try {
          merged = mergeModuleOverviews(ov.content, await ghFetchFile('static/module-overviews.json'), { onlyAdd: pendingModuleAdds });
        } catch (e) {
          if (e.response) throw e; // GitHub error → outer catch, queue intact
          deployInFlight = false;
          lastValidationError = { ts: Date.now(), errors: [{ check: 'module-overviews', message: e.message }] };
          persistDeployState();
          return {
            ok: false,
            reason: 'validation-failed',
            message: `The module list (static/module-overviews.json) is damaged and needs an admin to repair it: ${e.message}. Nothing was published, and nothing was lost.`,
            errors: lastValidationError.errors,
          };
        }
        overviewsShipsAdds = merged.added;
        if (merged.restored.length || merged.kept.length || merged.ignored.length) {
          overviewsRepair = { restored: merged.restored, kept: merged.kept, ignored: merged.ignored };
          console.warn(
            `[deploy] module-overviews.json on disk is stale vs ${GIT_PUBLISH_BRANCH} - ` +
            `restored: [${merged.restored.join(', ')}], kept branch entry for: [${merged.kept.join(', ')}], ` +
            `not resurrected: [${merged.ignored.join(', ')}]`,
          );
          // Heal the disk copy too, so the next add-module starts from it.
          fsSync.writeFileSync(OVERVIEWS_JSON_PATH, merged.content, 'utf8');
          journalRecordUpsert('static/module-overviews.json');
        }
        ov.content = merged.content;
      }
    }

    // Scan upsert article bodies for image references and pull any locally-
    // existing files into the commit. Without this, articles publish but
    // their screenshots stay on the container's ephemeral disk and never
    // reach git → Docusaurus's build-time "image not found" check fails on
    // the next Railway redeploy.
    //
    // An image that is neither on disk NOR already in the repo would ship as
    // a dangling reference and break every subsequent production build, so
    // articles with such references are held back in the queue instead of
    // committed. Re-uploading the screenshot (or removing the reference)
    // unblocks them on the next deploy.
    // Scanned via imagesReferencedBy (whitespace- and `\/`-tolerant) - a miss
    // here means the image is neither bundled nor held back, and CI breaks.
    const repoHasCache = new Map();
    async function repoHasFile(rel) {
      if (repoHasCache.has(rel)) return repoHasCache.get(rel);
      let has = false;
      try {
        await ghGet(`/contents/${rel.split('/').map(encodeURIComponent).join('/')}?ref=${GIT_PUBLISH_BRANCH}`);
        has = true;
      } catch (e) {
        // 404 = definitively absent. Anything else (auth, rate-limit,
        // network) is inconclusive - rethrow so the deploy aborts with the
        // queue intact rather than guessing.
        if (e.response?.status !== 404) throw e;
      }
      repoHasCache.set(rel, has);
      return has;
    }

    // Pre-flight, pass 1 - per-file problems. Articles with problems are
    // HELD BACK (stay queued, author fixes and redeploys); problems in the
    // shared redirects.json ABORT the whole deploy - there is no way to
    // ship "part of" that file safely.
    const perFile = new Map(); // rel → {missingImages, errors, bundle}
    const batchRels = new Set(files.map((f) => f.rel.replace(/\\/g, '/')));
    for (const f of files) {
      const status = { missingImages: [], errors: [], bundle: [] };
      perFile.set(f.rel, status);
      const relNorm = f.rel.replace(/\\/g, '/');
      if (/^docs\/.+\.(md|mdx)$/i.test(relNorm)) {
        for (const imgUrl of imagesReferencedBy(f.content)) {
          // /img/helpscout/authored/X → static/img/helpscout/authored/X
          const rel = 'static' + imgUrl;
          if (fsSync.existsSync(path.join(__dirname, rel))) {
            status.bundle.push(rel);
          } else if (!(await repoHasFile(rel))) {
            status.missingImages.push(rel);
          }
          // else: not on disk but already in the repo - nothing to upload.
        }
        // A module article needs its sub-folder's gate on the branch, or
        // audit-gates fails the build (33618965 shipped one into a folder
        // whose _category_.json a redeploy had wiped). Bundle it from disk -
        // re-scaffolding if lost - so it ships only if the article does.
        const leaf = /^docs\/modules\/([^/]+)\/([^/]+)\/[^/]+\.(md|mdx)$/i.exec(relNorm);
        const catRel = leaf && `docs/modules/${leaf[1]}/${leaf[2]}/_category_.json`;
        if (catRel && !batchRels.has(catRel) && !(await repoHasFile(catRel))) {
          ensureSubfolderCategory(leaf[1], leaf[2]);
          if (fsSync.existsSync(path.join(__dirname, catRel))) {
            status.bundle.push(catRel);
          } else {
            status.errors.push(`Folder docs/modules/${leaf[1]}/${leaf[2]}/ has no _category_.json (fails the gate audit) - move the article to a standard folder`);
          }
        }
        // Build-physics: anything gradeMarkdown marks buildBreaking (bad
        // YAML, uncompilable MDX, unknown privilege key) hard-fails the
        // Railway build, so it must not ship.
        //
        // Alt text rides along as the one non-build-breaking hold. The
        // endpoints above reject it at the point of editing, but this is the
        // single chokepoint EVERY path funnels through, and articles queued
        // before that gate existed are still sitting in the queue. Holding
        // here is also what makes it recoverable: the article stays queued
        // and the drafts UI names the images, same as a missing screenshot.
        const audit = gradeMarkdown(f.content, auditOpts());
        for (const finding of audit.findings || []) {
          if (finding.buildBreaking || finding.key === 'badAltText') {
            status.errors.push(finding.detail ? `${finding.label}: ${finding.detail}` : finding.label);
          }
        }
      } else if (/_category_\.json$/.test(relNorm)) {
        try {
          const cp = (JSON.parse(f.content) || {}).customProps || {};
          const known = knownPrivilegesSet();
          const keys = [
            ...(typeof cp.privilege === 'string' ? [cp.privilege] : []),
            ...(Array.isArray(cp.anyPrivilege) ? cp.anyPrivilege : []),
            ...(Array.isArray(cp.allPrivileges) ? cp.allPrivileges : []),
          ];
          const unknown = known.size > 0 ? keys.filter((k) => !known.has(String(k))) : [];
          if (unknown.length > 0) {
            status.errors.push(`Unknown privilege key(s) (fails prebuild): ${unknown.join(', ')}`);
          }
        } catch {
          status.errors.push('Invalid JSON');
        }
      }
    }

    // Pass 2 - batch-level route/doc-id collisions. Two published docs on
    // one route make routing nondeterministic; two files in one directory
    // with one doc id fail the build. Hold every queued party - the author
    // picks the winner. Collisions with no queued party can't be shipped
    // from here (the last green build proves the repo copy is clean), so
    // they only warn.
    const docEntries = buildLocalDocEntries();
    {
      const reportCollision = (a, b, what) => {
        let queuedAny = false;
        for (const e of [a, b]) {
          const status = perFile.get(e.rel);
          if (status) {
            status.errors.push(`Collides with ${e === a ? b.rel : a.rel} (${what})`);
            queuedAny = true;
          }
        }
        if (!queuedAny) console.warn(`[deploy] pre-existing collision outside this batch: ${a.rel} vs ${b.rel} (${what})`);
      };
      const byRoute = new Map();
      const byDirId = new Map();
      for (const e of docEntries) {
        if (!e.isDraft) {
          const prior = byRoute.get(e.route);
          if (prior) reportCollision(prior, e, `route ${e.route}`);
          else byRoute.set(e.route, e);
        }
        const idKey = `${e.dirRel} ${e.id}`;
        const priorId = byDirId.get(idKey);
        if (priorId) reportCollision(priorId, e, `doc id "${e.id}"`);
        else byDirId.set(idKey, e);
      }
    }

    const heldRels = new Set(
      [...perFile].filter(([, s]) => s.missingImages.length > 0 || s.errors.length > 0).map(([rel]) => rel)
    );

    // Pass 3 - redirect integrity. The build hard-fails when a client
    // redirect targets a route that won't exist after this commit (the
    // config only shields draft targets). Validate the redirects file that
    // will be in effect - the queued copy, else the publish branch's -
    // against the post-commit route set.
    {
      const queuedRedirects = files.find((f) => f.rel.replace(/\\/g, '/') === 'data/redirects.json' && !heldRels.has(f.rel));
      // A non-404 fetch error throws → the outer catch aborts with the
      // queue intact, same policy as repoHasFile.
      const branchRedirectsRaw = await ghFetchFile('data/redirects.json');
      let redirectsRaw = queuedRedirects ? queuedRedirects.content : branchRedirectsRaw;
      const abortBadRedirectsJson = () => {
        deployInFlight = false;
        lastValidationError = { ts: Date.now(), errors: [{ check: 'redirects-json', message: 'data/redirects.json is not valid JSON' }] };
        persistDeployState();
        return {
          ok: false,
          reason: 'validation-failed',
          message: 'The list of old-link redirects (data/redirects.json) is damaged and needs an admin to repair it. Nothing was published, and nothing was lost.',
          errors: lastValidationError.errors,
        };
      };
      let redirectDoc = null;
      if (redirectsRaw) {
        try {
          redirectDoc = JSON.parse(redirectsRaw);
        } catch {
          return abortBadRedirectsJson();
        }
      }
      if (redirectDoc) {
        const validRoutes = new Set();
        const draftRoutes = new Set();
        for (const e of docEntries) (e.isDraft ? draftRoutes : validRoutes).add(e.route);
        // Held-back NEW articles won't exist on prod - drop their routes.
        // A held-back EDIT keeps its repo copy live, so its route stays.
        for (const e of docEntries) {
          if (heldRels.has(e.rel) && !(await repoHasFile(e.rel))) {
            validRoutes.delete(e.route);
            draftRoutes.delete(e.route);
          }
        }
        // Queued doc deletes vacate their routes.
        for (const rel of deletes) {
          const relNorm = rel.replace(/\\/g, '/');
          if (!/^docs\/.+\.(md|mdx)$/i.test(relNorm)) continue;
          const fallback = normRoute('/' + relNorm.replace(/^docs\//, '').replace(/\.(md|mdx)$/i, ''));
          const vacated = deletedRouteHints.get(relNorm) || fallback;
          validRoutes.delete(vacated);
          draftRoutes.delete(vacated);
        }
        const nonDocRoutes = buildNonDocRouteSet();
        // Articles live on the publish branch but absent from this disk
        // (see the note above the badTargets re-check). Fetched at most once.
        let liveRoutesMemo = null;
        const liveRoutes = async () => (liveRoutesMemo ||= await publishBranchOnlyRoutes(docEntries, deletes));

        // The queued redirects.json is this server's working copy, edited
        // for as long as the batch has been open. Moves pushed straight to
        // the repo in that time are missing from it, so shipping it would
        // revert them and leave entries aimed at the vacated routes - every
        // deploy then aborts below and no author can fix it from the tool.
        // Reconcile with the branch's copy first; see lib/redirects-merge.js.
        if (queuedRedirects && branchRedirectsRaw !== null && branchRedirectsRaw !== redirectsRaw) {
          const live = await liveRoutes();
          const norm = (t) => normRoute(String(t).split(/[?#]/)[0]);
          let merged;
          try {
            merged = mergeRedirects(redirectsRaw, branchRedirectsRaw, {
              targetExists: (to) => {
                if (!to.startsWith('/')) return true; // external URL - plugin skips
                const n = norm(to);
                return validRoutes.has(n) || draftRoutes.has(n) || nonDocRoutes.has(n) || live.has(n);
              },
              isLiveArticle: (from) => validRoutes.has(norm(from)) || live.has(norm(from)),
            });
          } catch {
            return abortBadRedirectsJson();
          }
          if (merged.changed) {
            console.warn(
              `[deploy] redirects.json on disk is stale vs ${GIT_PUBLISH_BRANCH} - ` +
              `took branch target for ${merged.tookBranch.length}, added ${merged.added.length} from branch, ` +
              `followed ${merged.followed.length}, soft-landed [${merged.softLanded.join(', ')}], ` +
              `dropped [${merged.dropped.join(', ')}]`,
            );
            redirectsRaw = merged.content;
            redirectDoc = JSON.parse(merged.content);
            queuedRedirects.content = merged.content;
            // Heal the working copy too, so later moves in this batch (and a
            // retry after an unrelated abort) start from the reconciled state.
            fsSync.writeFileSync(REDIRECTS_PATH, merged.content, 'utf8');
            journalRecordUpsert('data/redirects.json');
          }
        }

        const badTargets = [];
        for (const r of (redirectDoc.redirects || [])) {
          if (!r || typeof r.to !== 'string' || typeof r.from !== 'string') continue;
          if (!r.to.startsWith('/')) continue; // external URL - plugin skips
          const to = normRoute(r.to.split(/[?#]/)[0]);
          // Draft targets are fine: docusaurus.config drops those entries
          // before they reach the plugin's target-exists check.
          if (validRoutes.has(to) || draftRoutes.has(to) || nonDocRoutes.has(to)) continue;
          badTargets.push({ from: r.from, to: r.to });
        }
        // The route set above is built from this server's disk. A published
        // article can be missing from disk without leaving the site - a
        // draft that shadowed it was deleted, so nothing queued a delete -
        // and main keeps serving it after this commit. Only when something
        // looks dangling, count those still-live routes before aborting.
        if (badTargets.length > 0) {
          const live = await liveRoutes();
          for (let i = badTargets.length - 1; i >= 0; i--) {
            if (live.has(normRoute(badTargets[i].to.split(/[?#]/)[0]))) badTargets.splice(i, 1);
          }
        }
        if (badTargets.length > 0) {
          deployInFlight = false;
          lastValidationError = {
            ts: Date.now(),
            errors: badTargets.map((b) => ({
              check: 'redirect-target',
              from: b.from,
              to: b.to,
              message: `The old link ${b.from} forwards readers to ${b.to}, but no published article will be at that address after this update`,
            })),
          };
          persistDeployState();
          console.error(`[deploy] ABORT - ${badTargets.length} redirect(s) would dangle:`, badTargets.map((b) => `${b.from} → ${b.to}`).join('; '));
          return {
            ok: false,
            reason: 'validation-failed',
            message: `${badTargets.length} old link(s) would stop working after this update, so it was not published. This needs an admin - see the details on the Drafts page. Nothing was published, and nothing was lost.`,
            errors: lastValidationError.errors,
            held: [...heldRels].map((rel) => ({ path: rel, missingImages: perFile.get(rel).missingImages, errors: perFile.get(rel).errors })),
          };
        }
      }
    }

    // Finalize: split files into shippable vs held-back, bundling only the
    // images that shippable articles reference.
    const images = [];
    const imageRelsAdded = new Set();
    const heldBack = [];
    const shippable = [];
    for (const f of files) {
      const s = perFile.get(f.rel);
      if (heldRels.has(f.rel)) {
        const why = [
          s.missingImages.length ? `missing image(s): ${s.missingImages.join(', ')}` : '',
          ...s.errors,
        ].filter(Boolean).join('; ');
        console.error(`[deploy] holding back ${f.rel} - ${why}`);
        heldBack.push({ rel: f.rel, missing: s.missingImages, errors: s.errors });
        continue;
      }
      shippable.push(f);
      for (const rel of s.bundle) {
        if (imageRelsAdded.has(rel)) continue;
        imageRelsAdded.add(rel);
        images.push({ rel, data: fsSync.readFileSync(path.join(__dirname, rel)) });
      }
    }

    // Record what's being held so the drafts UI can explain it. Written on
    // BOTH the all-held and partial-hold paths - a partial hold used to be
    // completely invisible, because the batch technically succeeded.
    lastHeldBack = heldBack.map((h) => ({
      path: h.rel,
      missingImages: h.missing,
      errors: h.errors,
      ts: Date.now(),
    }));

    if (shippable.length === 0 && deletes.length === 0) {
      // Everything upsertable is held back - nothing safe to commit.
      deployInFlight = false;
      persistDeployState();
      return {
        ok: false,
        reason: 'held-back',
        message: 'Every queued article has a problem that must be fixed before it can go live (see held list). Fix them, then deploy again.',
        held: heldBack.map((h) => ({ path: h.rel, missingImages: h.missing, errors: h.errors })),
      };
    }

    // 1. Look up current branch tip + tree
    const refResp = await ghGet(`/git/refs/heads/${GIT_PUBLISH_BRANCH}`);
    const baseCommitSha = refResp.data.object.sha;
    const baseCommitResp = await ghGet(`/git/commits/${baseCommitSha}`);
    const baseTreeSha = baseCommitResp.data.tree.sha;

    // 2. Upload each upsert file as a blob.
    //    - .md / .mdx → utf-8
    //    - images     → base64 (binary content)
    const treeEntries = [];
    for (const f of shippable) {
      const blobResp = await ghPost(`/git/blobs`, {
        content: f.content,
        encoding: 'utf-8',
      });
      treeEntries.push({
        path: f.rel,
        mode: '100644',
        type: 'blob',
        sha: blobResp.data.sha,
      });
    }
    for (const img of images) {
      const blobResp = await ghPost(`/git/blobs`, {
        content: img.data.toString('base64'),
        encoding: 'base64',
      });
      treeEntries.push({
        path: img.rel,
        mode: '100644',
        type: 'blob',
        sha: blobResp.data.sha,
      });
    }
    // Deletes: per GitHub Trees API, `sha: null` removes the path from the
    // base_tree. No blob upload needed.
    for (const rel of deletes) {
      treeEntries.push({
        path: rel,
        mode: '100644',
        type: 'blob',
        sha: null,
      });
    }

    // 3. New tree based on the current main tree + our overrides.
    const treeResp = await ghPost(`/git/trees`, {
      base_tree: baseTreeSha,
      tree: treeEntries,
    });

    // 4. Create the commit. "N articles" counts only .md/.mdx files - the
    // old shippable.length counted _category_.json files and byte-identical
    // re-saves too, so messages claimed far more articles than the commit
    // actually changed (readers summed them into "lots of new articles").
    const isArticleRel = (rel) => /^docs\/.+\.(md|mdx)$/i.test(String(rel).replace(/\\/g, '/'));
    const articleUpserts = shippable.filter((f) => isArticleRel(f.rel));
    // Gate files bundled by the pre-flight ride in `images`; count them as files.
    const bundledGates = images.filter((i) => /_category_\.json$/.test(i.rel)).length;
    const imageCount = images.length - bundledGates;
    const otherUpserts = shippable.length - articleUpserts.length + bundledGates;
    const changedSlugs = [...articleUpserts.map((f) => path.basename(f.rel).replace(/\.(md|mdx)$/, '')),
                         ...deletes.filter(isArticleRel).map((d) => '-' + path.basename(d).replace(/\.(md|mdx)$/, ''))].slice(0, 3);
    const parts = [];
    if (articleUpserts.length) parts.push(`${articleUpserts.length} article${articleUpserts.length === 1 ? '' : 's'}`);
    if (otherUpserts) parts.push(`${otherUpserts} file${otherUpserts === 1 ? '' : 's'}`);
    if (deletes.length) parts.push(`${deletes.length} delete${deletes.length === 1 ? '' : 's'}`);
    if (imageCount) parts.push(`${imageCount} image${imageCount === 1 ? '' : 's'}`);
    const totalChanges = articleUpserts.length + deletes.length;
    // Category-only or image-only batches have no article slugs to name.
    if (!changedSlugs.length && shippable.length) {
      changedSlugs.push(path.basename(shippable[0].rel));
    }
    const message = `publish: ${parts.join(' + ') || 'no content changes'} (${changedSlugs.join(', ')}${totalChanges > 3 ? '...' : ''})`;
    const commitResp = await ghPost(`/git/commits`, {
      message,
      tree: treeResp.data.sha,
      parents: [baseCommitSha],
    });

    // 5. Fast-forward the branch. (Use force=false explicitly so a
    //    concurrent push since refResp would fail loudly instead of
    //    overwriting.)
    await ghPatch(`/git/refs/heads/${GIT_PUBLISH_BRANCH}`, {
      sha: commitResp.data.sha,
      force: false,
    });

    console.log(`[deploy] pushed ${shippable.length} upsert(s) + ${deletes.length} delete(s) + ${imageCount} image(s) → ${GITHUB_REPO}@${GIT_PUBLISH_BRANCH} (${commitResp.data.sha.slice(0, 7)})${heldBack.length ? `; held back ${heldBack.length} article(s) with build-breaking problems` : ''}`);
    // Remove ONLY what this deploy snapshotted - and only if the queued
    // action hasn't changed since. A publish/delete that arrived during the
    // multi-second GitHub round-trips stays queued for the next batch;
    // a blanket clear() here silently destroyed that publish intent.
    for (const { rel, action } of queueSnapshot) {
      if (deployQueue.get(rel) === action) deployQueue.delete(rel);
      if (action === 'delete' && !deployQueue.has(rel)) {
        deletedRouteHints.delete(rel.replace(/\\/g, '/'));
      }
    }
    lastValidationError = null;
    for (const slug of overviewsShipsAdds) pendingModuleAdds.delete(slug);
    // Re-base rule: once the batch's accumulated redirects.json ships, drop
    // the local copy so the next batch layers onto fresh publish-branch
    // state (loadRedirectsBase re-fetches it, picking up this push plus any
    // manual repo edits made between batches).
    if (shippable.some((f) => f.rel.replace(/\\/g, '/') === 'data/redirects.json')) {
      try { fsSync.unlinkSync(REDIRECTS_PATH); } catch { /* already absent */ }
    }
    // Held-back articles stay queued so a fixed screenshot/markdown ships
    // them on the next deploy. lastHeldBack (set above) keeps the reason
    // visible in the drafts UI until the fix lands - a partially successful
    // batch is exactly the case that used to look like a clean success.
    for (const h of heldBack) deployQueue.set(h.rel, 'upsert');
    lastDeployTs = Date.now();
    // The publish history just changed - drop the cached authoring-stats
    // payloads so the dashboard reflects this deploy immediately instead of
    // showing pre-deploy numbers for up to 10 minutes.
    statsCache.clear();
    persistDeployState();
    if (debounceTimer) { clearTimeout(debounceTimer); debounceTimer = null; }
    // Changes that arrived mid-deploy survived the per-rel cleanup above -
    // re-arm the timer so they ship on the next batch without waiting for
    // another publish. (Held-back items alone don't re-arm: they need an
    // author fix first, and re-deploying them unchanged would fail again.)
    const heldSet = new Set(heldBack.map((h) => h.rel));
    if ([...deployQueue.keys()].some((rel) => !heldSet.has(rel))) scheduleDeploy();
    // Everything just shipped is durable on the publish branch - drop it
    // from the journal manifest and rebuild the journal branch on the new
    // tip. Chained so it can't interleave with an in-flight journal flush.
    {
      const shippedRels = [...shippable.map((f) => f.rel), ...deletes, ...images.map((i) => i.rel)];
      const newMainSha = commitResp.data.sha;
      journalChain = journalChain
        .then(() => journalRebaseAfterDeploy(newMainSha, shippedRels))
        .catch((e) => console.error('[journal] post-deploy rebase failed:', e.message));
    }
    return {
      ok: true,
      committed: shippable.length,
      deleted: deletes.length,
      images: imageCount,
      sha: commitResp.data.sha,
      held: heldBack.map((h) => ({ path: h.rel, missingImages: h.missing, errors: h.errors })),
      ...(overviewsRepair ? { overviewsRepair } : {}),
    };
  } catch (e) {
    const ghMsg = e.response?.data?.message || e.message;
    console.error('[deploy] GitHub push failed:', ghMsg);
    return { ok: false, reason: 'push-failed', message: ghMsg };
  } finally {
    deployInFlight = false;
    inFlightSnapshotRels = new Set();
  }
}

// ---------------------------------------------------------------------------

async function publishHandler(req, res) {
  try {
    const { module: moduleSlug, subFolder, slug, path: relIn } = req.body || {};
    const target = relIn ? resolveAnyDocPath(relIn) : resolveDraftPath(moduleSlug, subFolder, slug);
    if (!fsSync.existsSync(target)) return res.status(404).json({ error: 'Draft not found' });

    const raw = fsSync.readFileSync(target, 'utf8');
    const audit = gradeMarkdown(raw, auditOpts());
    const blockers = (audit.findings || []).filter((f) => f.blocking);
    if (blockers.length > 0) {
      return res.status(400).json({ error: 'Audit blocking - fix before publishing', audit });
    }
    const conflict = findSlugOrIdCollision(target, raw);
    if (conflict) {
      return res.status(409).json({
        error: `Cannot publish: "${conflict}" in the same folder claims the same route slug or doc id, which would break the production build. Delete or re-slug it first.`,
      });
    }
    const previousOwner = getFrontmatterOwner(raw);
    let next = raw.replace(/^draft:\s*true\s*$/m, 'draft: false');
    if (next === raw) {
      return res.status(400).json({ error: 'No draft: true flag found in frontmatter' });
    }
    // The relevance flag is a review aid for the drafts queue; publishing IS
    // the review resolving it, so it never ships to a live article.
    next = stripUpdateComments(stripRelevanceComments(next));
    // Ownership transfers to whoever just approved this - the person taking
    // responsibility for what's live is whoever reviewed it, not whoever
    // (human or the release pipeline's service account) happened to draft
    // it. Set on every publish, not just the first.
    const publisherEmail = req.user && req.user.email;
    if (publisherEmail) next = setFrontmatterOwner(next, publisherEmail);
    fsSync.writeFileSync(target, next, 'utf8');
    appendPublishLogEntry(target, raw, publisherEmail, previousOwner);

    // First time this email has ever become an owner - record it and let
    // them know what that means, before it's silently the permanent owner
    // of record for something. Never blocks the publish either way.
    if (publisherEmail && !isKnownAuthor(publisherEmail)) {
      recordAuthor(publisherEmail);
      notifyNewAuthor(publisherEmail);
    }

    // Queue for deploy + reset the debounce timer (so a burst batches).
    const relPath = path.relative(__dirname, target);
    journalRecordUpsert(relPath, req.user?.email);
    enqueueUpsert(relPath);
    // Ship the folder's gate file together with the article. For a freshly
    // author-created folder this is its first trip to the publish branch
    // (an empty category alone could break the site build); for existing
    // folders it's an identical-content no-op in the commit. Re-scaffold a
    // module leaf's gate first in case a redeploy dropped it from disk.
    const pubMod = /^docs\/modules\/([^/]+)\/([^/]+)\//.exec(relPath.replace(/\\/g, '/'));
    if (pubMod) ensureSubfolderCategory(pubMod[1], pubMod[2], publisherEmail);
    const catAbs = path.join(path.dirname(target), '_category_.json');
    if (fsSync.existsSync(catAbs)) {
      enqueueUpsert(path.relative(__dirname, catAbs));
    }
    persistDeployState();
    scheduleDeploy();

    res.json({
      ok: true,
      path: relPath,
      audit,
      queued: true,
      queueSize: deployQueue.size,
    });
  } catch (error) {
    console.error('❌ authoring/publish failed:', error.message);
    res.status(500).json({ error: error.message });
  }
}
app.post('/api/admin/authoring/publish', requireRole('superadmin'), publishHandler);

// Reverse of /publish: re-draft a published article (draft:false -> true).
// Two cases, decided by whether the publish has deployed yet:
//   • Still queued (published, not yet deployed): cancel the pending publish
//     outright by dropping it from the deploy queue. The repo still holds the
//     pre-publish (draft) version, so nothing needs to ship.
//   • Already live (not in queue): queue the re-draft so the next deploy
//     commits draft:true - production builds hide draft articles, pulling it.
//
// Redirect safety: unpublish needs NO redirect reconciliation. Redirects
// targeting the vacated route stay in data/redirects.json, but
// docusaurus.config.ts drops any entry whose target doc is draft:true
// before the plugin's target-exists check runs - and restores it
// automatically when the article is republished.
app.post('/api/admin/authoring/unpublish', requireRole('superadmin'), (req, res) => {
  try {
    const { module: moduleSlug, subFolder, slug, path: relIn } = req.body || {};
    const target = relIn ? resolveAnyDocPath(relIn) : resolveDraftPath(moduleSlug, subFolder, slug);
    const relPath = path.relative(__dirname, target);

    if (!fsSync.existsSync(target)) {
      // File is gone. If it's a stale queued upsert, still honor "cancel" by
      // dropping it from the queue (it could never deploy anyway). Otherwise
      // there's genuinely nothing to act on.
      if (deployQueue.get(relPath) === 'upsert') {
        deployQueue.delete(relPath);
        persistDeployState();
        return res.json({
          ok: true,
          path: relPath,
          canceledPendingPublish: true,
          fileMissing: true,
          queueSize: deployQueue.size,
        });
      }
      return res.status(404).json({ error: 'Article not found' });
    }

    const raw = fsSync.readFileSync(target, 'utf8');
    // A queued publish is only truly cancelable while no deploy is shipping
    // it. Once fireDeploy snapshotted the rel, the published version reaches
    // production regardless - so the re-draft must ship as a follow-up
    // instead of being silently dropped with the queue entry.
    const pendingPublish = deployQueue.get(relPath) === 'upsert'
      && !inFlightSnapshotRels.has(relPath.replace(/\\/g, '/'))
      && !inFlightSnapshotRels.has(relPath);
    const alreadyDraft = /^draft:\s*true\s*$/m.test(raw);

    // Already a draft AND nothing queued -> there's nothing to undo. (If it's
    // a draft but still queued, we fall through to drop the stale queue entry.)
    if (alreadyDraft && !pendingPublish) {
      return res.status(400).json({ error: 'Article is already a draft (nothing to unpublish)' });
    }

    if (!alreadyDraft) {
      // Flip an explicit draft:false, or insert the flag if it's missing
      // entirely (an absent draft flag means published, same as the wizard's
      // wasPublished detection).
      let next = raw.replace(/^draft:\s*false\s*$/m, 'draft: true');
      if (next === raw) {
        next = raw.replace(/^(---[\s\S]*?\n)(---)/, (m, fm, end) => fm + 'draft: true\n' + end);
        if (next === raw) {
          return res.status(400).json({ error: 'Could not parse frontmatter to set draft flag' });
        }
      }
      fsSync.writeFileSync(target, next, 'utf8');
      journalRecordUpsert(relPath, req.user?.email);
    }

    if (pendingPublish) {
      deployQueue.delete(relPath);
    } else {
      enqueueUpsert(relPath);
    }
    persistDeployState();
    // Only a live-article re-draft needs to ship; a canceled pending publish
    // ships nothing, so don't (re)arm the debounce for it.
    if (!pendingPublish) scheduleDeploy();

    res.json({
      ok: true,
      path: relPath,
      canceledPendingPublish: pendingPublish,
      queued: !pendingPublish,
      queueSize: deployQueue.size,
    });
  } catch (error) {
    console.error('❌ authoring/unpublish failed:', error.message);
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/admin/authoring/deploy/state', requireRole('superadmin'), (req, res) => {
  // Self-heal: purge phantom upserts (file gone) so the strip + Deploy now
  // reflect only changes that can actually ship.
  pruneStaleQueue();
  const items = [...deployQueue].map(([rel, action]) => {
    const abs = path.join(__dirname, rel);
    let title = path.basename(rel).replace(/\.(md|mdx)$/, '');
    // Deleted files are no longer on disk - keep the slug-derived title.
    if (action !== 'delete') {
      try {
        const t = fsSync.readFileSync(abs, 'utf8');
        const m = /^title:\s*["']?(.+?)["']?\s*$/m.exec(t);
        if (m) title = m[1];
      } catch {/* ignore */}
    }
    return { path: rel, slug: path.basename(rel).replace(/\.(md|mdx)$/, ''), title, action };
  });
  res.json({
    queue: items,
    lastDeployTs,
    nextAutoDeployAt: nextAutoDeployAt(),
    canDeployNow: canDeployNow(),
    minIntervalMs: DEPLOY_MIN_INTERVAL_MS,
    debounceMs: DEPLOY_DEBOUNCE_MS,
    gitPushEnabled: GIT_PUSH_ENABLED,
    configOk: GIT_PUSH_ENABLED && !!GIT_PUSH_TOKEN && !!GITHUB_REPO,
    lastValidationError,
    // Articles the last deploy refused to ship. Only those still queued are
    // reported - once the author fixes one and it ships, it drops out.
    heldBack: lastHeldBack.filter((h) => deployQueue.has(h.path)),
    journal: {
      enabled: JOURNAL_ENABLED,
      branch: JOURNAL_BRANCH,
      lastCommitTs: journalStatus.lastCommitTs,
      lastCommitSha: journalStatus.lastCommitSha,
      pendingCount: journalDirty.size,
      lastError: journalStatus.lastError,
      bootRestored: journalStatus.bootRestored,
      conflicts: journalStatus.conflicts,
      tokenExpiresAt: ghTokenExpiresAt,
      tokenDaysLeft: ghTokenExpiresAt ? Math.floor((ghTokenExpiresAt - Date.now()) / 86400000) : null,
    },
  });
});

app.post('/api/admin/authoring/deploy', requireRole('superadmin'), async (req, res) => {
  if (!canDeployNow()) {
    return res.status(429).json({
      error: 'rate-limited',
      message: `Last deploy was ${Math.round((Date.now() - lastDeployTs) / 60000)} min ago. Next available in ${Math.round((DEPLOY_MIN_INTERVAL_MS - (Date.now() - lastDeployTs)) / 60000)} min.`,
      retryAfterMs: DEPLOY_MIN_INTERVAL_MS - (Date.now() - lastDeployTs),
    });
  }
  const result = await fireDeploy();
  if (!result.ok) {
    // 422 = the queued content itself is the problem (author-fixable);
    // 500 = infrastructure (GitHub API, config).
    const authorFixable = result.reason === 'validation-failed' || result.reason === 'held-back';
    return res.status(authorFixable ? 422 : 500).json(result);
  }
  res.json(result);
});

/** Bulk-enqueue delete actions in the deploy queue. Used by
 *  scripts/prune-orphan-images.js (which runs file unlinks locally and
 *  then asks the live server to commit those same removals to git).
 *  Guarded by constant-time CRON_SECRET so the script can run without a
 *  session cookie. Body: { paths: ['static/img/.../X.png', ...] }. */
app.post('/api/admin/authoring/deploy/enqueue-deletes', (req, res) => {
  const expected = process.env.CRON_SECRET || '';
  const got = req.get('x-cron-secret') || '';
  if (!expected || !constantTimeEq(got, expected)) {
    return res.status(401).json({ error: 'unauthorized' });
  }
  const { paths } = req.body || {};
  if (!Array.isArray(paths) || paths.length === 0) {
    return res.status(400).json({ error: 'paths must be a non-empty array' });
  }
  let queued = 0;
  for (const p of paths) {
    // Defensive: only accept relative paths inside static/img/helpscout/
    // so a leaked CRON_SECRET can't queue deletion of arbitrary repo files.
    if (typeof p !== 'string') continue;
    const norm = p.replace(/\\/g, '/');
    if (!/^static\/img\/helpscout\/[^/]+\/[^/]+\.(png|jpe?g|gif|webp)$/i.test(norm)) {
      console.warn(`[deploy/enqueue-deletes] rejecting path outside helpscout image tree: ${p}`);
      continue;
    }
    enqueueDelete(norm);
    journalRecordDelete(norm);
    queued += 1;
  }
  if (queued > 0) {
    persistDeployState();
    scheduleDeploy();
  }
  res.json({ ok: true, queued, queueSize: deployQueue.size });
});

/** Read-only abandoned-image report. Answers from the live disk, so drafts
 *  count as references. Superadmin session OR CRON_SECRET, matching the
 *  enqueue-deletes route the pruning script pairs this with.
 *  Query: ?minAgeDays=N (default 1) hides uploads too fresh to judge - the
 *  wizard writes the file before the body links it. */
app.get('/api/admin/authoring/orphan-images', (req, res) => {
  const expected = process.env.CRON_SECRET || '';
  const got = req.get('x-cron-secret') || '';
  const viaCron = !!expected && constantTimeEq(got, expected);
  const viaSession = !!(req.user && Array.isArray(req.user.roles) && req.user.roles.includes('superadmin'));
  if (!viaCron && !viaSession) return res.status(401).json({ error: 'unauthorized' });
  const minAgeDays = Math.max(0, parseFloat(req.query.minAgeDays ?? '1') || 0);
  try {
    const { scanned, referenced, orphans } = collectOrphanImages();
    const ripe = orphans.filter((o) => o.ageDays >= minAgeDays);
    const sum = (list) => list.reduce((a, o) => a + o.bytes, 0);
    res.json({
      ok: true,
      generatedTs: Date.now(),
      dir: 'static/img/helpscout/authored',
      scanned,
      referencedImages: referenced,
      minAgeDays,
      orphans: {
        count: ripe.length,
        bytes: sum(ripe),
        tooFresh: orphans.length - ripe.length,
        files: ripe,
      },
    });
  } catch (e) {
    console.error('❌ orphan-images report failed:', e.message);
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/admin/authoring/upload', requireRole('superadmin'), (req, res) => {
  try {
    const { dataUrl, slug, suffix } = req.body || {};
    if (!dataUrl || !slug) return res.status(400).json({ error: 'dataUrl + slug required' });
    if (!isValidSlug(slug)) return res.status(400).json({ error: 'Invalid slug' });

    const m = /^data:image\/(png|jpe?g|gif|webp);base64,(.+)$/.exec(dataUrl);
    if (!m) return res.status(400).json({ error: 'dataUrl must be a base64 PNG/JPG/GIF/WEBP' });
    const ext = m[1].replace('jpeg', 'jpg');
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length > 5 * 1024 * 1024) {
      return res.status(413).json({ error: 'Image too large (5 MB max)' });
    }

    fsSync.mkdirSync(IMAGE_ROOT, { recursive: true });
    const stamp = Date.now().toString(36);
    const tail = isValidSlug(suffix) ? `-${suffix}` : '';
    const filename = `${slug}${tail}-${stamp}.${ext}`;
    fsSync.writeFileSync(path.join(IMAGE_ROOT, filename), buf);
    journalRecordUpsert(`static/img/helpscout/authored/${filename}`, req.user?.email);
    res.json({ url: `/img/helpscout/authored/${filename}` });
  } catch (error) {
    console.error('❌ authoring/upload failed:', error.message);
    res.status(500).json({ error: error.message });
  }
});

function draftChangeKind(markdown) {
  const notes = parseUpdateComments(markdown);
  if (notes.length === 0) return null;
  return notes.every((n) => n.summary === NEW_ARTICLE_NOTE) ? 'new' : 'update';
}

app.get('/api/admin/authoring/drafts', requireRole('superadmin'), (req, res) => {
  try {
    const drafts = [];
    function walk(dir) {
      for (const entry of fsSync.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(p);
        else if (entry.isFile() && /\.(md|mdx)$/.test(entry.name)) {
          const text = fsSync.readFileSync(p, 'utf8');
          if (!/^draft:\s*true\b/m.test(text)) continue;
          const titleMatch = /^title:\s*["']?(.+?)["']?\s*$/m.exec(text);
          const lastUpdMatch = /^\s*date:\s*(\S+)/m.exec(text);
          // The file is already fully read for title/date above, so this
          // costs nothing extra - lets the queue tell a release-pipeline
          // draft apart from one a human started, which today look
          // identical in the list (finding: no visual distinction).
          const provenance = parseProvenanceComment(text);
          drafts.push({
            path: path.relative(__dirname, p),
            slug: path.basename(p).replace(/\.(md|mdx)$/, ''),
            title: titleMatch ? titleMatch[1] : path.basename(p),
            lastUpdate: lastUpdMatch ? lastUpdMatch[1] : null,
            origin: provenance ? 'pipeline' : 'human',
            releaseTag: provenance ? provenance.tag : null,
            issueUrl: provenance ? provenance.url : null,
            // Set when the relevance classifier drafted this with doubts
            // (medium/low-confidence not-relevant) - the queue badges it.
            relevanceFlag: parseRelevanceComment(text),
            // Update notes mean a patch to a live article; the queue labels
            // it so a reviewer knows to check the diff. No notes means an older
            // draft of unknown kind: no label, and Review changes still works.
            changeKind: draftChangeKind(text),
          });
        }
      }
    }
    // Every section, not just modules - but never the role-routing landing
    // pages or internal docs (they can't be authored from here).
    for (const entry of fsSync.readdirSync(DOCS_ROOT, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (entry.name === 'internal' || entry.name === 'path') continue;
      walk(path.join(DOCS_ROOT, entry.name));
    }
    drafts.sort((a, b) => String(b.lastUpdate).localeCompare(String(a.lastUpdate)));
    res.json({ drafts });
  } catch (error) {
    console.error('❌ authoring/drafts failed:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// What a draft changes against the live article, for the reviewer. Machine
// comments are dropped from both sides. live: null means a brand-new article.
app.get('/api/admin/authoring/draft-diff', requireRole('superadmin'), async (req, res) => {
  try {
    const target = resolveAnyDocPath(req.query.path);
    if (!fsSync.existsSync(target)) return res.status(404).json({ error: 'Draft not found' });
    const rel = path.relative(__dirname, target).replace(/\\/g, '/');
    const draft = fsSync.readFileSync(target, 'utf8');
    const live = await ghFetchFile(rel);
    const notes = parseUpdateComments(draft).filter((n) => n.summary !== NEW_ARTICLE_NOTE);
    // Body only: the frontmatter always differs (date, author, draft flag), and
    // those lines hid the real edits from reviewers.
    const body = (md) => splitFrontmatter(stripUpdateComments(stripRelevanceComments(stripProvenanceComments(md)))).body;
    const lines = live === null ? [] : lineDiff(body(live), body(draft));
    res.json({ path: rel, isNew: live === null, notes, lines, stats: diffStats(lines) });
  } catch (error) {
    console.error('❌ authoring/draft-diff failed:', error.message);
    res.status(502).json({ error: 'Could not load the live version to compare against.' });
  }
});

app.get('/api/admin/authoring/draft', requireRole('superadmin'), (req, res) => {
  try {
    const { module: moduleSlug, subFolder, slug, path: relIn } = req.query;
    const target = relIn ? resolveAnyDocPath(relIn) : resolveDraftPath(moduleSlug, subFolder, slug);
    if (!fsSync.existsSync(target)) return res.status(404).json({ error: 'Draft not found' });
    const markdown = fsSync.readFileSync(target, 'utf8');
    res.json({ markdown, path: path.relative(__dirname, target), hash: contentHash(markdown) });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────
// Deletion trash. Published articles stay recoverable from the publish
// branch's immutable history, but a deleted DRAFT only ever existed on
// disk + the journal branch - and the journal's post-deploy force-rebase
// eventually erases that history. Copy files to the volume before unlink
// so any deletion is recoverable for 30 days.
// ─────────────────────────────────────────────────────────────────────────
const TRASH_DIR = path.join(__dirname, 'data', 'trash');
const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

function trashOpDir(slug) {
  return `${new Date().toISOString().replace(/[:.]/g, '-')}__${slug}`;
}
/** Best-effort copy into data/trash/<opDir>/ before a delete. */
function trashFile(absPath, opDir) {
  try {
    if (!fsSync.existsSync(absPath)) return;
    const dst = path.join(TRASH_DIR, opDir, path.basename(absPath));
    fsSync.mkdirSync(path.dirname(dst), { recursive: true });
    fsSync.copyFileSync(absPath, dst);
  } catch (e) {
    console.warn(`[trash] failed to snapshot ${absPath} before delete:`, e.message);
  }
}
function pruneTrash() {
  try {
    if (!fsSync.existsSync(TRASH_DIR)) return;
    let pruned = 0;
    for (const entry of fsSync.readdirSync(TRASH_DIR, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const p = path.join(TRASH_DIR, entry.name);
      if (Date.now() - fsSync.statSync(p).mtimeMs > TRASH_RETENTION_MS) {
        fsSync.rmSync(p, { recursive: true, force: true });
        pruned += 1;
      }
    }
    if (pruned > 0) console.log(`[trash] pruned ${pruned} deletion snapshot(s) older than 30 days`);
  } catch (e) {
    console.warn('[trash] prune failed:', e.message);
  }
}
pruneTrash();

/** The publish branch's copy of `rel` when it is a live (non-draft) article
 *  there, else null. Saving re-drafts an article in place, so a "draft" on
 *  disk can be pending edits to a page readers still see. Null when git push
 *  is off (local dev) - there is no publish branch to consult. */
async function livePublishedCopy(rel) {
  if (!GIT_PUSH_ENABLED || !GIT_PUSH_TOKEN || !GITHUB_REPO) return null;
  const content = await ghFetchFile(rel.replace(/\\/g, '/'));
  if (content === null || /^draft:\s*true\b/m.test(content)) return null;
  return content;
}

app.delete('/api/admin/authoring/draft', requireRole('superadmin'), async (req, res) => {
  try {
    const { module: moduleSlug, subFolder, slug, path: relIn } = req.query;
    const target = relIn ? resolveAnyDocPath(relIn) : resolveDraftPath(moduleSlug, subFolder, slug);
    if (!fsSync.existsSync(target)) return res.status(404).json({ error: 'Draft not found' });
    const text = fsSync.readFileSync(target, 'utf8');
    if (!/^draft:\s*true\b/m.test(text)) {
      return res.status(400).json({ error: 'Refusing to delete - frontmatter is not marked draft:true' });
    }
    const targetRel = path.relative(__dirname, target);
    const opDir = trashOpDir(path.basename(target).replace(/\.(md|mdx)$/, ''));
    // Unpublished edits to a live article: discard the edits, not the page.
    // Unlinking here used to drop a published article from disk with no
    // queued delete and no redirect cleanup - the site kept serving it, but
    // every later deploy's redirect pre-flight saw its route as gone.
    const live = await livePublishedCopy(targetRel);
    if (live !== null) {
      trashFile(target, opDir);
      fsSync.writeFileSync(target, live, 'utf8');
      journalRecordUpsert(targetRel, req.user?.email);
      return res.json({ ok: true, restoredPublished: true, imagesRemoved: 0 });
    }
    const imageRefs = imagesReferencedBy(text);
    trashFile(target, opDir);
    fsSync.unlinkSync(target);
    // Drafts never reach the publish branch, so cleanup skips the deploy
    // queue - but the journal must drop its copies or a restart resurrects
    // the deleted draft.
    journalRecordDelete(targetRel, req.user?.email);
    let imagesRemoved = 0;
    for (const imgUrl of imageRefs) {
      if (isImageReferencedElsewhere(imgUrl, target)) continue;
      const imgAbs = path.join(__dirname, 'static' + imgUrl);
      if (fsSync.existsSync(imgAbs)) {
        trashFile(imgAbs, opDir);
        try { fsSync.unlinkSync(imgAbs); imagesRemoved++; journalRecordDelete('static' + imgUrl, req.user?.email); } catch {/* ignore */}
      }
    }
    res.json({ ok: true, imagesRemoved });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────
// Phase B - raw markdown editor support.
//
// `/draft` GET/DELETE above only target draft:true files, gated by the
// 3-part {module, subFolder, slug} key. The raw editor needs to load + save
// ANY article (draft or published) by its docs/ path. These endpoints accept
// `?path=docs/modules/<m>/<sub>/<slug>.md` and validate the path matches the
// same canonical structure as resolveDraftPath, just expressed as a single
// relative path string instead of three components.
// ─────────────────────────────────────────────────────────────────────────

/** Content fingerprint for optimistic concurrency: GET /draft and
 *  GET /article return it, the save endpoints compare it. Two editors on
 *  the same article were previously silent last-write-wins. */
function contentHash(text) {
  return require('crypto').createHash('sha1').update(text, 'utf8').digest('hex');
}

function resolveArticlePath(relPath) {
  if (typeof relPath !== 'string' || !relPath) throw new Error('path required');
  const norm = relPath.replace(/\\/g, '/');
  const m = /^docs\/modules\/([^/]+)\/([^/]+)\/([^/]+)\.(md|mdx)$/.exec(norm);
  if (!m) throw new Error('Path must match docs/modules/<module>/<sub-folder>/<slug>.{md,mdx}');
  const [, moduleSlug, subFolder, slug] = m;
  if (!isValidSlug(moduleSlug) || !isValidSlug(slug)) throw new Error('Invalid slug in path');
  const target = path.resolve(__dirname, norm);
  if (!target.startsWith(MODULES_ROOT + path.sep)) throw new Error('Path escapes docs/modules/');
  // Canonical sub-folders always resolve; author-created custom folders
  // resolve once they exist on disk (created via POST /folders, which
  // guarantees a licensing-correct _category_.json).
  if (!isModuleSubfolder(moduleSlug, subFolder) && !fsSync.existsSync(path.dirname(target))) {
    throw new Error('Sub-folder not found');
  }
  return target;
}

// ─────────────────────────────────────────────────────────────────────────
// Section-general path resolution. The raw editor / queue / reorder work on
// EVERY docs section, not just modules. Modules paths delegate to
// resolveArticlePath (keeping the canonical-subfolder invariant and leaving
// module index.mdx landing pages uneditable). The role-routing landing pages
// (docs/path/) and docs/internal/ stay off-limits.
// ─────────────────────────────────────────────────────────────────────────
const AUTHORING_DENY_PREFIXES = ['docs/internal/', 'docs/path/'];

function resolveAnyDocPath(relPath) {
  if (typeof relPath !== 'string' || !relPath) throw new Error('path required');
  const norm = relPath.replace(/\\/g, '/');
  if (norm.startsWith('docs/modules/')) return resolveArticlePath(norm);
  if (AUTHORING_DENY_PREFIXES.some((p) => norm.startsWith(p))) {
    throw new Error('This area is not editable from the authoring tool');
  }
  const m = /^docs\/([a-z0-9-]+)(?:\/([a-z0-9-]+))?\/([a-z0-9._-]+)\.(md|mdx)$/.exec(norm);
  if (!m) throw new Error('Path must match docs/<section>[/<sub-folder>]/<slug>.{md,mdx}');
  const [, section, sub, slug] = m;
  if (!isValidSlug(section) || (sub && !isValidSlug(sub))) throw new Error('Invalid folder in path');
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(slug)) throw new Error('Invalid slug in path');
  const target = path.resolve(__dirname, norm);
  if (!target.startsWith(DOCS_ROOT + path.sep)) throw new Error('Path escapes docs/');
  return target;
}

/** Resolve a folder authors may list/reorder/move into:
 *  docs/<section>[/<sub>] or docs/modules/<module>/<canonical-sub>.
 *  Must already exist on disk. */
/** A canonical module leaf that simply hasn't been started yet is a legitimate
 *  destination - the 9-leaf template defines it, and a leaf materializes when
 *  its first article lands. 46 of the 126 offered leaves are in that state, and
 *  resolveAnyDocDir's existence check turned every one of them into a 400
 *  ("Folder not found") *after* the author had written their brain dump.
 *  Scaffold the gate instead, which is what /save did a moment later anyway.
 *  Returns true when it created the folder. Write paths only. */
function ensureCanonicalModuleLeaf(dirRel, author) {
  const m = /^docs\/modules\/([a-z0-9-]+)\/([a-z0-9-]+)$/.exec(String(dirRel || '').replace(/\\/g, '/'));
  if (!m) return false;
  if (canonicalSubfolderError(m[2], m[1])) return false;  // custom leaf
  if (!fsSync.existsSync(path.join(MODULES_ROOT, m[1]))) return false;  // unknown module
  if (fsSync.existsSync(path.join(MODULES_ROOT, m[1], m[2]))) return false;
  return ensureSubfolderCategory(m[1], m[2], author);
}

function resolveAnyDocDir(dir) {
  if (typeof dir !== 'string' || !dir) throw new Error('dir required');
  const norm = dir.replace(/\\/g, '/').replace(/\/+$/, '');
  if (AUTHORING_DENY_PREFIXES.some((p) => norm.startsWith(p) || norm + '/' === p)) {
    throw new Error('This area is not editable from the authoring tool');
  }
  let target;
  const modMatch = /^docs\/modules\/([a-z0-9-]+)\/([a-z0-9-]+)$/.exec(norm);
  if (norm === 'docs/modules' || norm.startsWith('docs/modules/')) {
    if (!modMatch) throw new Error('Module folders must be docs/modules/<module>/<sub-folder>');
    if (!isValidSlug(modMatch[1]) || !isValidSlug(modMatch[2])) throw new Error('Invalid folder name');
    target = path.resolve(__dirname, norm);
    if (!target.startsWith(MODULES_ROOT + path.sep)) throw new Error('Path escapes docs/modules/');
    // Modules only accept canonical sub-folders - reject custom names outright.
    const subErr = canonicalSubfolderError(modMatch[2], modMatch[1]);
    if (subErr) throw new Error(subErr);
  } else {
    const m = /^docs\/([a-z0-9-]+)(?:\/([a-z0-9-]+))?$/.exec(norm);
    if (!m) throw new Error('Folder must be docs/<section> or docs/<section>/<sub-folder>');
    if (!isValidSlug(m[1]) || (m[2] && !isValidSlug(m[2]))) throw new Error('Invalid folder name');
    target = path.resolve(__dirname, norm);
    if (!target.startsWith(DOCS_ROOT + path.sep)) throw new Error('Path escapes docs/');
  }
  if (!fsSync.existsSync(target) || !fsSync.statSync(target).isDirectory()) {
    throw new Error('Folder not found');
  }
  return target;
}

app.get('/api/admin/authoring/article', requireRole('superadmin'), (req, res) => {
  try {
    const target = resolveAnyDocPath(req.query.path);
    if (!fsSync.existsSync(target)) return res.status(404).json({ error: 'Article not found' });
    const markdown = fsSync.readFileSync(target, 'utf8');
    res.json({ markdown, path: path.relative(__dirname, target), hash: contentHash(markdown) });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.get('/api/admin/authoring/articles', requireRole('superadmin'), (req, res) => {
  try {
    const { dir: dirIn, module: moduleSlug, subFolder, filter = 'all' } = req.query;
    let dir;
    if (dirIn) {
      dir = resolveAnyDocDir(dirIn);
    } else {
      if (!isValidSlug(moduleSlug)) return res.status(400).json({ error: 'Invalid module' });
      if (!isModuleSubfolder(moduleSlug, subFolder)) return res.status(400).json({ error: 'Invalid sub-folder' });
      dir = path.join(MODULES_ROOT, moduleSlug, subFolder);
      if (!fsSync.existsSync(dir)) return res.json({ articles: [] });
    }
    const articles = [];
    for (const entry of fsSync.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      if (!/\.(md|mdx)$/.test(entry.name)) continue;
      const p = path.join(dir, entry.name);
      const text = fsSync.readFileSync(p, 'utf8');
      const isDraft = /^draft:\s*true\b/m.test(text);
      if (filter === 'drafts' && !isDraft) continue;
      if (filter === 'published' && isDraft) continue;
      const titleMatch = /^title:\s*["']?(.+?)["']?\s*$/m.exec(text);
      const lastUpdMatch = /^\s*date:\s*(\S+)/m.exec(text);
      const posMatch = /^sidebar_position:\s*(\d+)\s*$/m.exec(text);
      articles.push({
        path: path.relative(__dirname, p),
        slug: path.basename(p).replace(/\.(md|mdx)$/, ''),
        title: titleMatch ? titleMatch[1] : path.basename(p),
        lastUpdate: lastUpdMatch ? lastUpdMatch[1] : null,
        draft: isDraft,
        position: posMatch ? parseInt(posMatch[1], 10) : null,
      });
    }
    if (dirIn) {
      // Sidebar order - what reordering operates on.
      articles.sort((a, b) => {
        const pa = a.position ?? Infinity;
        const pb = b.position ?? Infinity;
        return pa !== pb ? pa - pb : String(a.title).localeCompare(String(b.title));
      });
    } else {
      articles.sort((a, b) => String(b.lastUpdate).localeCompare(String(a.lastUpdate)));
    }
    res.json({ articles });
  } catch (error) {
    console.error('❌ authoring/articles failed:', error.message);
    res.status(500).json({ error: error.message });
  }
});

/** Persist a new article order for one folder. Stamps sidebar_position in
 *  10-step increments over exactly the paths the client sent (drafts are
 *  deliberately absent - they keep their old positions and land at the end
 *  of the folder when published). Re-reads every file from disk before the
 *  surgical frontmatter edit, so a body save that landed a moment ago is
 *  never clobbered. Published files queue for deploy; drafts just persist. */
app.post('/api/admin/authoring/reorder', requireRole('superadmin'), (req, res) => {
  try {
    const { dir: dirIn, orderedPaths } = req.body || {};
    const dirAbs = resolveAnyDocDir(dirIn);
    if (!Array.isArray(orderedPaths) || orderedPaths.length === 0) {
      return res.status(400).json({ error: 'orderedPaths must be a non-empty array' });
    }
    if (new Set(orderedPaths).size !== orderedPaths.length) {
      return res.status(400).json({ error: 'orderedPaths contains duplicates' });
    }
    const targets = orderedPaths.map((rel) => {
      const abs = resolveAnyDocPath(rel);
      if (path.dirname(abs) !== dirAbs) throw new Error(`${rel} is not in ${dirIn}`);
      if (!fsSync.existsSync(abs)) throw new Error(`${rel} not found`);
      return { rel: rel.replace(/\\/g, '/'), abs };
    });

    // Two phases so a bad file mid-list can never leave a half-stamped
    // folder: compute every new content first (any failure → 400 with
    // nothing written), then write.
    const stamped = targets.map(({ rel, abs }, i) => {
      const raw = fsSync.readFileSync(abs, 'utf8');
      const next = setSidebarPosition(raw, (i + 1) * 10);
      if (next === null) {
        const err = new Error(`${rel} has no frontmatter - cannot set its position`);
        err.statusCode = 400;
        throw err;
      }
      return { rel, abs, raw, next };
    });

    let changed = 0;
    let queued = 0;
    for (const { rel, abs, raw, next } of stamped) {
      if (next === raw) continue;
      fsSync.writeFileSync(abs, next, 'utf8');
      journalRecordUpsert(rel, req.user?.email);
      changed += 1;
      if (!/^draft:\s*true\b/m.test(next)) {
        enqueueUpsert(rel);
        queued += 1;
      }
    }
    if (queued > 0) {
      persistDeployState();
      scheduleDeploy();
    }
    res.json({ ok: true, changed, queuedForDeploy: queued > 0, queueSize: deployQueue.size });
  } catch (error) {
    console.error('❌ authoring/reorder failed:', error.message);
    res.status(400).json({ error: error.message });
  }
});

app.post('/api/admin/authoring/save-raw', requireRole('superadmin'), async (req, res) => {
  try {
    const { path: relPath, markdown, baseHash } = req.body || {};
    if (!markdown) return res.status(400).json({ error: 'markdown required' });
    const target = resolveAnyDocPath(relPath);
    // Optimistic concurrency (see /save): refuse to clobber a copy that
    // changed after the client loaded it, unless the client omits baseHash.
    if (baseHash && fsSync.existsSync(target)) {
      const current = fsSync.readFileSync(target, 'utf8');
      const currentHash = contentHash(current);
      if (currentHash !== baseHash) {
        return res.status(409).json({
          error: 'stale-base',
          message: 'This article changed on the server after you loaded it (another editor saved). Reload it, or save again to overwrite their version.',
          currentHash,
          markdown: current,
        });
      }
    }
    // Defang decorative emojis before audit + write. The pre-commit hook
    // would reject them on the next deploy commit anyway; doing it here
    // keeps the saved file consistent with what /save produces and the
    // audit result reflects the on-disk state.
    const cleaned = stripDecorativeEmojis(stripBogusImageOrigins(markdown));
    // Audit runs advisory for STYLE - the raw editor surfaces those findings
    // as warnings, not blockers; the wizard's /save is the strict gate and
    // raw edits trust the superadmin's judgment for surgical fixes. Build-
    // physics findings (bad YAML, uncompilable MDX, unknown privilege keys)
    // are non-negotiable though: they hard-fail the Railway build.
    const audit = gradeMarkdown(cleaned, auditOpts());
    const buildBlockers = (audit.findings || []).filter((f) => f.buildBreaking);
    if (buildBlockers.length > 0) {
      return res.status(400).json({
        error: 'This content would break the production build - fix before saving',
        audit,
      });
    }
    // Alt text is the one style finding that is NOT advisory here. Every
    // `blocking` finding is enforced at /publish, but only a NEW article
    // passes through /publish - a raw edit to an already-live article goes
    // straight to the deploy queue below, so /publish never sees it. Screen
    // readers get "describe this screenshot" placeholders that way, which is
    // exactly how they reached production before this gate existed.
    const altBlockers = (audit.findings || []).filter((f) => f.key === 'badAltText');
    if (altBlockers.length > 0) {
      return res.status(400).json({
        error: `Alt text is required on every image - ${altBlockers[0].detail || altBlockers[0].label}`,
        audit,
      });
    }

    const isDraft = /^draft:\s*true\b/m.test(cleaned);
    // Route-integrity guards for edits that land on production. The raw
    // editor can change frontmatter slug/id freely, which (a) may collide
    // with a sibling article and (b) vacates the article's previous URL -
    // both broke production builds before these guards existed.
    let oldRaw = null;
    try { oldRaw = fsSync.readFileSync(target, 'utf8'); } catch { /* new file */ }
    if (!isDraft) {
      const conflict = findSlugOrIdCollision(target, cleaned);
      if (conflict) {
        return res.status(409).json({
          error: `Cannot save: "${conflict}" in the same folder claims the same route slug or doc id, which would break the production build. Re-slug one of them first.`,
        });
      }
    }
    let redirectsUpdated = false;
    if (oldRaw && !isDraft && !/^draft:\s*true\b/m.test(oldRaw)) {
      const oldSlug = articleIdentity(oldRaw, path.basename(target)).slug;
      const newSlug = articleIdentity(cleaned, path.basename(target)).slug;
      if (oldSlug !== newSlug) {
        // A slug change is a rename: same folder, new route. Treat it like
        // a move so inbound links and existing redirects stay valid.
        const routeDir = '/' + path.relative(DOCS_ROOT, path.dirname(target)).split(path.sep).join('/');
        const abs = (s) => (s.startsWith('/') ? s : `${routeDir}/${s}`);
        redirectsUpdated = await updateRedirectsForMove(abs(oldSlug), abs(newSlug));
      }
    }
    fsSync.mkdirSync(path.dirname(target), { recursive: true });
    // Same gate-protection as /save: derive {module, subFolder} from the
    // validated path and write the sub-folder _category_.json if missing.
    const m = /^docs\/modules\/([^/]+)\/([^/]+)\/[^/]+\.(md|mdx)$/.exec(
      path.relative(__dirname, target).replace(/\\/g, '/')
    );
    const subfolderCreated = m ? ensureSubfolderCategory(m[1], m[2], req.user?.email) : false;
    // Same reasoning as /save: a hand-edit in the raw editor is a content
    // change and must move the "Updated" chip. Stamped at the write, not on
    // `cleaned`, so the audit, draft flag and slug/id collision checks above
    // all keep reasoning about exactly the text the editor submitted.
    const finalText = stampIfContentChanged(cleaned, target, req.user);
    fsSync.writeFileSync(target, finalText, 'utf8');
    journalRecordUpsert(path.relative(__dirname, target), req.user?.email);

    // If this is a published article (draft:false), the raw save needs to
    // reach production. Without enqueueing, the change sits on the
    // container's filesystem - Docusaurus serves the pre-built build/, and
    // the next Railway redeploy rebuilds from git, both of which see the
    // OLD content. Enqueue an upsert so fireDeploy commits the change on
    // the next debounced batch. Drafts skip the enqueue (they never reach
    // git until Publish flips them).
    const relTarget = path.relative(__dirname, target);
    let queuedForDeploy = false;
    if (!isDraft) {
      enqueueUpsert(relTarget);
      // Ship the folder's gate file in the same commit - the gate audit
      // hard-fails on an ungated module sub-folder, so a fresh
      // author-created folder's _category_.json must never miss its first
      // article's deploy. For long-shipped folders this is an
      // identical-content no-op.
      const rawCatAbs = path.join(path.dirname(target), '_category_.json');
      if (fsSync.existsSync(rawCatAbs)) {
        enqueueUpsert(path.relative(__dirname, rawCatAbs));
      }
      if (redirectsUpdated) {
        enqueueUpsert(path.relative(__dirname, REDIRECTS_PATH));
      }
      persistDeployState();
      scheduleDeploy();
      queuedForDeploy = true;
    }

    res.json({
      ok: true,
      path: relTarget,
      audit,
      subfolderCreated,
      emojisStripped: cleaned !== markdown,
      redirectsUpdated,
      queuedForDeploy,
      queueSize: deployQueue.size,
      // Hash the bytes on disk, not `cleaned` - the client keeps this as its
      // baseHash and would otherwise 409 stale-base against its own save.
      hash: contentHash(finalText),
    });
  } catch (error) {
    console.error('❌ authoring/save-raw failed:', error.message);
    res.status(400).json({ error: error.message });
  }
});

// setFrontmatterRoles / removeFrontmatterPrivilege now live in
// lib/frontmatter.js (imported at the top), shared with
// scripts/restamp-article-roles.js so article gating has one implementation.

const REDIRECTS_PATH = path.join(__dirname, 'data', 'redirects.json');

/** Load the redirects doc that edits should layer onto. DISK-FIRST: within
 *  a deploy batch the volume copy at REDIRECTS_PATH accumulates every edit
 *  (fireDeploy commits it and deletes it after a green push), so it is the
 *  only correct base while a batch is open - re-fetching GitHub here would
 *  clobber earlier edits in the same batch with the stale pre-batch state.
 *  GitHub is fetched only when no disk copy exists (fresh volume, or the
 *  post-push cleanup removed it), then written through to seed the batch.
 *  Returns {doc, source} or null when no base is readable anywhere. */
async function loadRedirectsBase() {
  try {
    return { doc: JSON.parse(fsSync.readFileSync(REDIRECTS_PATH, 'utf8')), source: 'disk' };
  } catch { /* absent or unreadable - fall through to GitHub */ }
  if (GIT_PUSH_ENABLED && GIT_PUSH_TOKEN && GITHUB_REPO) {
    try {
      const raw = await ghFetchFile('data/redirects.json');
      if (raw !== null) {
        fsSync.mkdirSync(path.dirname(REDIRECTS_PATH), { recursive: true });
        fsSync.writeFileSync(REDIRECTS_PATH, raw, 'utf8');
        return { doc: JSON.parse(raw), source: 'github' };
      }
    } catch (e) {
      console.error(`[redirects] could not fetch data/redirects.json from ${GIT_PUBLISH_BRANCH}: ${e.response?.status || e.message}`);
    }
  }
  return null;
}

/** Serialize every redirects.json read-modify-write. loadRedirectsBase can
 *  await a GitHub fetch, so two concurrent moves/deletes would otherwise
 *  interleave around that await and the second write would drop the first
 *  request's entry - a silently lost redirect that later breaks the build. */
let redirectsChain = Promise.resolve();
function withRedirectsLock(fn) {
  const run = redirectsChain.then(fn, fn);
  // Keep the chain alive regardless of fn's outcome; callers see the real result.
  redirectsChain = run.then(() => undefined, () => undefined);
  return run;
}

/** Keep data/redirects.json consistent when a move changes an article's
 *  route. The build hard-fails on redirects whose target no longer exists,
 *  so every entry still pointing at the vacated route is retargeted, any
 *  entry redirecting FROM the new route is dropped (it would shadow the
 *  real page), and an oldRoute→newRoute entry is added so inbound links
 *  keep working. Returns true when the file changed. */
async function updateRedirectsForMove(oldRoute, newRoute) {
  return withRedirectsLock(() => updateRedirectsForMoveUnlocked(oldRoute, newRoute));
}
async function updateRedirectsForMoveUnlocked(oldRoute, newRoute) {
  const base = await loadRedirectsBase();
  if (!base) {
    console.error(`[redirects] SKIPPING redirect maintenance for ${oldRoute} → ${newRoute}: no readable redirects.json on disk or GitHub. The next production build will fail on stale redirect targets - fix data/redirects.json manually.`);
    return false;
  }
  const { doc } = base;
  const before = JSON.stringify(doc.redirects || []);
  let list = Array.isArray(doc.redirects) ? doc.redirects : [];
  list = list.filter((r) => r.from !== newRoute);
  for (const r of list) {
    if (r.to === oldRoute) r.to = newRoute;
  }
  if (!list.some((r) => r.from === oldRoute)) {
    list.push({ from: oldRoute, to: newRoute });
  }
  const changed = JSON.stringify(list) !== before;
  if (changed) {
    doc.redirects = list;
    fsSync.mkdirSync(path.dirname(REDIRECTS_PATH), { recursive: true });
    fsSync.writeFileSync(REDIRECTS_PATH, JSON.stringify(doc, null, 2) + '\n', 'utf8');
    journalRecordUpsert('data/redirects.json');
    console.log(`[redirects] retargeted entries for ${oldRoute} → ${newRoute} (base: ${base.source})`);
  }
  return changed;
}

/** Routing identity of an article: frontmatter `slug` and `id`, each falling
 *  back to the filename (Docusaurus's own default). Within one directory,
 *  Docusaurus resolves the route from the slug and the doc id from the id -
 *  so two files in the same folder sharing either produces duplicate routes
 *  (non-deterministic routing) or a duplicate-id build failure. */
function articleIdentity(markdown, filename) {
  const base = filename.replace(/\.(md|mdx)$/, '');
  // Real YAML parse: frontmatter routinely uses block scalars (slug: >-)
  // that line-based regexes misread as the literal ">-". Malformed YAML
  // falls back to filename-derived identity.
  let fm = {};
  // Options arg bypasses gray-matter's content-keyed cache, which otherwise
  // returns `{data:{}}` on a re-parse of a string whose first parse threw -
  // silently turning broken frontmatter into "no frontmatter". See the same
  // note in lib/doc-routes.js.
  try { fm = matter(markdown, {}).data || {}; } catch { /* fall back below */ }
  return {
    slug: typeof fm.slug === 'string' && fm.slug.trim() ? fm.slug.trim() : base,
    id: fm.id != null && String(fm.id).trim() ? String(fm.id).trim() : base,
  };
}

/** Scan the directory that holds (or will hold) `targetAbs` for a different
 *  article claiming the same route slug or doc id as `markdown`. Returns the
 *  conflicting filename, or null when the target is safe to land. */
function findSlugOrIdCollision(targetAbs, markdown) {
  const dir = path.dirname(targetAbs);
  if (!fsSync.existsSync(dir)) return null;
  const mine = articleIdentity(markdown, path.basename(targetAbs));
  for (const entry of fsSync.readdirSync(dir)) {
    if (!/\.(md|mdx)$/.test(entry)) continue;
    const p = path.join(dir, entry);
    if (p === targetAbs) continue;
    let raw;
    try { raw = fsSync.readFileSync(p, 'utf8'); } catch { continue; }
    const theirs = articleIdentity(raw, entry);
    if (theirs.slug === mine.slug || theirs.id === mine.id) return entry;
  }
  return null;
}

/** Default audience for a move destination. Module sub-folders keep the
 *  SUBFOLDER_TEMPLATE behavior. Section folders read the destination's
 *  _category_.json roles, falling back to the parent section's; when neither
 *  declares roles, return null and the article keeps its own audience. */
function destinationRoles(toDirRel) {
  const norm = toDirRel.replace(/\\/g, '/');
  const modMatch = /^docs\/modules\/([a-z0-9-]+)\/([a-z0-9-]+)$/.exec(norm);
  if (modMatch) {
    const tmpl = subfolderTemplate(modMatch[1], modMatch[2]);
    return (tmpl && tmpl.roles) || ALL_ROLES;
  }
  const candidates = [norm];
  const parent = norm.split('/').slice(0, 2).join('/');
  if (parent !== norm) candidates.push(parent);
  for (const rel of candidates) {
    try {
      const cat = JSON.parse(fsSync.readFileSync(path.join(__dirname, rel, '_category_.json'), 'utf8'));
      const roles = cat?.customProps?.roles;
      if (Array.isArray(roles) && roles.length > 0) return roles;
    } catch { /* try the next candidate */ }
  }
  return null;
}

/** Give a new article a real place in the sidebar.
 *
 *  The generation prompt used to hardcode `sidebar_position: 999`, so every
 *  wizard-written article carried the same value; Docusaurus breaks ties
 *  alphabetically, which is why new articles landed in apparently random
 *  order. Assign max(siblings) + 10, matching the 10-step convention
 *  /reorder already uses so a later manual reorder has room to slot between.
 *
 *  An article that already carries a deliberate position keeps it - only the
 *  999 placeholder and a missing field are replaced. `selfAbs` is excluded
 *  from the sibling scan so re-saving doesn't leapfrog the article past itself.
 */
function ensureSidebarPosition(markdown, dirAbs, selfAbs) {
  const m = /^sidebar_position:\s*(\d+)\s*$/m.exec(markdown);
  if (m && Number(m[1]) !== 999) return markdown;

  let max = 0;
  try {
    for (const entry of fsSync.readdirSync(dirAbs, { withFileTypes: true })) {
      if (!entry.isFile() || !/\.mdx?$/i.test(entry.name)) continue;
      const abs = path.join(dirAbs, entry.name);
      if (selfAbs && path.resolve(abs) === path.resolve(selfAbs)) continue;
      const sib = /^sidebar_position:\s*(\d+)\s*$/m.exec(fsSync.readFileSync(abs, 'utf8'));
      const n = sib ? Number(sib[1]) : 0;
      if (Number.isFinite(n) && n !== 999 && n > max) max = n;
    }
  } catch { /* new folder - fall through to the first slot */ }

  const next = max + 10;
  return m
    ? markdown.replace(/^sidebar_position:\s*\d+\s*$/m, `sidebar_position: ${next}`)
    : markdown.replace(/^(---[\s\S]*?\n)(---)/, (all, fm, end) => `${fm}sidebar_position: ${next}\n${end}`);
}

// Relocate an article to a different folder (slug unchanged) - any module
// sub-folder or docs section. Writes the new file + unlinks the old; for
// published articles the rename ships as enqueueDelete(old) +
// enqueueUpsert(new) in one deploy. Images are root-relative + shared, so
// they are never moved or culled. The moved file's audience
// (customProps.roles) is rewritten to the destination folder's default (when
// the destination declares one) and any article-level privilege is dropped,
// so the destination _category_.json gate governs.
app.post('/api/admin/authoring/move', requireRole('superadmin'), async (req, res) => {
  try {
    const { fromPath, toDir: toDirIn, toModule, toSubFolder } = req.body || {};
    const toDirRel = (toDirIn || (toModule && toSubFolder ? `docs/modules/${toModule}/${toSubFolder}` : ''))
      .replace(/\\/g, '/').replace(/\/+$/, '');
    if (!toDirRel) return res.status(400).json({ error: 'toDir (or toModule + toSubFolder) required' });
    const isModuleDest = toDirRel.startsWith('docs/modules/');

    const fromAbs = resolveAnyDocPath(fromPath);
    const fromRel = path.relative(__dirname, fromAbs);
    const slug = path.basename(fromAbs).replace(/\.(md|mdx)$/, '');
    let toDirAbs;
    if (isModuleDest) {
      // Canonical module destinations may not exist yet (first article in a
      // sub-folder - the gate is scaffolded below); author-created custom
      // folders must already exist on disk.
      const m = /^docs\/modules\/([a-z0-9-]+)\/([a-z0-9-]+)$/.exec(toDirRel);
      if (!m || !isValidSlug(m[1]) || !isValidSlug(m[2])) {
        return res.status(400).json({ error: 'Destination must be docs/modules/<module>/<sub-folder>' });
      }
      if (!fsSync.existsSync(path.join(MODULES_ROOT, m[1]))) {
        return res.status(400).json({ error: `Unknown module: ${m[1]}` });
      }
      if (!isModuleSubfolder(m[1], m[2]) && !fsSync.existsSync(path.join(__dirname, toDirRel))) {
        return res.status(400).json({ error: 'That folder does not exist in this module.' });
      }
      toDirAbs = path.join(__dirname, toDirRel);
    } else {
      toDirAbs = resolveAnyDocDir(toDirRel);
    }
    const toAbs = path.join(toDirAbs, path.basename(fromAbs));
    const toRel = path.relative(__dirname, toAbs);

    if (fromAbs === toAbs) {
      return res.status(400).json({ error: 'Article is already in that folder.' });
    }
    if (!fsSync.existsSync(fromAbs)) {
      return res.status(404).json({ error: 'Article not found' });
    }
    if (fsSync.existsSync(toAbs)) {
      return res.status(409).json({ error: `An article with slug "${slug}" already exists in that folder.` });
    }

    const raw = fsSync.readFileSync(fromAbs, 'utf8');
    const conflict = findSlugOrIdCollision(toAbs, raw);
    if (conflict) {
      return res.status(409).json({
        error: `Cannot move: "${conflict}" in the destination folder already claims the same route slug or doc id, which would break the production build.`,
      });
    }
    const wasPublished = !/^draft:\s*true\b/m.test(raw);

    // Re-home the audience to the destination folder's default roles (when it
    // declares one) and drop any article-level privilege.
    const destRoles = destinationRoles(toDirRel);
    let next = destRoles ? setFrontmatterRoles(raw, destRoles) : raw;
    next = removeFrontmatterPrivilege(next);
    next = stripDecorativeEmojis(next);

    // Gate a brand-new module sub-folder before the file lands there
    // (no-ops for section destinations, which must already exist).
    const destModMatch = /^docs\/modules\/([a-z0-9-]+)\/([a-z0-9-]+)$/.exec(toDirRel);
    const created = destModMatch ? ensureSubfolderCategory(destModMatch[1], destModMatch[2], req.user?.email) : false;

    fsSync.mkdirSync(path.dirname(toAbs), { recursive: true });
    fsSync.writeFileSync(toAbs, next, 'utf8');
    fsSync.unlinkSync(fromAbs);
    journalRecordUpsert(toRel, req.user?.email);
    journalRecordDelete(fromRel, req.user?.email);

    let queuedForDeploy = false;
    let redirectsUpdated = false;
    if (wasPublished) {
      // The article's route changes with the folder (unless its frontmatter
      // slug is absolute) - retarget stale redirects and keep the old URL
      // alive. Draft moves skip this: drafts aren't routed in prod, so a
      // redirect to one would itself break the build.
      const routeSlug = articleIdentity(raw, path.basename(fromAbs)).slug;
      const routeDir = (abs) => '/' + path.relative(DOCS_ROOT, path.dirname(abs)).split(path.sep).join('/');
      if (!routeSlug.startsWith('/')) {
        redirectsUpdated = await updateRedirectsForMove(
          `${routeDir(fromAbs)}/${routeSlug}`,
          `${routeDir(toAbs)}/${routeSlug}`
        );
      }
      enqueueDelete(fromRel);
      // Route hint for the deploy pre-flight: the old path's file is gone,
      // so remember which route the queued delete vacates.
      deletedRouteHints.set(
        fromRel.replace(/\\/g, '/'),
        normRoute(routeSlug.startsWith('/') ? routeSlug : `${routeDir(fromAbs)}/${routeSlug}`)
      );
      enqueueUpsert(toRel);
      // Ship the destination folder's gate file with the move - required
      // for a fresh author-created module folder (ungated sub-folders fail
      // the gate audit); an identical-content no-op everywhere else.
      const destCatAbs = path.join(toDirAbs, '_category_.json');
      if (fsSync.existsSync(destCatAbs)) {
        enqueueUpsert(path.relative(__dirname, destCatAbs));
      }
      if (redirectsUpdated) {
        enqueueUpsert(path.relative(__dirname, REDIRECTS_PATH));
      }
      persistDeployState();
      scheduleDeploy();
      queuedForDeploy = true;
    }

    res.json({
      ok: true,
      fromPath: fromRel,
      toPath: toRel,
      roles: destRoles,
      subfolderCreated: created,
      redirectsUpdated,
      queuedForDeploy,
      queueSize: deployQueue.size,
    });
  } catch (error) {
    console.error('❌ authoring/move failed:', error.message);
    res.status(400).json({ error: error.message });
  }
});

/** Scan an article body for /img/helpscout/authored/... image URLs.
 *  Returns a Set of root-relative URLs (e.g. "/img/helpscout/authored/foo.png"). */
function imagesReferencedBy(markdown) {
  const out = new Set();
  for (const m of markdown.matchAll(AUTHORED_IMAGE_PATTERN)) out.add(m[1].replace(/\\\//g, '/'));
  return out;
}

/** Walk ALL of docs/ for any .md/.mdx article (other than `excludeAbs`)
 *  that references `imgUrl`. Used to avoid deleting an image another doc
 *  still needs. Sharing is rare with the wizard's random-suffix uploads
 *  but possible if someone hand-edited a path. */
function isImageReferencedElsewhere(imgUrl, excludeAbs) {
  function walk(dir) {
    for (const entry of fsSync.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (walk(p)) return true;
      } else if (entry.isFile() && /\.(md|mdx)$/.test(entry.name) && p !== excludeAbs) {
        try {
          const text = fsSync.readFileSync(p, 'utf8');
          if (text.includes(imgUrl) || text.includes(imgUrl.replace(/\//g, '\\/'))) return true;
        } catch {/* ignore */}
      }
    }
    return false;
  }
  return fsSync.existsSync(DOCS_ROOT) ? walk(DOCS_ROOT) : false;
}

app.delete('/api/admin/authoring/article', requireRole('superadmin'), async (req, res) => {
  try {
    const target = resolveAnyDocPath(req.query.path);
    if (!fsSync.existsSync(target)) return res.status(404).json({ error: 'Article not found' });
    // Read frontmatter + image refs BEFORE unlinking. If the article was
    // non-draft (ever published to git) we need to enqueue a delete-commit
    // for the .md AND for the now-orphan images. Drafts never reached git,
    // so a local unlink is sufficient there.
    let wasPublished = false;
    let imageRefs = new Set();
    let deletedRoute = null;
    try {
      const raw = fsSync.readFileSync(target, 'utf8');
      wasPublished = !/^draft:\s*true\b/m.test(raw);
      imageRefs = imagesReferencedBy(raw);
      const slug = articleIdentity(raw, path.basename(target)).slug;
      const routeDir = '/' + path.relative(DOCS_ROOT, path.dirname(target)).split(path.sep).join('/');
      deletedRoute = normRoute(slug.startsWith('/') ? slug : `${routeDir}/${slug}`);
    } catch {/* if unreadable, assume published - safer to over-deploy */ wasPublished = true; }
    // A draft on disk may be pending edits to a page that is still live.
    // The route being vacated is the live copy's, which a draft edit to the
    // slug may not match.
    if (!wasPublished) {
      const live = await livePublishedCopy(path.relative(__dirname, target));
      if (live !== null) {
        wasPublished = true;
        const slug = articleIdentity(live, path.basename(target)).slug;
        const routeDir = '/' + path.relative(DOCS_ROOT, path.dirname(target)).split(path.sep).join('/');
        deletedRoute = normRoute(slug.startsWith('/') ? slug : `${routeDir}/${slug}`);
      }
    }

    // Reconcile redirects BEFORE the route disappears: any entry still
    // targeting it would hard-fail the next production build. Retarget
    // those entries to the module landing (every module has an index.mdx)
    // and soft-land the vacated URL there too, so inbound links degrade
    // gracefully instead of 404ing.
    let redirectsUpdated = false;
    if (wasPublished && deletedRoute) {
      const modMatch = /^\/modules\/([^/]+)\//.exec(deletedRoute + '/');
      const landing = modMatch ? `/modules/${modMatch[1]}` : '/home';
      redirectsUpdated = await withRedirectsLock(async () => {
        const base = await loadRedirectsBase();
        if (!base) {
          console.error(`[redirects] SKIPPING delete reconciliation for ${deletedRoute}: no readable redirects.json on disk or GitHub. The deploy pre-flight will abort if any redirect targets this route.`);
          return false;
        }
        const { doc } = base;
        const before = JSON.stringify(doc.redirects || []);
        let list = Array.isArray(doc.redirects) ? doc.redirects : [];
        list = list.map((r) => (r.to === deletedRoute ? { ...r, to: landing } : r))
                   .filter((r) => r.from !== r.to);
        if (!list.some((r) => r.from === deletedRoute)) {
          list.push({ from: deletedRoute, to: landing });
        }
        if (JSON.stringify(list) === before) return false;
        doc.redirects = list;
        fsSync.mkdirSync(path.dirname(REDIRECTS_PATH), { recursive: true });
        fsSync.writeFileSync(REDIRECTS_PATH, JSON.stringify(doc, null, 2) + '\n', 'utf8');
        journalRecordUpsert('data/redirects.json', req.user?.email);
        console.log(`[redirects] reconciled entries for deleted ${deletedRoute} → ${landing} (base: ${base.source})`);
        return true;
      });
    }

    const opDir = trashOpDir(path.basename(target).replace(/\.(md|mdx)$/, ''));
    trashFile(target, opDir);
    fsSync.unlinkSync(target);
    journalRecordDelete(path.relative(__dirname, target), req.user?.email);

    // Cull images this article referenced, but only if no other article
    // still needs them. Locally always; via deploy queue if was-published.
    const imagesRemovedRel = [];
    for (const imgUrl of imageRefs) {
      if (isImageReferencedElsewhere(imgUrl, target)) continue;
      const imgRel = 'static' + imgUrl;  // /img/helpscout/authored/X → static/img/helpscout/authored/X
      const imgAbs = path.join(__dirname, imgRel);
      if (fsSync.existsSync(imgAbs)) {
        trashFile(imgAbs, opDir);
        try { fsSync.unlinkSync(imgAbs); } catch {/* ignore */}
      }
      imagesRemovedRel.push(imgRel);
      journalRecordDelete(imgRel, req.user?.email);
    }

    let queued = false;
    if (wasPublished) {
      const relPath = path.relative(__dirname, target);
      enqueueDelete(relPath);
      // Route hint for the deploy pre-flight: the file is gone from disk,
      // so the vacated route (frontmatter-slug aware) must be remembered.
      if (deletedRoute) {
        deletedRouteHints.set(relPath.replace(/\\/g, '/'), deletedRoute);
      }
      for (const imgRel of imagesRemovedRel) enqueueDelete(imgRel);
      if (redirectsUpdated) {
        enqueueUpsert(path.relative(__dirname, REDIRECTS_PATH));
      }
      persistDeployState();
      scheduleDeploy();
      queued = true;
    }
    res.json({
      ok: true,
      queuedForDeploy: queued,
      queueSize: deployQueue.size,
      imagesRemoved: imagesRemovedRel.length,
      redirectsUpdated,
    });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────
// Module taxonomy - static/module-overviews.json + add-new endpoint.
//
// static/module-overviews.json is the single source of truth for module
// identity (label + privilege gate + landing-page metadata). It's already
// read by:
//   - src/components/Modules/ModuleOverview.tsx (renders the per-module page)
//   - scripts/audit-gates.js (derives the expected sub-folder gate from
//     the module's privilege)
//
// Adding a module appends to overviews.json AND writes the on-disk skeleton:
//   - docs/modules/<slug>/_category_.json (no privilege - module root is open)
//   - 9 sub-folder _category_.json files (privilege/anyPrivilege inherited
//     from the parent module so audit-gates.js's expected gate matches)
//   - docs/modules/<slug>/index.mdx (renders <ModuleOverview slug=...>)
// ─────────────────────────────────────────────────────────────────────────

const OVERVIEWS_JSON_PATH = path.join(__dirname, 'static', 'module-overviews.json');

const ALL_ROLES = ['user', 'manager', 'editor', 'admin', 'orgadmin', 'lamadmin', 'superadmin'];
const MANAGER_PLUS = ['manager', 'editor', 'admin', 'orgadmin', 'lamadmin', 'superadmin'];
const EDITOR_PLUS = ['editor', 'admin', 'orgadmin', 'lamadmin', 'superadmin'];

const SUBFOLDER_TEMPLATE = [
  { slug: 'for-learners',             label: 'For Learners',             position: 3, roles: ALL_ROLES },
  { slug: 'for-managers',             label: 'For Managers',             position: 4, roles: MANAGER_PLUS, extraPrivilege: 'managerView' },
  { slug: 'create-and-manage',        label: 'Create & Manage',          position: 3, roles: EDITOR_PLUS },
  { slug: 'assign-and-schedule',      label: 'Assign & Schedule',        position: 4, roles: EDITOR_PLUS },
  { slug: 'features',                 label: 'Features',                 position: 5, roles: EDITOR_PLUS },
  { slug: 'reports-and-analytics',    label: 'Reports & Analytics',      position: 6, roles: EDITOR_PLUS },
  { slug: 'settings-and-permissions', label: 'Settings & Permissions',   position: 7, roles: EDITOR_PLUS },
  { slug: 'best-practices',           label: 'Best Practices',           position: 8, roles: EDITOR_PLUS },
  { slug: 'faqs-and-troubleshooting', label: 'FAQs & Troubleshooting',   position: 9, roles: ALL_ROLES },
];

function loadOverviews() {
  if (!fsSync.existsSync(OVERVIEWS_JSON_PATH)) return { modules: {} };
  return JSON.parse(fsSync.readFileSync(OVERVIEWS_JSON_PATH, 'utf8'));
}

function saveOverviews(doc) {
  fsSync.writeFileSync(OVERVIEWS_JSON_PATH, JSON.stringify(doc, null, 2) + '\n', 'utf8');
  journalRecordUpsert('static/module-overviews.json');
}

/** Flatten overviews.modules (object keyed by slug) into the array shape
 *  the wizard + drafts queue dropdowns consume. */
function modulesFromOverviews(doc) {
  const map = (doc && doc.modules) || {};
  return Object.entries(map).map(([slug, meta]) => {
    const out = { slug, label: meta.label || slug };
    if (meta.privilege) out.privilege = meta.privilege;
    if (Array.isArray(meta.anyPrivilege) && meta.anyPrivilege.length) out.anyPrivilege = meta.anyPrivilege;
    if (meta.tagline) out.tagline = meta.tagline;
    return out;
  });
}

function loadKnownPrivileges() {
  if (!fsSync.existsSync(KNOWN_PRIVILEGES_PATH)) return { privileges: [] };
  return JSON.parse(fsSync.readFileSync(KNOWN_PRIVILEGES_PATH, 'utf8'));
}

/** The known key matching `key` case-insensitively, or undefined. When the
 *  list holds several casings (a stale volume copy with both "authoringtools"
 *  and "authoringTools"), the camelCase one wins - LMS keys are camelCase,
 *  and the all-lowercase variant sorts first, so a plain find() picked it. */
function canonicalPrivilegeKey(key, list) {
  const lower = String(key).toLowerCase();
  const matches = list.filter((k) => k.toLowerCase() === lower);
  return matches.find((k) => k !== k.toLowerCase()) || matches[0];
}

function saveKnownPrivileges(doc) {
  fsSync.writeFileSync(KNOWN_PRIVILEGES_PATH, JSON.stringify(doc, null, 2) + '\n', 'utf8');
  journalRecordUpsert('data/known-privileges.json');
}

function buildCategoryJson({ label, position, roles, privilege, anyPrivilege, allPrivileges, generatedIndexSlug }) {
  const customProps = { roles };
  if (privilege) customProps.privilege = privilege;
  if (anyPrivilege && anyPrivilege.length) customProps.anyPrivilege = anyPrivilege;
  if (allPrivileges && allPrivileges.length) customProps.allPrivileges = allPrivileges;
  const out = { label, position, collapsible: true, collapsed: true };
  if (generatedIndexSlug) {
    out.link = { type: 'generated-index', title: label, slug: generatedIndexSlug };
  }
  out.customProps = customProps;
  return out;
}

/** Inspect docs/modules/* for the max `position` already used on disk. */
function maxModulePositionOnDisk() {
  if (!fsSync.existsSync(MODULES_ROOT)) return 0;
  let max = 0;
  for (const entry of fsSync.readdirSync(MODULES_ROOT, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const catFile = path.join(MODULES_ROOT, entry.name, '_category_.json');
    if (!fsSync.existsSync(catFile)) continue;
    try {
      const cat = JSON.parse(fsSync.readFileSync(catFile, 'utf8'));
      if (typeof cat.position === 'number' && cat.position > max) max = cat.position;
    } catch {/* ignore parse errors */}
  }
  return max;
}

/** Write docs/modules/<slug>/_category_.json, each sub-folder's
 *  _category_.json, and the module landing index.mdx. Refuses if the
 *  module directory already exists. */
function writeModuleSkeleton({ slug, label, privilege, anyPrivilege, position, tagline }) {
  const moduleDir = path.join(MODULES_ROOT, slug);
  if (fsSync.existsSync(moduleDir)) {
    throw new Error(`docs/modules/${slug}/ already exists on disk`);
  }
  const written = [];

  fsSync.mkdirSync(moduleDir, { recursive: true });
  // Module root carries ALL_ROLES with NO privilege - the landing page must
  // stay reachable so unlicensed users see the upsell. scripts/audit-gates.js
  // enforces this.
  const moduleCategory = buildCategoryJson({ label, position, roles: ALL_ROLES });
  const moduleCategoryPath = path.join(moduleDir, '_category_.json');
  fsSync.writeFileSync(moduleCategoryPath, JSON.stringify(moduleCategory, null, 2) + '\n', 'utf8');
  written.push(path.relative(__dirname, moduleCategoryPath));

  const indexPath = path.join(moduleDir, 'index.mdx');
  fsSync.writeFileSync(indexPath, buildModuleIndexMdx({ slug, label, tagline }), 'utf8');
  written.push(path.relative(__dirname, indexPath));

  for (const sf of SUBFOLDER_TEMPLATE) {
    const sfDir = path.join(moduleDir, sf.slug);
    fsSync.mkdirSync(sfDir, { recursive: true });
    // For-managers gates on managerView AND the parent module's privilege.
    // Other sub-folders inherit the parent's single privilege OR anyPrivilege.
    // scripts/audit-gates.js derives the expected gate from the parent
    // module's privilege in static/module-overviews.json, so writing it
    // here on each sub-folder is what makes the audit pass.
    const sfCategory = sf.extraPrivilege
      ? buildCategoryJson({
          label: sf.label,
          position: sf.position,
          roles: sf.roles,
          privilege: sf.extraPrivilege,
          allPrivileges: privilege ? [privilege] : undefined,
          anyPrivilege,
          generatedIndexSlug: `/modules/${slug}/${sf.slug}`,
        })
      : buildCategoryJson({
          label: sf.label,
          position: sf.position,
          roles: sf.roles,
          privilege,
          anyPrivilege,
          generatedIndexSlug: `/modules/${slug}/${sf.slug}`,
        });
    const sfPath = path.join(sfDir, '_category_.json');
    fsSync.writeFileSync(sfPath, JSON.stringify(sfCategory, null, 2) + '\n', 'utf8');
    written.push(path.relative(__dirname, sfPath));
  }

  for (const rel of written) journalRecordUpsert(rel);
  return written;
}

/** Ensure docs/modules/<m>/<sub>/_category_.json exists. Called from the
 *  authoring save endpoints so a brand-new sub-folder (created by mkdirSync
 *  when an article lands in a previously-unused sub-folder) doesn't ship
 *  ungated. Derives the gate from SUBFOLDER_TEMPLATE + the module's
 *  privilege/anyPrivilege in static/module-overviews.json. Returns true if
 *  it wrote a new file, false otherwise.
 *
 *  Journals the file itself: an unjournaled gate lives only on the
 *  ephemeral disk, the next redeploy drops it while the journal restores
 *  the article, and the publish then ships an ungated sub-folder that
 *  fails audit-gates (33618965). Callers must not rely on the return value
 *  to journal - a scaffold by an earlier call returns false here. */
function ensureSubfolderCategory(moduleSlug, subFolder, author) {
  if (!moduleSlug || !subFolder) return false;
  const dir = path.join(MODULES_ROOT, moduleSlug, subFolder);
  const target = path.join(dir, '_category_.json');
  if (fsSync.existsSync(target)) return false;

  const tmpl = subfolderTemplate(moduleSlug, subFolder);
  if (!tmpl) return false;  // unknown sub-folder name; leave alone

  const overviews = loadOverviews();
  const meta = (overviews.modules || {})[moduleSlug] || {};
  const modulePrivilege    = meta.privilege || null;
  const moduleAnyPrivilege = Array.isArray(meta.anyPrivilege) && meta.anyPrivilege.length
    ? meta.anyPrivilege
    : null;

  const cat = tmpl.extraPrivilege
    ? buildCategoryJson({
        label:    tmpl.label,
        position: tmpl.position,
        roles:    tmpl.roles,
        privilege:    tmpl.extraPrivilege,
        allPrivileges: modulePrivilege ? [modulePrivilege] : undefined,
        anyPrivilege:  moduleAnyPrivilege || undefined,
        generatedIndexSlug: `/modules/${moduleSlug}/${subFolder}`,
      })
    : buildCategoryJson({
        label:    tmpl.label,
        position: tmpl.position,
        roles:    tmpl.roles,
        privilege:    modulePrivilege || undefined,
        anyPrivilege: moduleAnyPrivilege || undefined,
        generatedIndexSlug: `/modules/${moduleSlug}/${subFolder}`,
      });

  fsSync.mkdirSync(dir, { recursive: true });
  fsSync.writeFileSync(target, JSON.stringify(cat, null, 2) + '\n', 'utf8');
  journalRecordUpsert(path.relative(__dirname, target), author);
  console.log(`[authoring] ensureSubfolderCategory: wrote ${path.relative(__dirname, target)}`);
  return true;
}

function buildModuleIndexMdx({ slug, label, tagline }) {
  // Matches the format of docs/modules/quiz/index.mdx etc. - frontmatter
  // with all 7 roles, no privilege; body just embeds <ModuleOverview/>.
  const desc = (tagline || `${label} - SmartWinnr module.`).replace(/'/g, "''");
  return `---
id: module-${slug}
title: ${label}
description: '${desc}'
slug: /modules/${slug}/
displayed_sidebar: tutorialSidebar
hide_title: true
hide_table_of_contents: true
customProps:
  roles:
    - user
    - manager
    - editor
    - admin
    - orgadmin
    - lamadmin
    - superadmin
tags:
  - ${slug}
---

import ModuleOverview from '@site/src/components/Modules/ModuleOverview';

<ModuleOverview slug="${slug}" />
`;
}

app.get('/api/admin/authoring/modules', requireRole('superadmin'), (req, res) => {
  try {
    const overviews = loadOverviews();
    const privDoc = loadKnownPrivileges();
    res.json({
      modules: modulesFromOverviews(overviews),
      privileges: privDoc.privileges || [],
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

/** Create a new sub-folder inside an existing docs SECTION or MODULE (not
 *  new top-level sections - those need a hand-authored sidebars.ts entry).
 *  - Section folders inherit the section's audience roles.
 *  - Module folders MUST carry the module's license privilege - the module
 *    root is deliberately ungated (upsell landing), so sub-folder gates are
 *    the only privilege carrier. Custom module folders get ALL_ROLES + the
 *    module's privilege/anyPrivilege (per-article roles narrow the audience);
 *    a CANONICAL name (e.g. "Features") uses the exact template gate instead,
 *    because the gate audit hard-fails on canonical-name mismatches.
 *  The gate file is journaled immediately for durability; it ships alongside
 *  the folder's first published article (see /publish), and shipping it alone
 *  is also build-safe (verified: article-less categories are omitted). */
app.post('/api/admin/authoring/folders', requireRole('superadmin'), (req, res) => {
  try {
    const { sectionDir, label, subFolder } = req.body || {};
    const cleanLabel = String(label || '').trim();
    if (!cleanLabel || cleanLabel.length > 60) {
      return res.status(400).json({ error: 'Give the folder a name (up to 60 characters).' });
    }
    const norm = String(sectionDir || '').replace(/\\/g, '/').replace(/\/+$/, '');
    const modMatch = /^docs\/modules\/([a-z0-9-]+)$/.exec(norm);
    const isSection = /^docs\/[a-z0-9-]+$/.test(norm) && norm !== 'docs/modules'
      && !AUTHORING_DENY_PREFIXES.some((p) => norm + '/' === p || norm.startsWith(p));
    if (!modMatch && !isSection) {
      return res.status(400).json({ error: 'New folders can only be created inside an existing section or module.' });
    }
    const parentAbs = path.resolve(__dirname, norm);
    if (!parentAbs.startsWith(DOCS_ROOT + path.sep) || !fsSync.existsSync(parentAbs) || !fsSync.statSync(parentAbs).isDirectory()) {
      return res.status(400).json({ error: "That section doesn't exist." });
    }
    // For a module, the canonical picker sends the exact canonical slug via
    // `subFolder`. Prefer it: display labels like "Settings & Permissions"
    // slugify to "settings-permissions", missing the canonical "-and-".
    const slug = (modMatch && subFolder && isModuleSubfolder(modMatch[1], subFolder))
      ? subFolder
      : cleanLabel.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
    if (!isValidSlug(slug)) {
      return res.status(400).json({ error: 'The folder name must contain at least one letter or number.' });
    }
    const dirAbs = path.join(parentAbs, slug);
    if (fsSync.existsSync(dirAbs)) {
      return res.status(409).json({ error: `A folder called "${cleanLabel}" already exists here.` });
    }

    const readCat = (abs) => {
      try { return JSON.parse(fsSync.readFileSync(path.join(abs, '_category_.json'), 'utf8')); } catch { return null; }
    };
    let maxPos = 0;
    for (const entry of fsSync.readdirSync(parentAbs, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const sib = readCat(path.join(parentAbs, entry.name));
      if (typeof sib?.position === 'number' && sib.position > maxPos) maxPos = sib.position;
    }

    let roles;
    let catRel;
    if (modMatch) {
      const moduleSlug = modMatch[1];
      // Modules use a fixed set of canonical folders - reject custom names so
      // the tree stays uniform and audit-gates.js stays clean. (Sections, the
      // isSection branch below, are unaffected and may have custom folders.)
      if (!isModuleSubfolder(moduleSlug, slug)) {
        return res.status(400).json({
          error: `Modules use a fixed set of folders and "${cleanLabel}" isn't one of them. Choose a standard folder: ${[...CANONICAL_SUBFOLDERS, ...moduleSubSections(moduleSlug).map((x) => x.slug)].join(', ')}.`,
        });
      }
      // Canonical name: the gate audit demands the exact template gate -
      // reuse the canonical scaffolder (template roles + module privilege),
      // which also journals it.
      if (!ensureSubfolderCategory(moduleSlug, slug, req.user?.email)) {
        return res.status(400).json({ error: 'Could not create the standard folder - check the module setup.' });
      }
      roles = subfolderTemplate(moduleSlug, slug)?.roles || ALL_ROLES;
      catRel = `docs/modules/${moduleSlug}/${slug}/_category_.json`;
    } else {
      // Section folder: inherit the section's audience.
      const sectionCat = readCat(parentAbs);
      roles = (Array.isArray(sectionCat?.customProps?.roles) && sectionCat.customProps.roles.length > 0)
        ? sectionCat.customProps.roles
        : ALL_ROLES;
      fsSync.mkdirSync(dirAbs, { recursive: true });
      const category = {
        label: cleanLabel,
        position: maxPos + 1,
        collapsible: true,
        collapsed: true,
        customProps: { roles },
      };
      catRel = `${norm}/${slug}/_category_.json`;
      fsSync.writeFileSync(path.join(dirAbs, '_category_.json'), JSON.stringify(category, null, 2) + '\n', 'utf8');
      journalRecordUpsert(catRel, req.user?.email);
    }

    console.log(`[authoring] created folder ${norm}/${slug} (roles: ${roles.join(',')})`);
    res.json({ ok: true, dir: `${norm}/${slug}`, label: cleanLabel, roles });
  } catch (error) {
    console.error('❌ authoring/folders failed:', error.message);
    res.status(500).json({ error: error.message });
  }
});

/** The full location tree authors can browse / move into: every docs section
 *  (with its sub-folders) plus every module x canonical sub-folder. Labels
 *  come from _category_.json when present, else Title-Cased dirnames. */
app.get('/api/admin/authoring/sections', requireRole('superadmin'), (req, res) => {
  try {
    const titleCase = (s) => s.split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
    const categoryMeta = (dirAbs) => {
      try {
        const cat = JSON.parse(fsSync.readFileSync(path.join(dirAbs, '_category_.json'), 'utf8'));
        const roles = Array.isArray(cat?.customProps?.roles) && cat.customProps.roles.length > 0
          ? cat.customProps.roles
          : null;
        return { label: cat.label || null, position: typeof cat.position === 'number' ? cat.position : null, roles };
      } catch { return { label: null, position: null, roles: null }; }
    };

    const sections = [];
    for (const entry of fsSync.readdirSync(DOCS_ROOT, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (entry.name === 'internal' || entry.name === 'path' || entry.name === 'modules') continue;
      const secAbs = path.join(DOCS_ROOT, entry.name);
      const meta = categoryMeta(secAbs);
      // Audience defaults for the wizard: the folder's own gate roles, then
      // the section's, then everyone. Never empty.
      const sectionRoles = meta.roles || ALL_ROLES;
      const subs = [];
      let hasRootArticles = false;
      for (const child of fsSync.readdirSync(secAbs, { withFileTypes: true })) {
        if (child.isFile() && /\.(md|mdx)$/.test(child.name)) hasRootArticles = true;
        if (child.isDirectory()) {
          const subAbs = path.join(secAbs, child.name);
          const subMeta = categoryMeta(subAbs);
          subs.push({
            dir: `docs/${entry.name}/${child.name}`,
            label: subMeta.label || titleCase(child.name),
            roles: subMeta.roles || sectionRoles,
          });
        }
      }
      subs.sort((a, b) => a.label.localeCompare(b.label));
      sections.push({
        dir: `docs/${entry.name}`,
        label: meta.label || titleCase(entry.name),
        position: meta.position ?? 99,
        kind: 'section',
        allowRoot: hasRootArticles,
        roles: sectionRoles,
        subs,
      });
    }
    sections.sort((a, b) => (a.position - b.position) || a.label.localeCompare(b.label));

    const modules = modulesFromOverviews(loadOverviews())
      .slice()
      .sort((a, b) => a.label.localeCompare(b.label))
      .map((m) => {
        // `exists` distinguishes a leaf that's really there from one this
        // module simply hasn't started yet. All nine are offered either way
        // (that's the canonical template), but the wizard has to know: picking
        // an absent one used to 400 with "Folder not found" at Generate, after
        // the author had already typed their brain dump, with no way back.
        // Declared sections (Authoring Tools' per-tool folders) lead, then the
        // canonical leaves - offered even before they exist, same as leaves.
        const declared = moduleSubSections(m.slug).map((d) => subfolderTemplate(m.slug, d.slug));
        const subs = [...declared, ...SUBFOLDER_TEMPLATE].map((sf) => ({
          dir: `docs/modules/${m.slug}/${sf.slug}`,
          label: sf.label,
          roles: sf.roles,
          exists: fsSync.existsSync(path.join(MODULES_ROOT, m.slug, sf.slug)),
        }));
        // Author-created custom folders (non-canonical, on disk) join the
        // canonical nine, with their own gate's label and roles.
        const modAbs = path.join(MODULES_ROOT, m.slug);
        if (fsSync.existsSync(modAbs)) {
          for (const child of fsSync.readdirSync(modAbs, { withFileTypes: true })) {
            if (!child.isDirectory() || isModuleSubfolder(m.slug, child.name)) continue;
            const meta = categoryMeta(path.join(modAbs, child.name));
            subs.push({
              dir: `docs/modules/${m.slug}/${child.name}`,
              label: meta.label || titleCase(child.name),
              roles: meta.roles || ALL_ROLES,
            });
          }
        }
        return {
          dir: `docs/modules/${m.slug}`,
          label: m.label,
          position: 999,
          kind: 'module',
          allowRoot: false,
          roles: ALL_ROLES,
          subs,
        };
      });

    res.json({ sections: [...sections, ...modules] });
  } catch (error) {
    console.error('❌ authoring/sections failed:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────
// Authoring stats - activity dashboard for author managers.
// ─────────────────────────────────────────────────────────────────────────
// "How many articles were generated in the last 7 days?" and friends.
// Publish history comes from the publish branch's bot commits (message
// prefix "publish: ") - that survives container restarts and is the
// ground truth for what actually went live. Current-state numbers
// (drafts, totals) come from the docs/ tree on disk. GitHub results are
// cached for 10 minutes per window; a GitHub outage degrades to
// disk-only stats instead of failing the endpoint.
const STATS_CACHE_TTL_MS = 10 * 60 * 1000;
// GitHub-degraded payloads get a short TTL: still cached (so an outage can't
// trigger a disk-walk + 30s-timeout storm on every request), but retried soon.
const STATS_DEGRADED_TTL_MS = 60 * 1000;
// History bounds. 5 pages = 500 commits, comfortably more than a 90-day
// window on this branch (~314 commits in the busiest 90 days so far), and a
// backstop against paging forever if the branch ever gets noisy. The detail
// cap bounds the per-commit API calls that follow; when either bites, the
// payload says so rather than quietly reporting a short window.
const STATS_MAX_COMMIT_PAGES = 5;
const STATS_MAX_DETAIL_COMMITS = 250;
const statsCache = new Map();    // days → {ts, payload}
const statsInFlight = new Map(); // days → Promise<payload>, dedupes concurrent recomputes
const statsTtl = (payload) => (payload.github ? STATS_CACHE_TTL_MS : STATS_DEGRADED_TTL_MS);

async function computeAuthoringStats(days) {
    const titleCase = (s) => s.split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
    const sinceIso = new Date(Date.now() - days * 86400000).toISOString();

    // ── Current state from disk ──
    let totalArticles = 0;
    let totalDrafts = 0;
    // Every draft on disk, not just ones touched inside the window. This
    // list answers the same question as the "Drafts in progress (now)"
    // tile it sits under, so it has to count the same things. Filtering it
    // by `last_update.date` used to hide most of them: unpublishing a live
    // article sets draft:true WITHOUT restamping last_update, so an article
    // pulled today still carries its original publication date and fell
    // outside every window - tile said 3, table showed 0 rows.
    const draftsOnDisk = [];
    function walkDisk(dir) {
      for (const entry of fsSync.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, entry.name);
        if (entry.isDirectory()) walkDisk(p);
        else if (entry.isFile() && /\.(md|mdx)$/.test(entry.name)) {
          totalArticles += 1;
          const text = fsSync.readFileSync(p, 'utf8');
          if (/^draft:\s*true\b/m.test(text)) {
            totalDrafts += 1;
            const d = /^\s*date:\s*(\S+)/m.exec(text);
            const t = /^title:\s*["']?(.+?)["']?\s*$/m.exec(text);
            const au = /^\s*author:\s*["']?(.+?)["']?\s*$/m.exec(text);
            draftsOnDisk.push({
              path: path.relative(__dirname, p),
              title: t ? t[1] : entry.name,
              author: au ? au[1] : null,
              date: d ? d[1].slice(0, 10) : null,
            });
          }
        }
      }
    }
    for (const entry of fsSync.readdirSync(DOCS_ROOT, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (entry.name === 'internal' || entry.name === 'path') continue;
      walkDisk(path.join(DOCS_ROOT, entry.name));
    }

    // ── Publish history from the publish branch ──
    let github = true;
    let githubError = null;
    const perDay = new Map();      // YYYY-MM-DD → {created, updated}
    const createdRels = new Map(); // rel → first commit date
    const updatedRels = new Map();
    const deletedRels = new Set();
    let imagesAdded = 0;
    let commitsTruncated = false;   // history was capped, numbers are a floor
    let coversSince = null;         // oldest day the publish history actually reaches
    const deployBatches = [];
    try {
      // Page through the window. `/commits` returns newest-first, 100 per
      // page - a single unpaginated call silently dropped everything past
      // the 100th commit, which on a busy branch is ~3 weeks. The 30- and
      // 90-day views then reported the same truncated ~3 weeks as the
      // 7-day one, with no hint on screen that history was missing.
      const allCommits = [];
      for (let page = 1; page <= STATS_MAX_COMMIT_PAGES; page += 1) {
        const resp = await ghGet(
          `/commits?sha=${GIT_PUBLISH_BRANCH}&since=${encodeURIComponent(sinceIso)}`
          + `&per_page=100&page=${page}`
        );
        const batch = resp.data || [];
        allCommits.push(...batch);
        if (batch.length < 100) break;
        if (page === STATS_MAX_COMMIT_PAGES) commitsTruncated = true;
      }
      const allPublish = allCommits.filter((c) => /^publish: /.test(c.commit?.message || ''));
      // Detail fetches are one API call each, so they stay bounded. When the
      // bound bites we keep the NEWEST commits and tell the client how far
      // back the numbers actually reach - see `coverage` in the payload.
      const publishCommits = allPublish.slice(0, STATS_MAX_DETAIL_COMMITS);
      if (publishCommits.length < allPublish.length) commitsTruncated = true;
      coversSince = publishCommits.length
        ? (publishCommits[publishCommits.length - 1].commit.committer?.date
           || publishCommits[publishCommits.length - 1].commit.author?.date || '').slice(0, 10)
        : null;
      // Hand-committed articles (a human pushing a new doc straight to main)
      // never appear in publish commits, so they used to be invisible to the
      // "created" count - and when later published through the wizard they
      // showed up as "updated" forever. Scan non-merge, non-publish commits
      // for docs additions too. Merges are skipped: their file list repeats
      // the publish commits they merge in, which would double-count.
      const publishShas = new Set(publishCommits.map((c) => c.sha));
      const manualCommits = allCommits
        .filter((c) => !publishShas.has(c.sha)
          && !/^publish: /.test(c.commit?.message || '')
          && (c.parents || []).length < 2)
        .slice(0, Math.max(0, STATS_MAX_DETAIL_COMMITS - publishCommits.length));
      // Oldest first so "created then edited later" attributes correctly.
      const scanCommits = [...publishCommits.map((c) => ({c, isPublish: true})),
                           ...manualCommits.map((c) => ({c, isPublish: false}))]
        .sort((a, b) => String(a.c.commit.committer?.date || '').localeCompare(String(b.c.commit.committer?.date || '')));
      // Fetch commit details in parallel batches - done sequentially this
      // was ~0.5s per commit and dominated first-load latency (20+ commits
      // in a busy week meant a 10-15s wait for the dashboard).
      const detailBySha = new Map();
      const DETAIL_BATCH = 8;
      for (let i = 0; i < scanCommits.length; i += DETAIL_BATCH) {
        const chunk = scanCommits.slice(i, i + DETAIL_BATCH);
        const resolved = await Promise.all(chunk.map(({c}) => ghGet(`/commits/${c.sha}`)));
        chunk.forEach(({c}, j) => detailBySha.set(c.sha, resolved[j]));
      }
      // A patch that removes `draft: true` (without re-adding it) is the
      // article's first publication - count it as created, not updated.
      const flipsDraftOff = (patch) => typeof patch === 'string'
        && /^-draft:\s*true\b/m.test(patch) && !/^\+draft:\s*true\b/m.test(patch);
      const addsAsDraft = (patch) => typeof patch === 'string' && /^\+draft:\s*true\b/m.test(patch);
      for (const {c, isPublish} of scanCommits) {
        const detail = detailBySha.get(c.sha);
        const date = (c.commit.committer?.date || c.commit.author?.date || '').slice(0, 10);
        if (!perDay.has(date)) perDay.set(date, { created: 0, updated: 0 });
        const day = perDay.get(date);
        const batch = { sha: c.sha.slice(0, 7), date, created: 0, updated: 0, deleted: 0, images: 0 };
        for (const f of detail.data.files || []) {
          const rel = f.filename;
          if (isPublish && /^static\/img\/helpscout\/authored\//.test(rel) && f.status === 'added') {
            imagesAdded += 1;
            batch.images += 1;
          }
          if (!/^docs\/.+\.(md|mdx)$/i.test(rel)) continue;
          if (!isPublish) {
            // Manual commits contribute only creations (a new doc that is
            // not draft:true went live with this push). Their edits/deletes
            // stay out of the deploy-centric numbers.
            if (f.status === 'added' && !addsAsDraft(f.patch) && !createdRels.has(rel)) {
              createdRels.set(rel, date);
              day.created += 1;
            }
            continue;
          }
          if (f.status === 'added') {
            createdRels.set(rel, date);
            updatedRels.delete(rel);
            day.created += 1;
            batch.created += 1;
          } else if (f.status === 'removed') {
            deletedRels.add(rel);
            batch.deleted += 1;
          } else if (flipsDraftOff(f.patch) && !createdRels.has(rel)) {
            // First publication of a pre-existing draft file. Earlier
            // in-window edits to the draft stop counting as updates.
            createdRels.set(rel, date);
            updatedRels.delete(rel);
            day.created += 1;
            batch.created += 1;
          } else {
            // modified / renamed. A file created earlier in this window
            // counts as created, not double-counted as an update.
            if (!createdRels.has(rel)) {
              updatedRels.set(rel, date);
              day.updated += 1;
              batch.updated += 1;
            }
          }
        }
        if (isPublish) deployBatches.push(batch);
      }
      deployBatches.reverse(); // newest first for display
    } catch (e) {
      github = false;
      githubError = e.response?.status ? `GitHub API error ${e.response.status}` : e.message;
      console.error('❌ authoring/stats GitHub fetch failed:', githubError);
    }

    // ── Attribution: author + title from current disk frontmatter ──
    const overviews = loadOverviews();
    const sectionLabel = (rel) => {
      const parts = rel.split('/');
      if (parts[1] === 'modules' && parts[2]) {
        return overviews.modules?.[parts[2]]?.label || titleCase(parts[2]);
      }
      const secAbs = path.join(DOCS_ROOT, parts[1] || '');
      try {
        const cat = JSON.parse(fsSync.readFileSync(path.join(secAbs, '_category_.json'), 'utf8'));
        if (cat.label) return cat.label;
      } catch {/* fall through */}
      return titleCase(parts[1] || 'unknown');
    };
    const describe = (rel, date) => {
      const abs = path.join(__dirname, rel);
      let title = path.basename(rel).replace(/\.(md|mdx)$/, '');
      let author = null;
      try {
        const text = fsSync.readFileSync(abs, 'utf8');
        const t = /^title:\s*["']?(.+?)["']?\s*$/m.exec(text);
        const au = /^\s*author:\s*["']?(.+?)["']?\s*$/m.exec(text);
        if (t) title = t[1];
        if (au) author = au[1];
      } catch {/* deleted or moved since - keep basename */}
      return { path: rel, title, author, section: sectionLabel(rel), date };
    };
    const createdList = [...createdRels].map(([rel, date]) => describe(rel, date));
    const updatedList = [...updatedRels].map(([rel, date]) => describe(rel, date));

    const perAuthor = new Map();
    for (const a of createdList) {
      const key = a.author || 'Unknown';
      if (!perAuthor.has(key)) perAuthor.set(key, { author: key, created: 0, updated: 0 });
      perAuthor.get(key).created += 1;
    }
    for (const a of updatedList) {
      const key = a.author || 'Unknown';
      if (!perAuthor.has(key)) perAuthor.set(key, { author: key, created: 0, updated: 0 });
      perAuthor.get(key).updated += 1;
    }
    const perSection = new Map();
    for (const a of createdList) {
      if (!perSection.has(a.section)) perSection.set(a.section, { section: a.section, created: 0, updated: 0 });
      perSection.get(a.section).created += 1;
    }
    for (const a of updatedList) {
      if (!perSection.has(a.section)) perSection.set(a.section, { section: a.section, created: 0, updated: 0 });
      perSection.get(a.section).updated += 1;
    }

    // Fill every day in the window so the chart has a continuous axis.
    const perDayFilled = [];
    for (let i = days - 1; i >= 0; i -= 1) {
      const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
      const v = perDay.get(d) || { created: 0, updated: 0 };
      perDayFilled.push({ date: d, created: v.created, updated: v.updated });
    }

    const payload = {
      days,
      generatedAt: new Date().toISOString(),
      github,
      githubError,
      // Honest reporting of what the numbers below actually cover. When
      // `truncated` is true the window ran past our history bounds and every
      // count is a floor, not a total.
      coverage: {
        truncated: commitsTruncated,
        since: coversSince,
        deploysCounted: deployBatches.length,
      },
      totals: {
        articles: totalArticles,
        published: totalArticles - totalDrafts,
        drafts: totalDrafts,
      },
      window: {
        created: createdRels.size,
        updated: updatedRels.size,
        deleted: deletedRels.size,
        imagesAdded,
        deploys: deployBatches.length,
        perDay: perDayFilled,
        perAuthor: [...perAuthor.values()].sort((a, b) => (b.created + b.updated) - (a.created + a.updated)),
        perSection: [...perSection.values()].sort((a, b) => (b.created + b.updated) - (a.created + a.updated)),
        createdArticles: createdList.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 50),
        draftsInProgress: draftsOnDisk
          .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
          .slice(0, 50),
        deployBatches: deployBatches.slice(0, 60),
      },
      queue: {
        size: deployQueue.size,
        lastDeployTs,
      },
    };
    return payload;
}

app.get('/api/admin/authoring/stats', requireRole('superadmin'), async (req, res) => {
  try {
    const days = Math.min(90, Math.max(1, parseInt(req.query.days, 10) || 7));
    const cached = statsCache.get(days);
    if (cached && Date.now() - cached.ts < statsTtl(cached.payload)) {
      return res.json(cached.payload);
    }
    // One recompute per window at a time - a second visitor while a
    // recompute is running awaits the same promise instead of doubling
    // the GitHub traffic.
    const kick = () => {
      let p = statsInFlight.get(days);
      if (!p) {
        p = computeAuthoringStats(days)
          .then((payload) => {
            statsCache.set(days, { ts: Date.now(), payload });
            return payload;
          })
          .finally(() => statsInFlight.delete(days));
        statsInFlight.set(days, p);
      }
      return p;
    };
    if (cached) {
      // Stale-while-refresh: serve the expired copy instantly and rebuild
      // in the background, so only the very first visitor ever waits.
      kick().catch((e) => console.warn('[stats] background refresh failed:', e.message));
      return res.json({ ...cached.payload, stale: true });
    }
    res.json(await kick());
  } catch (error) {
    console.error('❌ authoring/stats failed:', error.message);
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/admin/authoring/modules', requireRole('superadmin'), (req, res) => {
  try {
    const { slug, label, description } = req.body || {};
    let { privilege, anyPrivilege } = req.body || {};
    if (!isValidSlug(slug)) {
      return res.status(400).json({ error: 'slug must be kebab-case (a-z, 0-9, hyphen)' });
    }
    // Authors sometimes type the label in quotes ("Audio Labs"), which then
    // renders literally in the sidebar and overview card.
    const labelTrim = typeof label === 'string'
      ? label.trim().replace(/^["'“‘]+|["'”’]+$/g, '').trim()
      : '';
    if (!labelTrim) {
      return res.status(400).json({ error: 'label required' });
    }
    if (Array.isArray(anyPrivilege)) {
      const known = loadKnownPrivileges().privileges || [];
      anyPrivilege = anyPrivilege.map((k) => (typeof k === 'string' && canonicalPrivilegeKey(k, known)) || k);
    }

    const overviews = loadOverviews();
    if (overviews.modules && overviews.modules[slug]) {
      return res.status(409).json({ error: `Module slug "${slug}" already exists in overviews.json` });
    }
    if (fsSync.existsSync(path.join(MODULES_ROOT, slug))) {
      return res.status(409).json({ error: `docs/modules/${slug}/ already exists on disk` });
    }

    let privilegeAdded = false;
    let novelPrivilege = null;
    let privilegeCorrected = null;
    if (privilege && typeof privilege === 'string' && privilege.trim()) {
      const privDoc = loadKnownPrivileges();
      const list = privDoc.privileges || [];
      // LMS privilege keys are camelCase and authors type them by hand.
      // A case-insensitive match against the known list is a typo for the
      // canonical key, not a new privilege - "authoringtools" once minted
      // a novel key beside the real "authoringTools" and gated a whole
      // module on a privilege no org has.
      const canonical = canonicalPrivilegeKey(privilege, list);
      if (canonical && canonical !== privilege) {
        privilegeCorrected = { from: privilege, to: canonical };
        privilege = canonical;
        console.log(`[authoring] privilege key auto-corrected: "${privilegeCorrected.from}" → "${canonical}"`);
      }
      if (!list.includes(privilege)) {
        list.push(privilege);
        list.sort((a, b) => a.localeCompare(b));
        privDoc.privileges = list;
        saveKnownPrivileges(privDoc);
        privilegeAdded = true;
        novelPrivilege = privilege;
      }
    }

    const position = maxModulePositionOnDisk() + 10 || 10;
    const tagline = (description && String(description).trim()) || `${labelTrim} - SmartWinnr module.`;

    const written = writeModuleSkeleton({
      slug,
      label: labelTrim,
      privilege: privilege || undefined,
      anyPrivilege: Array.isArray(anyPrivilege) && anyPrivilege.length ? anyPrivilege : undefined,
      position,
      tagline,
    });

    // Append to overviews.json AFTER the skeleton writes succeed - that way
    // a half-written skeleton doesn't leave a dangling overviews entry.
    overviews.modules = overviews.modules || {};
    const entry = {
      label: labelTrim,
      tagline,
      description: tagline,
      keyFeatures: [],
      who: '',
      ctaEmail: 'admin@your-org.com',
    };
    if (privilege) entry.privilege = privilege;
    if (Array.isArray(anyPrivilege) && anyPrivilege.length) entry.anyPrivilege = anyPrivilege;
    overviews.modules[slug] = entry;
    saveOverviews(overviews);

    // These two files must ship with the module's gates: the repo's
    // prebuild validates every _category_.json privilege key against
    // data/known-privileges.json, and the module landing reads
    // static/module-overviews.json. The journal alone made them durable
    // but never put them in the deploy queue, so the first publish from
    // a new module hard-failed CI on the unknown privilege key.
    if (privilegeAdded) enqueueUpsert('data/known-privileges.json');
    enqueueUpsert('static/module-overviews.json');
    // ...and so must the skeleton itself. writeModuleSkeleton journals the
    // module-root _category_.json + index.mdx, but journaling only makes them
    // survive a restart - it doesn't ship them. /publish carries the article
    // and its SUB-folder gate only, so the first publish from a new module
    // used to leave /modules/<slug> a 404 on the live site while the tile in
    // module-overviews.json (which did ship) advertised it.
    for (const rel of written) enqueueUpsert(rel);
    pendingModuleAdds.add(slug);
    persistDeployState();

    res.json({ ok: true, slug, privilegeAdded, novelPrivilege, privilegeCorrected, paths: written });
  } catch (error) {
    console.error('❌ authoring/modules POST failed:', error.message);
    res.status(400).json({ error: error.message });
  }
});

// Error handling middleware
app.use((error, req, res, next) => {
  console.error('❌ Unhandled error:', error);
  res.status(500).json({ 
    error: 'Internal server error',
    message: 'Something went wrong'
  });
});

// Serve static files from Docusaurus build
const buildPath = path.join(__dirname, 'build');
const fs = require('fs');

// URL-guard middleware: enforce role/privilege gates server-side so a hand-typed
// URL can't bypass the swizzled sidebar. The gate table is emitted by
// plugins/access-gate-emit.js at build time → build/doc-gates.json.
// Falls open if the file is missing (dev with no build, or a build that ran
// before the plugin was added) so we don't break local dev.
let docGates = null;
try {
  const gatesPath = path.join(buildPath, 'doc-gates.json');
  if (fs.existsSync(gatesPath)) {
    docGates = JSON.parse(fs.readFileSync(gatesPath, 'utf8'));
    console.log(
      `🔐 doc-gates.json loaded: ${docGates.prefixes.length} prefix gates, ` +
        `${Object.keys(docGates.exact).length} article gates`
    );
  } else {
    console.log('🔓 doc-gates.json absent - URL guard inactive (build first to enable)');
  }
} catch (e) {
  console.error('⚠️  Failed to load doc-gates.json - URL guard inactive:', e.message);
}

/**
 * Collect EVERY gate that applies to a URL - the exact frontmatter gate plus
 * every ancestor-category prefix gate - and AND-combine them. This matches
 * directory-permission semantics (Unix-style): a deeply-nested article is
 * only accessible when each ancestor allows the viewer.
 *
 * Without this, an article whose frontmatter sets `customProps.roles: [user]`
 * would be reachable even if its parent module requires the `quiz` privilege.
 * The longest-prefix-only lookup let exactly that bug ship.
 */
function lookupGates(reqPath) {
  if (!docGates) return [];
  const normalized = reqPath.replace(/\/+$/, '') || '/';
  const gates = [];
  if (docGates.exact[normalized]) gates.push(docGates.exact[normalized]);
  for (const {prefix, gate} of docGates.prefixes) {
    if (normalized === prefix || normalized.startsWith(prefix + '/')) {
      gates.push(gate);
    }
  }
  return gates;
}

/**
 * URL-guard semantics reused for non-route surfaces (vector search results,
 * chatbot RAG context, chatbot citations). Same AND-of-all-matching-gates
 * logic as the middleware below, so what we feed the LLM and surface as a
 * link stays consistent with what the site would actually serve.
 *
 * Falls open when docGates is absent (mirrors the URL guard) so dev runs
 * without a build still work.
 */
function isUrlAllowedForUser(url, user) {
  if (!docGates) return true;
  const gates = lookupGates(url);
  for (const g of gates) {
    if (!isAllowed(g, user)) return false;
  }
  return true;
}

/**
 * Last line of defense against linking a user to a 404.
 *
 * A URL stored in ChromaDB is only as good as the indexer run that wrote it:
 * an article re-slugged, moved, or deleted since then leaves a vector pointing
 * at a route that no longer exists (the original bug: the indexer derived URLs
 * from file paths, so every article whose frontmatter `slug` differed from its
 * filename was cited as a dead link). Rather than trust the stored value, we
 * re-resolve it against the live docs tree, repair it through
 * data/redirects.json when the article simply moved, and return null when
 * nothing resolves - callers then drop the link instead of shipping the 404.
 *
 * A non-empty warn log here means the vector index has drifted from docs/ and
 * `npm run index-internal` is overdue.
 */
function resolveCitationUrl(url, source) {
  if (!url) return null;
  try {
    const index = docRoutes.getRouteIndex(__dirname);
    const live = resolveLiveUrl(url, index);
    if (!live) {
      console.warn(`⚠️  [citations] dropping dead URL ${url}${source ? ` (from ${source})` : ''} - reindex docs/`);
      return null;
    }
    if (live !== url) {
      console.log(`↪️  [citations] repaired ${url} → ${live}`);
    }
    return live;
  } catch (e) {
    // Never let route resolution break search or chat - fall back to the
    // stored value, which is what shipped before this check existed.
    console.error('⚠️  [citations] route resolution failed:', e.message);
    return url;
  }
}

app.use((req, res, next) => {
  if (req.path.startsWith('/api/') || req.path.startsWith('/auth/')) return next();
  const gates = lookupGates(req.path);
  if (gates.length === 0) return next();
  // AND semantics: every gate along the path must allow the viewer.
  const blocked = gates.some((gate) => !isAllowed(gate, req.user));
  if (!blocked) return next();
  // 403 with a friendly fallback page if one exists.
  const forbidden = path.join(buildPath, '403.html');
  if (fs.existsSync(forbidden)) {
    return res.status(403).sendFile(forbidden);
  }
  return res
    .status(403)
    .send('Forbidden - this section is not available for your role or organization.');
});

// Serve newly uploaded authoring screenshots immediately from `static/`
// without waiting for a rebuild. The upload endpoint writes here; on the
// next `npm run build`, Docusaurus copies the same file into `build/`.
// Mount BEFORE the main `build/` static so freshly uploaded images win
// over any stale build artifact with the same name.
app.use(
  '/img/helpscout/authored',
  express.static(IMAGE_ROOT, {fallthrough: true})
);

app.use(express.static(buildPath));

// Handle client-side routing for non-API routes. Docusaurus pre-builds an
// index.html under every doc dir (e.g. build/overview/index.html), so the
// fallback chain is: <path>/index.html → 404.html → build/home/index.html → 503.
// This prevents a missing/partial build from crashing the auth flow.
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) {
    return next();
  }

  const page = path.join(buildPath, req.path, 'index.html');
  if (fs.existsSync(page)) {
    return res.sendFile(page);
  }

  // Unknown path. Docusaurus emits an index.html for every real route, so
  // there is nothing to serve here - answer 404, with the built 404 page.
  // Falling back to build/index.html (as this used to) returned HTTP 200 with
  // the site shell for every bad URL, which made the 404 page unreachable and
  // told crawlers and uptime checks that broken links were fine.
  const notFound = path.join(buildPath, '404.html');
  if (fs.existsSync(notFound)) {
    return res.status(404).sendFile(notFound);
  }

  // No 404 page (partial build) - serve the shell so the auth flow still works.
  // The homepage is /home (bare / is a 301 to marketing and is not built), so
  // the shell lives at build/home/index.html.
  const shell = path.join(buildPath, 'home', 'index.html');
  if (fs.existsSync(shell)) {
    return res.status(404).sendFile(shell);
  }

  return res.status(503).json({
    error: 'Build missing or incomplete. Run `npm run build` and restart the server.',
  });
});

// 404 handler for API routes only
app.use('/api/*', (req, res) => {
  res.status(404).json({ error: 'API endpoint not found' });
});

// Start server
app.listen(PORT, '0.0.0.0', () => {
  console.log(`✅ SmartWinnr Help Center running on http://0.0.0.0:${PORT}`);
  console.log(`📊 Health check: http://localhost:${PORT}/api/health`);
  console.log(`💬 Chat endpoint: http://localhost:${PORT}/api/chat`);
  console.log(`📚 Documentation: http://localhost:${PORT}/`);
  console.log(`🧠 LLM models - ${describeLlmModels(LLM_MODELS)}`);
  console.log('');
  console.log('🎉 No more CORS issues - ChatBot API is now integrated!');

  // Post-boot indexing keeps ChromaDB in sync with the docs the deploy just
  // shipped. But the child process hashes every doc and hammers the shared
  // CPU/disk - launched at boot it starved the authoring endpoints (a
  // 0.3s drafts listing took 25s+ right after every deploy). So: wait out
  // the boot rush, then run the scan at the lowest CPU priority. Set
  // RUN_INDEXER=false to disable entirely (e.g. local dev with no Chroma).
  if (process.env.RUN_INDEXER === 'false') {
    console.log('🗂️  Internal indexer disabled (RUN_INDEXER=false)');
  } else {
    // Short head start only - the indexer is paced (INDEXER_EMBED_DELAY_MS)
    // so it's gentle from the first call; starting early means finishing
    // early. A long delay just moved the work into the minutes when authors
    // reopen the site to check their deploy.
    const INDEXER_DELAY_MS = parseInt(process.env.INDEXER_DELAY_MS, 10) || 15000;
    console.log(`🗂️  Internal indexer scheduled in ${Math.round(INDEXER_DELAY_MS / 1000)}s (incremental)`);
    // Boot runs are ALWAYS incremental: a FORCE_FULL_REINDEX=true left in the
    // service env would re-embed all ~316 docs on every deploy - minutes of
    // sequential OpenAI calls hammering this same process while authors use
    // the site. Manual `npm run index-internal` still honors the flag.
    const indexerEnv = { ...process.env };
    delete indexerEnv.FORCE_FULL_REINDEX;
    setTimeout(() => {
      const indexer = spawn('nice', ['-n', '19', 'node', 'scripts/internal-indexer.js'], {
        stdio: 'inherit',
        env: indexerEnv
      });
      indexer.on('error', (err) => {
        // `nice` missing (some minimal images) - fall back to a plain spawn.
        console.warn(`⚠️ nice unavailable (${err.message}), running indexer at normal priority`);
        spawn('node', ['scripts/internal-indexer.js'], { stdio: 'inherit', env: indexerEnv })
          .on('exit', (code) => {
            console.log(code === 0 ? '✅ Internal indexer completed successfully' : `❌ Internal indexer exited with code ${code}`);
          });
      });
      indexer.on('exit', (code) => {
        if (code === 0) {
          console.log('✅ Internal indexer completed successfully');
        } else if (code !== null) {
          console.error(`❌ Internal indexer exited with code ${code}`);
        }
      });
    }, INDEXER_DELAY_MS);
  }
});

// Graceful shutdown: Railway sends SIGTERM on every redeploy/restart. A save
// made inside the journal's debounce window would otherwise die with the
// container - flush it (best-effort, hard 8s cap so shutdown can't hang).
let shuttingDown = false;
async function gracefulShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received, shutting down`);
  try {
    persistDeployState();
    if (JOURNAL_ENABLED && (journalDirty.size > 0 || journalFlushTimer)) {
      if (journalFlushTimer) { clearTimeout(journalFlushTimer); journalFlushTimer = null; }
      console.log(`[journal] final flush before exit (${journalDirty.size} dirty file(s))`);
      await Promise.race([
        journalChain.then(() => journalFlushOnce()).catch((e) => console.error('[journal] final flush failed:', e.message)),
        new Promise((resolve) => setTimeout(resolve, 8000)),
      ]);
    }
  } catch (e) {
    console.error('shutdown cleanup failed:', e.message);
  }
  process.exit(0);
}
process.on('SIGTERM', () => { gracefulShutdown('SIGTERM'); });
process.on('SIGINT', () => { gracefulShutdown('SIGINT'); });