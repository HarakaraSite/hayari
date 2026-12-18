package server

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"forge.harakara.site/littleisland/hayari/src/storage"
)

func webListServer(t *testing.T) (*storage.Storage, http.Handler) {
	t.Helper()
	db, err := storage.Open(filepath.Join(t.TempDir(), "web.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	return db, New(db, "localhost:0", "", "", "test").buildMux()
}

func webListJSON(t *testing.T, mux http.Handler, path string, body, dest any) int {
	t.Helper()
	method := http.MethodGet
	var data bytes.Buffer
	if body != nil {
		method = http.MethodPost
		if err := json.NewEncoder(&data).Encode(body); err != nil {
			t.Fatal(err)
		}
	}
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(method, path, &data))
	if rec.Code != http.StatusOK {
		t.Fatalf("%s %s: %d %s", method, path, rec.Code, rec.Body)
	}
	if err := json.Unmarshal(rec.Body.Bytes(), dest); err != nil {
		t.Fatal(err)
	}
	return rec.Body.Len()
}

func TestWebFeedListWithoutIconData(t *testing.T) {
	db, mux := webListServer(t)
	feed := seedFeed(t, db, "https://example.invalid/feed", "Folder")
	icon := "data:image/png;base64," + strings.Repeat("YWJj", 1024)
	if err := db.UpdateFeedIcon(feed.ID, &icon); err != nil {
		t.Fatal(err)
	}
	var full, compact []storage.Feed
	before := webListJSON(t, mux, "/api/feeds", nil, &full)
	after := webListJSON(t, mux, "/api/feeds?include_icon=0", nil, &compact)
	if len(full) != 1 || full[0].Icon == nil || *full[0].Icon != icon || len(compact) != 1 ||
		compact[0].Icon != nil || compact[0].FolderID == nil || *compact[0].FolderID != *feed.FolderID || compact[0].Title != full[0].Title {
		t.Fatal("wrong icon or feed metadata")
	}
	t.Logf("one 3 KiB icon: %d -> %d bytes", before, after)
	req := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/feeds/%d/icon", feed.ID), nil)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	etag := rec.Header().Get("ETag")
	if rec.Code != http.StatusOK || rec.Body.String() != strings.Repeat("abc", 1024) || etag == "" ||
		rec.Header().Get("Cache-Control") != "public, max-age=86400" {
		t.Fatal("missing icon data or cache headers")
	}
	req.Header.Set("If-None-Match", etag)
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusNotModified || rec.Body.Len() != 0 {
		t.Fatal("conditional icon request did not use the cache")
	}
}

func TestWebStatsAfterRead(t *testing.T) {
	db, mux := webListServer(t)
	feed := seedFeed(t, db, "https://example.invalid/unread", "")
	items := seedItems(t, db, feed.ID, 3)
	if err := db.UpdateFeedTitleFilterKeywords(feed.ID, items[2].Title); err != nil {
		t.Fatal(err)
	}
	if err := db.SetStarred(items[0].ID, true); err != nil {
		t.Fatal(err)
	}
	for _, step := range []struct {
		id              int64
		status, changed string
		want            int64
	}{
		{items[0].ID, "read", "true", 1},
		{items[0].ID, "read", "false", 1},
		{items[0].ID, "unread", "true", 2},
		// An old list can still contain a row hidden by a remote keyword edit.
		{items[2].ID, "read", "false", 2},
		{items[2].ID, "unread", "false", 2},
		{items[2].ID, "read", "false", 2},
	} {
		req := httptest.NewRequest(http.MethodPut, fmt.Sprintf("/api/items/%d", step.id),
			strings.NewReader(`{"status":"`+step.status+`"}`))
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		if rec.Code != http.StatusNoContent || rec.Body.Len() != 0 ||
			rec.Header().Get("X-Item-Status-Changed") != step.changed {
			t.Fatalf("PUT %+v: %d, headers %v, body %q", step, rec.Code, rec.Header(), rec.Body.String())
		}
		var counts struct{ Unread, Starred map[int64]int64 }
		webListJSON(t, mux, "/api/stats", nil, &counts)
		reader, err := db.GetUnreadCountsByFeed()
		if err != nil || len(reader) != 1 || reader[0].Count != step.want || reader[0].NewestDate.IsZero() ||
			counts.Unread[feed.ID] != step.want || counts.Starred[feed.ID] != 1 {
			t.Fatalf("counts: %+v, reader: %+v %v", counts, reader, err)
		}
	}
	if err := db.UpdateFeedTitleFilterKeywords(feed.ID, ""); err != nil {
		t.Fatal(err)
	}
	if item, err := db.GetItem(items[2].ID); err != nil || item.Status != "read" {
		t.Fatalf("hidden item status was not saved: %+v %v", item, err)
	}
}

func TestWebRefreshDeletedTail(t *testing.T) {
	db, mux := webListServer(t)
	feed := seedFeed(t, db, "https://example.invalid/surviving", "")
	other := seedFeed(t, db, "https://example.invalid/deleted", "")
	items := seedItems(t, db, feed.ID, 4)
	if err := db.CreateItems([]storage.Item{
		{FeedID: other.ID, GUID: "tail", Date: items[1].Date.Add(-time.Second)},
	}); err != nil {
		t.Fatal(err)
	}
	const query = "?status=unread&limit=3&include_content=0&include_total=0"
	var first, next struct{ Items []storage.ItemVersion }
	webListJSON(t, mux, "/api/items"+query, nil, &first)
	if len(first.Items) != 3 || first.Items[1].ID != items[1].ID {
		t.Fatal(first)
	}
	tail, err := db.GetItem(first.Items[2].ID)
	if err != nil || tail.FeedID != other.ID {
		t.Fatalf("wrong initial tail: %+v, %v", tail, err)
	}
	if err := db.DeleteFeed(other.ID); err != nil {
		t.Fatal(err)
	}
	if err := db.CreateItems([]storage.Item{
		{FeedID: feed.ID, GUID: "new1", Date: items[0].Date.Add(time.Hour)},
		{FeedID: feed.ID, GUID: "new2", Date: items[0].Date.Add(time.Hour)},
	}); err != nil {
		t.Fatal(err)
	}
	type delta struct {
		IDs   []int64
		Items []storage.ItemSummary
		Next  string `json:"next_cursor"`
	}
	var changed, unchanged delta
	webListJSON(t, mux, "/api/items/refresh"+query, first.Items, &changed)
	if len(changed.IDs) != 4 || changed.IDs[3] != items[1].ID || len(changed.Items) != 2 || changed.Next == "" {
		t.Fatalf("lost surviving tail: %+v", changed)
	}
	var known []storage.ItemVersion
	for _, id := range changed.IDs {
		known = append(known, storage.ItemVersion{ID: id})
	}
	webListJSON(t, mux, "/api/items/refresh"+query, known, &unchanged)
	if !slices.Equal(unchanged.IDs, changed.IDs) || len(unchanged.Items) != 0 || unchanged.Next != changed.Next {
		t.Fatalf("unexpected final delta: %+v", unchanged)
	}
	webListJSON(t, mux, "/api/items"+query+"&cursor="+changed.Next, nil, &next)
	if len(next.Items) != 2 || next.Items[0].ID != items[2].ID || next.Items[1].ID != items[3].ID {
		t.Fatalf("unexpected continuation: %+v", next)
	}
}

func TestWebRefreshDeltaAndCursor(t *testing.T) {
	db, mux := webListServer(t)
	feed := seedFeed(t, db, "https://example.invalid/one", "Folder")
	other := seedFeed(t, db, "https://example.invalid/two", "")
	items := seedItems(t, db, feed.ID, 5)
	seedItems(t, db, other.ID, 2)
	filter := fmt.Sprintf("?folder_id=%d&status=unread&search=Item&limit=3", *feed.FolderID)
	// All first-page items still have the default unread, unstarred,
	// pending state. The browser only sends their IDs in this case.
	var first struct {
		Items []struct {
			ID int64 `json:"id"`
		}
	}
	webListJSON(t, mux, "/api/items"+filter+"&include_content=0&include_total=0", nil, &first)
	if len(first.Items) != 3 {
		t.Fatal(first)
	}
	// A new article with the exact timestamp of the old tail sorts ahead
	// of it. There is also a newer article, a search miss and a hidden row.
	if err := db.CreateItems([]storage.Item{
		{FeedID: feed.ID, GUID: "tie", Title: "Item tie", Date: items[2].Date},
		{FeedID: feed.ID, GUID: "new", Title: "Item new", Date: items[0].Date.Add(time.Hour)},
		{FeedID: feed.ID, GUID: "miss", Title: "Other", Date: items[0].Date.Add(time.Hour)},
		{FeedID: feed.ID, GUID: "hidden", Title: "Item hidden", Hidden: true, Date: items[0].Date.Add(time.Hour)},
	}); err != nil {
		t.Fatal(err)
	}
	if err := db.SetStarred(items[1].ID, true); err != nil {
		t.Fatal(err)
	}
	var delta struct {
		IDs   []int64
		Items []storage.ItemSummary
		Next  string `json:"next_cursor"`
	}
	webListJSON(t, mux, "/api/items/refresh"+filter, first.Items, &delta)
	want, err := db.ListItemIDs(storage.ItemFilter{FeedID: &feed.ID, Status: "unread", Search: "Item"}, 10, 0)
	if err != nil || len(want) != 7 || !slices.Equal(delta.IDs, want[:5]) || delta.Next == "" || len(delta.Items) != 3 {
		t.Fatalf("refresh %+v, want %v, %v", delta, want, err)
	}
	for _, changed := range delta.Items {
		if changed.ID == items[0].ID || changed.ID == items[2].ID || (changed.ID == items[1].ID && !changed.Starred) {
			t.Fatalf("unexpected change: %+v", changed)
		}
	}
	if err := db.UpdateItemStatus(items[2].ID, "read"); err != nil {
		t.Fatal(err)
	}
	var next struct{ Items []storage.ItemSummary }
	webListJSON(t, mux, "/api/items"+filter+"&include_content=0&cursor="+delta.Next, nil, &next)
	if len(next.Items) != 2 || next.Items[0].ID != want[5] || next.Items[1].ID != want[6] {
		t.Fatal(next)
	}
}
