package modelproxy

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"sync"
	"testing"
	"time"
)

func TestServeTLSHealthAndShutdown(t *testing.T) {
	dir := t.TempDir()
	mat, err := EnsureMaterial(dir)
	if err != nil {
		t.Fatal(err)
	}
	backend, _ := url.Parse("http://127.0.0.1:9")
	handler := NewHandler(backend, "openai-rearch-model", "gw-1", "", nil)

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := ln.Addr().(*net.TCPAddr).Port
	_ = ln.Close()

	bind, err := ParseBindURL(fmt.Sprintf("https://127.0.0.1:%d", port))
	if err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	started := make(chan struct{})
	errCh := make(chan error, 1)
	go func() {
		errCh <- Serve(ctx, ServerConfig{
			Bind:     bind,
			Material: mat,
			Handler:  handler,
			OnListen: func(net.Addr) { close(started) },
		})
	}()

	select {
	case <-started:
	case err := <-errCh:
		t.Fatalf("serve exited early: %v", err)
	case <-time.After(5 * time.Second):
		t.Fatal("listen timeout")
	}

	pool := x509.NewCertPool()
	pool.AppendCertsFromPEM(mat.CAPEM)
	client := &http.Client{
		Transport: &http.Transport{
			TLSClientConfig: &tls.Config{RootCAs: pool, MinVersion: tls.VersionTLS12},
		},
		Timeout: 5 * time.Second,
	}
	resp, err := client.Get(fmt.Sprintf("https://127.0.0.1:%d/healthz", port))
	if err != nil {
		t.Fatalf("health: %v", err)
	}
	body, _ := io.ReadAll(resp.Body)
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("status = %d body=%s", resp.StatusCode, body)
	}

	cancel()
	select {
	case err := <-errCh:
		if err != nil {
			t.Fatalf("shutdown: %v", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("shutdown timeout")
	}
}

func TestServeShutdownCloseOnTimeout(t *testing.T) {
	dir := t.TempDir()
	mat, err := EnsureMaterial(dir)
	if err != nil {
		t.Fatal(err)
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := ln.Addr().(*net.TCPAddr).Port
	_ = ln.Close()
	bind, err := ParseBindURL(fmt.Sprintf("https://127.0.0.1:%d", port))
	if err != nil {
		t.Fatal(err)
	}

	entered := make(chan struct{})
	var once sync.Once
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		once.Do(func() { close(entered) })
		<-r.Context().Done()
		w.WriteHeader(http.StatusGatewayTimeout)
	})

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	errCh := make(chan error, 1)
	go func() {
		errCh <- Serve(ctx, ServerConfig{
			Bind:            bind,
			Material:        mat,
			Handler:         handler,
			ShutdownTimeout: 100 * time.Millisecond,
		})
	}()

	pool := x509.NewCertPool()
	pool.AppendCertsFromPEM(mat.CAPEM)
	client := &http.Client{
		Transport: &http.Transport{
			TLSClientConfig: &tls.Config{RootCAs: pool, MinVersion: tls.VersionTLS12},
		},
	}
	clientDone := make(chan struct{})
	go func() {
		defer close(clientDone)
		resp, reqErr := client.Get(fmt.Sprintf("https://127.0.0.1:%d/healthz", port))
		if resp != nil {
			_ = resp.Body.Close()
		}
		_ = reqErr
	}()

	select {
	case <-entered:
	case <-time.After(5 * time.Second):
		t.Fatal("request did not reach the handler")
	}
	cancel()

	select {
	case err := <-errCh:
		if err == nil || !errors.Is(err, context.DeadlineExceeded) {
			t.Fatalf("shutdown err = %v", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("serve did not return after shutdown timeout")
	}
	select {
	case <-clientDone:
	case <-time.After(5 * time.Second):
		t.Fatal("client did not return")
	}
}
