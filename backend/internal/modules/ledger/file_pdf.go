package ledger

import (
	"bytes"
	"regexp"
	"strconv"
	"strings"
)

var (
	filePDFHeader  = regexp.MustCompile(`^%PDF-(1\.[0-7]|2\.0)[\r\n]`)
	filePDFTrailer = regexp.MustCompile(`startxref[\s\x00]+([0-9]{1,10})[\s\x00]+%%EOF[\s\x00]*$`)
	filePDFObject  = regexp.MustCompile(`^[0-9]+\s+[0-9]+\s+obj\b`)
)

// Only accept PDFs with visible dictionaries. A compressed object stream or an
// encrypted document can hide actions from a lexical check. Never embed even
// accepted PDFs in the app: they are download-only, with a generated filename.
func staticPDF(raw []byte) bool {
	if !filePDFHeader.Match(raw) || !bytes.Contains(raw, []byte("endobj")) {
		return false
	}
	index := bytes.LastIndex(raw, []byte("startxref"))
	if index < 0 {
		return false
	}
	fields := filePDFTrailer.FindSubmatch(raw[index:])
	if len(fields) != 2 {
		return false
	}
	offset, err := strconv.Atoi(string(fields[1]))
	if err != nil || offset <= 0 || offset >= index {
		return false
	}
	xref := raw[offset:index]
	table := bytes.HasPrefix(xref, []byte("xref")) && bytes.Contains(xref, []byte("trailer"))
	stream := filePDFObject.Match(xref) && bytes.Contains(xref, []byte("/XRef"))
	if !table && !stream {
		return false
	}
	var root, catalog, pages, page bool
	for {
		i := bytes.IndexByte(raw, '/')
		if i < 0 {
			break
		}
		raw = raw[i+1:]
		n := bytes.IndexAny(raw, "\x00\t\n\f\r ()<>[]{}/%")
		if n < 0 {
			n = len(raw)
		}
		name := raw[:n]
		raw = raw[n:]
		// PDF names can encode individual bytes as #xx, including in /JS.
		if len(name) > 96 {
			continue
		}
		switch pdfFileName(name) {
		case "root":
			root = true
		case "catalog":
			catalog = true
		case "pages":
			pages = true
		case "page":
			page = true
		case "js", "javascript", "aa", "openaction", "launch", "submitform", "importdata", "rendition", "richmedia",
			"gotor", "gotoe", "uri", "embeddedfile", "embeddedfiles", "filespec", "xfa", "sound", "movie",
			"objstm", "encrypt", "goto3dview", "richmediaexecute":
			return false
		}
	}
	return root && catalog && pages && page
}

func pdfFileName(raw []byte) string {
	if !bytes.Contains(raw, []byte("#")) {
		return strings.ToLower(string(raw))
	}
	var decoded strings.Builder
	for i := 0; i < len(raw); i++ {
		if raw[i] == '#' && i+2 < len(raw) {
			if b, err := strconv.ParseUint(string(raw[i+1:i+3]), 16, 8); err == nil {
				decoded.WriteByte(byte(b))
				i += 2
				continue
			}
		}
		decoded.WriteByte(raw[i])
	}
	return strings.ToLower(decoded.String())
}
