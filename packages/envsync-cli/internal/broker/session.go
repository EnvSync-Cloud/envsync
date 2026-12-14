package broker

import (
	"context"
	"fmt"
	"io"
	"net/url"
	"os"
	"os/exec"
	"runtime"
	"strings"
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

// isHTTPSLoginURL reports whether a provider login link may be opened in a
// browser. Only real https URLs qualify; javascript: and plain http never do.
func isHTTPSLoginURL(link string) bool {
	parsed, err := url.Parse(link)
	return err == nil && parsed.Scheme == "https" && parsed.Host != ""
}

// loginOpener opens each provider login page at most once. The polling loop
// asks for the same pending link every 2s; the browser must not follow along.
type loginOpener struct {
	opened map[string]bool
	open   func(string) error
}

func (o *loginOpener) Open(link string) {
	if !isHTTPSLoginURL(link) || o.opened[link] {
		return
	}
	o.opened[link] = true
	_ = o.open(link)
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
	stdout := s.Stdout
	if stdout == nil {
		stdout = os.Stdout
	}
	stderr := s.Stderr
	if stderr == nil {
		stderr = os.Stderr
	}

	// The local proxy is opt-in: without --proxy the child talks to the API
	// directly (the default) and no broker listener, CA file or proxy
	// variable exists.
	proxyURL := ""
	caPath := ""
	if strings.TrimSpace(s.ProxyAddr) != "" {
		ca, err := NewAuthority()
		if err != nil {
			return err
		}
		caPath, err = WriteMergedCABundle(ca.PEM())
		if err != nil {
			return err
		}
		defer os.Remove(caPath)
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
		proxyURL = ProxyURL(addr)
	}
	return RunChild(ctx, s.Argv, ChildEnv(os.Environ(), envMap, proxyURL, caPath), stdout, stderr)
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
	opener := &loginOpener{
		opened: map[string]bool{},
		open: func(link string) error {
			if runtime.GOOS != "darwin" {
				return nil
			}
			return exec.Command("open", link).Start()
		},
	}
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
		opener.Open(link)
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
