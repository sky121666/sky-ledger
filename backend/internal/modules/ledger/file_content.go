package ledger

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"net/http"
	"regexp"
	"strings"
	"time"

	_ "golang.org/x/image/webp"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
)

var fileExtensions = map[string]string{
	"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf",
}

// Reject active markup even where an image decoder ignores comments or trailing bytes.
var fileActiveMarkup = regexp.MustCompile(`(?i)<\s*(script|svg|html|iframe)\b|javascript\s*:`)

func fileChecksum(raw []byte) string {
	sum := sha256.Sum256(raw)
	return hex.EncodeToString(sum[:])
}

func decodeFile(content, digest string, size int) ([]byte, bool) {
	if size <= 0 || size > fileSizeLimit || len(content) != base64.StdEncoding.EncodedLen(size) || strings.ContainsAny(content, "\r\n") {
		return nil, false
	}
	raw, err := base64.StdEncoding.Strict().DecodeString(content)
	return raw, err == nil && len(raw) == size && fileChecksum(raw) == digest
}

func validateFileContent(raw []byte, mime string) error {
	if fileExtensions[mime] == "" || http.DetectContentType(raw) != mime {
		return errs.BadRequest("附件内容与文件类型不符")
	}
	if fileActiveMarkup.Match(raw) {
		return errs.BadRequest("附件中含不支持的脚本或网页内容")
	}
	if mime == "application/pdf" {
		if !staticPDF(raw) {
			return errs.BadRequest("仅支持结构完整、无脚本或嵌入文件的静态 PDF，请尝试打印为 PDF 后再上传")
		}
		return nil
	}
	if !validFileImage(raw, mime) {
		return errs.BadRequest("图片无效或过大，最长边不超过 8192 像素，最多 2000 万像素")
	}
	return nil
}

func validFileImage(raw []byte, mime string) bool {
	switch mime {
	case "image/png":
		if !bytes.HasSuffix(raw, []byte("\x00\x00\x00\x00IEND\xae\x42\x60\x82")) {
			return false
		}
	case "image/jpeg":
		if !bytes.HasSuffix(raw, []byte{0xff, 0xd9}) {
			return false
		}
	case "image/webp":
		if len(raw) < 12 || int(binary.LittleEndian.Uint32(raw[4:8])) != len(raw)-8 {
			return false
		}
	default:
		return false
	}
	cfg, format, err := image.DecodeConfig(bytes.NewReader(raw))
	if err != nil || mime != "image/"+format || cfg.Width < 1 || cfg.Height < 1 ||
		cfg.Width > 8192 || cfg.Height > 8192 || cfg.Width*cfg.Height > 20_000_000 {
		return false
	}
	r := bytes.NewReader(raw)
	_, decoded, err := image.Decode(r)
	// WebP may contain EXIF or XMP chunks after the decoded frame. Its RIFF
	// size was checked against the entire body above.
	return err == nil && decoded == format && (format == "webp" || r.Len() == 0)
}

// ValidateFilesBackup checks the same payload and quota rules as the live API.
// Stream rows so validating a restore only decodes one original at a time.
func ValidateFilesBackup(q db.Query) error {
	rows, err := q.Query(`select f.id,f.transaction_id,f.mime_type,f.size_bytes,f.content_base64,f.sha256,f.created_at
 from transaction_files f order by f.transaction_id,f.id`)
	if err != nil {
		return err
	}
	defer rows.Close()
	var previous int64
	var count, perTx, total int
	for rows.Next() {
		var id, parent int64
		var mime, content, digest, stamp string
		var size int
		if err = rows.Scan(&id, &parent, &mime, &size, &content, &digest, &stamp); err != nil {
			return err
		}
		if parent != previous {
			perTx, previous = 0, parent
		}
		perTx++
		count++
		total += size
		t, err := time.Parse(time.RFC3339, stamp)
		if id <= 0 || parent <= 0 || count > fileBookCount || perTx > fileCountLimit || total > fileBookLimit ||
			err != nil || stamp != t.UTC().Format(time.RFC3339) {
			return errs.Invalid()
		}
		raw, ok := decodeFile(content, digest, size)
		if !ok || validateFileContent(raw, mime) != nil {
			return errs.Invalid()
		}
	}
	return rows.Err()
}
