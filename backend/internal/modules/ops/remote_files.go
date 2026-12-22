package ops

import (
	"encoding/hex"
	"encoding/xml"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"time"
)

const remoteClock = "20060102T150405Z"

type remoteFile struct {
	Name string `json:"name"`
	Time string `json:"exported_at"`
	Size int64  `json:"size_bytes"`
	SHA  string `json:"sha256"`
}

func remoteFilePrefix(book string) string { return "sky-v1-" + book + "-" }

func parseRemoteFile(book, name string, size int64) (remoteFile, bool) {
	base, ok := strings.CutPrefix(name, remoteFilePrefix(book))
	body, suffix := strings.CutSuffix(base, ".sky")
	stamp, digest, sep := strings.Cut(body, "-")
	if !ok || !suffix || !sep || len(digest) != 64 || strings.ToLower(digest) != digest || size < 0 || size > archiveLimit {
		return remoteFile{}, false
	}
	when, err := time.Parse(remoteClock, stamp)
	if err != nil || stamp != when.Format(remoteClock) {
		return remoteFile{}, false
	}
	if _, err = hex.DecodeString(digest); err != nil {
		return remoteFile{}, false
	}
	return remoteFile{name, when.Format(time.RFC3339), size, digest}, true
}

func (s *remoteStore) list(book string) ([]remoteFile, error) {
	var files []remoteFile
	var err error
	if s.Kind == "s3" {
		files, err = s.listS3(book)
	} else {
		files, err = s.listDAV(book)
	}
	if err != nil {
		return nil, err
	}
	sort.Slice(files, func(i, j int) bool { return files[i].Name > files[j].Name })
	return files, nil
}

func (s *remoteStore) listDAV(book string) ([]remoteFile, error) {
	const props = `<propfind xmlns="DAV:"><prop><resourcetype/><getcontentlength/></prop></propfind>`
	raw, err := s.call("PROPFIND", "", nil, []byte(props), 4<<20)
	if err != nil {
		return nil, err
	}
	var listing struct {
		XMLName xml.Name `xml:"multistatus"`
		Entries []struct {
			Href  string `xml:"href"`
			Props []struct {
				Status    string    `xml:"status"`
				Length    string    `xml:"prop>getcontentlength"`
				Directory *struct{} `xml:"prop>resourcetype>collection"`
			} `xml:"propstat"`
		} `xml:"response"`
	}
	if xml.Unmarshal(raw, &listing) != nil {
		return nil, remoteUnavailable
	}
	files := []remoteFile{}
	dir := false
	for _, entry := range listing.Entries {
		href, e := url.Parse(entry.Href)
		if e != nil || href.User != nil || href.RawQuery != "" || href.Fragment != "" ||
			(href.Host != "" && !strings.EqualFold(href.Host, s.base.Host)) || (href.Scheme != "" && href.Scheme != "https") {
			continue
		}
		for _, prop := range entry.Props {
			status := strings.Fields(prop.Status)
			if len(status) < 2 || status[1] != "200" {
				continue
			}
			if strings.TrimSuffix(href.Path, "/") == strings.TrimSuffix(s.base.Path, "/") && prop.Directory != nil {
				dir = true
				continue
			}
			name, child := strings.CutPrefix(href.Path, s.base.Path)
			if !child || prop.Directory != nil {
				continue
			}
			size, e := strconv.ParseInt(strings.TrimSpace(prop.Length), 10, 64)
			if f, valid := parseRemoteFile(book, name, size); e == nil && valid {
				files = append(files, f)
				break
			}
		}
	}
	if !dir {
		return nil, remoteUnavailable
	}
	return files, nil
}
