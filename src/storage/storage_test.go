package storage

import (
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"
)

func newTestDB(t *testing.T) *Storage {
	t.Helper()
	f, err := os.CreateTemp("", "hayari-test-*.db")
	if err != nil {
		t.Fatal(err)
	}
	f.Close()
	t.Cleanup(func() { os.Remove(f.Name()) })

	s, err := Open(f.Name())
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	t.Cleanup(func() { s.Close() })
	return s
}

func TestStorageUsesSingleConnection(t *testing.T) {
	s := newTestDB(t)
	if got := s.db.Stats().MaxOpenConnections; got != 1 {
		t.Fatalf("MaxOpenConnections = %d, want 1", got)
	}
}

func TestOpenCreatesPrivateParentDirectory(t *testing.T) {
	path := filepath.Join(t.TempDir(), "private", "hayari.db")
	s, err := Open(path)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	t.Cleanup(func() { s.Close() })

	info, err := os.Stat(filepath.Dir(path))
	if err != nil {
		t.Fatal(err)
	}
	if got := info.Mode().Perm(); got != 0700 {
		t.Errorf("parent directory permissions = %o, want 0700", got)
	}
}

func TestTitleTranslationClaimAndSearch(t *testing.T) {
	s := newTestDB(t)
	feed, err := s.CreateFeed("https://example.com/translation.xml", nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.CreateItems([]Item{
		{FeedID: feed.ID, GUID: "new", Title: "New title", Date: time.Now()},
		{FeedID: feed.ID, GUID: "old", Title: "Old title", Date: time.Now().Add(-time.Hour)},
	}); err != nil {
		t.Fatal(err)
	}
	claim, items, err := s.ClaimTitleTranslations(feed.ID, 50)
	if err != nil || len(items) != 2 || claim == "" {
		t.Fatalf("claim = %q, %d items, %v", claim, len(items), err)
	}
	if _, duplicate, err := s.ClaimTitleTranslations(feed.ID, 50); err != nil || len(duplicate) != 0 {
		t.Fatalf("duplicate claim = %d items, %v", len(duplicate), err)
	}
	translated := "新しい題名"
	if err := s.SetTitleTranslationResult(items[0].ID, claim, TitleTranslationTranslated, &translated); err != nil {
		t.Fatal(err)
	}
	if err := s.SetTitleTranslationResult(items[1].ID, claim, TitleTranslationSkipped, nil); err != nil {
		t.Fatal(err)
	}
	results, err := s.ListItems(ItemFilter{Search: "新しい"}, 10, 0)
	if err != nil || len(results) != 1 || results[0].TranslatedTitle == nil || *results[0].TranslatedTitle != translated {
		t.Fatalf("translated title search = %#v, %v", results, err)
	}
}

func TestTitleTranslationStateConstraints(t *testing.T) {
	s := newTestDB(t)
	feed, err := s.CreateFeed("https://example.com/constraints.xml", nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.CreateItems([]Item{{FeedID: feed.ID, GUID: "item", Title: "Title", Date: time.Now()}}); err != nil {
		t.Fatal(err)
	}
	for _, query := range []string{
		`UPDATE items SET title_translation_state = 'unknown'`,
		`UPDATE items SET title_translation_state = 'translated'`,
		`UPDATE items SET title_translation_state = 'processing'`,
		`UPDATE items SET title_translation_claim = 'claim'`,
	} {
		if _, err := s.db.Exec(query); err == nil {
			t.Errorf("invalid state accepted: %s", query)
		}
	}
}

func TestTitleSearchMigrationRebuildsExistingIndex(t *testing.T) {
	f, err := os.CreateTemp("", "hayari-search-migration-*.db")
	if err != nil {
		t.Fatal(err)
	}
	f.Close()
	t.Cleanup(func() { os.Remove(f.Name()) })

	// Create a database at the preceding migration level, including the former
	// title-and-body FTS table, then let Open apply migrations 17-19.
	db, err := sql.Open("sqlite", f.Name())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY)`); err != nil {
		db.Close()
		t.Fatal(err)
	}
	for i, migration := range migrations[:17] {
		if _, err := db.Exec(migration); err != nil {
			db.Close()
			t.Fatalf("apply old migration %d: %v", i, err)
		}
		if _, err := db.Exec(`INSERT INTO schema_migrations (version) VALUES (?)`, i); err != nil {
			db.Close()
			t.Fatalf("record old migration %d: %v", i, err)
		}
	}
	if _, err := db.Exec(`INSERT INTO feeds (id, feed_url) VALUES (1, 'https://example.com/feed')`); err != nil {
		db.Close()
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO items (id, feed_id, guid, title, date, content) VALUES (1, 1, 'g1', '【ハンターハンター】', ?, '本文だけの語句')`, time.Now().UTC().Format(time.RFC3339Nano)); err != nil {
		db.Close()
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO search(rowid, title, body) VALUES (1, '【ハンターハンター】', '本文だけの語句')`); err != nil {
		db.Close()
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	s, err := Open(f.Name())
	if err != nil {
		t.Fatalf("Open after title search migration: %v", err)
	}
	t.Cleanup(func() { s.Close() })

	results, err := s.ListItems(ItemFilter{Search: "ハンター"}, 10, 0)
	if err != nil || len(results) != 1 {
		t.Fatalf("migrated Japanese title search = %d items, %v; want 1 item", len(results), err)
	}
	results, err = s.ListItems(ItemFilter{Search: "語句"}, 10, 0)
	if err != nil || len(results) != 0 {
		t.Fatalf("migrated body-only search = %d items, %v; want 0 items", len(results), err)
	}
}

func TestTitleFilterMigrationHidesExistingMatchingItems(t *testing.T) {
	f, err := os.CreateTemp("", "hayari-title-filter-migration-*.db")
	if err != nil {
		t.Fatal(err)
	}
	f.Close()
	t.Cleanup(func() { os.Remove(f.Name()) })

	db, err := sql.Open("sqlite", f.Name())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY)`); err != nil {
		db.Close()
		t.Fatal(err)
	}
	for i, migration := range migrations[:21] {
		if _, err := db.Exec(migration); err != nil {
			db.Close()
			t.Fatalf("apply old migration %d: %v", i, err)
		}
		if _, err := db.Exec(`INSERT INTO schema_migrations (version) VALUES (?)`, i); err != nil {
			db.Close()
			t.Fatalf("record old migration %d: %v", i, err)
		}
	}
	if _, err := db.Exec(`INSERT INTO feeds (id, feed_url, title_filter_keywords) VALUES (1, 'https://example.com/feed', 'ハンター')`); err != nil {
		db.Close()
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO items (id, feed_id, guid, title, date) VALUES (1, 1, 'g1', 'ハンターハンターの話題', ?)`, time.Now().UTC().Format(time.RFC3339Nano)); err != nil {
		db.Close()
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	s, err := Open(f.Name())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	items, err := s.ListItems(ItemFilter{}, 10, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 0 {
		t.Fatalf("visible items after migration = %d, want 0", len(items))
	}
}

// --- Folder ---

func TestFolderCRUD(t *testing.T) {
	s := newTestDB(t)

	folder, err := s.CreateFolder("Tech")
	if err != nil {
		t.Fatalf("CreateFolder: %v", err)
	}
	if folder.Title != "Tech" {
		t.Errorf("Title = %q, want %q", folder.Title, "Tech")
	}
	if folder.IsExpanded {
		t.Error("IsExpanded should default to false")
	}

	// Update title
	if err := s.UpdateFolder(folder.ID, "Technology"); err != nil {
		t.Fatalf("UpdateFolder: %v", err)
	}
	got, _ := s.GetFolder(folder.ID)
	if got.Title != "Technology" {
		t.Errorf("after update Title = %q, want %q", got.Title, "Technology")
	}

	// Update is_expanded
	if err := s.UpdateFolderExpanded(folder.ID, true); err != nil {
		t.Fatalf("UpdateFolderExpanded: %v", err)
	}
	got, _ = s.GetFolder(folder.ID)
	if !got.IsExpanded {
		t.Error("IsExpanded should be true after update")
	}

	// List
	folders, err := s.ListFolders()
	if err != nil {
		t.Fatalf("ListFolders: %v", err)
	}
	if len(folders) != 1 {
		t.Fatalf("ListFolders count = %d, want 1", len(folders))
	}

	// Delete
	if err := s.DeleteFolder(folder.ID); err != nil {
		t.Fatalf("DeleteFolder: %v", err)
	}
	folders, _ = s.ListFolders()
	if len(folders) != 0 {
		t.Error("folder should be deleted")
	}
}

func TestGetOrCreateFolder(t *testing.T) {
	s := newTestDB(t)

	f1, err := s.GetOrCreateFolder("News")
	if err != nil {
		t.Fatal(err)
	}
	f2, err := s.GetOrCreateFolder("News")
	if err != nil {
		t.Fatal(err)
	}
	if f1.ID != f2.ID {
		t.Error("GetOrCreateFolder should return the same folder on second call")
	}
}

// --- Feed ---

func TestFeedCRUD(t *testing.T) {
	s := newTestDB(t)

	feed, err := s.CreateFeed("https://example.com/feed.xml", nil)
	if err != nil {
		t.Fatalf("CreateFeed: %v", err)
	}
	if feed.FeedURL != "https://example.com/feed.xml" {
		t.Errorf("FeedURL = %q", feed.FeedURL)
	}
	if feed.LastError != nil {
		t.Error("LastError should be nil on creation")
	}

	// Duplicate URL returns existing
	feed2, err := s.CreateFeed("https://example.com/feed.xml", nil)
	if err != nil {
		t.Fatal(err)
	}
	if feed.ID != feed2.ID {
		t.Error("duplicate feed URL should return same feed")
	}

	// UpdateFeedMeta
	if err := s.UpdateFeedMeta(feed.ID, "Example", "https://example.com"); err != nil {
		t.Fatalf("UpdateFeedMeta: %v", err)
	}
	got, _ := s.GetFeed(feed.ID)
	if got.Title != "Example" {
		t.Errorf("Title = %q, want %q", got.Title, "Example")
	}

	if err := s.UpdateFeedTitleFilterKeywords(feed.ID, " ハンター, サッカー,ハンター,, "); err != nil {
		t.Fatalf("UpdateFeedTitleFilterKeywords: %v", err)
	}
	got, _ = s.GetFeed(feed.ID)
	if got.TitleFilterKeywords != "ハンター,サッカー" {
		t.Errorf("TitleFilterKeywords = %q, want normalized keywords", got.TitleFilterKeywords)
	}
	if !TitleMatchesFilter("ハンターハンターのニュース", got.TitleFilterKeywords) {
		t.Error("TitleMatchesFilter should match a title substring")
	}
	if TitleMatchesFilter("野球のニュース", got.TitleFilterKeywords) {
		t.Error("TitleMatchesFilter should not match an unrelated title")
	}

	// UpdateFeedError
	if err := s.UpdateFeedError(feed.ID, "timeout"); err != nil {
		t.Fatalf("UpdateFeedError: %v", err)
	}
	got, _ = s.GetFeed(feed.ID)
	if got.LastError == nil || *got.LastError != "timeout" {
		t.Errorf("LastError = %v, want 'timeout'", got.LastError)
	}

	// UpdateFeedRefresh clears error
	if err := s.UpdateFeedRefresh(feed.ID, nil, nil); err != nil {
		t.Fatalf("UpdateFeedRefresh: %v", err)
	}
	got, _ = s.GetFeed(feed.ID)
	if got.LastError != nil {
		t.Errorf("LastError should be cleared after refresh, got %v", *got.LastError)
	}
}

func TestDeleteFeedRemovesFTSRows(t *testing.T) {
	s := newTestDB(t)
	feed, err := s.CreateFeed("https://example.com/feed.xml", nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.CreateItems([]Item{{FeedID: feed.ID, GUID: "item", Title: "Searchable", Date: time.Now()}}); err != nil {
		t.Fatal(err)
	}
	if err := s.DeleteFeed(feed.ID); err != nil {
		t.Fatal(err)
	}
	var rows int
	if err := s.db.QueryRow("SELECT COUNT(*) FROM search").Scan(&rows); err != nil {
		t.Fatal(err)
	}
	if rows != 0 {
		t.Fatalf("FTS rows = %d, want 0", rows)
	}
}

func TestFeedTitleFilterHidesAndRestoresExistingItems(t *testing.T) {
	s := newTestDB(t)
	feed, _ := s.CreateFeed("https://example.com/feed.xml", nil)
	if err := s.CreateItems([]Item{
		makeItem(feed.ID, "match", "ハンターの話題", ""),
		makeItem(feed.ID, "keep", "野球の話題", ""),
	}); err != nil {
		t.Fatal(err)
	}
	if err := s.UpdateFeedTitleFilterKeywords(feed.ID, "ハンター,サッカー"); err != nil {
		t.Fatal(err)
	}
	items, err := s.ListItems(ItemFilter{}, 10, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 1 || items[0].Title != "野球の話題" {
		t.Fatalf("visible items = %#v, want only unrelated title", items)
	}
	if err := s.UpdateFeedTitleFilterKeywords(feed.ID, ""); err != nil {
		t.Fatal(err)
	}
	items, err = s.ListItems(ItemFilter{}, 10, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 2 {
		t.Fatalf("visible items after clearing keywords = %d, want 2", len(items))
	}
}

func TestCreateItemsUsesCurrentFeedTitleFilterKeywords(t *testing.T) {
	s := newTestDB(t)
	feed, _ := s.CreateFeed("https://example.com/feed.xml", nil)
	if err := s.UpdateFeedTitleFilterKeywords(feed.ID, "ハンター"); err != nil {
		t.Fatal(err)
	}
	if err := s.CreateItems([]Item{makeItem(feed.ID, "match", "ハンターハンターの話題", "")}); err != nil {
		t.Fatal(err)
	}
	items, err := s.ListItems(ItemFilter{}, 10, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 0 {
		t.Fatalf("visible items = %d, want 0", len(items))
	}
}

func TestListFeedErrors(t *testing.T) {
	s := newTestDB(t)

	f1, _ := s.CreateFeed("https://a.com/feed", nil)
	f2, _ := s.CreateFeed("https://b.com/feed", nil)
	s.CreateFeed("https://c.com/feed", nil)

	s.UpdateFeedError(f1.ID, "connection refused")
	s.UpdateFeedError(f2.ID, "HTTP 404")

	errs, err := s.ListFeedErrors()
	if err != nil {
		t.Fatal(err)
	}
	if len(errs) != 2 {
		t.Fatalf("ListFeedErrors count = %d, want 2", len(errs))
	}
	if errs[f1.ID] != "connection refused" {
		t.Errorf("f1 error = %q", errs[f1.ID])
	}
}

// --- Item ---

func makeItem(feedID int64, guid, title, content string) Item {
	return Item{
		FeedID:  feedID,
		GUID:    guid,
		Title:   title,
		Link:    "https://example.com/" + guid,
		Date:    time.Now(),
		Content: content,
		Author:  "test",
		Status:  "unread",
	}
}

func TestNewFeedItemsPreservesInsertDeduplication(t *testing.T) {
	s := newTestDB(t)
	feed, err := s.CreateFeed("https://example.com/feed", nil)
	if err != nil {
		t.Fatal(err)
	}
	stored := makeItem(feed.ID, "stored", "Existing", "")
	stored.Hidden = true
	if err := s.CreateItems([]Item{stored}); err != nil {
		t.Fatal(err)
	}

	linked := makeItem(feed.ID, "candidate", "Existing link", "")
	linked.Link = stored.Link
	first := makeItem(feed.ID, "candidate", "First new item", "")
	items := []Item{linked, first}
	for range 300 {
		items = append(items, stored)
	}
	duplicate := makeItem(feed.ID, "other", "Second copy", "")
	duplicate.Link = first.Link
	emptyLink := makeItem(feed.ID, "other", "Independent item", "")
	emptyLink.Link = ""
	secondEmptyLink := makeItem(feed.ID, "third", "Different independent item", "")
	secondEmptyLink.Link = ""
	items = append(items, duplicate, emptyLink, secondEmptyLink)

	result, err := s.NewFeedItems(feed.ID, items)
	if err != nil {
		t.Fatal(err)
	}
	if want := []Item{first, emptyLink, secondEmptyLink}; !slices.Equal(result, want) {
		t.Fatalf("new articles = %+v, want %+v", result, want)
	}
}

func TestStoreFeedRefreshRejectsDeletedFeed(t *testing.T) {
	s := newTestDB(t)
	old, err := s.CreateFeed("https://example.com/old", nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.DeleteFeed(old.ID); err != nil {
		t.Fatal(err)
	}
	current, err := s.CreateFeed(old.FeedURL, nil)
	if err != nil || current.ID <= old.ID {
		t.Fatalf("resubscribing should assign a new feed ID, got %+v, %v", current, err)
	}
	item := makeItem(old.ID, "stale", "From an old refresh", "")
	if err := s.StoreFeedRefresh(old.ID, "Old title", "", nil, nil, []Item{item}); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("stale refresh = %v, want sql.ErrNoRows", err)
	}
	if count, err := s.CountItems(ItemFilter{}); err != nil || count != 0 {
		t.Fatalf("article count = %d, %v, want 0", count, err)
	}
}

func TestItemCRUD(t *testing.T) {
	s := newTestDB(t)

	feed, _ := s.CreateFeed("https://example.com/feed", nil)

	items := []Item{
		makeItem(feed.ID, "guid-1", "First", "<p>Hello world</p>"),
		makeItem(feed.ID, "guid-2", "Second", "<p>Go is great</p>"),
	}
	if err := s.CreateItems(items); err != nil {
		t.Fatalf("CreateItems: %v", err)
	}

	// List all
	got, err := s.ListItems(ItemFilter{}, 10, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 {
		t.Fatalf("ListItems count = %d, want 2", len(got))
	}

	// Count
	count, err := s.CountItems(ItemFilter{})
	if err != nil {
		t.Fatal(err)
	}
	if count != 2 {
		t.Errorf("CountItems = %d, want 2", count)
	}

	// Duplicate insert is a no-op
	if err := s.CreateItems(items); err != nil {
		t.Fatalf("duplicate CreateItems should not error: %v", err)
	}
	count, _ = s.CountItems(ItemFilter{})
	if count != 2 {
		t.Errorf("after duplicate insert count = %d, want 2", count)
	}

	// UpdateItemStatus
	id := got[0].ID
	if err := s.UpdateItemStatus(id, "read"); err != nil {
		t.Fatal(err)
	}
	item, _ := s.GetItem(id)
	if item.Status != "read" {
		t.Errorf("Status = %q, want %q", item.Status, "read")
	}

	// Filter by status
	unread, _ := s.ListItems(ItemFilter{Status: "unread"}, 10, 0)
	if len(unread) != 1 {
		t.Errorf("unread count = %d, want 1", len(unread))
	}
}

func TestItemStorageTimeWithLegacyDatabase(t *testing.T) {
	path := filepath.Join(t.TempDir(), "legacy.db")
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	legacy := &Storage{db: db}
	t.Cleanup(func() { db.Close() })
	if _, err := db.Exec("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY)"); err != nil {
		t.Fatal(err)
	}
	for i, statement := range migrations[:31] {
		if err := legacy.applyMigration(i, statement); err != nil {
			t.Fatalf("migration %d: %v", i, err)
		}
	}
	const oldFeedID int64 = 42
	if _, err := db.Exec(`INSERT INTO feeds (id, feed_url) VALUES (?, 'https://example.com/old.xml')`, oldFeedID); err != nil {
		t.Fatal(err)
	}
	oldDate := time.Now().Add(-48 * time.Hour).UTC()
	if _, err := db.Exec("INSERT INTO items (feed_id, guid, title, date) VALUES (?, 'old', 'Old', ?)",
		oldFeedID, oldDate.Format(time.RFC3339Nano)); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	current, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { current.Close() })
	newFeed, err := current.CreateFeed("https://example.com/new.xml", nil)
	if err != nil || newFeed.ID <= oldFeedID {
		t.Fatalf("new feed after migration = %+v, %v", newFeed, err)
	}
	if err := current.CreateItems([]Item{{FeedID: oldFeedID, GUID: "new", Title: "New", Date: oldDate}}); err != nil {
		t.Fatal(err)
	}
	cutoff := time.Now().Add(-time.Hour)
	for _, tc := range []struct {
		filter ItemFilter
		title  string
	}{
		{ItemFilter{StoredAfter: &cutoff}, "New"},
		{ItemFilter{StoredBefore: &cutoff}, "Old"},
	} {
		items, err := current.ListItems(tc.filter, 10, 0)
		if err != nil || len(items) != 1 || items[0].Title != tc.title {
			t.Errorf("storage time filter %+v = %+v, %v, want %q", tc.filter, items, err, tc.title)
		}
	}
}

func TestUpdateItemStatusRejectsInvalidValue(t *testing.T) {
	s := newTestDB(t)
	f, err := s.CreateFeed("https://example.com/feed.xml", nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.CreateItems([]Item{{FeedID: f.ID, GUID: "item", Date: time.Now()}}); err != nil {
		t.Fatal(err)
	}
	items, err := s.ListItems(ItemFilter{}, 1, 0)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.UpdateItemStatus(items[0].ID, "starred"); err == nil {
		t.Fatal("invalid status was accepted")
	}
}

func TestItemFTSSearch(t *testing.T) {
	s := newTestDB(t)

	feed, _ := s.CreateFeed("https://example.com/feed", nil)
	items := []Item{
		makeItem(feed.ID, "g1", "【ハンターハンター】 テラディン達の", "<p>本文だけの語句: programming</p>"),
		makeItem(feed.ID, "g2", "Go News", "<p>Python is also great</p>"),
		makeItem(feed.ID, "g3", "Rust Basics", "<p>Memory safety in Rust</p>"),
	}
	s.CreateItems(items)

	// Japanese title substring search.
	results, err := s.ListItems(ItemFilter{Search: "ハンター"}, 10, 0)
	if err != nil {
		t.Fatalf("ListItems with search: %v", err)
	}
	if len(results) != 1 {
		t.Errorf("search Japanese title substring count = %d, want 1", len(results))
	}

	// Short title search falls back to a title-only scan.
	results, err = s.ListItems(ItemFilter{Search: "Go"}, 10, 0)
	if err != nil {
		t.Fatalf("ListItems with short search: %v", err)
	}
	if len(results) != 1 {
		t.Errorf("search short title substring count = %d, want 1", len(results))
	}

	// Body text is not indexed or searched.
	results, err = s.ListItems(ItemFilter{Search: "programming"}, 10, 0)
	if err != nil {
		t.Fatalf("ListItems with body-only search: %v", err)
	}
	if len(results) != 0 {
		t.Errorf("body-only search count = %d, want 0", len(results))
	}

	// No match
	results, err = s.ListItems(ItemFilter{Search: "javascript"}, 10, 0)
	if err != nil {
		t.Fatalf("ListItems with search: %v", err)
	}
	if len(results) != 0 {
		t.Errorf("search 'javascript' count = %d, want 0", len(results))
	}
}

func TestMarkAllRead(t *testing.T) {
	s := newTestDB(t)

	feed, _ := s.CreateFeed("https://example.com/feed", nil)
	s.CreateItems([]Item{
		makeItem(feed.ID, "g1", "A", ""),
		makeItem(feed.ID, "g2", "B", ""),
		makeItem(feed.ID, "g3", "C", ""),
	})

	if err := s.MarkAllRead(ItemFilter{FeedID: &feed.ID}); err != nil {
		t.Fatal(err)
	}
	unread, _ := s.ListItems(ItemFilter{Status: "unread"}, 10, 0)
	if len(unread) != 0 {
		t.Errorf("after MarkAllRead unread = %d, want 0", len(unread))
	}
}

func TestDeleteOldItems(t *testing.T) {
	s := newTestDB(t)

	feed, _ := s.CreateFeed("https://example.com/feed", nil)

	// Insert 60 recent items
	var recentItems []Item
	for i := 0; i < 60; i++ {
		item := makeItem(feed.ID, fmt.Sprintf("recent-%d", i), fmt.Sprintf("Recent %d", i), "")
		recentItems = append(recentItems, item)
	}
	s.CreateItems(recentItems)

	// Insert 5 old items (manually set date via raw SQL after CreateItems won't work,
	// so use a helper approach: create with old date directly)
	tx, _ := s.db.Begin()
	oldDate := time.Now().AddDate(0, 0, -100).Format("2006-01-02 15:04:05")
	for i := 0; i < 5; i++ {
		tx.Exec(`INSERT OR IGNORE INTO items (feed_id, guid, title, link, date, content, author, status)
			VALUES (?, ?, ?, ?, ?, '', '', 'unread')`,
			feed.ID, fmt.Sprintf("old-%d", i), fmt.Sprintf("Old %d", i), "https://x.com", oldDate)
	}
	tx.Commit()
	if _, err := s.db.Exec("INSERT INTO search(rowid, title) SELECT id, title FROM items WHERE guid LIKE 'old-%'"); err != nil {
		t.Fatal(err)
	}

	total, _ := s.CountItems(ItemFilter{})
	if total != 65 {
		t.Fatalf("before delete total = %d, want 65", total)
	}

	if err := s.DeleteOldItems(); err != nil {
		t.Fatalf("DeleteOldItems: %v", err)
	}

	// Old items beyond the top-50 protection should be removed.
	// We have 60 recent + 5 old = 65. Top 50 are the most recent 50.
	// The 10 oldest recent items + 5 old items are candidates.
	// Old items (>90 days) = 5 should be deleted (they're not in top 50 since 60 recent exist).
	after, _ := s.CountItems(ItemFilter{})
	if after != 60 {
		t.Errorf("after delete total = %d, want 60", after)
	}
	var searchRows int
	if err := s.db.QueryRow("SELECT COUNT(*) FROM search").Scan(&searchRows); err != nil {
		t.Fatal(err)
	}
	if int64(searchRows) != after {
		t.Errorf("FTS rows = %d, want %d", searchRows, after)
	}
}

func TestDeleteOldItemsKeepsStarred(t *testing.T) {
	s := newTestDB(t)

	feed, _ := s.CreateFeed("https://example.com/feed", nil)

	// Insert 1 old starred item using the new schema (starred column)
	tx, _ := s.db.Begin()
	oldDate := time.Now().AddDate(0, 0, -100).Format("2006-01-02 15:04:05")
	tx.Exec(`INSERT INTO items (feed_id, guid, title, link, date, content, author, status, starred)
		VALUES (?, 'starred-old', 'Starred Old', 'https://x.com', ?, '', '', 'read', 1)`,
		feed.ID, oldDate)
	tx.Commit()

	if err := s.DeleteOldItems(); err != nil {
		t.Fatal(err)
	}

	items, _ := s.ListItems(ItemFilter{}, 10, 0)
	if len(items) != 1 {
		t.Errorf("starred item should not be deleted, got %d items", len(items))
	}
	if !items[0].Starred {
		t.Error("item.Starred should be true")
	}
}

func TestSetStarred(t *testing.T) {
	s := newTestDB(t)

	feed, _ := s.CreateFeed("https://example.com/feed", nil)
	s.CreateItems([]Item{makeItem(feed.ID, "g1", "A", "")})

	items, _ := s.ListItems(ItemFilter{}, 10, 0)
	id := items[0].ID

	if err := s.SetStarred(id, true); err != nil {
		t.Fatal(err)
	}
	item, _ := s.GetItem(id)
	if !item.Starred {
		t.Error("item should be starred")
	}
	// Status should be unchanged
	if item.Status != "unread" {
		t.Errorf("status = %q, want %q", item.Status, "unread")
	}

	// Filter by starred
	starred, _ := s.ListItems(ItemFilter{Starred: boolPtr(true)}, 10, 0)
	if len(starred) != 1 {
		t.Errorf("starred filter count = %d, want 1", len(starred))
	}

	if err := s.SetStarred(id, false); err != nil {
		t.Fatal(err)
	}
	item, _ = s.GetItem(id)
	if item.Starred {
		t.Error("item should not be starred after unstar")
	}
}

func boolPtr(v bool) *bool { return &v }

// --- UpdateFeedMeta / UpdateFeedFolder / UpdateFeedIcon semantics ---

func TestUpdateFeedMetaDoesNotOverwrite(t *testing.T) {
	s := newTestDB(t)
	feed, _ := s.CreateFeed("https://example.com/feed.xml", nil)

	// Fill empty fields
	if err := s.UpdateFeedMeta(feed.ID, "Parsed Title", "https://example.com"); err != nil {
		t.Fatal(err)
	}
	got, _ := s.GetFeed(feed.ID)
	if got.Title != "Parsed Title" || got.SiteURL != "https://example.com" {
		t.Fatalf("empty fields not filled: %+v", got)
	}

	// Second call must not overwrite existing values
	if err := s.UpdateFeedMeta(feed.ID, "Other Title", "https://other.example.com"); err != nil {
		t.Fatal(err)
	}
	got, _ = s.GetFeed(feed.ID)
	if got.Title != "Parsed Title" {
		t.Fatalf("non-empty title overwritten: %q", got.Title)
	}
	if got.SiteURL != "https://example.com" {
		t.Fatalf("non-empty site_url overwritten: %q", got.SiteURL)
	}

	// Empty parsed values must not clear existing ones
	if err := s.UpdateFeedMeta(feed.ID, "", ""); err != nil {
		t.Fatal(err)
	}
	got, _ = s.GetFeed(feed.ID)
	if got.Title == "" || got.SiteURL == "" {
		t.Fatalf("fields cleared by empty meta: %+v", got)
	}
}

func TestUpdateFeedFolderClears(t *testing.T) {
	s := newTestDB(t)
	folder, _ := s.CreateFolder("News")
	feed, _ := s.CreateFeed("https://example.com/feed.xml", &folder.ID)

	got, _ := s.GetFeed(feed.ID)
	if got.FolderID == nil || *got.FolderID != folder.ID {
		t.Fatalf("setup: feed not in folder: %+v", got)
	}

	if err := s.UpdateFeedFolder(feed.ID, nil); err != nil {
		t.Fatal(err)
	}
	got, _ = s.GetFeed(feed.ID)
	if got.FolderID != nil {
		t.Fatalf("folder not cleared: %+v", got.FolderID)
	}

	if err := s.UpdateFeedFolder(feed.ID, &folder.ID); err != nil {
		t.Fatal(err)
	}
	got, _ = s.GetFeed(feed.ID)
	if got.FolderID == nil || *got.FolderID != folder.ID {
		t.Fatal("folder not re-assigned")
	}
}

func TestUpdateFeedIconOnlyWhenNull(t *testing.T) {
	s := newTestDB(t)
	feed, _ := s.CreateFeed("https://example.com/feed.xml", nil)

	first := "data:image/png;base64,AAAA"
	if err := s.UpdateFeedIcon(feed.ID, &first); err != nil {
		t.Fatal(err)
	}
	got, _ := s.GetFeed(feed.ID)
	if got.Icon == nil || *got.Icon != first {
		t.Fatal("icon not stored")
	}

	second := "data:image/png;base64,BBBB"
	if err := s.UpdateFeedIcon(feed.ID, &second); err != nil {
		t.Fatal(err)
	}
	got, _ = s.GetFeed(feed.ID)
	if *got.Icon != first {
		t.Fatalf("existing icon overwritten: %q", *got.Icon)
	}
}

func TestMarkAllReadEmptyFilter(t *testing.T) {
	s := newTestDB(t)

	feed, _ := s.CreateFeed("https://example.com/feed", nil)
	s.CreateItems([]Item{
		makeItem(feed.ID, "g1", "A", ""),
		makeItem(feed.ID, "g2", "B", ""),
	})

	if err := s.MarkAllRead(ItemFilter{}); err != nil {
		t.Fatal(err)
	}
	unread, _ := s.ListItems(ItemFilter{Status: "unread"}, 10, 0)
	if len(unread) != 0 {
		t.Errorf("after MarkAllRead unread = %d, want 0", len(unread))
	}
}

func TestGlobalUnreadMigrationAndPaging(t *testing.T) {
	path := filepath.Join(t.TempDir(), "prior.db")
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	old := &Storage{db: db}
	if _, err := db.Exec("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY)"); err != nil {
		t.Fatal(err)
	}
	for version, statement := range migrations[:41] {
		if err := old.applyMigration(version, statement); err != nil {
			t.Fatal(err)
		}
	}
	for i := range 2 {
		feed, err := old.CreateFeed(fmt.Sprintf("https://example.invalid/%d", i), nil)
		if err != nil {
			t.Fatal(err)
		}
		var items []Item
		for j := range 10 {
			item := Item{FeedID: feed.ID, GUID: fmt.Sprint(j), Date: time.Unix(1700000000+int64(j/3), 123000000), Hidden: j == 5}
			if j == 1 {
				item.Status = "read"
			}
			items = append(items, item)
		}
		if err := old.CreateItems(items); err != nil {
			t.Fatal(err)
		}
	}
	if err := old.Close(); err != nil {
		t.Fatal(err)
	}
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	var index string
	if err := s.db.QueryRow("SELECT name FROM sqlite_schema WHERE name='idx_items_visible_unread_date'").Scan(&index); err != nil {
		t.Fatal(err)
	}
	// Same-date ties span pages and feeds. The final row of the previous
	// page can disappear from the unread filter before the next request.
	for _, asc := range []bool{false, true} {
		filter := ItemFilter{Status: "unread", OldestFirst: asc}
		want := []int64{20, 10, 19, 18, 17, 9, 8, 7, 15, 14, 5, 4, 13, 11, 3, 1}
		if asc {
			slices.Reverse(want)
		}
		var got []int64
		for len(got) < len(want) {
			page, err := s.ListItemSummaries(filter, 3, 0)
			if err != nil || len(page) == 0 {
				t.Fatalf("page after %v: %v", got, err)
			}
			for _, item := range page {
				got = append(got, item.ID)
			}
			last := page[len(page)-1]
			if err := s.UpdateItemStatus(last.ID, "read"); err != nil {
				t.Fatal(err)
			}
			filter.Cursor = &ItemCursor{Date: last.StoredDate, ID: last.ID}
		}
		if !slices.Equal(got, want) {
			t.Fatalf("asc=%t: got %v, want %v", asc, got, want)
		}
		if err := s.UpdateItemsState(got, "unread", nil); err != nil {
			t.Fatal(err)
		}
	}
}
