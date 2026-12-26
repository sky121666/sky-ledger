package serverapp

import (
	"context"
	"errors"
	"log"
	"net"
	"net/http"
	"sync"
	"time"
)

type LocalServer struct {
	URL   string
	close func(context.Context) error
}

func (s *LocalServer) Close(ctx context.Context) error {
	return s.close(ctx)
}

func StartLocal(dataDir string) (*LocalServer, error) {
	rt, err := OpenLocal(LocalOptions{DataDir: dataDir})
	if err != nil {
		return nil, err
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		_ = rt.Close(context.Background())
		return nil, err
	}
	srv := &http.Server{
		Handler:           rt.Handler(),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       60 * time.Second,
		IdleTimeout:       90 * time.Second,
	}
	go func() {
		if err := srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Printf("local server: %v", err)
		}
	}()
	var once sync.Once
	var closeErr error
	return &LocalServer{URL: "http://" + ln.Addr().String(), close: func(ctx context.Context) error {
		once.Do(func() {
			closeErr = srv.Shutdown(ctx)
			if closeErr != nil {
				closeErr = errors.Join(closeErr, srv.Close())
			}
			closeErr = errors.Join(closeErr, rt.Close(ctx))
		})
		return closeErr
	}}, nil
}
