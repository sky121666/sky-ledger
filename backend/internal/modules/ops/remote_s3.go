package ops

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/xml"
	"net/http"
	"net/url"
	"strings"
	"time"

	"sky-ledger/internal/platform/errs"
)

func remoteDigest(b []byte) string {
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

func remoteMAC(k []byte, s string) []byte {
	mac := hmac.New(sha256.New, k)
	mac.Write([]byte(s))
	return mac.Sum(nil)
}

// Path-style SigV4 with a signed payload. Bucket and object key components are
// restricted to unreserved characters, query parameters are sorted and escaped.
func signRemoteS3(r *http.Request, body []byte, s remoteSettings, now time.Time) {
	stamp := now.UTC().Format("20060102T150405Z")
	date := stamp[:8]
	payload := remoteDigest(body)
	r.Header.Set("X-Amz-Date", stamp)
	r.Header.Set("X-Amz-Content-Sha256", payload)
	signed := "host;x-amz-content-sha256;x-amz-date"
	headers := "host:" + r.URL.Host + "\nx-amz-content-sha256:" + payload + "\nx-amz-date:" + stamp + "\n"
	canonical := strings.Join([]string{r.Method, r.URL.EscapedPath(), r.URL.RawQuery, headers, signed, payload}, "\n")
	scope := date + "/" + s.Region + "/s3/aws4_request"
	toSign := "AWS4-HMAC-SHA256\n" + stamp + "\n" + scope + "\n" + remoteDigest([]byte(canonical))
	key := []byte("AWS4" + s.Secret)
	for _, step := range []string{date, s.Region, "s3", "aws4_request"} {
		key = remoteMAC(key, step)
	}
	r.Header.Set("Authorization", "AWS4-HMAC-SHA256 Credential="+s.Username+"/"+scope+", SignedHeaders="+signed+", Signature="+hex.EncodeToString(remoteMAC(key, toSign)))
}

func (s *remoteStore) listS3(book string) ([]remoteFile, error) {
	query := url.Values{"list-type": {"2"}, "prefix": {s.key(remoteFilePrefix(book))}, "max-keys": {"1000"}}
	files := []remoteFile{}
	for range 8 {
		raw, err := s.call("GET", "", query, nil, 4<<20)
		if err != nil {
			return nil, err
		}
		var page struct {
			XMLName xml.Name `xml:"ListBucketResult"`
			More    bool     `xml:"IsTruncated"`
			Next    string   `xml:"NextContinuationToken"`
			Files   []struct {
				Key  string
				Size int64
			} `xml:"Contents"`
		}
		if xml.Unmarshal(raw, &page) != nil || len(page.Files) > 1000 {
			return nil, remoteUnavailable
		}
		for _, row := range page.Files {
			name, ok := strings.CutPrefix(row.Key, s.key(""))
			if file, valid := parseRemoteFile(book, name, row.Size); ok && valid {
				files = append(files, file)
			}
		}
		if !page.More {
			return files, nil
		}
		if page.Next == "" || len(page.Next) > 4096 || page.Next == query.Get("continuation-token") {
			return nil, remoteUnavailable
		}
		query.Set("continuation-token", page.Next)
	}
	return nil, errs.BadRequest("远端文件过多，请使用独立路径前缀")
}
