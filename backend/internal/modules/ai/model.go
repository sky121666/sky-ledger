package ai

type Draft struct {
	Type                  string   `json:"type"`
	AmountCents           int64    `json:"amount_cents"`
	OccurredOn            string   `json:"occurred_on"`
	Remark                string   `json:"remark"`
	SuggestedCategoryID   *int64   `json:"suggested_category_id"`
	SuggestedCategoryName string   `json:"suggested_category_name"`
	SuggestedAccountID    *int64   `json:"suggested_account_id"`
	SuggestedAccountName  string   `json:"suggested_account_name,omitempty"`
	SuggestedTags         []string `json:"suggested_tags,omitempty"`
	Confidence            float64  `json:"confidence"`
}

type choice struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
}

type quick struct {
	Text        string `json:"text"`
	ImageBase64 string `json:"image_base64"`
	MimeType    string `json:"mime_type"`
}

type Provider struct {
	ID              int64  `json:"id"`
	Name            string `json:"name"`
	BaseURL         string `json:"base_url"`
	Model           string `json:"model"`
	APIKey          string `json:"-" db:"api_key"`
	IsDefault       bool   `json:"is_default"`
	AllowDataUpload bool   `json:"allow_data_upload"`
	AllowPrivateIP  bool   `json:"allow_private_ip"`
	HasKey          bool   `json:"has_api_key"`
	Preview         string `json:"api_key_preview"`
}

func (p *Provider) redact() {
	if p.APIKey != "" {
		p.HasKey = true
		p.Preview = "sk-***"
		if len(p.APIKey) > 8 {
			p.Preview += p.APIKey[len(p.APIKey)-4:]
		}
	}
	p.APIKey = ""
}
