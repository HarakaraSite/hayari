package storage

import (
	"database/sql"
	"slices"
	"strings"
	"time"
)

// ItemSummary contains the fields needed to display an article in the Web list.
type ItemSummary struct {
	ID                    int64     `json:"id"`
	FeedID                int64     `json:"feed_id"`
	Title                 string    `json:"title"`
	TranslatedTitle       *string   `json:"translated_title,omitempty"`
	TitleTranslationState string    `json:"title_translation_state"`
	Link                  string    `json:"link"`
	Date                  time.Time `json:"date"`
	StoredDate            string    `json:"-"`
	Author                string    `json:"author"`
	Status                string    `json:"status"`
	Starred               bool      `json:"starred"`
}

const summaryColumns = `i.id, i.feed_id, i.title, i.translated_title, i.title_translation_state, i.link, i.date, CAST(i.date AS TEXT), i.author, i.status, i.starred`

func (s *Storage) ListItemSummaries(filter ItemFilter, limit, offset int) ([]ItemSummary, error) {
	query, args := itemListQuery(summaryColumns, filter, limit, offset)
	rows, err := s.db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	return scanSummaries(rows)
}

func scanSummaries(rows *sql.Rows) ([]ItemSummary, error) {
	defer rows.Close()
	var items []ItemSummary
	for rows.Next() {
		var item ItemSummary
		if err := rows.Scan(&item.ID, &item.FeedID, &item.Title, &item.TranslatedTitle, &item.TitleTranslationState,
			&item.Link, &item.Date, &item.StoredDate, &item.Author, &item.Status, &item.Starred); err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

// ItemVersion contains the fields that can change after an article is stored.
// A translated title is written once, on transition to "translated".
type ItemVersion struct {
	ID          int64  `json:"id"`
	Status      string `json:"status"`
	Starred     bool   `json:"starred"`
	Translation string `json:"title_translation_state"`
}

// ItemDelta describes a refreshed Web list in display order. Items contains
// just the summaries missing from the client's existing rows.
type ItemDelta struct {
	IDs   []int64
	Items []ItemSummary
	Next  *ItemCursor
}

// RefreshItemSummaries reads the order and mutable fields in one snapshot,
// retrieving the remaining columns only for new or changed rows. Keep the
// old tail in the window even if many new items sort ahead of it.
func (s *Storage) RefreshItemSummaries(filter ItemFilter, known []ItemVersion, limit int) (*ItemDelta, error) {
	previous := make(map[int64]ItemVersion, len(known))
	for _, item := range known {
		// The browser can omit the defaults for a newly stored article.
		if item.Status == "" {
			item.Status = "unread"
		}
		if item.Translation == "" {
			item.Translation = TitleTranslationPending
		}
		previous[item.ID] = item
	}

	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	var tail ItemCursor
	// Retention or a feed deletion can remove the old boundary. Walk
	// back to the last surviving row before applying the page limit.
	for i := len(known) - 1; i >= 0; i-- {
		tail.ID = known[i].ID
		err := tx.QueryRow("SELECT CAST(date AS TEXT) FROM items WHERE id = ?", tail.ID).Scan(&tail.Date)
		if err == nil {
			break
		}
		if err != sql.ErrNoRows {
			return nil, err
		}
	}

	query, args := itemListQuery("i.id, i.status, i.starred, i.title_translation_state, CAST(i.date AS TEXT)", filter, -1, 0)
	rows, err := tx.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var delta ItemDelta
	var changed []int64
	var last ItemCursor
	for rows.Next() {
		var item ItemVersion
		var date string
		if err := rows.Scan(&item.ID, &item.Status, &item.Starred, &item.Translation, &date); err != nil {
			return nil, err
		}
		pastTail := tail.Date == "" || date < tail.Date || (date == tail.Date && item.ID < tail.ID)
		if len(delta.IDs) >= limit && pastTail {
			delta.Next = &last
			break
		}
		last = ItemCursor{Date: date, ID: item.ID}
		delta.IDs = append(delta.IDs, item.ID)
		if previous[item.ID] != item {
			changed = append(changed, item.ID)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}

	for batch := range slices.Chunk(changed, 500) {
		params := make([]any, len(batch))
		for i, id := range batch {
			params[i] = id
		}
		placeholders := strings.Repeat("?,", len(batch)-1) + "?"
		// #nosec G202 -- only placeholders are generated, IDs are bound.
		rows, err := tx.Query("SELECT "+summaryColumns+" FROM items i WHERE i.id IN ("+placeholders+")", params...)
		if err != nil {
			return nil, err
		}
		items, err := scanSummaries(rows)
		if err != nil {
			return nil, err
		}
		delta.Items = append(delta.Items, items...)
	}
	return &delta, nil
}

// ListItemIDs applies the same filter and pagination as ListItems.
func (s *Storage) ListItemIDs(filter ItemFilter, limit, offset int) ([]int64, error) {
	query, args := itemListQuery("i.id", filter, limit, offset)
	rows, err := s.db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var ids []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

// GetItemsByIDs returns visible items keyed by ID. Missing or unreadable rows
// are omitted, matching the reader endpoint's individual lookups.
func (s *Storage) GetItemsByIDs(ids []int64) (map[int64]*Item, error) {
	uniqueIDs := make([]int64, 0, len(ids))
	seen := make(map[int64]struct{}, len(ids))
	for _, id := range ids {
		if _, exists := seen[id]; exists {
			continue
		}
		seen[id] = struct{}{}
		uniqueIDs = append(uniqueIDs, id)
	}

	// Keep each query bounded while fitting a full default FreshRSS page.
	const batchSize = 1000
	items := make(map[int64]*Item, len(uniqueIDs))
	for batch := range slices.Chunk(uniqueIDs, batchSize) {
		if err := s.getItemBatch(batch, items); err != nil {
			return nil, err
		}
	}
	return items, nil
}

func (s *Storage) getItemBatch(ids []int64, items map[int64]*Item) error {
	args := make([]any, len(ids))
	for i, id := range ids {
		args[i] = id
	}
	placeholders := strings.Repeat("?, ", len(ids)-1) + "?"
	// #nosec G202 -- placeholders contain only generated question marks; IDs are bound in args.
	rows, err := s.db.Query(`SELECT `+itemDetailColumns+` FROM items WHERE hidden = 0 AND id IN (`+placeholders+`)`, args...)
	if err != nil {
		return err
	}
	defer rows.Close()

	for rows.Next() {
		item := new(Item)
		if err := scanItemDetail(rows, item); err != nil {
			continue
		}
		items[item.ID] = item
	}
	return rows.Err()
}
