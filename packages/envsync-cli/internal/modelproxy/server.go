package modelproxy

import (
	"context"
	"crypto/tls"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"time"
)

// ServerConfig starts the local HTTPS Model Proxy listener.
type ServerConfig struct {
	Bind     Bind
	Material *Material
	Handler  http.Handler
	OnListen func(addr net.Addr)
}

// Serve listens on Bind with the local-proxy leaf cert until ctx is cancelled.
func Serve(ctx context.Context, cfg ServerConfig) error {
	if cfg.Material == nil {
		return fmt.Errorf("local proxy TLS material is required")
	}
	if cfg.Handler == nil {
		return fmt.Errorf("local proxy handler is required")
	}

	tlsCfg := &tls.Config{
		Certificates: []tls.Certificate{cfg.Material.TLSCert},
		MinVersion:   tls.VersionTLS12,
		NextProtos:   []string{"h2", "http/1.1"},
	}

	ln, err := tls.Listen("tcp", cfg.Bind.ListenAddr, tlsCfg)
	if err != nil {
		return fmt.Errorf("failed to listen on %s: %w", cfg.Bind.ListenAddr, err)
	}
	if err := checkBoundLoopback(ln.Addr()); err != nil {
		_ = ln.Close()
		return err
	}

	srv := &http.Server{
		Handler:           cfg.Handler,
		TLSConfig:         tlsCfg,
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       0,
		ErrorLog:          log.New(io.Discard, "", 0),
	}

	errCh := make(chan error, 1)
	go func() {
		err := srv.Serve(ln)
		if err != nil && err != http.ErrServerClosed {
			errCh <- err
			return
		}
		errCh <- nil
	}()

	if cfg.OnListen != nil {
		cfg.OnListen(ln.Addr())
	}

	select {
	case <-ctx.Done():
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		_ = srv.Shutdown(shutdownCtx)
		return <-errCh
	case err := <-errCh:
		return err
	}
}
