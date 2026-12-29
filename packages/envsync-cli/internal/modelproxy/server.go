package modelproxy

import (
	"context"
	"crypto/tls"
	"errors"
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
	// ShutdownTimeout limits graceful shutdown. Zero uses 10 seconds.
	ShutdownTimeout time.Duration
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

	// shutdownTimeout bounds graceful shutdown. A timed-out Shutdown leaves
	// handlers running unless Close is called.
	shutdownTimeout := 10 * time.Second
	if cfg.ShutdownTimeout > 0 {
		shutdownTimeout = cfg.ShutdownTimeout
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
		shutdownCtx, cancel := context.WithTimeout(context.Background(), shutdownTimeout)
		defer cancel()
		if err := srv.Shutdown(shutdownCtx); err != nil {
			_ = srv.Close()
			serveErr := <-errCh
			if serveErr != nil {
				return fmt.Errorf("local proxy shutdown: %w", errors.Join(err, serveErr))
			}
			return fmt.Errorf("local proxy shutdown: %w", err)
		}
		return <-errCh
	case err := <-errCh:
		return err
	}
}
