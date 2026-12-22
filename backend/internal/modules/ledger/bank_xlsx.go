package ledger

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"io"
	"path"
	"strconv"
	"strings"

	"sky-ledger/internal/platform/errs"
)

const bankXMLLimit = 20 << 20

var bankWorkbookError = errs.BadRequest("XLSX 文件损坏或不支持，请将明细放在第一张工作表后另存")
var bankWorkbookLimit = errs.BadRequest("XLSX 超过容量限制，请只保留明细并拆分文件")

type bankArchive map[string]*zip.File

// Only read workbook metadata, shared strings and the first worksheet. Never
// follow external links, run macros, evaluate expressions or trust cached values.
func (s *bankSheet) readExcel(raw []byte) error {
	z, err := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
	if err != nil {
		return bankWorkbookError
	}
	if len(z.File) > 256 {
		return bankWorkbookLimit
	}
	files := bankArchive{}
	left := uint64(bankXMLLimit)
	for _, f := range z.File {
		if f.UncompressedSize64 > left {
			return bankWorkbookLimit
		}
		left -= f.UncompressedSize64
		if files[f.Name] != nil || strings.HasSuffix(strings.ToLower(f.Name), "vbaproject.bin") {
			return bankWorkbookError
		}
		files[f.Name] = f
	}
	sheet := "xl/worksheets/sheet1.xml"
	id := ""
	if files["xl/workbook.xml"] != nil {
		err = files.walk("xl/workbook.xml", func(tag string, el xml.StartElement, text string) error {
			if tag == "workbookPr" {
				v := bankAttr(el, "date1904")
				s.excel1904 = v == "1" || v == "true"
			}
			if tag == "sheet" && id == "" {
				id = bankAttr(el, "id")
			}
			return nil
		})
		if err != nil {
			return err
		}
	}
	if id != "" && files["xl/_rels/workbook.xml.rels"] != nil {
		sheet = ""
		err = files.walk("xl/_rels/workbook.xml.rels", func(tag string, el xml.StartElement, text string) error {
			if tag == "Relationship" && bankAttr(el, "Id") == id {
				target := bankAttr(el, "Target")
				if strings.HasPrefix(target, "/") {
					sheet = path.Clean(target[1:])
				} else {
					sheet = path.Join("xl", target)
				}
				if bankAttr(el, "TargetMode") == "External" || !strings.HasPrefix(sheet, "xl/worksheets/") {
					return bankWorkbookError
				}
			}
			return nil
		})
		if err != nil {
			return err
		}
	}
	var shared []string
	var val strings.Builder
	if files["xl/sharedStrings.xml"] != nil {
		err = files.walk("xl/sharedStrings.xml", func(tag string, el xml.StartElement, text string) error {
			switch tag {
			case "si":
				val.Reset()
			case "#t":
				val.WriteString(text)
			case "/si":
				shared = append(shared, val.String())
			}
			if val.Len() > 2048 || len(shared) > 100000 {
				return bankWorkbookLimit
			}
			return nil
		})
		if err != nil {
			return err
		}
	}
	line, col, count := 0, 0, 0
	var cells []string
	var typ string
	inCell := false
	return files.walk(sheet, func(tag string, el xml.StartElement, text string) error {
		switch tag {
		case "row":
			if cells != nil {
				return bankWorkbookError
			}
			count++
			if count > bankMaxRows+40 {
				return bankWorkbookLimit
			}
			line++
			if r := bankAttr(el, "r"); r != "" {
				n, e := strconv.Atoi(r)
				if e != nil || n < line || n > 1048576 {
					return bankWorkbookError
				}
				line = n
			}
			cells = []string{}
		case "c":
			if cells == nil || inCell {
				return bankWorkbookError
			}
			inCell = true
			col = len(cells) + 1
			if ref := bankAttr(el, "r"); ref != "" {
				col = 0
				for _, c := range ref {
					if c < 'A' || c > 'Z' {
						break
					}
					col = col*26 + int(c-'A') + 1
					if col > bankMaxCols {
						return bankWorkbookLimit
					}
				}
			}
			if col <= len(cells) || col > bankMaxCols {
				return bankWorkbookError
			}
			typ = bankAttr(el, "t")
			val.Reset()
		case "f":
			return errs.BadRequest("XLSX 包含公式，请复制为纯值后再导入")
		case "#t", "#v":
			if inCell {
				val.WriteString(text)
			}
			if val.Len() > 2048 {
				return bankWorkbookLimit
			}
		case "/c":
			if !inCell {
				return bankWorkbookError
			}
			inCell = false
			v := val.String()
			if typ == "s" {
				n, e := strconv.Atoi(v)
				if e != nil || n < 0 || n >= len(shared) {
					return bankWorkbookError
				}
				v = shared[n]
			}
			if typ == "e" {
				return bankWorkbookError
			}
			for len(cells) < col-1 {
				cells = append(cells, "")
			}
			cells = append(cells, v)
		case "/row":
			if err := s.add(line, cells); err != nil {
				return err
			}
			cells = nil
		}
		return nil
	})
}

func bankAttr(e xml.StartElement, name string) string {
	for _, a := range e.Attr {
		if a.Name.Local == name {
			return a.Value
		}
	}
	return ""
}

func (files bankArchive) walk(name string, visit func(string, xml.StartElement, string) error) error {
	f := files[name]
	if f == nil {
		return bankWorkbookError
	}
	r, err := f.Open()
	if err != nil {
		return bankWorkbookError
	}
	defer r.Close()
	d := xml.NewDecoder(io.LimitReader(r, bankXMLLimit+1))
	stack := []string{""}
	for {
		t, e := d.Token()
		if e == io.EOF {
			return nil
		}
		if e != nil {
			return bankWorkbookError
		}
		var err error
		switch v := t.(type) {
		case xml.StartElement:
			if len(stack) > 32 {
				return bankWorkbookLimit
			}
			stack = append(stack, v.Name.Local)
			err = visit(v.Name.Local, v, "")
		case xml.CharData:
			err = visit("#"+stack[len(stack)-1], xml.StartElement{}, string(v))
		case xml.EndElement:
			stack = stack[:len(stack)-1]
			err = visit("/"+v.Name.Local, xml.StartElement{}, "")
		case xml.Directive:
			return bankWorkbookError
		}
		if err != nil {
			return err
		}
	}
}
