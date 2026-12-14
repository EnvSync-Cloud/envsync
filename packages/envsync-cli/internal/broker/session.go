package broker

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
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
	// openLink opens a provider login page in the browser. Tests replace it;
	// nil means the platform launcher.
	openLink func(string) error
}

// darwinOpenBin is the macOS launcher as an absolute path, so a poisoned PATH
// cannot substitute another program for open(1).
const darwinOpenBin = "/usr/bin/open"

// errUnsafeLoginLink is returned for any login link that must not be opened.
// It never carries the link itself: the caller logs the host only.
var errUnsafeLoginLink = errors.New("provider login link is not a safe https URL")

// unsafeLoginHosts are hostnames a provider login link must never target:
// loopback names and the cloud instance-metadata services.
var unsafeLoginHosts = map[string]bool{
	"instance-data":            true,
	"metadata":                 true,
	"metadata.google.internal": true,
	"metadata.goog":            true,
	"100.100.100.200":          true,
	"fd00:ec2::254":            true,
}

// isUnsafeLoginHost reports whether a host is loopback, link-local or a cloud
// metadata endpoint — the SSRF target set a login link must never open.
func isUnsafeLoginHost(host string) bool {
	host = strings.ToLower(strings.TrimSuffix(strings.TrimSpace(host), "."))
	if host == "" {
		return true
	}
	if host == "localhost" || strings.HasSuffix(host, ".localhost") || unsafeLoginHosts[host] {
		return true
	}
	ip := net.ParseIP(strings.Trim(host, "[]"))
	if ip == nil {
		return false
	}
	return ip.IsLoopback() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsUnspecified()
}

// isHTTPSLoginURL reports whether a provider login link may be opened in a
// browser. Only real https URLs qualify: no javascript:, no plain http, no
// userinfo, and no loopback, link-local or metadata host.
func isHTTPSLoginURL(link string) bool {
	parsed, err := url.Parse(link)
	if err != nil || parsed.Scheme != "https" || parsed.Host == "" {
		return false
	}
	if parsed.User != nil {
		return false
	}
	return !isUnsafeLoginHost(parsed.Hostname())
}

// loginHost is the only part of a login link that may reach a log line: the
// full link carries the query string and the OAuth state.
func loginHost(link string) string {
	parsed, err := url.Parse(link)
	if err != nil {
		return ""
	}
	return parsed.Hostname()
}

// openBrowserCommand builds the launcher for a login link on darwin. The
// binary is an absolute path, never a PATH lookup.
func openBrowserCommand(link string) *exec.Cmd {
	return exec.Command(darwinOpenBin, link)
}

func openLoginLink(link string) error {
	if runtime.GOOS != "darwin" {
		return nil
	}
	return openBrowserCommand(link).Start()
}

// loginOpener opens each provider login page at most once. The polling loop
// asks for the same pending link every 2s; the browser must not follow along.
// A failed open is not marked opened, so the next poll retries it.
type loginOpener struct {
	opened map[string]bool
	open   func(string) error
}

func (o *loginOpener) Open(link string) error {
	if !isHTTPSLoginURL(link) {
		return errUnsafeLoginLink
	}
	if o.opened[link] {
		return nil
	}
	if err := o.open(link); err != nil {
		return err
	}
	o.opened[link] = true
	return nil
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
	open := s.openLink
	if open == nil {
		open = openLoginLink
	}
	opener := &loginOpener{
		opened: map[string]bool{},
		open:   open,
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
		// Only the host may be logged: the link carries the query string and
		// the OAuth state.
		host := loginHost(link)
		s.errf("provider login required: %s", host)
		if err := opener.Open(link); err != nil {
			s.errf("could not open the provider login page for %s: %v", host, err)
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
