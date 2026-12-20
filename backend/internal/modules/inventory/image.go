package inventory

import (
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"net/http"
	"strings"

	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

const MaxImageBytes = 256 << 10

type imagePayload struct {
	ImageBase64 string `json:"image_base64"`
	MimeType    string `json:"mime_type"`
}

func detectImageMime(data []byte) string {
	if len(data) >= 12 && string(data[:4]) == "RIFF" && string(data[8:12]) == "WEBP" {
		return "image/webp"
	}
	switch http.DetectContentType(data) {
	case "image/jpeg":
		return "image/jpeg"
	case "image/png":
		return "image/png"
	default:
		return ""
	}
}

func DecodeImage(raw string) ([]byte, string, string, error) {
	s := strings.TrimSpace(raw)
	if strings.HasPrefix(s, "data:") {
		idx := strings.Index(s, ",")
		if idx < 0 {
			return nil, "", "", errs.Invalid()
		}
		meta := strings.ToLower(s[:idx])
		if !strings.Contains(meta, ";base64") {
			return nil, "", "", errs.Invalid()
		}
		s = strings.TrimSpace(s[idx+1:])
	}
	if s == "" {
		return nil, "", "", errs.Invalid()
	}
	data, err := base64.StdEncoding.DecodeString(s)
	if err != nil {
		data, err = base64.RawStdEncoding.DecodeString(s)
		if err != nil {
			return nil, "", "", errs.Invalid()
		}
	}
	if len(data) == 0 || len(data) > MaxImageBytes {
		return nil, "", "", errs.Invalid()
	}
	mime := detectImageMime(data)
	if mime == "" {
		return nil, "", "", errs.Invalid()
	}
	sum := sha256.Sum256(data)
	return data, mime, hex.EncodeToString(sum[:]), nil
}

func ensureItemExists(c *httpx.C) error {
	var ok bool
	if err := c.Q.QueryRow("select exists(select 1 from inventory_items where id=?)", c.ID).Scan(&ok); err != nil {
		return err
	}
	if !ok {
		return errs.NotFound("物品不存在")
	}
	return nil
}

func putImage(c *httpx.C) (any, error) {
	if err := ensureItemExists(c); err != nil {
		return nil, err
	}
	b, err := httpx.Bind[imagePayload](c)
	if err != nil {
		return nil, err
	}
	data, mime, sum, err := DecodeImage(b.ImageBase64)
	if err != nil {
		return nil, err
	}
	if _, err = c.Q.Exec(
		"insert into inventory_images(item_id,mime_type,sha256,data,updated_at) values(?,?,?,?,?) on conflict(item_id) do update set mime_type=excluded.mime_type,sha256=excluded.sha256,data=excluded.data,updated_at=excluded.updated_at",
		c.ID, mime, sum, data, c.Stamp(),
	); err != nil {
		return nil, err
	}
	return item(c, c.ID)
}

func deleteImage(c *httpx.C) (any, error) {
	if err := ensureItemExists(c); err != nil {
		return nil, err
	}
	if _, err := c.Q.Exec("delete from inventory_images where item_id=?", c.ID); err != nil {
		return nil, err
	}
	return item(c, c.ID)
}

func serveImage(c *httpx.C) (any, error) {
	var mime, sum string
	var data []byte
	err := c.Q.QueryRow("select mime_type,sha256,data from inventory_images where item_id=?", c.ID).Scan(&mime, &sum, &data)
	if err == sql.ErrNoRows {
		return nil, errs.NotFound("图片不存在")
	}
	if err != nil {
		return nil, err
	}
	etag := `"` + sum + `"`
	c.Header("X-Content-Type-Options", "nosniff")
	c.Header("Cache-Control", "private, max-age=31536000, immutable")
	c.Header("ETag", etag)
	if strings.TrimSpace(c.GetHeader("If-None-Match")) == etag {
		c.Status(http.StatusNotModified)
		return nil, nil
	}
	c.Data(http.StatusOK, mime, data)
	return nil, nil
}
