package catalog

type Category struct {
	ID        int64  `json:"id"`
	SyncUID   string `json:"sync_uid,omitempty"`
	Name      string `json:"name"`
	Type      string `json:"type"`
	Icon      string `json:"icon"`
	Color     string `json:"color"`
	SortOrder int64  `json:"sort_order"`
	IsDefault bool   `json:"is_default"`
}

type Tag struct {
	ID      int64  `json:"id"`
	SyncUID string `json:"sync_uid,omitempty"`
	Name    string `json:"name"`
	Color   string `json:"color"`
}
