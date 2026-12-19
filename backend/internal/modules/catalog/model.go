package catalog

type Category struct {
	ID        int64  `json:"id"`
	Name      string `json:"name"`
	Type      string `json:"type"`
	Icon      string `json:"icon"`
	SortOrder int64  `json:"sort_order"`
	IsDefault bool   `json:"is_default"`
}

type Tag struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
}
