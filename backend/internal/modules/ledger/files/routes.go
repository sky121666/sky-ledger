package files

import (
	"encoding/base64"
	"fmt"
	"io"
	"strings"

	"sky-ledger/internal/modules/ledger/model"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

type Deps struct {
	Get          func(db.Query, int64) (model.Transaction, error)
	GetForUpdate func(db.Query, int64) (model.Transaction, error)
	Touch        func(*httpx.C, model.Transaction) (model.Transaction, error)
}

type fileInfo struct {
	ID        int64  `json:"id"`
	MimeType  string `json:"mime_type"`
	Size      int    `json:"size_bytes"`
	CreatedAt string `json:"created_at"`
}

type fileList struct {
	Transaction model.Transaction `json:"transaction"`
	Items       []fileInfo        `json:"items"`
	Bytes       int               `json:"used_bytes"`
	Count       int               `json:"used_count"`
	MaxBytes    int               `json:"max_total_bytes"`
	MaxCount    int               `json:"max_total_count"`
	MaxSize     int               `json:"max_file_bytes"`
	MaxPerTx    int               `json:"max_per_transaction"`
}

func Register(a httpx.API, d Deps) {
	h := handler{d: d}
	const path = "/transactions/:id/files"
	a.Route("GET", path, h.listFiles)
	a.WithLimit(fileSizeLimit).Route("POST", path, h.uploadFile)
	a.Route("GET", path+"/:fileID", h.downloadFile)
	a.Route("DELETE", path+"/:fileID", h.deleteFile)
}

func GuardDelete(c *httpx.C, old model.Transaction, next *model.Input) error {
	if next != nil {
		return nil
	}
	var exists bool
	if err := c.Q.QueryRow("select exists(select 1 from transaction_files where transaction_id=?)", old.ID).Scan(&exists); err != nil {
		return err
	}
	if exists {
		return errs.Conflict("交易还有票据附件，请先在交易详情中下载留存并删除附件")
	}
	return nil
}

type handler struct {
	d Deps
}

func (h handler) listFiles(c *httpx.C) (any, error) {
	tx, err := h.d.Get(c.Q, c.ID)
	if err != nil {
		return nil, err
	}
	return filesForTransaction(c, tx)
}

func filesForTransaction(c *httpx.C, tx model.Transaction) (any, error) {
	c.Header("Cache-Control", "private, no-store")
	out := fileList{Transaction: tx, MaxBytes: fileBookLimit, MaxCount: fileBookCount, MaxSize: fileSizeLimit, MaxPerTx: fileCountLimit}
	var err error
	out.Items, err = db.Select[fileInfo](c.Q, "select id,mime_type,size_bytes,created_at from transaction_files where transaction_id=? order by id desc", tx.ID)
	if err != nil {
		return nil, err
	}
	err = c.Q.QueryRow("select count(*), coalesce(sum(size_bytes),0) from transaction_files").Scan(&out.Count, &out.Bytes)
	return out, err
}

func (h handler) lockFileParent(c *httpx.C) (model.Transaction, error) {
	expect := strings.TrimSpace(c.GetHeader("If-Unmodified-Since"))
	if expect == "" || len(c.Request.Header.Values("If-Unmodified-Since")) != 1 {
		return model.Transaction{}, errs.BadRequest("请先刷新交易并提供版本")
	}
	tx, err := h.d.GetForUpdate(c.Q, c.ID)
	if err != nil {
		return model.Transaction{}, err
	}
	return tx, model.CheckBaseVersion(expect, tx.UpdatedAt)
}

func (h handler) uploadFile(c *httpx.C) (any, error) {
	mimeType := c.GetHeader("Content-Type")
	if fileExtensions[mimeType] == "" || len(c.Request.Header.Values("Content-Type")) != 1 || len(c.Request.Header.Values("Content-Disposition")) != 0 {
		return nil, errs.BadRequest("请直接上传 JPG、PNG、WebP 图片或 PDF 原件")
	}
	raw, err := io.ReadAll(io.LimitReader(c.Request.Body, fileSizeLimit+1))
	if err != nil || len(raw) == 0 || len(raw) > fileSizeLimit {
		return nil, errs.Invalid()
	}
	if err = validateFileContent(raw, mimeType); err != nil {
		return nil, err
	}
	tx, err := h.lockFileParent(c)
	if err != nil {
		return nil, err
	}
	if err = fileQuota(c.Q, tx.ID, len(raw)); err != nil {
		return nil, err
	}
	_, err = c.Q.Exec(`insert into transaction_files(transaction_id,mime_type,size_bytes,content_base64,sha256,created_at)
 values(?,?,?,?,?,?)`, tx.ID, mimeType, len(raw), base64.StdEncoding.EncodeToString(raw), fileChecksum(raw), c.Stamp())
	if err != nil {
		return nil, err
	}
	c.StatusCode = 201
	return h.updatedFiles(c, tx)
}

func (h handler) updatedFiles(c *httpx.C, old model.Transaction) (any, error) {
	tx, err := h.d.Touch(c, old)
	if err != nil {
		return nil, err
	}
	return filesForTransaction(c, tx)
}

func (h handler) deleteFile(c *httpx.C) (any, error) {
	id, err := httpx.Positive(c.Param("fileID"))
	if err != nil {
		return nil, err
	}
	tx, err := h.lockFileParent(c)
	if err != nil {
		return nil, err
	}
	res, err := c.Q.Exec("delete from transaction_files where id=? and transaction_id=?", id, tx.ID)
	if err != nil {
		return nil, err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return nil, err
	}
	if n != 1 {
		return nil, errs.NotFound("附件不存在")
	}
	return h.updatedFiles(c, tx)
}

func (h handler) downloadFile(c *httpx.C) (any, error) {
	id, err := httpx.Positive(c.Param("fileID"))
	if err != nil {
		return nil, err
	}
	var mime, content, digest string
	var size int
	err = c.Q.QueryRow("select mime_type,size_bytes,content_base64,sha256 from transaction_files where id=? and transaction_id=?", id, c.ID).Scan(&mime, &size, &content, &digest)
	if err != nil {
		return nil, err
	}
	raw, ok := decodeFile(content, digest, size)
	ext := fileExtensions[mime]
	if !ok || ext == "" || validateFileContent(raw, mime) != nil {
		return nil, errs.Invalid()
	}
	c.Header("Cache-Control", "private, no-store")
	c.Header("Content-Security-Policy", "sandbox; default-src 'none'")
	c.Header("X-Content-Type-Options", "nosniff")
	c.Header("Content-Disposition", fmt.Sprintf(`attachment; filename="receipt-%d.%s"`, id, ext))
	c.Data(200, "application/octet-stream", raw)
	return nil, nil
}
