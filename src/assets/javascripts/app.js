// app.js — hayari main application (vanilla JS)
'use strict';

const App = (() => {

  // ── State ──────────────────────────────────────────────────────
  const state = {
    feeds:       [],
    folders:     [],
    feedStats:   {},     // feedId(string) → unread count
    starStats:   {},     // feedId(string) → starred item count
    filter:      'unread', // 'unread' | 'starred' | 'all'
    sourceType:  'all',   // 'all' | 'feed' | 'folder'
    sourceId:    null,
    search:      '',
    items:       [],
    nextCursor:  null,
    translationRevision: null,
    loading:     false,
    selectedDetail: null,
    unreadListNeedsRefresh: false,
    addFeedMode: 'find',   // 'find' | 'subscribe'
    titleTranslationAvailable: false,
  };

  const PAGE_SIZE = 40;
  const TITLE_TRANSLATION_LIMIT = 50;
  const MAX_UNREAD_BADGE_COUNT = 999;
  const pendingReadUpdates = new Set();
  let readRevision = 0;
  let pendingNextSelection;
  const sidebarRows = new Map();
  let statsTimer;
  let latestItemsRequest;
  let refreshScopeChanged = false;
  let latestStatsRequest = 0;
  let loadMoreObserver;
  let searchTranslationTimer = null;

  // ── DOM refs ───────────────────────────────────────────────────
  const $ = (sel) => document.querySelector(sel);

  let appEl,
      feedList, itemList, itemListTitle, itemListEmpty,
      btnRefresh, btnMarkAllRead, btnManageSource, btnTranslateTitles, btnAddFeed, btnAddFolder, btnSettings,
      searchInput,
      modalAddFeed, formAddFeed, inputFeedUrl, feedCandidates, btnFeedSubmit,
      modalManage, modalManageTitle, modalManageBody,
      modalSettings, formSettings,
      btnOPMLImport, btnOPMLExport, inputOPMLFile,
      detailEmpty, detailContent,
      detailTitle, detailMeta, detailBody,
      btnStar, btnToggleRead, btnReadability, btnOpen, btnPrevItem, btnNextItem,
      loadMoreSentinel, sidebarResizer, itemListResizer;

  const columnWidths = {
    sidebar: { cssVar: '--sidebar-width', storageKey: 'hayari.v2.sidebar-width', fallback: 288, min: 200 },
    itemList: { cssVar: '--item-list-width', storageKey: 'hayari.v2.item-list-width', fallback: 320, min: 240 },
  };
  const minDetailWidth = 280;
  const resizerWidth = 16;
  let preferredColumnWidths;

  // ── Init ───────────────────────────────────────────────────────
  async function init() {
    // Wire DOM refs
    appEl            = $('#app');
    feedList         = $('#feed-list');
    itemList         = $('#item-list');
    itemListTitle    = $('#item-list-title');
    itemListEmpty    = $('#item-list-empty');
    btnRefresh       = $('#btn-refresh');
    btnMarkAllRead   = $('#btn-mark-all-read');
    btnManageSource  = $('#btn-manage-source');
    btnTranslateTitles = $('#btn-translate-titles');
    btnAddFeed       = $('#btn-add-feed');
    btnAddFolder     = $('#btn-add-folder');
    btnSettings      = $('#btn-settings');
    searchInput      = $('#search-input');
    modalAddFeed     = $('#modal-add-feed');
    formAddFeed      = $('#form-add-feed');
    inputFeedUrl     = $('#input-feed-url');
    feedCandidates   = $('#feed-candidates');
    btnFeedSubmit    = $('#btn-feed-submit');
    modalManage      = $('#modal-manage');
    modalManageTitle = $('#modal-manage-title');
    modalManageBody  = $('#modal-manage-body');
    modalSettings    = $('#modal-settings');
    formSettings     = $('#form-settings');
    btnOPMLImport    = $('#btn-opml-import');
    btnOPMLExport    = $('#btn-opml-export');
    inputOPMLFile    = $('#input-opml-file');
    detailEmpty      = $('#item-detail-empty');
    detailContent    = $('#item-detail-content');
    detailTitle      = $('#detail-title');
    detailMeta       = $('#detail-meta');
    detailBody       = $('#detail-body');
    btnStar          = $('#btn-star');
    btnToggleRead    = $('#btn-toggle-read');
    btnReadability   = $('#btn-readability');
    btnOpen          = $('#btn-open');
    btnPrevItem      = $('#btn-prev-item');
    btnNextItem      = $('#btn-next-item');
    loadMoreSentinel = $('#load-more-sentinel');
    sidebarResizer   = $('#sidebar-resizer');
    itemListResizer  = $('#item-list-resizer');

    const [capability] = await Promise.all([API.getCapabilities(), loadSettings()]);
    state.titleTranslationAvailable = !!(capability && capability.title_translation);
    updateTitleTranslationButton();
    setupEventListeners();
    setupColumnResizers();
    setupInfiniteScroll();
    setupKeyBindings();
    await loadSidebar({ reloadItems: true });
  }

  // ── Sidebar ────────────────────────────────────────────────────
  async function loadSidebar({ reloadItems = false } = {}) {
    const [feeds, folders] = await Promise.all([
      API.getFeeds(), API.getFolders(), reloadItems ? null : loadStats(),
    ]);
    const oldNames = itemFeedNames();
    state.feeds    = feeds   || [];
    state.folders  = folders || [];
    if (!reloadItems && state.items.length) {
      // A feed may have acquired its title after the last article delta.
      const names = itemFeedNames();
      if (state.feeds.some(feed => names.get(feed.id) !== oldNames.get(feed.id))) {
        state.items.forEach((item, index) => {
          if (names.get(item.feed_id) !== oldNames.get(item.feed_id)) {
            itemList.children[index].querySelector('.item-feed-name').textContent = names.get(item.feed_id) || '';
          }
        });
      }
    }
    if (reloadItems) {
      await loadItems(true, { refreshStats: false });
      await loadStats(false);
    }
    renderSidebar();
  }

  async function loadStats(updateSidebar = true, { keepEmptyUnreadFeeds = true } = {}) {
    clearTimeout(statsTimer);
    const request = ++latestStatsRequest;
    const revision = readRevision;
    try {
      const stats = await API.getStats();
      if (!stats || request !== latestStatsRequest) return false;
      const starredView = state.filter === 'starred';
      const previous = starredView ? state.starStats : state.feedStats;
      // A concurrent read might already be in the snapshot. Its completion
      // schedules another sync. Star counts are independent of those writes.
      const current = revision === readRevision && !pendingReadUpdates.size;
      if (current) {
        const counts = stats.unread || {};
        // A trailing read sync can see an arrival before the next status poll.
        if (btnRefresh.disabled && state.sourceType !== 'all') {
          refreshScopeChanged ||= scopeCountsChanged(state.feedStats, counts);
        }
        state.feedStats = counts;
      }
      state.starStats = stats.starred || {};
      if (updateSidebar && state.filter !== 'all' && (current || starredView)) {
        syncSidebarCounts(previous, starredView ? state.starStats : state.feedStats,
          keepEmptyUnreadFeeds && !starredView && state.unreadListNeedsRefresh);
      }
      return current;
    } catch (err) {
      console.error('load article counts:', err);
      return false;
    }
  }

  function syncSidebarCounts(previous, counts, keepZero) {
    const ids = new Set([...Object.keys(previous), ...Object.keys(counts)]);
    for (const id of ids) {
      const before = previous[id] || 0;
      const after = counts[id] || 0;
      if (after === before) continue;
      if (!sidebarRows.has(+id) || (!after && !keepZero)) {
        renderSidebar(keepZero);
        return;
      }
      updateSidebarCount(+id, after, after - before);
    }
  }

  function renderSidebar(keepZero = false) {
    const retained = keepZero ? new Set(sidebarRows.keys()) : null;
    feedList.innerHTML = '';
    sidebarRows.clear();

    // Build folder map
    const byFolder = {};
    state.folders.forEach(f => { byFolder[f.id] = []; });
    const unfoldered = [];
    state.feeds.forEach(feed => {
      if (feed.folder_id && byFolder[feed.folder_id]) {
        byFolder[feed.folder_id].push(feed);
      } else {
        unfoldered.push(feed);
      }
    });

    // Render folders
    state.folders.forEach(folder => {
      const folderFeeds = byFolder[folder.id] || [];
      const visibleFolderFeeds = visibleSidebarFeeds(folderFeeds, retained);
      if ((state.filter === 'unread' || state.filter === 'starred') && visibleFolderFeeds.length === 0) return;
      const folderCount = sidebarCount(folderFeeds);
      const isActive = state.sourceType === 'folder' && state.sourceId === folder.id;
      const isOpen   = folder.is_expanded;

      const li = document.createElement('li');
      li.dataset.folderId = folder.id;

      // Folder header row
      const header = document.createElement('div');
      header.className = 'folder-header' + (isActive ? ' active' : '');
      header.innerHTML =
        `<span class="folder-toggle${isOpen ? ' open' : ''}">&#x25b6;</span>` +
        `<span class="folder-name">${escHTML(folder.title)}</span>`;
      appendCountBadge(header, folderCount);

      // Folder feed list (collapsible)
      const feedsUl = document.createElement('ul');
      feedsUl.className = 'folder-feeds';
      feedsUl.hidden = !isOpen;
      const folderBadge = { row: header, count: folderCount };
      visibleFolderFeeds.forEach(feed => {
        feedsUl.appendChild(makeFeedLi(feed, folderBadge));
      });

      // Triangle click toggles open/closed; clicking the rest of the header
      // selects the folder as source (so expanding doesn't force a reload)
      header.addEventListener('click', (e) => {
        if (e.target.dataset.action) return; // handled by delegation
        if (e.target.classList.contains('folder-toggle')) {
          const nowOpen = feedsUl.hidden;
          feedsUl.hidden = !nowOpen;
          e.target.classList.toggle('open', nowOpen);
          folder.is_expanded = nowOpen;
          API.updateFolder(folder.id, { is_expanded: nowOpen });
          return;
        }
        selectSource('folder', folder.id, folder.title);
      });

      li.appendChild(header);
      li.appendChild(feedsUl);
      feedList.appendChild(li);
    });

    // Render unfoldered feeds
    visibleSidebarFeeds(unfoldered, retained).forEach(feed => {
      feedList.appendChild(makeFeedLi(feed));
    });
  }

  function visibleSidebarFeeds(feeds, retained) {
    if (state.filter === 'unread') {
      return feeds.filter(feed => (state.feedStats[feed.id] || 0) > 0 || retained?.has(feed.id));
    }
    if (state.filter === 'starred') {
      return feeds.filter(feed => (state.starStats[feed.id] || 0) > 0);
    }
    return feeds;
  }

  function sidebarCount(feeds) {
    if (state.filter === 'unread') {
      return feeds.reduce((sum, feed) => sum + (state.feedStats[feed.id] || 0), 0);
    }
    if (state.filter === 'starred') {
      return feeds.reduce((sum, feed) => sum + (state.starStats[feed.id] || 0), 0);
    }
    return 0;
  }

  function sidebarFeedCount(feed) {
    if (state.filter === 'unread') return state.feedStats[feed.id] || 0;
    if (state.filter === 'starred') return state.starStats[feed.id] || 0;
    return 0;
  }

  function ensureVisibleSource() {
    if (state.filter !== 'unread' && state.filter !== 'starred') return false;

    const stats = state.filter === 'unread' ? state.feedStats : state.starStats;

    let hidden = false;
    if (state.sourceType === 'feed') {
      const feed = state.feeds.find(f => f.id === state.sourceId);
      hidden = !feed || (stats[feed.id] || 0) === 0;
    } else if (state.sourceType === 'folder') {
      const count = state.feeds
        .filter(f => f.folder_id === state.sourceId)
        .reduce((sum, f) => sum + (stats[f.id] || 0), 0);
      hidden = count === 0;
    }
    if (!hidden) return false;

    state.sourceType = 'all';
    state.sourceId = null;
    itemListTitle.textContent = state.filter === 'unread' ? 'Unread' : 'Starred';
    btnManageSource.hidden = true;
    return true;
  }

  function makeFeedLi(feed, folder = null) {
    const count = sidebarFeedCount(feed);
    const isActive = state.sourceType === 'feed' && state.sourceId === feed.id;

    const li = document.createElement('li');
    li.dataset.feedId = feed.id;

    const row = document.createElement('div');
    row.className = 'feed-row' + (isActive ? ' active' : '');

    sidebarRows.set(feed.id, { row, folder });

    // Favicon
    const img = document.createElement('img');
    img.className = 'feed-icon';
    img.src = `/api/feeds/${feed.id}/icon`;
    img.width = 16; img.height = 16;
    img.alt = '';
    img.onerror = () => {
      // Keep the feed list aligned and recognizable when a site does not
      // provide a usable favicon.
      img.onerror = null;
      img.src = '/hayari-mark.svg';
    };

    row.appendChild(img);
    row.insertAdjacentHTML('beforeend', `<span class="feed-name">${escHTML(feed.title || feed.feed_url)}</span>`);
    appendCountBadge(row, count);

    row.addEventListener('click', () => selectSource('feed', feed.id, feed.title || feed.feed_url));

    li.appendChild(row);
    return li;
  }

  function appendCountBadge(row, count) {
    setCountBadge(row, count, { showZero: state.filter === 'unread' });
  }

  function setCountBadge(row, count, { showZero = false } = {}) {
    let badge = row.querySelector('.sidebar-count-badge');
    if (count <= 0 && !showZero) {
      badge?.remove();
      return;
    }
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'sidebar-count-badge';
      row.appendChild(badge);
    }
    updateCountBadge(badge, count);
  }

  function updateSidebarCount(feedID, count, delta) {
    const entry = sidebarRows.get(feedID);
    if (!entry) return;
    setCountBadge(entry.row, count, { showZero: true });
    if (entry.folder) {
      entry.folder.count += delta;
      setCountBadge(entry.folder.row, entry.folder.count, { showZero: true });
    }
  }

  function applyUnreadListRefresh(redraw = true) {
    if (state.filter !== 'unread' || !state.unreadListNeedsRefresh) return;
    state.unreadListNeedsRefresh = false;
    ensureVisibleSource();
    if (redraw) renderSidebar();
  }

  function updateCountBadge(badge, count) {
    badge.textContent = count > MAX_UNREAD_BADGE_COUNT ? `${MAX_UNREAD_BADGE_COUNT}+` : String(count);
    const label = state.filter === 'starred' ? 'starred items' : 'unread items';
    badge.setAttribute('aria-label', `${count} ${label}`);
    badge.title = `${count} ${label}`;
  }

  function updateActiveSidebarItem() {
    feedList.querySelectorAll('.feed-row').forEach(row => {
      const feedID = +row.closest('[data-feed-id]').dataset.feedId;
      row.classList.toggle('active', state.sourceType === 'feed' && feedID === state.sourceId);
    });
    feedList.querySelectorAll('.folder-header').forEach(header => {
      const folderID = +header.closest('[data-folder-id]').dataset.folderId;
      header.classList.toggle('active', state.sourceType === 'folder' && folderID === state.sourceId);
    });
  }

  function selectSource(type, id, name, { refreshStats = true } = {}) {
    applyUnreadListRefresh();
    if (type !== state.sourceType || id !== state.sourceId) {
      closeDetail();
    }
    state.sourceType = type;
    state.sourceId   = id;
    itemListTitle.textContent = name || 'All items';
    btnManageSource.hidden = (type === 'all');
    updateTitleTranslationButton();
    updateActiveSidebarItem();
    appEl.classList.remove('show-sidebar'); // mobile: back to the list pane
    return loadItems(true, { refreshStats });
  }

  function selectFilter(filter, { reloadItems = true } = {}) {
    applyUnreadListRefresh(false);
    state.filter = filter;
    ensureVisibleSource();
    // Update tab highlight
    document.querySelectorAll('#status-tabs button').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.filter === filter);
    });
    // Update title when no specific source selected
    if (state.sourceType === 'all') {
      const labels = { unread: 'Unread', starred: 'Starred', all: 'All items' };
      itemListTitle.textContent = labels[filter] || 'Items';
    }
    btnManageSource.hidden = (state.sourceType === 'all');
    updateTitleTranslationButton();
    // Show mark-all-read only in unread view
    btnMarkAllRead.hidden = (filter !== 'unread');
    appEl.classList.remove('show-sidebar'); // mobile: back to the list pane
    renderSidebar();
    if (reloadItems) return loadItems(true);
  }

  // ── Item list ──────────────────────────────────────────────────
  function loadItems(reset = true, options = {}) {
    if (!reset && !state.nextCursor) return;
    if (state.loading && (!reset || (options.translationRevision !== undefined &&
        latestItemsRequest.translationRevision === options.translationRevision))) {
      return latestItemsRequest.promise;
    }
    const request = { reset, translationRevision: options.translationRevision };
    latestItemsRequest = request;
    request.promise = fetchItems(request, options);
    return request.promise;
  }

  async function fetchItems(request, {
    refreshStats = true, translationRevision, keepPosition = translationRevision !== undefined,
  }) {
    const { reset } = request;
    if (reset && !keepPosition) {
      refreshScopeChanged = false;
      pendingNextSelection = null;
      state.items = [];
      state.nextCursor = null;
      state.translationRevision = null;
      itemList.replaceChildren(loadMoreSentinel);
    }
    itemListEmpty.hidden = true;

    state.loading = true;
    const params = buildItemParams();
    const extraResults = translationRevision !== undefined ? TITLE_TRANSLATION_LIMIT : 0;
    params.limit = keepPosition ? Math.max(PAGE_SIZE, state.items.length + extraResults) : PAGE_SIZE;
    if (!reset) params.cursor = state.nextCursor;
    const refreshing = keepPosition && translationRevision === undefined;

    try {
      let data = refreshing ? await API.refreshItems(params, state.items) : await API.getItems(params);
      // A bulk write also covers unseen rows. Before appending an overlapping
      // page, recheck the same cursor after success, keeping earlier rows intact.
      while (!reset && request === latestItemsRequest) {
        const bulk = [...pendingReadUpdates].findLast(write => !write.item);
        if (bulk) {
          await bulk.promise;
        } else if (request.retryPage) {
          request.retryPage = false;
          request.localChanges = undefined;
          data = await API.getItems(params);
        } else break;
      }
      if (request !== latestItemsRequest) return;
      const translations = data?.title_translations;
      const revision = translations?.revision ?? null;
      if (!reset && translations && revision !== state.translationRevision) {
        // New search matches can be above the current cursor.
        return loadItems(true, { refreshStats, translationRevision: revision });
      }
      const newItems = data?.items || [];
      if (keepPosition) {
        const ids = refreshing ? data.ids || [] : newItems.map(item => item.id);
        // Field overrides cannot repair membership or a stale cursor.
        if (conflictsWithFilter(request, ids)) {
          return loadItems(true, { refreshStats, keepPosition: true });
        }
        replaceItemList(ids, newItems, request);
      } else {
        if (request.localChanges) {
          for (const item of newItems) Object.assign(item, request.localChanges.get(item.id));
        }
        state.items.push(...newItems);
        renderItems(newItems);
      }
      state.nextCursor = data?.next_cursor || null;
      state.translationRevision = revision;
      itemListEmpty.textContent = 'No items';
      itemListEmpty.hidden = state.items.length > 0;
      if (refreshStats) loadStats();
      if (translations?.running) watchSearchTranslations();
      if (state.nextCursor) {
        // Report the new intersection even if the sentinel never left the margin.
        loadMoreObserver.unobserve(loadMoreSentinel);
        loadMoreObserver.observe(loadMoreSentinel);
      }
    } catch (err) {
      if (request !== latestItemsRequest) return;
      pendingNextSelection = null;
      console.error('loadItems:', err);
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'outline small';
      retry.textContent = 'Retry';
      retry.addEventListener('click', () => loadItems(reset, { refreshStats, translationRevision, keepPosition }));
      itemListEmpty.textContent = reset ? 'Failed to load items. ' : 'Failed to load more items. ';
      itemListEmpty.appendChild(retry);
      itemListEmpty.hidden = false;
    } finally {
      if (request === latestItemsRequest) {
        state.loading = false;
        const selection = pendingNextSelection;
        pendingNextSelection = null;
        if (selection && selection === state.selectedDetail && currentIndex() >= 0) navigateItems(1);
      }
    }
  }

  function conflictsWithFilter(request, ids) {
    if (state.filter === 'all') return false;
    if (!request.localChanges) return false;
    const visible = new Set(ids);
    for (const [id, change] of request.localChanges) {
      if (state.filter === 'unread' && change.status && visible.has(id) !== (change.status === 'unread')) return true;
      if (state.filter === 'starred' && change.starred !== undefined && visible.has(id) !== change.starred) return true;
    }
    return false;
  }

  function replaceItemList(ids, changes, request) {
    if (!changes.length && ids.length === state.items.length && ids.every((id, i) => id === state.items[i].id)) return;
    const old = new Map(state.items.map(item => [item.id, item]));
    const selected = state.selectedDetail?.item;
    const changed = new Map(changes.map(item => [item.id, item]));
    const keep = new Set(ids);
    const rows = new Map([...itemList.children].filter(row => row.dataset.itemId)
      .map(row => [+row.dataset.itemId, row]));
    const scrollTop = itemList.scrollTop;
    const top = itemList.getBoundingClientRect().top;
    const anchor = scrollTop > 0 && state.items.find(item =>
      keep.has(item.id) && rows.get(item.id).getBoundingClientRect().bottom > top);
    const anchorRow = anchor && rows.get(anchor.id);
    const anchorTop = anchorRow && anchorRow.getBoundingClientRect().top;

    for (const [id, row] of rows) {
      if (!keep.has(id)) row.remove();
    }
    const feedNames = itemFeedNames();
    let before = itemList.firstElementChild;
    state.items = ids.map(id => {
      const update = changed.get(id);
      // Keep the object captured by the row's click handler, including a
      // cached body and any in-flight detail request.
      const item = old.get(id) || (selected?.id === id ? selected : update);
      if (update) {
        Object.assign(item, update, request.localChanges?.get(id));
        if (selected?.id === id) {
          Object.assign(selected, item);
          detailTitle.textContent = itemTitle(item);
          updateDetailToolbar(selected);
        }
      }
      const row = rows.get(id) || makeItemRow(item);
      if (update || !rows.has(id)) fillItemRow(row, item, feedNames.get(item.feed_id) || '');
      if (row !== before) itemList.insertBefore(row, before);
      before = row.nextElementSibling;
      return item;
    });
    itemList.scrollTop = anchorRow ? itemList.scrollTop + anchorRow.getBoundingClientRect().top - anchorTop : scrollTop;
  }

  // A list snapshot can be older than a successful write on the same row.
  function rememberItemChange(id, change) {
    if (!state.loading) return;
    const changes = latestItemsRequest.localChanges ??= new Map();
    changes.set(id, { ...changes.get(id), ...change });
  }

  function buildItemParams() {
    const p = {};
    if (state.filter === 'starred') {
      p.starred = 'true';
    } else if (state.filter !== 'all') {
      p.status = state.filter;
    }
    if (state.sourceType === 'feed')   p.feed_id   = state.sourceId;
    if (state.sourceType === 'folder') p.folder_id = state.sourceId;
    if (state.search) p.search = state.search;
    return p;
  }

  function itemFeedNames() {
    return new Map(state.feeds.map(feed => [feed.id, feed.title || feed.feed_url]));
  }

  function renderItems(items) {
    const feedNames = itemFeedNames();
    for (const item of items) {
      const row = makeItemRow(item);
      fillItemRow(row, item, feedNames.get(item.feed_id) || '');
      itemList.insertBefore(row, loadMoreSentinel);
    }
  }

  function makeItemRow(item) {
    const li = document.createElement('li');
    li.dataset.itemId = item.id;
    li.setAttribute('role', 'option');
    li.addEventListener('click', () => selectItem(item));
    return li;
  }

  function fillItemRow(li, item, feedName) {
    const isSelected = item.id === state.selectedDetail?.item.id;
    li.setAttribute('aria-selected', String(isSelected));
    const isUnread  = item.status === 'unread';
    const isStarred = !!item.starred;
    li.className = 'item-entry' +
      (isUnread  ? ' unread'  : '') +
      (isStarred ? ' starred' : '') +
      (isSelected ? ' selected' : '');

    li.innerHTML =
      `<div class="item-top-row">` +
        `<span class="item-feed-name">${escHTML(feedName)}</span>` +
        (isStarred ? `<span class="item-star-mark">&#x2605;</span>` : '') +
        `<span class="item-date">${relativeDate(item.date)}</span>` +
      `</div>` +
      `<span class="item-title">${escHTML(itemTitle(item))}</span>`;
  }

  // ── Item selection ─────────────────────────────────────────────
  function selectItem(item) {
    // Deselect previous
    itemList.querySelectorAll('.selected').forEach(el => {
      el.classList.remove('selected');
      el.setAttribute('aria-selected', 'false');
    });

    // Select current
    const li = itemList.querySelector(`[data-item-id="${item.id}"]`);
    if (li) {
      li.classList.add('selected');
      li.setAttribute('aria-selected', 'true');
      li.scrollIntoView({ block: 'nearest' });
    }

    if (state.selectedDetail?.item !== item) {
      // A new selection gets a new identity even when returning to the same row.
      state.selectedDetail = { item, loading: false, readabilityRequest: null };
    }
    const detail = state.selectedDetail;
    detail.readabilityRequest = null;
    showDetail(item);
    setItemStatus(item, 'read');
    if (item.content === undefined && !detail.loading) {
      loadItemBody(detail);
    } else {
      renderItemBody(detail);
    }
  }

  function currentIndex() {
    const item = state.selectedDetail?.item;
    return item ? state.items.findIndex(i => i.id === item.id) : -1;
  }

  function navigateItems(dir) {
    const items = state.items;
    if (!items.length) return;
    const idx = currentIndex();
    const target = Math.max(0, idx + dir);
    if (target < items.length) {
      if (target !== idx) selectItem(items[target]);
      if (target >= items.length - 5 && state.nextCursor) loadItems(false);
      return;
    }

    // A translation revision can replace this page while it loads. The
    // winning request takes one step from the still-selected article.
    if (!state.nextCursor) return;
    pendingNextSelection = state.selectedDetail;
    loadItems(false);
  }

  // ── Article detail ─────────────────────────────────────────────
  function showDetail(item) {
    detailEmpty.hidden   = true;
    detailContent.hidden = false;
    appEl.classList.add('show-detail');     // narrow screens: detail pane takes over
    appEl.classList.remove('show-sidebar');
    btnReadability.classList.remove('active');

    // Title
    detailTitle.textContent = itemTitle(item);

    // Toolbar open link
    btnOpen.href = item.link || '#';

    // Toolbar states
    updateDetailToolbar(item);

    // Meta
    const feedName = state.feeds.find(f => f.id === item.feed_id);
    const parts = [];
    if (feedName) parts.push(`<a href="#" data-source-feed="${item.feed_id}">${escHTML(feedName.title || feedName.feed_url)}</a>`);
    if (item.author) parts.push(escHTML(item.author));
    if (item.date)   parts.push(`<time>${fullDate(item.date)}</time>`);
    if (item.link)   parts.push(`<a href="${encHTML(item.link)}" target="_blank" rel="noopener">Original</a>`);
    detailMeta.innerHTML = parts.join('<span class="sep"> · </span>');
    // Feed-name clicks are handled by the delegated listener in setupEventListeners
  }

  async function loadItemBody(detail) {
    detail.loading = true;
    renderItemBody(detail);
    let result;
    try {
      result = await API.getItem(detail.item.id);
    } catch (_) {
      result = null;
    }
    if (state.selectedDetail !== detail) return;
    // The selected summary supplies the title and current toolbar state.
    if (result) detail.item.content = result.content ?? '';
    detail.loading = false;
    if (!detail.readabilityRequest) renderItemBody(detail);
  }

  function renderItemBody(detail) {
    if (detail.loading) {
      renderArticleHTML('<p><em>Loading&#x2026;</em></p>');
    } else if (detail.item.content !== undefined) {
      renderArticleHTML(detail.item.content || '<p><em>No content.</em></p>');
      prepareArticleLinks(detailBody);
    } else {
      renderArticleHTML('<p><em>Could not load article.</em></p>');
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'outline small';
      retry.textContent = 'Retry';
      retry.addEventListener('click', () => loadItemBody(detail));
      detailBody.firstElementChild.append(' ', retry);
    }
  }

  function renderArticleHTML(html) {
    detailBody.innerHTML = html;
    detailBody.scrollTop = 0;
  }

  function prepareArticleLinks(container) {
    container.querySelectorAll('a[href]').forEach(link => {
      if (link.getAttribute('href').startsWith('#')) return;
      const rel = new Set(link.rel.split(/\s+/).filter(Boolean));
      rel.add('noopener');
      rel.add('noreferrer');
      link.target = '_blank';
      link.rel = [...rel].join(' ');
    });
  }

  function updateDetailToolbar(item) {
    if (!item) return;
    btnStar.textContent       = item.starred ? '★' : '☆';
    btnStar.classList.toggle('active', !!item.starred);
    btnToggleRead.textContent = item.status === 'read' ? '●' : '○';
    btnToggleRead.classList.toggle('active', item.status === 'read');
  }

  async function toggleStar() {
    const item = state.selectedDetail?.item;
    if (!item) return;
    const newStarred = !item.starred;
    item.starred = newStarred;

    try {
      await API.updateItem(item.id, { starred: newStarred });
    } catch (_) {
      // Rollback on failure
      item.starred = !newStarred;
      if (state.selectedDetail?.item === item) updateDetailToolbar(item);
      return;
    }

    item.starred = newStarred;
    rememberItemChange(item.id, { starred: newStarred });
    const li = itemList.querySelector(`[data-item-id="${item.id}"]`);
    if (li) {
      li.classList.toggle('starred', newStarred);
      const mark = li.querySelector('.item-star-mark');
      if (newStarred && !mark) {
        const span = document.createElement('span');
        span.className = 'item-star-mark';
        span.innerHTML = '&#x2605;';
        li.querySelector('.item-top-row').insertBefore(span, li.querySelector('.item-date'));
      } else if (!newStarred && mark) {
        mark.remove();
      }
    }

    const listedItem = state.items.find(entry => entry.id === item.id);
    if (listedItem && listedItem !== item) listedItem.starred = newStarred;
    const selectedItem = state.selectedDetail?.item;
    if (selectedItem?.id === item.id) {
      if (selectedItem !== item) selectedItem.starred = newStarred;
      updateDetailToolbar(selectedItem);
    }
    await loadStats();

    if (state.filter === 'starred') {
      if (ensureVisibleSource()) renderSidebar();
      await loadItems(true, { refreshStats: false });
    }
  }

  function requestedStatus(item) {
    const pending = [...pendingReadUpdates].findLast(write => write.matches(item));
    return pending?.status ?? item.status;
  }

  function toggleRead() {
    const item = state.selectedDetail?.item;
    if (item) return setItemStatus(item, requestedStatus(item) === 'read' ? 'unread' : 'read');
  }

  // Folder membership can change on another device. Order bulk writes
  // against all other writes, but keep reads of distinct articles parallel.
  function queueReadUpdate(item, status, matches, save) {
    const earlier = [...pendingReadUpdates].filter(write =>
      !item || !write.item || write.matches(item));
    const write = { item, status, matches };
    pendingReadUpdates.add(write);
    write.promise = Promise.all(earlier.map(other => other.promise))
      .then(save)
      .catch(err => console.error('set item status:', err))
      .finally(() => {
        pendingReadUpdates.delete(write);
        ++readRevision;
        clearTimeout(statsTimer);
        if (!pendingReadUpdates.size) {
          if (item) statsTimer = setTimeout(() => loadStats(), 750);
          else loadStats();
        }
      });
    return write.promise;
  }

  function setItemStatus(item, status) {
    if (requestedStatus(item) === status) return;
    const { filter, sourceType, sourceId, search } = state;
    return queueReadUpdate(item, status, entry => entry.id === item.id, async () => {
      const changed = await API.updateItem(item.id, { status });
      const index = state.items.findIndex(entry => entry.id === item.id);
      rememberItemChange(item.id, { status });
      applyItemStatus(item, status, index);
      // A delta or a reload of the same source can omit a still-read row.
      // Check membership after the pending snapshot, regardless of selection.
      if (status === 'unread' && filter === 'unread' && index < 0) {
        refreshItemList(() =>
          state.filter === filter && state.search === search &&
          state.sourceType === sourceType && state.sourceId === sourceId &&
          !state.items.some(entry => entry.id === item.id));
      }
      if (changed) {
        changeUnreadCount(item.feed_id, status === 'unread' ? 1 : -1);
        if (state.filter === 'unread' && !state.unreadListNeedsRefresh && !state.feedStats[item.feed_id]) {
          renderSidebar();
        }
      }
    });
  }

  function changeUnreadCount(feedID, delta) {
    const before = state.feedStats[feedID] || 0;
    const after = Math.max(0, before + delta);
    if (after) state.feedStats[feedID] = after;
    else delete state.feedStats[feedID];
    if (state.filter !== 'unread') return;
    if (after && !sidebarRows.has(feedID)) renderSidebar(true);
    else updateSidebarCount(feedID, after, after - before);
  }

  function applyItemStatus(item, status, index) {
    item.status = status;
    if (index >= 0) {
      if (state.filter === 'unread') state.unreadListNeedsRefresh = true;
      state.items[index].status = status;
      itemList.children[index].classList.toggle('unread', status === 'unread');
    }
    const selectedItem = state.selectedDetail?.item;
    if (selectedItem?.id === item.id) {
      selectedItem.status = status;
      updateDetailToolbar(selectedItem);
    }
  }

  async function toggleReadability() {
    const detail = state.selectedDetail;
    if (!detail) return;
    if (detail.readabilityRequest) {
      detail.readabilityRequest = null;
      btnReadability.classList.remove('active');
      renderItemBody(detail);
      return;
    }

    const request = {};
    detail.readabilityRequest = request;
    btnReadability.classList.add('active');
    renderArticleHTML('<p><em>Loading&#x2026;</em></p>');
    try {
      const result = await API.fetchPage(detail.item.link);
      if (state.selectedDetail !== detail || detail.readabilityRequest !== request) return;
      if (!result?.content) throw new Error('empty');
      renderArticleHTML(extractContent(result.content));
    } catch (_) {
      if (state.selectedDetail !== detail || detail.readabilityRequest !== request) return;
      detail.readabilityRequest = null;
      btnReadability.classList.remove('active');
      renderItemBody(detail);
      const error = document.createElement('p');
      error.textContent = 'Could not fetch article.';
      detailBody.prepend(error);
    }
  }

  // Simple client-side content extraction
  function extractContent(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    ['script','style','noscript','nav','header','footer','aside','form','iframe'].forEach(tag => {
      doc.querySelectorAll(tag).forEach(el => el.remove());
    });
    const main = doc.querySelector('main, article, [role="main"], .entry-content, .post-content, #content');
    return (main || doc.body || doc.documentElement).innerHTML;
  }

  function openCurrentExternal() {
    const link = state.selectedDetail?.item.link;
    if (link) {
      window.open(link, '_blank', 'noopener');
    }
  }

  function closeDetail() {
    state.selectedDetail = null;
    itemList.querySelectorAll('.selected').forEach(el => {
      el.classList.remove('selected');
      el.setAttribute('aria-selected', 'false');
    });
    detailEmpty.hidden   = false;
    detailContent.hidden = true;
    appEl.classList.remove('show-detail');
  }

  function scrollDetail(dy) {
    detailBody.scrollBy({ top: dy, behavior: 'smooth' });
  }

  // ── Feed management ────────────────────────────────────────────
  function openAddFeedModal() {
    inputFeedUrl.value    = '';
    feedCandidates.hidden = true;
    feedCandidates.innerHTML = '';
    btnFeedSubmit.textContent = 'Find';
    state.addFeedMode = 'find';
    modalAddFeed.showModal();
    setTimeout(() => inputFeedUrl.focus(), 50);
  }

  async function handleAddFeedSubmit(e) {
    e.preventDefault();

    if (state.addFeedMode === 'subscribe') {
      // Subscribe to selected candidate or entered URL
      const radio = feedCandidates.querySelector('input[type="radio"]:checked');
      const url   = radio ? radio.value : inputFeedUrl.value.trim();
      await subscribeFeed(url, null);
      return;
    }

    // mode === 'find'
    const url = inputFeedUrl.value.trim();
    if (!url) return;
    btnFeedSubmit.setAttribute('aria-busy', 'true');
    try {
      const candidates = await API.findFeeds(url);
      if (!candidates || candidates.length === 0) {
        // Try direct subscribe
        await subscribeFeed(url, null);
        return;
      }
      if (candidates.length === 1) {
        await subscribeFeed(candidates[0].url, null);
        return;
      }
      // Show candidates
      feedCandidates.innerHTML = candidates.map((c, i) =>
        `<label class="feed-candidate">
          <input type="radio" name="feed-url" value="${encHTML(c.url)}"${i === 0 ? ' checked' : ''}>
          <span>
            <span class="feed-candidate-title">${escHTML(c.title || c.url)}</span>
            <span class="feed-candidate-url">${escHTML(c.url)}</span>
          </span>
        </label>`
      ).join('');
      feedCandidates.hidden = false;
      state.addFeedMode = 'subscribe';
      btnFeedSubmit.textContent = 'Subscribe';
    } catch (err) {
      alert('Error: ' + err.message);
    } finally {
      btnFeedSubmit.removeAttribute('aria-busy');
    }
  }

  async function subscribeFeed(url, folderID) {
    btnFeedSubmit.setAttribute('aria-busy', 'true');
    try {
      const feed = await API.createFeed(url, folderID);
      modalAddFeed.close();
      await loadSidebar();
      if ((state.filter === 'unread' && (state.feedStats[feed.id] || 0) === 0) ||
          (state.filter === 'starred' && (state.starStats[feed.id] || 0) === 0)) {
        selectFilter('all', { reloadItems: false });
      }
      await selectSource('feed', feed.id, feed.title || feed.feed_url, { refreshStats: false });
    } catch (err) {
      alert('Error: ' + err.message);
    } finally {
      btnFeedSubmit.removeAttribute('aria-busy');
    }
  }

  function openEditFeed(feedId) {
    const feed = state.feeds.find(f => f.id === +feedId);
    if (!feed) return;

    modalManageTitle.textContent = 'Edit Feed';

    const folderOptions = state.folders.map(f =>
      `<option value="${f.id}"${feed.folder_id === f.id ? ' selected' : ''}>${escHTML(f.title)}</option>`
    ).join('');

    modalManageBody.innerHTML =
      `<form id="form-edit-feed">
        <label>Feed URL
          <input type="url" value="${encHTML(feed.feed_url)}" readonly />
        </label>
        <label>Name
          <input type="text" name="title" value="${encHTML(feed.title || '')}" />
        </label>
        <label>Folder
          <select name="folder_id">
            <option value=""${!feed.folder_id ? ' selected' : ''}>No folder</option>
            ${folderOptions}
          </select>
        </label>
		<label>Hide articles with title keywords
		  <input type="text" name="title_filter_keywords" value="${encHTML(feed.title_filter_keywords || '')}" />
		  <small>Comma-separated keywords. Articles whose titles contain any keyword are hidden when fetched.</small>
		</label>
        <div class="manage-footer">
          <button type="button" class="btn-danger" id="btn-do-delete-feed">Delete</button>
          <button type="submit">Save</button>
        </div>
      </form>`;

    modalManageBody.querySelector('#form-edit-feed').addEventListener('submit', async (e) => {
      e.preventDefault();
      const data = Object.fromEntries(new FormData(e.target));
      const payload = {};
      if (data.title) payload.title = data.title;
      payload.folder_id = data.folder_id ? +data.folder_id : null;
		payload.title_filter_keywords = data.title_filter_keywords;
      await API.updateFeed(feedId, payload);
      modalManage.close();
      await loadSidebar({ reloadItems: true });
    });

    modalManageBody.querySelector('#btn-do-delete-feed').addEventListener('click', async () => {
      if (!confirm(`Delete "${feed.title || feed.feed_url}"?`)) return;
      await API.deleteFeed(feedId);
      modalManage.close();
      await loadSidebar({ reloadItems: true });
    });

    modalManage.showModal();
  }

  function openEditFolder(folderId) {
    const folder = state.folders.find(f => f.id === +folderId);
    if (!folder) return;

    modalManageTitle.textContent = 'Edit Folder';
    modalManageBody.innerHTML =
      `<form id="form-edit-folder">
        <label>Name
          <input type="text" name="title" value="${encHTML(folder.title)}" required />
        </label>
        <div class="manage-footer">
          <button type="button" class="btn-danger" id="btn-do-delete-folder">Delete</button>
          <button type="submit">Save</button>
        </div>
      </form>`;

    modalManageBody.querySelector('#form-edit-folder').addEventListener('submit', async (e) => {
      e.preventDefault();
      const { title } = Object.fromEntries(new FormData(e.target));
      await API.updateFolder(folderId, { title });
      modalManage.close();
      await loadSidebar();
    });

    modalManageBody.querySelector('#btn-do-delete-folder').addEventListener('click', async () => {
      if (!confirm(`Delete folder "${folder.title}"? (Feeds will become unfoldered)`)) return;
      await API.deleteFolder(folderId);
      modalManage.close();
      await loadSidebar();
    });

    modalManage.showModal();
  }

  function openCreateFolder() {
    modalManageTitle.textContent = 'New Folder';
    modalManageBody.innerHTML =
      `<form id="form-create-folder">
        <label>Name
          <input type="text" name="title" required autofocus />
        </label>
        <div class="manage-footer">
          <span></span>
          <button type="submit">Create</button>
        </div>
      </form>`;

    const form = modalManageBody.querySelector('#form-create-folder');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const { title } = Object.fromEntries(new FormData(e.target));
      const cleanTitle = title.trim();
      if (!cleanTitle) return;
      await API.createFolder(cleanTitle);
      modalManage.close();
      await loadSidebar();
    });
    modalManage.showModal();
    form.elements.title.focus();
  }

  // ── Source navigation (l / h) ──────────────────────────────────
  function buildSourceList() {
    const list = [{ type: 'all', id: null, name: 'All' }];
    state.folders.forEach(folder => {
      const folderFeeds = state.feeds.filter(f => f.folder_id === folder.id);
      const visibleFolderFeeds = visibleSidebarFeeds(folderFeeds);
      if ((state.filter === 'unread' || state.filter === 'starred') && visibleFolderFeeds.length === 0) return;
      list.push({ type: 'folder', id: folder.id, name: folder.title });
      visibleFolderFeeds.forEach(feed => {
        list.push({ type: 'feed', id: feed.id, name: feed.title || feed.feed_url });
      });
    });
    visibleSidebarFeeds(state.feeds.filter(f => !f.folder_id)).forEach(feed => {
      list.push({ type: 'feed', id: feed.id, name: feed.title || feed.feed_url });
    });
    return list;
  }

  function navigateSource(dir) {
    applyUnreadListRefresh();
    const list = buildSourceList();
    const idx  = list.findIndex(s => s.type === state.sourceType && s.id === state.sourceId);
    const next = list[Math.max(0, Math.min(list.length - 1, idx + dir))];
    selectSource(next.type, next.id, next.name);
  }

  // ── Mark all read ──────────────────────────────────────────────
  function sourceIncludesFeed(feedID) {
    if (state.sourceType === 'feed') return state.sourceId === feedID;
    if (state.sourceType === 'folder') {
      return state.feeds.some(feed => feed.id === feedID && feed.folder_id === state.sourceId);
    }
    return true;
  }

  async function markAllRead() {
    if (!window.confirm('Mark all items in this view as read?')) return;

    const params = {};
    if (state.sourceType === 'feed')   params.feed_id   = state.sourceId;
    if (state.sourceType === 'folder') params.folder_id = state.sourceId;
    // Only rows already in this view are known targets. A concurrent list
    // response may include articles saved after the server committed the POST.
    const targets = new Map(state.items.map(item => [item.id, item.feed_id]));
    const selected = state.selectedDetail?.item;
    // A refresh can leave the detail open after its feed left this folder.
    if (selected && !targets.has(selected.id) && sourceIncludesFeed(selected.feed_id)) {
      targets.set(selected.id, selected.feed_id);
    }
    const matches = item => targets.has(item.id);
    return queueReadUpdate(null, 'read', matches, async () => {
      await API.markAllRead(params);
      if (state.loading && !latestItemsRequest.reset) {
        latestItemsRequest.retryPage = true;
      } else if (state.loading) {
        for (const id of targets.keys()) rememberItemChange(id, { status: 'read' });
      }
      // Navigation may have changed the visible rows while the POST waited.
      state.items.forEach((item, index) => {
        if (matches(item)) applyItemStatus(item, 'read', index);
      });
      const detail = state.selectedDetail?.item;
      if (detail && matches(detail) && currentIndex() < 0) applyItemStatus(detail, 'read', -1);
      // After navigation the immediate stats sync knows about new arrivals.
      // A queued toggle, however, needs a local baseline before that sync.
      if (!state.unreadListNeedsRefresh && pendingReadUpdates.size === 1) return;
      for (const id of new Set(targets.values())) {
        if (state.feedStats[id]) changeUnreadCount(id, -state.feedStats[id]);
      }
    });
  }

  // ── Search ─────────────────────────────────────────────────────
  let searchTimer = null;

  function handleSearchInput() {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.search = searchInput.value.trim();
      loadItems(true);
    }, 300);
  }

  function focusSearch() {
    searchInput.focus();
    searchInput.select();
  }

  // ── Settings ───────────────────────────────────────────────────
  async function loadSettings() {
    const s = await API.getSettings();
    if (s) applySettings(s);
    return s;
  }

  async function openSettings() {
    const s = await API.getSettings();
    if (s) {
      ['theme', 'font_size', 'refresh_rate', 'item_max_age_days'].forEach(key => {
        const el = formSettings.querySelector(`[name="${key}"]`);
        if (el && s[key] != null) el.value = key === 'theme' && s[key] === 'beige' ? 'light' : s[key];
      });
    }
    modalSettings.showModal();
  }

  function applySettings(s) {
    if (s.theme) {
      // The stylesheet follows the system preference only when data-theme is
      // absent; "auto" is not a recognized value and would lock the page to
      // light mode.
      if (s.theme === 'auto') {
        document.documentElement.removeAttribute('data-theme');
        document.documentElement.removeAttribute('data-color-scheme');
      } else if (s.theme === 'beige') {
        // Beige was an experimental setting. Keep old saved values readable
        // while the theme is intentionally removed from Settings.
        document.documentElement.setAttribute('data-theme', 'light');
        document.documentElement.removeAttribute('data-color-scheme');
      } else {
        document.documentElement.setAttribute('data-theme', s.theme);
        document.documentElement.removeAttribute('data-color-scheme');
      }
    }
    const sizes = { small: '90%', medium: '100%', large: '115%' };
    if (s.font_size && sizes[s.font_size]) {
      document.documentElement.style.fontSize = sizes[s.font_size];
    }
  }

  // ── OPML ───────────────────────────────────────────────────────
  function triggerOPMLImport() { inputOPMLFile.click(); }

  async function handleOPMLFile(e) {
    const file = e.target.files[0];
    if (!file) return;
    const text = await file.text();
    try {
      const result = await API.importOPML(text);
      alert(`Imported ${result.imported} feed(s).`);
      await loadSidebar({ reloadItems: true });
    } catch (err) {
      alert('Import failed: ' + err.message);
    }
    inputOPMLFile.value = '';
  }

  function scopeCountsChanged(previous, current) {
    const changed = id => previous[id] !== current[id];
    if (state.sourceType === 'feed') return changed(state.sourceId);
    return state.feeds.some(feed => feed.folder_id === state.sourceId && changed(feed.id));
  }

  async function refreshItemList(stillNeeded) {
    // Finish a pending page before taking the list of known IDs.
    while (state.loading) await latestItemsRequest.promise;
    if (stillNeeded && !stillNeeded()) return;
    return loadItems(true, { refreshStats: false, keepPosition: true });
  }

  // ── Event listeners ────────────────────────────────────────────
  function setupEventListeners() {
    // Status filter tabs
    document.querySelectorAll('#status-tabs button').forEach(btn => {
      btn.addEventListener('click', () => selectFilter(btn.dataset.filter));
    });

    // Refresh
    btnRefresh.addEventListener('click', async () => {
      btnRefresh.setAttribute('aria-busy', 'true');
      btnRefresh.disabled = true;
      refreshScopeChanged = false;
      try {
        const refresh = await API.refreshFeeds();
        let articleRevision = refresh?.article_revision;
        let status = await API.getStatus();
        while (status?.running) {
          if (status.article_revision !== articleRevision) {
            articleRevision = status.article_revision;
            const current = await loadStats(true, { keepEmptyUnreadFeeds: false });
            // New articles arrive unread and unstarred. Defer unrelated
            // feeds and any same-count replacements to the final check.
            const relevant = state.filter !== 'starred' &&
              (!current || state.sourceType === 'all' || refreshScopeChanged);
            refreshScopeChanged = false;
            if (relevant) await refreshItemList();
          }
          await new Promise(resolve => setTimeout(resolve, 500));
          status = await API.getStatus();
        }
        if (!status) return;
        await loadSidebar();
        // Unchanged counts and arrival revision cannot detect exchanged
        // read states or a feed moving between folders.
        await refreshItemList();
        state.items.forEach((item, index) => {
          const date = itemList.children[index].querySelector('.item-date');
          const text = relativeDate(item.date);
          if (date.textContent !== text) date.textContent = text;
        });
      } catch (err) {
        alert('Refresh failed: ' + err.message);
      } finally {
        btnRefresh.removeAttribute('aria-busy');
        btnRefresh.disabled = false;
      }
    });

    // Mark all read
    btnMarkAllRead.addEventListener('click', markAllRead);
    btnTranslateTitles.addEventListener('click', startTitleTranslations);
    btnManageSource.addEventListener('click', () => {
      if (state.sourceType === 'feed') openEditFeed(state.sourceId);
      if (state.sourceType === 'folder') openEditFolder(state.sourceId);
    });

    // Search
    searchInput.addEventListener('input', handleSearchInput);
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { searchInput.blur(); searchInput.value = ''; state.search = ''; loadItems(true); }
    });

    // Add feed
    btnAddFeed.addEventListener('click', openAddFeedModal);
    btnAddFolder.addEventListener('click', openCreateFolder);
    formAddFeed.addEventListener('submit', handleAddFeedSubmit);

    // Mobile pane navigation
    $('#btn-show-sidebar').addEventListener('click', () => {
      appEl.classList.toggle('show-sidebar');
    });
    $('#btn-back-list').addEventListener('click', () => {
      // Back to the list keeping the selection (q clears it entirely)
      appEl.classList.remove('show-detail');
    });

    // Article toolbar
    btnStar.addEventListener('click', toggleStar);
    btnToggleRead.addEventListener('click', toggleRead);
    btnReadability.addEventListener('click', toggleReadability);
    btnPrevItem.addEventListener('click', () => navigateItems(-1));
    btnNextItem.addEventListener('click', () => navigateItems(1));

    // Meta feed-name click
    detailMeta.addEventListener('click', (e) => {
      const a = e.target.closest('[data-source-feed]');
      if (a) {
        e.preventDefault();
        const fid  = +a.dataset.sourceFeed;
        const feed = state.feeds.find(f => f.id === fid);
        if (feed) selectSource('feed', fid, feed.title || feed.feed_url);
      }
    });

    // Settings
    btnSettings.addEventListener('click', openSettings);
    formSettings.addEventListener('submit', async (e) => {
      e.preventDefault();
      const data = Object.fromEntries(new FormData(formSettings));
      await API.saveSettings(data);
      applySettings(data);
      modalSettings.close();
    });

    // OPML
    btnOPMLImport.addEventListener('click', triggerOPMLImport);
    btnOPMLExport.addEventListener('click', API.exportOPML);
    inputOPMLFile.addEventListener('change', handleOPMLFile);

    // Close modals on backdrop click or data-close-modal buttons
    [modalAddFeed, modalManage, modalSettings].forEach(modal => {
      modal.addEventListener('click', (e) => { if (e.target === modal) modal.close(); });
      modal.querySelectorAll('[data-close-modal]').forEach(btn => {
        btn.addEventListener('click', () => modal.close());
      });
    });

    // Hide mark-all-read on non-unread filter
    btnMarkAllRead.hidden = (state.filter !== 'unread');
  }

  // ── Desktop column resizing ───────────────────────────────────
  function setupColumnResizers() {
    preferredColumnWidths = savedColumnWidths();
    applyColumnWidths(preferredColumnWidths);

    enableColumnResizer(sidebarResizer, 'sidebar', 'itemList');
    enableColumnResizer(itemListResizer, 'itemList', 'sidebar');
    window.addEventListener('resize', () => applyColumnWidths(preferredColumnWidths));
  }

  function savedColumnWidths() {
    return Object.fromEntries(Object.entries(columnWidths).map(([name, column]) => {
      const saved = Number(localStorage.getItem(column.storageKey));
      return [name, Number.isFinite(saved) && saved > 0 ? saved : column.fallback];
    }));
  }

  function applyColumnWidths(widths) {
    if (window.matchMedia('(max-width: 900px)').matches) return;

    const available = appEl.clientWidth - minDetailWidth - resizerWidth;
    let sidebar = Math.max(columnWidths.sidebar.min, widths.sidebar);
    let itemList = Math.max(columnWidths.itemList.min, widths.itemList);
    let overflow = sidebar + itemList - available;

    if (overflow > 0) {
      const itemListReduction = Math.min(overflow, itemList - columnWidths.itemList.min);
      itemList -= itemListReduction;
      overflow -= itemListReduction;
      sidebar = Math.max(columnWidths.sidebar.min, sidebar - overflow);
    }

    appEl.style.setProperty(columnWidths.sidebar.cssVar, `${sidebar}px`);
    appEl.style.setProperty(columnWidths.itemList.cssVar, `${itemList}px`);
  }

  function enableColumnResizer(resizer, columnName, otherColumnName) {
    const column = columnWidths[columnName];
    const otherColumn = columnWidths[otherColumnName];
    resizer.addEventListener('pointerdown', (downEvent) => {
      if (downEvent.button !== 0) return;
      downEvent.preventDefault();

      const startX = downEvent.clientX;
      const startWidth = columnWidth(column);
      const otherWidth = columnWidth(otherColumn);
      const maxWidth = Math.max(column.min, appEl.clientWidth - otherWidth - minDetailWidth - resizerWidth);
      resizer.setPointerCapture(downEvent.pointerId);
      document.body.classList.add('is-resizing-columns');

      const resize = (moveEvent) => {
        if (moveEvent.pointerId !== downEvent.pointerId) return;
        const width = Math.min(maxWidth, Math.max(column.min, startWidth + moveEvent.clientX - startX));
        preferredColumnWidths = { ...preferredColumnWidths, [columnName]: width };
        applyColumnWidths(preferredColumnWidths);
      };
      const finish = (upEvent) => {
        if (upEvent.pointerId !== downEvent.pointerId) return;
        localStorage.setItem(column.storageKey, String(columnWidth(column)));
        document.body.classList.remove('is-resizing-columns');
        document.removeEventListener('pointermove', resize);
        document.removeEventListener('pointerup', finish);
        document.removeEventListener('pointercancel', finish);
      };
      document.addEventListener('pointermove', resize);
      document.addEventListener('pointerup', finish);
      document.addEventListener('pointercancel', finish);
    });
  }

  function columnWidth(column) {
    const value = Number.parseFloat(getComputedStyle(appEl).getPropertyValue(column.cssVar));
    return Number.isFinite(value) ? value : column.fallback;
  }

  // ── Keyboard shortcuts ─────────────────────────────────────────
  function setupKeyBindings() {
    Keys.bind('j', () => navigateItems(1));
    Keys.bind('k', () => navigateItems(-1));
    Keys.bind('l', () => navigateSource(1));
    Keys.bind('h', () => navigateSource(-1));
    Keys.bind('o', openCurrentExternal);
    Keys.bind('r', toggleRead);
    Keys.bind('s', toggleStar);
    Keys.bind('i', toggleReadability);
    Keys.bind('q', closeDetail);
    Keys.bind('f', () => scrollDetail(200));
    Keys.bind('b', () => scrollDetail(-200));
    Keys.bind('/', focusSearch);
    Keys.bind('R', markAllRead);     // shift+R → e.key = 'R'
    Keys.bind('1', () => selectFilter('unread'));
    Keys.bind('2', () => selectFilter('starred'));
    Keys.bind('3', () => selectFilter('all'));
  }

  // ── Infinite scroll ────────────────────────────────────────────
  function setupInfiniteScroll() {
    loadMoreObserver = new IntersectionObserver((entries) => {
      if (entries.at(-1).isIntersecting) {
        loadItems(false);
      }
    }, { root: itemList, rootMargin: '0px 0px 200px 0px', threshold: 0.1 });
    loadMoreObserver.observe(loadMoreSentinel);
  }

  // ── Helpers ────────────────────────────────────────────────────
  function itemTitle(item) {
    return item.title_translation_state === 'translated' && item.translated_title ? item.translated_title : (item.title || '(no title)');
  }

  function updateTitleTranslationButton() {
    if (!btnTranslateTitles) return;
    btnTranslateTitles.hidden = !state.titleTranslationAvailable || state.sourceType !== 'feed';
  }

  function watchSearchTranslations() {
    if (!state.search || searchTranslationTimer !== null) return;
    searchTranslationTimer = setTimeout(async () => {
      searchTranslationTimer = null;
      if (!state.search) return;
      try {
        const revision = state.translationRevision;
        const translations = (await API.getStatus())?.title_translations;
        if (!translations || !state.search) return;
        if (revision !== null && revision === state.translationRevision && translations.revision !== revision) {
          await loadItems(true, { translationRevision: translations.revision });
        }
        if (translations.running) watchSearchTranslations();
      } catch (err) {
        console.error('check title translations:', err);
      }
    }, 1000);
  }

  async function startTitleTranslations() {
    if (state.sourceType !== 'feed') return;
    if (!confirm(`Translate up to ${TITLE_TRANSLATION_LIMIT} unread article titles with AI?`)) return;
    btnTranslateTitles.disabled = true;
    try {
      const result = await API.startTitleTranslations(state.sourceId);
      if (result?.accepted) watchSearchTranslations();
    } catch (err) {
      console.error('start title translations:', err);
    } finally {
      btnTranslateTitles.disabled = false;
    }
  }

  function escHTML(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function encHTML(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function relativeDate(dateStr) {
    if (!dateStr) return '';
    const d    = new Date(dateStr);
    if (isNaN(d)) return dateStr;
    const diff = (Date.now() - d.getTime()) / 1000; // seconds
    if (diff < 300)        return 'now';
    if (diff < 3600)       return `${Math.floor(diff / 60)}m`;
    if (diff < 86400 * 3)  return `${Math.floor(diff / 3600)}h`;
    if (diff < 86400 * 30) return `${Math.floor(diff / 86400)}d`;
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  function fullDate(dateStr) {
    if (!dateStr) return '';
    const d = new Date(dateStr);
    return isNaN(d) ? dateStr : d.toLocaleString(undefined, {
      month: 'short', day: 'numeric', year: 'numeric',
      hour: 'numeric', minute: '2-digit',
    });
  }

  return { init };
})();

document.addEventListener('DOMContentLoaded', () => App.init());
