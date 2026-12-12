package broker

import (
	"context"
	"fmt"
	"io"
	"os"
	"os/exec"
	"runtime"
	"time"
)

type Session struct {
	Access    string
	ProxyAddr string
	Argv      []string
	BaseURL   string
	Token     string
	Stdout    io.Writer
	Stderr    io.Writer
}

func (s Session) errf(format string, args ...any) {
	if s.Stderr == nil {
		s.Stderr = os.Stderr
	}
	fmt.Fprintf(s.Stderr, format+"\n", args...)
}

func (s Session) Start(ctx context.Context) error {
	if s.Token == "" {
		return fmt.Errorf("not logged in")
	}
	if s.Access == "" {
		return fmt.Errorf("--access is required")
	}
	client := &Client{BaseURL: s.BaseURL, Token: s.Token}
	if err := s.waitForOAuth(ctx, client); err != nil {
		return err
	}
	values, err := client.Env(ctx, s.Access)
	if err != nil {
		if step, ok := err.(*StepUpError); ok {
			s.errf("step-up required: %s", step.AuthorizeURL)
		}
		return err
	}
	creds := NewHostCredManager(DefaultStore())
	defer creds.Close()
	envMap, err := creds.EnvMap(values)
	if err != nil {
		return err
	}
	ca, err := NewAuthority()
	if err != nil {
		return err
	}
	caFile, err := os.CreateTemp("", "envsync-broker-ca-*.pem")
	if err != nil {
		return err
	}
	caPath := caFile.Name()
	defer os.Remove(caPath)
	if _, err := caFile.Write(ca.PEM()); err != nil {
		caFile.Close()
		return err
	}
	caFile.Close()
	proxyCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	addr, err := Listen(proxyCtx, s.ProxyAddr, &Proxy{
		Injector: accessInjector{client: client, tree: s.Access},
		Creds:    creds,
		CA:       ca,
	})
	if err != nil {
		return err
	}
	s.errf("broker listening on %s", ProxyURL(addr))
	stdout := s.Stdout
	if stdout == nil {
		stdout = os.Stdout
	}
	stderr := s.Stderr
	if stderr == nil {
		stderr = os.Stderr
	}
	return RunChild(ctx, s.Argv, ChildEnv(os.Environ(), envMap, ProxyURL(addr), caPath), stdout, stderr)
}

type accessInjector struct {
	client *Client
	tree   string
}

func (a accessInjector) Inject(ctx context.Context, host, path string, query map[string]string) (InjectResult, error) {
	return a.client.Inject(ctx, a.tree, host, path, query)
}

func (s Session) waitForOAuth(ctx context.Context, client *Client) error {
	deadline := time.Now().Add(2 * time.Minute)
	for {
		tree, err := client.Tree(ctx, s.Access)
		if err != nil {
			return err
		}
		var pendingID string
		for _, item := range tree.Integrations {
			if item.Status == "pending_auth" {
				pendingID = item.ID
				break
			}
		}
		if pendingID == "" {
			return nil
		}
		link, err := client.OAuthStart(ctx, s.Access, pendingID)
		if err != nil {
			return err
		}
		s.errf("provider login required: %s", link)
		if runtime.GOOS == "darwin" {
			_ = exec.Command("open", link).Start()
		}
		if time.Now().After(deadline) {
			return fmt.Errorf("provider login was not completed")
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(2 * time.Second):
		}
	}
}
