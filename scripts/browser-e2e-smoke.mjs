#!/usr/bin/env node
// browser-e2e-smoke.mjs — headless-Chromium UI smoke with deterministic API mocks.
//
// Pre-tag reference check for .forgejo/release-profile.yml
// (pre_release.reference_checks → browser-e2e). It builds and starts a local
// hayari instance with a throwaway database, then drives the Web UI in headless
// Chromium. All /api/* responses are mocked in the browser, so the check needs
// no external feeds, no real article data, and leaves no state behind. The
// login page and static assets (HTML/CSS/JS) are served by the real binary so
// missing or broken assets are detected.
//
// Usage: node scripts/browser-e2e-smoke.mjs   (via scripts/browser-e2e-smoke.sh)

import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

const USER = 'e2e-user';
const PASS = 'e2e-password';
const ASSETS = [
  '/stylesheets/base.css',
  '/stylesheets/app.css',
  '/javascripts/api.js',
  '/javascripts/key.js',
  '/javascripts/app.js',
];

function resolvePlaywright() {
  const candidates = process.env.PLAYWRIGHT_MODULE
    ? [process.env.PLAYWRIGHT_MODULE, 'playwright']
    : ['playwright'];
  for (const candidate of candidates) {
    try {
      return require(candidate);
    } catch {
      // try the next candidate
    }
  }
  console.error('browser-e2e: playwright not found.');
  console.error('Set PLAYWRIGHT_MODULE to the installed playwright module path.');
  process.exit(1);
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function waitFor(fn, message, timeoutMs = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await fn()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`timeout waiting for: ${message}`);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

// ── Deterministic fixtures ─────────────────────────────────────────────────
const now = Date.now();

function makeItem(id, feedId) {
  return {
    id,
    feed_id: feedId,
    guid: `guid-${id}`,
    title: `Sample article ${id} with a headline long enough to wrap`,
    title_translation_state: 'pending',
    link: `https://example.invalid/article/${id}`,
    date: new Date(now - id * 3600e3).toISOString(),
    content: `<p id="body-${id}">Body of article ${id}. Here is a <a href="https://example.invalid/">link</a> and a <a href="#body-${id}">jump</a>.</p>`,
    author: 'E2E Author',
    status: id % 2 === 1 ? 'unread' : 'read',
    starred: id === 107,
    image: null,
  };
}

const feed1Items = Array.from({ length: 45 }, (_, i) => makeItem(100 + i, 1));
const feed2Items = Array.from({ length: 3 }, (_, i) => makeItem(200 + i, 2));
const allItems = [...feed1Items, ...feed2Items];

const FOLDERS = [
  { id: 10, title: 'Tech News', is_expanded: true },
  { id: 2, title: 'Empty Folder', is_expanded: true },
];
const ICON = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIxNiIgaGVpZ2h0PSIxNiI+PHJlY3Qgd2lkdGg9IjE2IiBoZWlnaHQ9IjE2IiByeD0iMyIgZmlsbD0iIzAxNzJhZCIvPjwvc3ZnPg==';
const ICON_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" rx="3" fill="#0172ad"/></svg>';
const FEEDS = [
  {
    id: 1, folder_id: 10, title: 'Alpha Feed',
    feed_url: 'https://example.invalid/alpha.xml', site_url: 'https://example.invalid/',
    icon: ICON, last_refreshed: null, title_filter_keywords: '',
  },
  {
    id: 2, folder_id: null, title: 'Beta Feed',
    feed_url: 'https://example.invalid/beta.xml', site_url: 'https://example.invalid/',
    icon: ICON, last_refreshed: null, title_filter_keywords: '',
  },
];

async function main() {
  const { chromium } = resolvePlaywright();
  const tmp = mkdtempSync(join(tmpdir(), 'hayari-browser-e2e-'));
  let server;
  let browser;

  try {
    // Build and start the binary under test.
    const build = spawnSync('go', ['build', '-o', join(tmp, 'hayari'), './cmd/hayari'], {
      cwd: repoRoot,
      stdio: 'inherit',
    });
    assert(build.status === 0, 'go build failed');

    const port = await freePort();
    const base = `http://127.0.0.1:${port}`;
    server = spawn(
      join(tmp, 'hayari'),
      ['--addr', `127.0.0.1:${port}`, '--db', join(tmp, 'hayari.db'), '--user', USER, '--pass', PASS],
      { stdio: 'ignore' },
    );
    await waitFor(async () => {
      try {
        const res = await fetch(`${base}/healthz`);
        return res.ok;
      } catch {
        return false;
      }
    }, 'server /healthz');

    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });

    const errors = [];
    const badResponses = [];
    const assetStatus = new Map();
    const apiCalls = [];
    const feeds = [...FEEDS];
    const detailGates = new Map();
    const retryDetailPath = '/api/items/102';
    let refreshRunning = false;
    let articleRevision = 0;
    const translationStatus = { running: false, revision: 0 };
    let firstPageGate;
    let nextPageGate;
    let listResponseGate;
    const refreshChanges = [];
    let deltaResponseGate;
    let markAllGate;
    let markAllResponseGate;
    const inScope = q => allItems.filter(item => {
      if (q.has('feed_id') && item.feed_id !== Number(q.get('feed_id'))) return false;
      const feed = feeds.find(feed => feed.id === item.feed_id);
      return !q.has('folder_id') || feed?.folder_id === Number(q.get('folder_id'));
    });
    let readGate;
    let unreadGate;
    let failNextRead = false;
    let failNextFolders = false;
    let sawReadFailure = false;
    let translationStatusGate;
    let translatedSearchGate;
    page.on('console', (msg) => {
      if (msg.type() !== 'error') return;
      if ([`${base}${retryDetailPath}`, `${base}/api/folders`].includes(msg.location().url) && msg.text().includes('503')) return;
      if (msg.text().startsWith('set item status:') && msg.text().includes('PUT /api/items/102 → 503')) {
        sawReadFailure = true;
        return;
      }
      errors.push(msg.text());
    });
    page.on('pageerror', (err) => errors.push(String(err)));
    page.on('response', (res) => {
      const { pathname } = new URL(res.url());
      if (res.status() >= 400 && !(res.status() === 503 && [retryDetailPath, '/api/folders'].includes(pathname))) {
        badResponses.push(`${res.status()} ${pathname}`);
      }
      if (pathname.startsWith('/stylesheets/') || pathname.startsWith('/javascripts/')) {
        assetStatus.set(pathname, res.status());
      }
    });

    await page.route('**/api/**', async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname;
      apiCalls.push({ method: req.method(), path, search: url.search });
      const ok = (body) => route.fulfill({
        status: 200, contentType: 'application/json', body: JSON.stringify(body),
      });
      const noContent = () => route.fulfill({ status: 204, body: '' });

      if (path === '/api/status') {
        if (translationStatusGate) await translationStatusGate;
        return ok({ running: refreshRunning, article_revision: articleRevision, version: 'e2e', title_translations: translationStatus });
      }
      if (path === '/api/capabilities') return ok({ title_translation: true });
      if (path === '/api/settings') {
        return req.method() === 'PUT'
          ? noContent()
          : ok({ theme: 'light', font_size: 'medium', refresh_rate: '30', item_max_age_days: '30' });
      }
      if (path === '/api/folders' && failNextFolders) {
        failNextFolders = false;
        return route.fulfill({ status: 503, body: '' });
      }
      if (path === '/api/folders') return ok(FOLDERS);
      if (path === '/api/feeds/find') return ok([]);
      if (path === '/api/feeds') {
        if (req.method() === 'POST') {
          const feed = { id: 3, title: 'New empty feed', feed_url: req.postDataJSON().url };
          feeds.push(feed);
          return ok(feed);
        }
        return ok(url.searchParams.get('include_icon') === '0' ? feeds.map(feed => ({ ...feed, icon: null })) : feeds);
      }
      if (path === '/api/feeds/refresh' && req.method() === 'POST') {
        refreshRunning = true;
        return route.fulfill({
          status: 202, contentType: 'application/json', body: JSON.stringify({ article_revision: articleRevision }),
        });
      }
      if (path === '/api/feeds/1/title-translations' && req.method() === 'POST') {
        translationStatus.running = true;
        return route.fulfill({
          status: 202, contentType: 'application/json', body: JSON.stringify({ accepted: 4 }),
        });
      }
      if (path === '/api/stats') {
        const unread = {};
        const starred = {};
        for (const item of allItems) {
          if (item.status === 'unread') unread[item.feed_id] = (unread[item.feed_id] || 0) + 1;
          if (item.starred) starred[item.feed_id] = (starred[item.feed_id] || 0) + 1;
        }
        return ok({ unread, starred });
      }
      if (/^\/api\/feeds\/\d+\/icon$/.test(path)) {
        return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: ICON_SVG });
      }
      const delta = path === '/api/items/refresh' && req.method() === 'POST';
      if ((path === '/api/items' && req.method() === 'GET') || delta) {
        const q = url.searchParams;
        if (nextPageGate && q.has('cursor')) await nextPageGate;
        if (firstPageGate && !q.has('cursor')) await firstPageGate;
        if (translatedSearchGate && q.get('search') && Number(q.get('limit')) > 40) {
          await translatedSearchGate;
        }
        let items = inScope(q);
        if (q.get('status') === 'unread') items = items.filter((it) => it.status === 'unread');
        if (q.get('starred') === 'true') items = items.filter((it) => it.starred);
        const search = q.get('search');
        if (search) items = items.filter((it) => it.title.includes(search) || it.translated_title?.includes(search));
        const cursor = Number(q.get('cursor') || 0);
        const offset = Number(q.get('offset') || 0);
        // Fixture IDs increase as dates get older.
        const remaining = items.filter((it) => it.id > cursor).slice(offset);
        const known = delta ? req.postDataJSON() : [];
        const tail = known.findLast(old => allItems.some(item => item.id === old.id))?.id;
        const limit = Math.max(Number(q.get('limit') || 40), remaining.filter(item => item.id <= tail).length);
        const nextCursor = remaining.length > limit ? String(remaining[limit - 1].id) : undefined;
        const pageItems = remaining.slice(0, limit);
        const changes = pageItems.filter(item => !known.some(old =>
          old.id === item.id && (old.status || 'unread') === item.status && !!old.starred === item.starred &&
          (old.title_translation_state || 'pending') === item.title_translation_state));
        if (delta) refreshChanges.push(changes.map(item => item.id));
        const result = {
          ids: delta ? pageItems.map(item => item.id) : undefined,
          items: delta || q.get('include_content') === '0'
            ? changes.map(({ content, guid, image, ...summary }) => summary)
            : pageItems,
          next_cursor: nextCursor,
          total: delta || q.get('include_total') === '0' ? undefined : items.length,
          title_translations: search ? { ...translationStatus } : undefined,
        };
        if (!delta && listResponseGate) await listResponseGate;
        if (delta && deltaResponseGate) await deltaResponseGate;
        return ok(result);
      }
      if (path === '/api/items/mark-all' && req.method() === 'POST') {
        if (markAllGate) await markAllGate;
        for (const item of inScope(url.searchParams)) item.status = 'read';
        if (markAllResponseGate) await markAllResponseGate;
        return noContent();
      }
      if (/^\/api\/items\/\d+$/.test(path)) {
        const item = allItems.find((it) => it.id === Number(path.split('/').at(-1)));
        if (!item) return route.fulfill({ status: 404, body: '' });
        if (req.method() === 'GET') {
          const gate = detailGates.get(item.id);
          detailGates.delete(item.id);
          const detail = gate ? await gate : item;
          return detail ? ok(detail) : route.fulfill({ status: 503, body: '' });
        }
        if (req.method() === 'PUT') {
          const changes = req.postDataJSON();
          if (failNextRead && changes.status === 'read') {
            failNextRead = false;
            return route.fulfill({ status: 503, body: '' });
          }
          if (readGate && changes.status === 'read') await readGate;
          if (unreadGate && changes.status === 'unread') await unreadGate;
          const headers = changes.status ? { 'X-Item-Status-Changed': String(changes.status !== item.status) } : {};
          Object.assign(item, changes);
          return route.fulfill({ status: 204, headers, body: '' });
        }
      }
      return route.fulfill({ status: 404, body: '' });
    });
    await page.route(`${base}/page?*`, (route) => route.fulfill({
      json: { content: '<article><p>Readability of article 101.</p></article>' },
    }));

    // 1. The login page renders and every bundled asset loads.
    await page.goto(`${base}/login`, { waitUntil: 'networkidle' });
    assert((await page.title()).includes('Hayari'), 'login page title');
    await page.fill('#username', USER);
    await page.fill('#password', PASS);
    await Promise.all([
      page.waitForURL((url) => url.pathname === '/'),
      page.click('button[type=submit]'),
    ]);

    // 2. The app shell renders feeds, folders, and badges. The Unread view
    // hides a folder whose feeds have no unread items.
    await page.waitForSelector('#feed-list .feed-row');
    assert(await page.locator('#feed-list .feed-row').count() === 2, 'sidebar feed rows');
    assert(await page.locator('#feed-list .folder-header').count() === 1, 'unread view hides empty folder');
    assert(await page.locator('.sidebar-count-badge').count() > 0, 'sidebar count badges');
    assert(apiCalls.filter(c => c.path === '/api/stats').length === 1, 'startup requests counts once');

    assert(apiCalls.some(c => c.path === '/api/feeds' && c.search === '?include_icon=0'), 'Web list omits icon data');
    await waitFor(() => apiCalls.some(c => c.path === '/api/feeds/1/icon'), 'individual feed icon');

    // The All view brings the empty folder back.
    await page.click('#status-tabs button[data-filter="all"]');
    await waitFor(
      async () => (await page.locator('#feed-list .folder-header').count()) === 2,
      'all view shows the empty folder',
    );

    // 3. Selecting a feed filters the item list (page size 40 of 45 items).
    await page.locator('.feed-row').first().click();
    await waitFor(
      () => apiCalls.some((c) => c.method === 'GET' && c.path === '/api/items' && c.search.includes('feed_id=1')),
      'items request for feed 1',
    );
    await waitFor(
      async () => (await page.locator('#item-list .item-entry').count()) === 40,
      'first page of 40 items',
    );

    // 4. Opening an article loads its body on demand and ignores responses from older selections.
    const detailGets = (id) => apiCalls.filter(c => c.method === 'GET' &&
      (id === undefined ? /^\/api\/items\/\d+$/.test(c.path) : c.path === `/api/items/${id}`));
    assert(detailGets().length === 0, 'listing articles does not fetch their bodies');
    const article = (id) => page.locator(`#item-list [data-item-id="${id}"]`);
    const detailBody = page.locator('#detail-body');
    const waitForDetailResponse = (id) => page.waitForResponse(r =>
      r.request().method() === 'GET' && new URL(r.url()).pathname === `/api/items/${id}`);
    const nextFrames = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    let releaseArticle100;
    let releaseArticle101;
    detailGates.set(100, new Promise(resolve => { releaseArticle100 = resolve; }));
    detailGates.set(101, new Promise(resolve => { releaseArticle101 = resolve; }));
    try {
      await article(100).click();
      await waitFor(() => detailGets(100).length === 1, 'first article body request');
      assert(await article(100).getAttribute('aria-selected') === 'true', 'row is selected while body loads');
      assert((await page.textContent('#detail-title')).includes('Sample article 100'), 'title appears while body loads');
      assert((await page.textContent('#detail-meta')).includes('E2E Author'), 'meta appears while body loads');
      assert((await detailBody.textContent()).includes('Loading'), 'body shows its loading state');

      await page.keyboard.press('j');
      await waitFor(() => detailGets(101).length === 1, 'keyboard opens the next article');
      await page.click('#btn-readability');
      await waitFor(async () => (await detailBody.textContent()).includes('Readability of article 101'), 'Readability while body loads');
      const response101 = waitForDetailResponse(101);
      releaseArticle101(feed1Items[1]);
      await (await response101).finished();
      await nextFrames();
      assert((await detailBody.textContent()).includes('Readability of article 101'), 'feed body does not replace Readability');
      await page.click('#btn-readability');
      await waitFor(async () => (await detailBody.textContent()).includes('Body of article 101'), 'leaving Readability restores the body');

      await page.keyboard.press('k');
      await waitFor(async () => (await detailBody.textContent()).includes('Body of article 100'), 'reselecting the first article loads its body');
      const staleResponse = waitForDetailResponse(100);
      releaseArticle100({ ...feed1Items[0], content: '<p>Stale body</p>' });
      await (await staleResponse).finished();
      await nextFrames();
      assert((await detailBody.textContent()).includes('Body of article 100'), 'older response for the same article is ignored');
      assert(await detailBody.locator('a[href^="https:"]').getAttribute('target') === '_blank', 'external article link opens a new tab');
      assert(await detailBody.locator('a[href^="#"]').getAttribute('target') === null, 'article fragment link stays in the page');
      await article(101).click();
      await waitFor(async () => (await detailBody.textContent()).includes('Body of article 101'), 'reopening a loaded article restores its body');
      assert(detailGets(101).length === 1, 'reopening a loaded row reuses the body');
    } finally {
      releaseArticle100(feed1Items[0]);
      releaseArticle101(feed1Items[1]);
    }

    let releaseClosedArticle;
    detailGates.set(102, new Promise(resolve => { releaseClosedArticle = resolve; }));
    try {
      await article(102).click();
      await waitFor(() => detailGets(102).length === 1, 'body request for article to close');
      await page.keyboard.press('q');
      const closedResponse = waitForDetailResponse(102);
      releaseClosedArticle({ ...feed1Items[2], content: '<p>Closed article body</p>' });
      await (await closedResponse).finished();
      await nextFrames();
      assert(await page.locator('#item-detail-content').isHidden(), 'late response keeps the article closed');
    } finally {
      releaseClosedArticle(feed1Items[2]);
    }
    detailGates.set(102, Promise.resolve(null));
    await article(102).click();
    await detailBody.getByRole('button', { name: 'Retry' }).click();
    await waitFor(async () => (await detailBody.textContent()).includes('Body of article 102'), 'retry recovers a failed body load');
    assert(detailGets(102).length === 3, 'closed response was discarded and failure was retried');
    await article(100).click();

    // 5. Toggling the star issues the API mutation and updates the button.
    const beforeStar = apiCalls.length;
    await page.click('#btn-star');
    await waitFor(
      () => apiCalls.slice(beforeStar).some((c) => c.method === 'PUT' && c.path.startsWith('/api/items/')),
      'star update request',
    );
    await waitFor(
      async () => (await page.locator('#btn-star.active').count()) === 1,
      'star button active state',
    );

    // 6. Search queries the API and filters the list.
    await page.fill('#search-input', 'Sample article 100');
    await waitFor(
      () => apiCalls.some((c) => c.path === '/api/items' && c.search.includes('search=Sample')),
      'search request',
    );
    await waitFor(
      async () => (await page.locator('#item-list .item-entry').count()) >= 1,
      'search results',
    );
    await page.fill('#search-input', '');
    await waitFor(
      async () => (await page.locator('#item-list .item-entry').count()) === 40,
      'list reset after clearing the search',
    );

    // 7. The settings dialog opens with saved values.
    await page.click('#btn-settings');
    await page.waitForSelector('#modal-settings[open]');
    assert(
      await page.inputValue('#modal-settings select[name="theme"]') === 'light',
      'settings theme value',
    );
    await page.keyboard.press('Escape');

    // 8. Infinite scroll loads the remaining items (40 → 45). Scroll away and
    // back so the sentinel's intersection state changes and the observer fires
    // even if it was already visible.
    await page.evaluate(() => {
      document.querySelector('#item-list').scrollTop = 0;
    });
    await page.waitForTimeout(100);
    await page.evaluate(() => {
      const list = document.querySelector('#item-list');
      list.scrollTop = list.scrollHeight;
    });
    await waitFor(
      async () => (await page.locator('#item-list .item-entry').count()) === 45,
      'infinite scroll loads the remaining items',
    );

    // Delayed prefetch must not block movement within the current page.
    let releasePage;
    nextPageGate = new Promise(resolve => { releasePage = resolve; });
    const beforeKeys = apiCalls.length;
    try {
      await page.locator('[data-feed-id="1"] .feed-row').click();
      await waitFor(async () => await page.locator('#item-list .item-entry').count() === 40, 'keyboard first page');
      await article(134).click();
      await page.keyboard.press('j');
      const selectedID = () => page.locator('#item-list .selected').getAttribute('data-item-id');
      assert(await selectedID() === '135', 'j selects a loaded row before prefetch resolves');
      await page.keyboard.press('k');
      assert(await selectedID() === '134', 'k moves immediately during prefetch');
      for (let i = 0; i < 8; i++) await page.keyboard.press('j');
      assert(await selectedID() === '139', 'pending next page keeps the last loaded selection');
      releasePage();
      await waitFor(async () => await selectedID() === '140', 'one step onto the new page');
      await waitFor(() => [135, 137, 139].every(id => feed1Items[id - 100].status === 'read'), 'keyboard reads saved');
      assert(apiCalls.slice(beforeKeys).filter(c => c.path === '/api/items' && c.search.includes('cursor=')).length === 1,
        'keyboard and scroll share one page request');
    } finally {
      releasePage();
      nextPageGate = null;
    }

    // 9. Reading an item in the first page does not skip an unread article in the second.
    for (const item of feed1Items) item.status = 'unread';
    await page.click('#status-tabs button[data-filter="unread"]');
    await waitFor(async () => (await page.locator('#item-list .item-entry.unread').count()) === 40, 'first unread page');
    await waitFor(async () => await page.locator('[data-feed-id="1"] .sidebar-count-badge').textContent() === '45',
      'initial unread counts');
    const beforeRead = apiCalls.length;
    let releaseRead;
    let releaseReadDetail;
    readGate = new Promise(resolve => { releaseRead = resolve; });
    detailGates.set(100, new Promise(resolve => { releaseReadDetail = resolve; }));
    try {
      await page.locator('#item-list .item-entry').first().evaluate(row => {
        row.click();
        row.click();
      });
      await waitFor(() => ['PUT', 'GET'].every(method => apiCalls.slice(beforeRead).some(c =>
        c.method === method && c.path === '/api/items/100')), 'read and body requests start in parallel');
      releaseRead();
      await page.waitForSelector('#btn-toggle-read.active');
      releaseReadDetail({ ...feed1Items[0], status: 'unread', starred: false, title: 'Stale title' });
      await waitFor(async () => (await detailBody.textContent()).includes('Body of article 100'), 'body after mark-read');
      assert(await page.locator('#btn-toggle-read.active').count() === 1, 'body response preserves updated read state');
      assert(await page.locator('#btn-star.active').count() === 1, 'body response preserves current star');
      assert((await page.textContent('#detail-title')).includes('Sample article 100'), 'body response preserves current title');
      assert(apiCalls.slice(beforeRead).filter(c => c.method === 'GET' && c.path === '/api/items/100').length === 1,
        'double-clicking a row shares one body request');
    } finally {
      releaseRead();
      readGate = null;
      releaseReadDetail(feed1Items[0]);
    }
    await waitFor(async () => (await page.locator('#item-list .item-entry.unread').count()) === 39, 'first item marked read');
    await page.evaluate(() => {
      const list = document.querySelector('#item-list');
      list.scrollTop = list.scrollHeight;
    });
    await waitFor(async () => (await page.locator('#item-list .item-entry.unread').count()) === 44, 'remaining unread articles');
    assert(await page.locator('#item-list [data-item-id="140"]').count() === 1, 'first article from the second page');
    assert(apiCalls.slice(beforeRead).filter(c => c.method === 'PUT').length === 1, 'opening twice sends one read request');
    await waitFor(
      async () => await page.locator('[data-feed-id="1"] .sidebar-count-badge').textContent() === '44',
      'reading once decreases the badge once',
    );

    // 10. Articles and unread counts update as soon as a feed saves new articles.
    const retained = await article(130).elementHandle();
    await article(130).evaluate(row => row.scrollIntoView({ block: 'center' }));
    const rowTop = () => article(130).evaluate(row => row.getBoundingClientRect().top);
    const oldTop = await rowTop();
    await article(130).evaluate(row => { row.querySelector('.item-date').textContent = 'stale'; });
    const beforeRefresh = apiCalls.length;
    await page.click('#btn-refresh');
    await waitFor(
      () => apiCalls.slice(beforeRefresh).filter(c => c.path === '/api/status').length >= 2,
      'refresh status polling',
    );
    assert(!apiCalls.slice(beforeRefresh).some(c => ['/api/items', '/api/items/refresh', '/api/stats'].includes(c.path)),
      'polling without new articles skips list and count requests');
    allItems.push(makeItem(203, 2));
    articleRevision++;
    await waitFor(async () => await page.locator('[data-feed-id="2"] .sidebar-count-badge').textContent() === '2',
      'other feed saved');
    assert(refreshChanges.length === 0, 'unrelated feed skips the current list');
    // A trailing read sync sees the new count before the next revision poll.
    const alphaBadge = page.locator('[data-feed-id="1"] .sidebar-count-badge');
    await page.keyboard.press('r');
    await waitFor(async () => await alphaBadge.textContent() === '45', 'undo read');
    await page.keyboard.press('r');
    await waitFor(async () => await alphaBadge.textContent() === '44', 'read again');
    allItems.unshift(makeItem(99, 1));
    await waitFor(async () => await alphaBadge.textContent() === '45', 'trailing sync includes the arrival');
    articleRevision++;
    await waitFor(
      async () => await page.locator('#item-list .item-entry').first().getAttribute('data-item-id') === '99' &&
        await page.locator('[data-feed-id="1"] .sidebar-count-badge').textContent() === '45',
      'list and unread count update while acquisition is still running',
    );
    assert(await article(100).count() === 0, 'a read selection leaves the unread filter');
    assert((await detailBody.textContent()).includes('Body of article 100'), 'refresh preserves the open article');

    allItems.unshift({ ...makeItem(98, 1), status: 'unread' });
    articleRevision++;
    await waitFor(async () => await article(98).count() === 1, 'second arrival while refreshing');
    // A remote swap changes membership without changing either count or revision.
    feed1Items[0].status = 'unread';
    feed1Items[1].status = 'read';
    refreshRunning = false;
    await waitFor(async () => await page.locator('#btn-refresh').isEnabled(), 'refresh completes');
    assert(await page.locator('[data-feed-id="1"] .sidebar-count-badge').textContent() === '46', 'badge includes the last article');
    assert(await page.locator('#item-list .item-entry').first().getAttribute('data-item-id') === '98', 'list includes the last article');

    assert(await article(100).getAttribute('aria-selected') === 'true' && await article(101).count() === 0,
      'final check restores the selected row and excludes the remote read');
    assert((await detailBody.textContent()).includes('Body of article 100'), 'selected body retained');
    assert(Math.abs(await rowTop() - oldTop) < 1, 'refresh preserves scroll position');
    assert(refreshChanges.flat().join() === '99,98,100', 'only changed summaries were transferred');
    assert(await article(130).evaluate((row, earlier) => row === earlier, retained), 'unchanged article row reused');
    assert(await article(130).evaluate(row => row.querySelector('.item-date').textContent !== 'stale'),
      'relative time refreshed on a reused row');
    await retained.dispose();
    assert(!apiCalls.slice(beforeRefresh).some(c => c.path === '/api/items'), 'no full list reload during refresh');

    // 11. Selecting a feed again includes articles saved while the page was open.
    allItems.unshift(makeItem(97, 1));
    const beforeSourceReload = apiCalls.length;
    await page.locator('[data-feed-id="1"] .feed-row').click();
    await waitFor(
      () => apiCalls.slice(beforeSourceReload).some(c => c.path === '/api/stats'),
      'reopening the feed refreshes the counts',
    );
    await waitFor(
      async () => await page.locator('[data-feed-id="1"] .sidebar-count-badge').textContent() === '47',
      'badge includes the article saved in the background',
    );
    assert(await page.locator('#item-list .item-entry').first().getAttribute('data-item-id') === '97', 'list includes the background article');

    // Count changes are local until the trailing sync; a second device
    // can change a different feed during that interval.
    const beforeBurst = apiCalls.length;
    const betaBadge = page.locator('[data-feed-id="2"] .sidebar-count-badge');
    const previousBeta = await betaBadge.elementHandle();
    for (const id of [97, 98, 99]) await article(id).click();
    await waitFor(async () => await page.locator('[data-folder-id="10"] .folder-header .sidebar-count-badge').textContent() === '44',
      'folder follows three confirmed reads');
    assert(await betaBadge.evaluate((badge, previous) => badge === previous, previousBeta), 'unrelated badge retained');
    await previousBeta.dispose();
    feed2Items[1].status = 'read';
    await waitFor(async () => await betaBadge.textContent() === '1', 'trailing sync picks up a remote read');
    assert(apiCalls.slice(beforeBurst).filter(c => c.path === '/api/stats').length === 1, 'one count request per burst');
    // A failed PUT leaves both the row and the badge untouched. On retry
    // the user's reversal during the write must be applied afterwards.
    failNextRead = true;
    await article(102).click();
    await waitFor(() => sawReadFailure, 'read failure reported');
    const stillUnread = async () => await article(102).evaluate(row => row.classList.contains('unread')) &&
      await page.locator('[data-feed-id="1"] .sidebar-count-badge').textContent() === '44';
    assert(await stillUnread(), 'failed read does not change the count');
    const beforeRetry = apiCalls.length;
    readGate = new Promise(resolve => { releaseRead = resolve; });
    try {
      await article(102).click();
      await page.keyboard.press('r');
      releaseRead();
      await waitFor(() => apiCalls.slice(beforeRetry).filter(c => c.method === 'PUT').length === 2,
        'pending read followed by unread');
      await waitFor(stillUnread, 'row and count restored on reversal');
    } finally {
      releaseRead();
      readGate = null;
    }
    // The trailing counts can see a remote read before the displayed row does.
    feed1Items[3].status = 'read';
    await waitFor(async () => await alphaBadge.textContent() === '43', 'remote read counted');
    await article(103).click();
    await waitFor(async () => await article(103).evaluate(row => !row.classList.contains('unread')), 'stale row updated');
    assert(await alphaBadge.textContent() === '43', 'an unchanged PUT does not subtract twice');

    // Hold a snapshot excluding 103 until the local unread write has completed.
    feeds[1].folder_id = 10;
    let releaseDelta;
    deltaResponseGate = new Promise(resolve => { releaseDelta = resolve; });
    try {
      const before = refreshChanges.length;
      await page.click('#btn-refresh');
      await waitFor(() => refreshRunning, 'refresh started');
      refreshRunning = false;
      await waitFor(() => refreshChanges.length > before, 'read selection excluded from snapshot');
      await page.keyboard.press('r');
      await waitFor(async () => await alphaBadge.textContent() === '44', 'unread committed before response');
      releaseDelta();
      await waitFor(async () => await page.locator('#btn-refresh').isEnabled(), 'membership reconciled');
      assert(await article(103).getAttribute('aria-selected') === 'true' &&
        await article(103).evaluate(row => row.classList.contains('unread')), 'stale delta keeps the unread selection');
    } finally {
      releaseDelta();
      deltaResponseGate = null;
    }

    // Reverse the race. Closing the detail must not cancel the pending unread.
    await page.keyboard.press('r');
    await waitFor(async () => await alphaBadge.textContent() === '43', 'read before closing');
    let releaseUnread;
    unreadGate = new Promise(resolve => { releaseUnread = resolve; });
    deltaResponseGate = new Promise(resolve => { releaseDelta = resolve; });
    try {
      const before = refreshChanges.length;
      await page.click('#btn-refresh');
      await waitFor(() => refreshRunning, 'refresh before closing');
      refreshRunning = false;
      await waitFor(() => refreshChanges.length > before, 'delta excludes read row');
      await page.keyboard.press('r');
      await page.keyboard.press('q');
      releaseDelta();
      await waitFor(async () => await article(103).count() === 0, 'read row removed');
      releaseUnread();
      await waitFor(async () => await article(103).count() === 1 && await alphaBadge.textContent() === '44',
        'unread row restored after closing');
      assert(await article(103).getAttribute('aria-selected') === 'false', 'restored row stays unselected');
    } finally {
      releaseDelta();
      releaseUnread();
      deltaResponseGate = unreadGate = null;
    }

    // Counts can succeed independently of the folder metadata. A later
    // local decrement must use the same baseline for both badges.
    const savedItems = allItems.map(item => ({ ...item }));
    feed1Items[4].status = 'read';
    failNextFolders = true;
    let folderError;
    page.once('dialog', dialog => {
      folderError = dialog.message();
      return dialog.accept();
    });
    await page.click('#btn-refresh');
    await waitFor(() => refreshRunning, 'refresh before folder failure');
    refreshRunning = false;
    await waitFor(() => folderError?.includes('GET /api/folders'), 'folder request failed');
    await waitFor(async () => await alphaBadge.textContent() === '43', 'remote counts after folder failure');
    await article(105).click();
    await waitFor(async () => await alphaBadge.textContent() === '42', 'next local count applied');
    assert(await page.locator('[data-folder-id="10"] .folder-header .sidebar-count-badge').textContent() === '43',
      'folder includes Alpha and Beta after partial failure');

    for (const item of allItems) {
      item.status = [102, 103, 104, 203].includes(item.id) ? 'unread' : 'read';
      item.starred = [107, 203].includes(item.id);
    }
    await page.locator('[data-folder-id="10"] .folder-header').click();
    await waitFor(async () => await alphaBadge.textContent() === '3' && await article(104).count() === 1,
      'folder filters by membership');
    assert(await article(203).count() === 1, 'both feeds in the folder');

    let releaseMarkAll;
    readGate = new Promise(resolve => { releaseRead = resolve; });
    markAllGate = new Promise(resolve => { releaseMarkAll = resolve; });
    try {
      const start = apiCalls.length;
      await article(104).click();
      await waitFor(() => apiCalls.slice(start).some(c => c.method === 'PUT'), 'pending read in folder');
      await page.click('#btn-refresh');
      await waitFor(() => refreshRunning, 'refresh during read');
      allItems.unshift({ ...makeItem(96, 1), status: 'unread' });
      articleRevision++;
      await waitFor(async () => await article(96).count() === 1, 'new arrival appears before read finishes');
      feeds[1].folder_id = null;
      refreshRunning = false;
      await waitFor(async () => await page.locator('#btn-refresh').isEnabled(), 'folder refreshed');
      assert(await article(203).count() === 0, 'final check follows changed folder membership');
      assert(refreshChanges.at(-1).length === 0, 'final check transfers no unchanged summaries');

      await page.keyboard.press('r');
      page.once('dialog', dialog => dialog.accept());
      await page.keyboard.press('Shift+R');
      releaseRead();
      const mutations = () => apiCalls.slice(start).filter(c => c.method === 'PUT' || c.path === '/api/items/mark-all');
      await waitFor(() => mutations().some(c => c.path === '/api/items/mark-all'), 'bulk read started');
      assert(mutations().length === 3 && mutations().at(-1).search === '?folder_id=10' &&
        feed1Items[4].status === 'unread',
        'folder read follows the earlier reversal');
      await page.locator('[data-feed-id="2"] .feed-row').click();
      await waitFor(async () => await article(203).count() === 1, 'changed source during bulk read');
      releaseMarkAll();
      await waitFor(async () => await page.locator('[data-feed-id="1"]').count() === 0, 'folder read completed');
      assert(allItems.every(item => item.feed_id !== 1 || item.status === 'read'), 'no stale unread write after bulk read');
      assert(await article(203).evaluate(row => row.classList.contains('unread')), 'new scope stays unread');
    } finally {
      releaseRead();
      releaseMarkAll();
      readGate = markAllGate = null;
    }

    // Removing the last star must leave the empty feed even during a read PUT.
    await page.click('#status-tabs button[data-filter="starred"]');
    await waitFor(async () => await article(203).count() === 1, 'last star in Beta');
    readGate = new Promise(resolve => { releaseRead = resolve; });
    try {
      await article(203).click();
      await page.click('#btn-star');
      await waitFor(async () => await page.locator('#item-list-title').textContent() === 'Starred' &&
        await article(107).count() === 1, 'falls back to all starred articles');
    } finally {
      releaseRead();
      readGate = null;
    }
    await waitFor(() => allItems.find(item => item.id === 203).status === 'read', 'last read completed');

    // Another device moves Beta into the folder without a sidebar reload.
    for (const item of allItems) item.status = [102, 103, 203].includes(item.id) ? 'unread' : 'read';
    await page.click('#status-tabs button[data-filter="unread"]');
    await waitFor(async () => await alphaBadge.count() === 1, 'Alpha visible again');
    feeds[1].folder_id = 10;
    await page.click('[data-folder-id="10"] .folder-header');
    await waitFor(async () => await article(203).count() === 1 && await article(102).count() === 1,
      'folder GET includes newly moved Beta');
    readGate = new Promise(resolve => { releaseRead = resolve; });
    try {
      const start = apiCalls.length;
      const writes = () => apiCalls.slice(start).filter(c => c.method === 'PUT' || c.path === '/api/items/mark-all');
      await article(102).click();
      await article(203).click();
      await waitFor(() => writes().length === 2, 'different articles start in parallel');
      await page.keyboard.press('r');
      page.once('dialog', dialog => dialog.accept());
      await page.keyboard.press('Shift+R');
      releaseRead();
      await waitFor(() => writes().length === 4, 'folder writes complete');
      assert(writes().at(-1).path === '/api/items/mark-all', 'folder POST follows the reversal on Beta');
      await waitFor(async () => await betaBadge.textContent() === '0' && await alphaBadge.textContent() === '0',
        'bulk read clears both counts');
      assert(allItems.every(item => item.status === 'read') && await article(203).count() === 1 &&
        await page.locator('#item-list .item-entry.unread').count() === 0, 'read rows stay until navigation');
    } finally {
      releaseRead();
      readGate = null;
      feeds[1].folder_id = null;
    }

    // An arrival after the commit is unread in either response order.
    for (const postFirst of [true, false]) {
      feed1Items[2].status = 'unread';
      await page.click('[data-feed-id="1"] .feed-row');
      await waitFor(async () => await article(102).count() === 1 && await alphaBadge.textContent() === '1',
        'one unread article before bulk read');
      let releaseList;
      markAllResponseGate = new Promise(resolve => { releaseMarkAll = resolve; });
      try {
        page.once('dialog', dialog => dialog.accept());
        await page.keyboard.press('Shift+R');
        await waitFor(() => feed1Items[2].status === 'read', 'bulk committed before response');
        const arrival = makeItem(postFirst ? 95 : 93, 1);
        allItems.unshift(arrival);
        if (postFirst) firstPageGate = new Promise(resolve => { releaseList = resolve; });
        const start = apiCalls.length;
        await page.click('[data-feed-id="1"] .feed-row');
        await waitFor(() => apiCalls.slice(start).some(c => c.path === '/api/items'), 'same feed requested');
        if (!postFirst) await waitFor(async () => await article(arrival.id).count() === 1, 'GET returned first');
        const beforeResponse = apiCalls.length;
        releaseMarkAll();
        await waitFor(() => apiCalls.slice(beforeResponse).some(c => c.path === '/api/stats'), 'POST acknowledged');
        releaseList?.();
        await waitFor(async () => await article(arrival.id).count() === 1 && await alphaBadge.textContent() === '1',
          'post-commit arrival counted');
        assert(await article(arrival.id).evaluate(row => row.classList.contains('unread')), 'arrival still unread');
        await article(arrival.id).click();
        await waitFor(async () => arrival.status === 'read' && await alphaBadge.textContent() === '0',
          'opening the arrival sends a read PUT');
        allItems.shift();
      } finally {
        releaseMarkAll();
        releaseList?.();
        markAllResponseGate = firstPageGate = null;
      }
    }

    // Freeze page two after taking its unread snapshot. A backdated arrival
    // saved after the bulk commit belongs beyond the very same cursor.
    for (const postFirst of [true, false]) {
      for (const item of feed1Items) item.status = 'unread';
      await page.click('[data-feed-id="1"] .feed-row');
      await waitFor(async () => await article(139).count() === 1 && await alphaBadge.textContent() === '45',
        'first unread page before bulk read');
      let releaseList;
      listResponseGate = new Promise(resolve => { releaseList = resolve; });
      markAllResponseGate = new Promise(resolve => { releaseMarkAll = resolve; });
      const start = apiCalls.length;
      try {
        await page.locator('#item-list').evaluate(el => { el.scrollTop = el.scrollHeight; });
        await waitFor(() => apiCalls.slice(start).some(c => c.search.includes('cursor=139')), 'page two captured');
        page.once('dialog', dialog => dialog.accept());
        await page.keyboard.press('Shift+R');
        await waitFor(() => feed1Items.every(item => item.status === 'read'), 'bulk includes page two');
        const arrival = makeItem(205, 1);
        allItems.push(arrival);
        if (!postFirst) {
          const response = page.waitForResponse(r => new URL(r.url()).searchParams.has('cursor'));
          releaseList();
          await (await response).finished();
          await nextFrames();
        }
        releaseMarkAll();
        await waitFor(async () => await alphaBadge.textContent() === '1', 'only the late arrival is counted');
        releaseList();
        await waitFor(async () => await article(205).count() === 1, 'late arrival on the reconciled page');
        assert(await page.locator('#item-list .item-entry.unread').count() === 1 &&
          await article(205).evaluate(row => row.classList.contains('unread')), 'no stale unread rows from page two');
        const pages = apiCalls.slice(start).filter(c => c.path === '/api/items');
        assert(await page.locator('#item-list .item-entry').count() === 41 && await article(139).count() === 1 &&
          pages.length === 2 && pages.every(c => c.search.includes('cursor=139')),
          'bulk read retains the first page without reloading it');
        await article(205).click();
        await waitFor(async () => arrival.status === 'read' && await alphaBadge.textContent() === '0',
          'opening the second-page arrival marks it read');
        allItems.pop();
      } finally {
        releaseList();
        releaseMarkAll();
        listResponseGate = markAllResponseGate = null;
      }
    }

    // Reopening the same feed retains the detail while the list is replaced.
    for (const item of allItems) item.status = [101, 103, 203].includes(item.id) ? 'unread' : 'read';
    await page.click('[data-feed-id="1"] .feed-row');
    await waitFor(async () => await alphaBadge.textContent() === '2' && await betaBadge.textContent() === '1',
      'both feeds have unread items');
    for (const order of ['list first', 'PUT first', 'other feed']) {
      await article(101).click();
      await waitFor(async () => await alphaBadge.textContent() === '1', 'one other unread article remains');
      let releaseList;
      unreadGate = new Promise(resolve => { releaseUnread = resolve; });
      if (order === 'PUT first') listResponseGate = new Promise(resolve => { releaseList = resolve; });
      try {
        const before = refreshChanges.length;
        const start = apiCalls.length;
        await page.keyboard.press('r');
        await waitFor(() => apiCalls.slice(start).some(c => c.method === 'PUT'), 'pending unread PUT');
        const other = order === 'other feed';
        await page.click(other ? '[data-feed-id="2"] .feed-row' : '[data-feed-id="1"] .feed-row');
        await waitFor(() => apiCalls.slice(start).some(c => c.path === '/api/items'), 'new list snapshot');
        if (!releaseList) await waitFor(async () => await article(other ? 203 : 103).count() === 1, 'list returned');
        releaseUnread();
        await waitFor(async () => await alphaBadge.textContent() === '2', 'unread PUT applied');
        releaseList?.();
        if (other) {
          assert(await article(101).count() === 0 && await article(203).count() === 1 && refreshChanges.length === before,
            'unread completion leaves the other feed alone');
        } else {
          await waitFor(async () => await article(101).count() === 1, 'unread row restored after ' + order);
          assert(await article(101).getAttribute('aria-selected') === 'true' &&
            await article(101).evaluate(row => row.classList.contains('unread')), 'selection restored in same feed');
        }
      } finally {
        releaseUnread();
        releaseList?.();
        unreadGate = listResponseGate = null;
      }
    }

    // A detail can outlive its membership in the current folder.
    feeds[1].folder_id = 10;
    const refreshFolder = async () => {
      await page.click('#btn-refresh');
      await waitFor(() => refreshRunning, 'refresh after moving Beta');
      refreshRunning = false;
      await waitFor(async () => await page.locator('#btn-refresh').isEnabled(), 'folder membership refreshed');
    };
    await refreshFolder();
    await page.click('[data-folder-id="10"] .folder-header');
    await waitFor(async () => await article(101).count() === 1 && await article(203).count() === 1, 'folder with Beta');
    await article(203).click();
    await waitFor(async () => await betaBadge.textContent() === '0', 'read Beta in folder');
    await page.keyboard.press('r');
    await waitFor(async () => await betaBadge.textContent() === '1', 'Beta unread again');
    feeds[1].folder_id = null;
    await refreshFolder();
    assert(await article(203).count() === 0 && (await detailBody.textContent()).includes('Body of article 203'),
      'moved article remains open only in the detail');
    page.once('dialog', dialog => dialog.accept());
    await page.keyboard.press('Shift+R');
    await waitFor(async () => await alphaBadge.textContent() === '0', 'remaining folder marked read');
    const moved = allItems.find(item => item.id === 203);
    assert(await page.locator('#btn-toggle-read').evaluate(button => !button.classList.contains('active')) &&
      await betaBadge.textContent() === '1' && moved.status === 'unread',
      'bulk read preserves the moved article and badge');
    await page.keyboard.press('r');
    await waitFor(async () => moved.status === 'read' &&
      await betaBadge.textContent() === '0', 'next toggle marks the moved article read');

    allItems.shift();
    savedItems.forEach((saved, index) => Object.assign(allItems[index], saved));
    for (const id of [97, 98, 99]) allItems.find(item => item.id === id).status = 'unread';

    // 12. A sentinel already inside the margin during page one must still load page two.
    await page.addInitScript(() => {
      const NativeObserver = window.IntersectionObserver;
      window.IntersectionObserver = class extends NativeObserver {
        constructor(callback, options) {
          super((entries, observer) => {
            if (entries.some(entry => entry.isIntersecting)) window.sentinelWasVisible = true;
            callback(entries, observer);
          }, options);
        }
      };
    });
    let releaseFirstPage;
    firstPageGate = new Promise(resolve => { releaseFirstPage = resolve; });
    try {
      await page.setViewportSize({ width: 1280, height: 3600 });
      await page.reload();
      await page.waitForFunction(() => window.sentinelWasVisible);
    } finally {
      releaseFirstPage();
      firstPageGate = null;
    }
    const unreadCount = allItems.filter(item => item.status === 'unread').length;
    await waitFor(
      async () => await page.locator('#item-list .item-entry').count() === unreadCount,
      'infinite scroll fills the tall viewport after a delayed first page',
    );

    // 13. Newly translated search matches above the cursor appear without moving the visible article.
    const translatedMatches = allItems.filter(item => item.feed_id === 1 && item.status === 'unread');
    const newMatches = translatedMatches.slice(0, 4);
    for (const item of translatedMatches.slice(4)) item.title = '検索語 ' + item.title;
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.locator('[data-feed-id="1"] .feed-row').click();
    await page.locator('#search-input').fill('検索語');
    const searchRows = page.locator('#item-list .item-entry');
    await waitFor(
      async () => (await searchRows.count()) === 40 &&
        (await searchRows.first().getAttribute('data-item-id')) === String(translatedMatches[4].id),
      'first page of matches before translation',
    );
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#btn-translate-titles').click();
    await waitFor(() => translationStatus.running, 'search translation started');
    const list = page.locator('#item-list');
    const feedRow = page.locator('[data-feed-id="1"] .feed-row');
    const beforeScrollRow = await feedRow.elementHandle();
    const scrollStats = page.waitForResponse(response => new URL(response.url()).pathname === '/api/stats');
    await list.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await waitFor(async () => (await searchRows.count()) === translatedMatches.length - 4, 'all original matches');
    await (await scrollStats).finished();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert(await feedRow.evaluate((row, previous) => row === previous, beforeScrollRow), 'unchanged counts preserve the sidebar DOM');
    await beforeScrollRow.dispose();
    await list.evaluate(el => { el.scrollTop = el.scrollHeight; });
    const firstVisible = () => list.evaluate(el => {
      const top = el.getBoundingClientRect().top;
      return [...el.children].find(row => row.dataset.itemId && row.getBoundingClientRect().bottom > top)?.dataset.itemId;
    });
    const anchor = await firstVisible();
    for (const item of newMatches) {
      item.translated_title = '検索語の翻訳';
      item.title_translation_state = 'translated';
    }
    translationStatus.revision++;
    translationStatus.running = false;
    await waitFor(async () => (await searchRows.count()) === translatedMatches.length, 'all translated search matches');
    assert(await searchRows.first().getAttribute('data-item-id') === String(newMatches[0].id), 'new matches sort first');
    assert(await firstVisible() === anchor, 'first visible article is preserved');

    // 14. A status response and a subsequent page can observe the same translation revision.
    await page.click('#status-tabs button[data-filter="all"]');
    await waitFor(async () => await searchRows.count() === 40, 'first page in All');
    translationStatus.running = true;
    let releaseStatus;
    let releaseSearch;
    translationStatusGate = new Promise(resolve => { releaseStatus = resolve; });
    translatedSearchGate = new Promise(resolve => { releaseSearch = resolve; });
    try {
      const beforeOverlap = apiCalls.length;
      await feedRow.click();
      await waitFor(async () => (await searchRows.count()) === 40, 'fresh first search page');
      await waitFor(() => apiCalls.slice(beforeOverlap).some(c => c.path === '/api/status'), 'translation status pending');
      nextPageGate = new Promise(resolve => { releasePage = resolve; });
      await article(translatedMatches[39].id).click();
      await page.keyboard.press('j');
      await page.keyboard.press('j');
      await waitFor(() => apiCalls.slice(beforeOverlap).some(c => c.search.includes('cursor=')), 'pending search page');
      // A previously read article now matches above the selection in All.
      feed1Items[1].translated_title = '検索語の翻訳';
      feed1Items[1].title_translation_state = 'translated';
      translationStatus.revision++;
      translationStatus.running = false;
      releasePage();
      const searchReloads = () => apiCalls.slice(beforeOverlap).filter(c =>
        c.path === '/api/items' && Number(new URLSearchParams(c.search).get('limit')) > 40);
      await waitFor(() => searchReloads().length > 0, 'scroll detects the new revision');

      const statusResponse = page.waitForResponse(response => new URL(response.url()).pathname === '/api/status');
      releaseStatus();
      await (await statusResponse).finished();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      releaseSearch();
      await waitFor(async () => (await searchRows.count()) === translatedMatches.length + 1, 'all matches once');
      assert(searchReloads().length === 1, 'status and paging share a single search reload');
      assert(await article(translatedMatches[40].id).getAttribute('aria-selected') === 'true',
        'one pending step follows the selected ID across the search reload');
    } finally {
      releasePage();
      nextPageGate = null;
      releaseStatus();
      releaseSearch();
      translationStatusGate = null;
      translatedSearchGate = null;
    }

    // 15. Subscribing to an empty feed selects it without fetching the previous scope.
    await page.locator('#search-input').fill('');
    await waitFor(async () => (await searchRows.count()) === 40, 'cleared search');
    await page.click('#status-tabs button[data-filter="unread"]');
    await waitFor(async () => await searchRows.count() === 40, 'unread before subscribe');
    const beforeSubscribe = apiCalls.length;
    await page.click('#btn-add-feed');
    await page.locator('#input-feed-url').fill('https://example.invalid/empty.xml');
    await page.click('#btn-feed-submit');
    await waitFor(async () =>
      await page.locator('#item-list-title').textContent() === 'New empty feed' &&
      await page.locator('#item-list-empty').isVisible(), 'new feed selected and empty');
    const subscribeCalls = apiCalls.slice(beforeSubscribe);
    const subscribeItems = subscribeCalls.filter(c => c.path === '/api/items');
    assert(subscribeItems.length === 1 && new URLSearchParams(subscribeItems[0].search).get('feed_id') === '3', 'subscribe requests only the new feed');
    assert(subscribeCalls.filter(c => c.path === '/api/stats').length === 1, 'subscribe requests counts once');
    assert(await page.locator('#status-tabs button[data-filter="all"]').evaluate(el => el.classList.contains('active')), 'empty subscription is shown in All');

    // 16. No broken assets and no console errors.
    assert(apiCalls.filter(c => c.path === '/api/items').every(c => new URLSearchParams(c.search).get('include_total') === '0'), 'Web UI skips the full result count');
    assert(apiCalls.filter(c => c.path === '/api/items').every(c => new URLSearchParams(c.search).get('include_content') === '0'), 'Web UI requests summary rows');
    for (const asset of ASSETS) {
      assert(assetStatus.get(asset) === 200, `${asset} → ${assetStatus.get(asset)}`);
    }
    assert(badResponses.length === 0, `failed requests: ${badResponses.join(' | ')}`);
    assert(errors.length === 0, `console errors: ${errors.join(' | ')}`);

    console.log('browser-e2e: PASS');
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (server) {
      server.kill('SIGTERM');
      await new Promise((resolve) => {
        server.once('exit', resolve);
        setTimeout(resolve, 2000);
      });
    }
    rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(`browser-e2e: FAIL — ${err.message}`);
  process.exit(1);
});
