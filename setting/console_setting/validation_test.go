package console_setting

import (
	"fmt"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestGetAnnouncementsSortsPinnedFirst(t *testing.T) {
	original := GetConsoleSetting().Announcements
	t.Cleanup(func() {
		GetConsoleSetting().Announcements = original
	})

	GetConsoleSetting().Announcements = `[
		{"content":"older normal","publishDate":"2026-01-01T00:00:00Z","type":"default"},
		{"content":"newest normal","publishDate":"2026-03-01T00:00:00Z","type":"default"},
		{"content":"older pinned","publishDate":"2026-01-15T00:00:00Z","type":"warning","pinned":true},
		{"content":"newer pinned","publishDate":"2026-02-01T00:00:00Z","type":"ongoing","pinned":true}
	]`

	items := GetAnnouncements()
	require.Len(t, items, 4)
	require.Equal(t, "newer pinned", items[0]["content"])
	require.Equal(t, "older pinned", items[1]["content"])
	require.Equal(t, "newest normal", items[2]["content"])
	require.Equal(t, "older normal", items[3]["content"])
}

func TestNormalizeAnnouncementsPreservesPinnedWhenTrimming(t *testing.T) {
	items := make([]string, 0, 105)
	items = append(items, `{"content":"pinned item","publishDate":"2025-01-01T00:00:00Z","type":"default","pinned":true}`)
	for i := 0; i < 104; i++ {
		items = append(items, fmt.Sprintf(`{"content":"normal %d","publishDate":"2026-01-%02dT%02d:00:00Z","type":"default"}`, i, (i%28)+1, i%24))
	}
	raw := "[" + items[0]
	for _, it := range items[1:] {
		raw += "," + it
	}
	raw += "]"

	normalized, err := NormalizeAnnouncements(raw)
	require.NoError(t, err)

	original := GetConsoleSetting().Announcements
	t.Cleanup(func() {
		GetConsoleSetting().Announcements = original
	})
	GetConsoleSetting().Announcements = normalized

	got := GetAnnouncements()
	require.Len(t, got, 100)
	require.Equal(t, "pinned item", got[0]["content"])
	require.Equal(t, true, got[0]["pinned"])
}
