package httpx

import (
	"compress/gzip"
	"net/http"
	"strconv"
	"strings"
	"sync"

	"github.com/gin-gonic/gin"
)

var gzipPool = sync.Pool{
	New: func() any {
		w, _ := gzip.NewWriterLevel(nil, gzip.DefaultCompression)
		return w
	},
}

var compressiblePrefixes = []string{
	"application/json",
	"text/",
	"application/javascript",
	"image/svg+xml",
	"application/manifest+json",
}

func isCompressible(ct string) bool {
	ct = strings.ToLower(strings.TrimSpace(ct))
	for _, p := range compressiblePrefixes {
		if strings.HasPrefix(ct, p) {
			return true
		}
	}
	return false
}

type gzipWriter struct {
	gin.ResponseWriter
	status      int
	wroteHeader bool
	decided     bool
	active      bool
	gz          *gzip.Writer
}

func (g *gzipWriter) Status() int {
	if g.status != 0 {
		return g.status
	}
	return g.ResponseWriter.Status()
}

func (g *gzipWriter) Written() bool {
	return g.wroteHeader || g.ResponseWriter.Written()
}

func (g *gzipWriter) shouldCompress(sample []byte) bool {
	status := g.Status()
	if status == 0 {
		status = http.StatusOK
	}
	if status < http.StatusOK || status >= http.StatusMultipleChoices || status == http.StatusNoContent {
		return false
	}
	h := g.Header()
	if h.Get("Content-Encoding") != "" || h.Get("Content-Range") != "" {
		return false
	}
	ct := h.Get("Content-Type")
	if ct == "" && len(sample) > 0 {
		ct = http.DetectContentType(sample)
		h.Set("Content-Type", ct)
	}
	return isCompressible(ct)
}

func (g *gzipWriter) flushHeader() {
	if g.wroteHeader {
		return
	}
	g.wroteHeader = true
	if g.status != 0 {
		g.ResponseWriter.WriteHeader(g.status)
	}
	g.ResponseWriter.WriteHeaderNow()
}

func (g *gzipWriter) init(sample []byte) {
	if g.decided {
		return
	}
	g.decided = true
	if g.shouldCompress(sample) {
		h := g.Header()
		h.Del("Content-Length")
		h.Set("Content-Encoding", "gzip")
		h.Add("Vary", "Accept-Encoding")
		g.gz = gzipPool.Get().(*gzip.Writer)
		g.gz.Reset(g.ResponseWriter)
		g.active = true
	}
	g.flushHeader()
}

func (g *gzipWriter) Write(p []byte) (int, error) {
	if len(p) == 0 {
		return 0, nil
	}
	g.init(p)
	if g.active {
		return g.gz.Write(p)
	}
	return g.ResponseWriter.Write(p)
}

func (g *gzipWriter) WriteString(s string) (int, error) {
	return g.Write([]byte(s))
}

func (g *gzipWriter) WriteHeader(code int) {
	if code > 0 && !g.wroteHeader {
		g.status = code
	}
}

func (g *gzipWriter) WriteHeaderNow() {
	g.flushHeader()
}

func (g *gzipWriter) close() {
	if g.active && g.gz != nil {
		_ = g.gz.Close()
		gzipPool.Put(g.gz)
		g.gz = nil
		g.active = false
		return
	}
	if !g.wroteHeader && g.status != 0 {
		g.flushHeader()
	}
}

func acceptsGzip(header string) bool {
	if header == "" {
		return false
	}
	for _, raw := range strings.Split(header, ",") {
		parts := strings.Split(strings.TrimSpace(raw), ";")
		if !strings.EqualFold(strings.TrimSpace(parts[0]), "gzip") {
			continue
		}
		q := 1.0
		for _, param := range parts[1:] {
			k, v, ok := strings.Cut(strings.TrimSpace(param), "=")
			if ok && strings.EqualFold(strings.TrimSpace(k), "q") {
				parsed, err := strconv.ParseFloat(strings.TrimSpace(v), 64)
				if err != nil {
					q = 0
				} else {
					q = parsed
				}
			}
		}
		return q > 0
	}
	return false
}

func Compress() gin.HandlerFunc {
	return func(c *gin.Context) {
		if c.Request.Method == http.MethodHead || !acceptsGzip(c.GetHeader("Accept-Encoding")) {
			c.Next()
			return
		}
		orig := c.Writer
		gw := &gzipWriter{ResponseWriter: orig}
		c.Writer = gw
		defer func() {
			gw.close()
			c.Writer = orig
		}()
		c.Next()
	}
}
