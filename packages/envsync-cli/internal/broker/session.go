package broker

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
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
	// pollWait is how long the broker waits between step-up retries.
	// Zero uses the two-second default. Tests set a shorter wait.
	pollWait time.Duration
	// setupLimit bounds broker setup, including a pending step-up request.
	// Zero uses two minutes. Tests set a shorter limit.
	setupLimit time.Duration
	// dpopProof signs the CLI device-code token request. Nil uses the saved key.
	dpopProof func(method, rawURL, accessToken string) (string, error)
}

// darwinOpenBin is the macOS launcher as an absolute path, so a poisoned PATH
// cannot substitute another program for open(1).
const darwinOpenBin = "/usr/bin/open"

// errUnsafeLoginLink is returned for any login link that must not be opened.
// It never carries the link itself: the caller logs the host only.
var errUnsafeLoginLink = errors.New("provider login link is not a safe https URL")

// errBrowserLaunchUnsupported is returned when this platform cannot open a
// browser. The step-up prompt then prints the verification URL for the user.
var errBrowserLaunchUnsupported = errors.New("opening a browser is not supported on this platform")

// loginGOOS selects the browser launcher. Production uses runtime.GOOS.
// Tests set linux or windows so the manual-link fallback runs without
// starting a browser.
var loginGOOS = runtime.GOOS

// unsafeLoginHosts are hostnames a provider login link must never target:
// loopback names and the cloud instance-metadata services. Metadata addresses
// are compared as IPs so every textual form matches, not only these names.
var unsafeLoginHosts = map[string]bool{
	"instance-data":            true,
	"metadata":                 true,
	"metadata.google.internal": true,
	"metadata.goog":            true,
}

// metadataLoginIPs are cloud instance-metadata addresses that are not already
// loopback or link-local. ip.Equal covers every spelling ParseIP accepts,
// including IPv4-mapped IPv6.
var metadataLoginIPs = []net.IP{
	net.ParseIP("100.100.100.200"), // Alibaba
	net.ParseIP("fd00:ec2::254"),   // AWS IPv6
}

// isUnsafeLoginHost reports whether a host is loopback, link-local or a cloud
// metadata endpoint — the SSRF target set a login link must never open.
// The check uses the address the browser will open, not only the spelling
// net.ParseIP accepts: an IPv6 zone, an embedded IPv4, and the short, decimal,
// octal and hex IPv4 forms the URL standard still parses.
func isUnsafeLoginHost(host string) bool {
	host = strings.TrimSpace(host)
	host = strings.Trim(host, "[]")
	// Fold before ToLower: fullwidth letters become ASCII capitals.
	host = strings.ToLower(foldLoginHost(host))
	host = strings.TrimRight(host, ".")
	if host == "" {
		return true
	}
	if host == "localhost" || strings.HasSuffix(host, ".localhost") || unsafeLoginHosts[host] {
		return true
	}
	if ip := parseLoginIP(host); ip != nil {
		return loginIPUnsafe(ip)
	}
	if strings.Contains(host, ":") {
		return false
	}
	if ip := parseBrowserIPv4(host); ip != nil {
		return loginIPUnsafe(ip)
	}
	return false
}

// foldLoginHost maps the compatibility characters browsers fold into ASCII
// before they parse a host as an IPv4 address.
func foldLoginHost(host string) string {
	var b strings.Builder
	b.Grow(len(host))
	for _, r := range host {
		if r >= 0xFF01 && r <= 0xFF5E {
			r -= 0xFEE0
		}
		switch r {
		case 0x3002, 0xFF61: // ideographic full stop, halfwidth ideographic full stop
			b.WriteByte('.')
		case 0x24EA, 0x2070: // circled 0, superscript 0
			b.WriteByte('0')
		case 0x00B9: // superscript 1
			b.WriteByte('1')
		case 0x00B2: // superscript 2
			b.WriteByte('2')
		case 0x00B3: // superscript 3
			b.WriteByte('3')
		default:
			switch {
			case r >= 0x2460 && r <= 0x2468: // circled 1–9
				b.WriteByte(byte('1' + (r - 0x2460)))
			case r >= 0x2074 && r <= 0x2079: // superscript 4–9
				b.WriteByte(byte('4' + (r - 0x2074)))
			default:
				b.WriteRune(r)
			}
		}
	}
	return b.String()
}

// parseLoginIP parses a host as an IP. An IPv6 zone id is stripped first:
// net.ParseIP rejects fe80::1%lo0, and that address is still link-local.
func parseLoginIP(host string) net.IP {
	if i := strings.IndexByte(host, '%'); i >= 0 {
		host = host[:i]
	}
	return net.ParseIP(host)
}

func loginIPUnsafe(ip net.IP) bool {
	if ip == nil {
		return true
	}
	// To4 succeeds for IPv4 and for IPv4-mapped IPv6, so ::ffff:127.0.0.1 and
	// ::ffff:100.100.100.200 take the same path as the dotted form.
	if v4 := ip.To4(); v4 != nil {
		return loginV4Unsafe(v4)
	}
	if ip.IsLoopback() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsUnspecified() {
		return true
	}
	for _, meta := range metadataLoginIPs {
		if ip.Equal(meta) {
			return true
		}
	}
	if embedded := embeddedLoginV4(ip); embedded != nil {
		return loginV4Unsafe(embedded)
	}
	return false
}

func loginV4Unsafe(ip net.IP) bool {
	if ip.IsLoopback() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsUnspecified() {
		return true
	}
	for _, meta := range metadataLoginIPs {
		if ip.Equal(meta) {
			return true
		}
	}
	return false
}

// embeddedLoginV4 returns the IPv4 address carried inside an IPv6 form that
// net.IP.To4 does not unwrap: IPv4-compatible ::/96, NAT64 64:ff9b::/96, and
// 6to4 2002::/16. The caller has already handled IPv4-mapped addresses.
func embeddedLoginV4(ip net.IP) net.IP {
	ip = ip.To16()
	if ip == nil {
		return nil
	}
	zeros := func(from, to int) bool {
		for i := from; i < to; i++ {
			if ip[i] != 0 {
				return false
			}
		}
		return true
	}
	v4 := func(a, b, c, d byte) net.IP {
		return net.IPv4(a, b, c, d).To4()
	}
	if zeros(0, 12) {
		return v4(ip[12], ip[13], ip[14], ip[15])
	}
	if ip[0] == 0x00 && ip[1] == 0x64 && ip[2] == 0xff && ip[3] == 0x9b && zeros(4, 12) {
		return v4(ip[12], ip[13], ip[14], ip[15])
	}
	if ip[0] == 0x20 && ip[1] == 0x02 {
		return v4(ip[2], ip[3], ip[4], ip[5])
	}
	return nil
}

// parseBrowserIPv4 parses the IPv4 forms the URL standard accepts and
// net.ParseIP does not: one to four parts, a trailing dot, and a decimal,
// octal (leading 0) or hex (0x) part. A hostname returns nil.
func parseBrowserIPv4(host string) net.IP {
	parts := strings.Split(host, ".")
	if len(parts) > 0 && parts[len(parts)-1] == "" {
		parts = parts[:len(parts)-1]
	}
	if len(parts) == 0 || len(parts) > 4 {
		return nil
	}
	nums := make([]uint64, 0, len(parts))
	for _, part := range parts {
		n, ok := parseBrowserIPv4Number(part)
		if !ok {
			return nil
		}
		nums = append(nums, n)
	}
	for i := 0; i < len(nums)-1; i++ {
		if nums[i] > 255 {
			return nil
		}
	}
	// The last part fills every octet that was not written out.
	shift := 8 * uint(5-len(nums))
	if shift >= 64 || nums[len(nums)-1] >= uint64(1)<<shift {
		return nil
	}
	value := nums[len(nums)-1]
	nums = nums[:len(nums)-1]
	for i, n := range nums {
		value += n << (8 * uint(3-i))
	}
	if value > 0xffffffff {
		return nil
	}
	return net.IPv4(byte(value>>24), byte(value>>16), byte(value>>8), byte(value)).To4()
}

func parseBrowserIPv4Number(s string) (uint64, bool) {
	if s == "" {
		return 0, false
	}
	base := 10
	rest := s
	switch {
	case len(rest) >= 2 && rest[0] == '0' && (rest[1] == 'x' || rest[1] == 'X'):
		base = 16
		rest = rest[2:]
	case len(rest) >= 2 && rest[0] == '0':
		base = 8
		rest = rest[1:]
	}
	if rest == "" {
		return 0, true
	}
	var n uint64
	for _, c := range rest {
		var d uint64
		switch {
		case c >= '0' && c <= '9':
			d = uint64(c - '0')
		case c >= 'a' && c <= 'f':
			d = uint64(c-'a') + 10
		case c >= 'A' && c <= 'F':
			d = uint64(c-'A') + 10
		default:
			return 0, false
		}
		if d >= uint64(base) {
			return 0, false
		}
		if n > (0xffffffff-d)/uint64(base) {
			return 0, false
		}
		n = n*uint64(base) + d
	}
	return n, true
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
	if loginGOOS != "darwin" {
		return errBrowserLaunchUnsupported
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
		return fmt.Errorf("not logged in; run envsync auth login")
	}
	if s.Access == "" {
		return fmt.Errorf("--access is required")
	}
	client := s.client()
	if err := s.openBrokerAgent(ctx, client); err != nil {
		return err
	}
	if err := s.waitForOAuth(ctx, client); err != nil {
		return err
	}
	accessEnv, err := client.Env(ctx, s.Access)
	if err != nil {
		if step, ok := err.(*StepUpError); ok {
			s.errf("step-up required: %s", step.AuthorizeURL)
		}
		return err
	}
	creds := NewHostCredManager(DefaultStore())
	defer creds.Close()
	envMap, err := creds.EnvMap(accessEnv.Env)
	if err != nil {
		return err
	}
	mcpRuntime, err := StartMcpRuntime(ctx, accessEnv.Mcp)
	if err != nil {
		return err
	}
	defer mcpRuntime.Close()
	mcpRuntime.SetRefresh(func(ctx context.Context, id string) (*McpConnector, error) {
		fresh, envErr := client.Env(ctx, s.Access)
		if envErr != nil {
			return nil, envErr
		}
		for i := range fresh.Mcp {
			if fresh.Mcp[i].ID == id {
				connector := fresh.Mcp[i]
				return &connector, nil
			}
		}
		return nil, errMcpCredentialUnavailable
	})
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
	// variable exists. Access-tree values are placed in the child environment.
	// With --proxy, that secret map is empty. The proxy injects values per
	// request. The proxy URL, CA bundle, and MCP config are still passed.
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
	baseEnv := os.Environ()
	childSecrets := envMap
	if strings.TrimSpace(s.ProxyAddr) != "" {
		baseEnv = envWithoutNames(baseEnv, envMap)
		childSecrets = map[string]string{}
	}
	return RunChild(ctx, s.Argv, ChildEnv(baseEnv, childSecrets, proxyURL, caPath, mcpRuntime.ConfigPath()), stdout, stderr)
}

type accessInjector struct {
	client *Client
	tree   string
}

func (a accessInjector) Inject(ctx context.Context, host, path string, query map[string]string) (InjectResult, error) {
	return a.client.Inject(ctx, a.tree, host, path, query)
}

func (s Session) pollEvery() time.Duration {
	if s.pollWait > 0 {
		return s.pollWait
	}
	return 2 * time.Second
}

func (s Session) setupDeadline() time.Duration {
	if s.setupLimit > 0 {
		return s.setupLimit
	}
	return 2 * time.Minute
}

func (s Session) devicePollWait(interval int) time.Duration {
	if s.pollWait > 0 {
		return s.pollWait
	}
	if interval > 0 {
		return time.Duration(interval) * time.Second
	}
	return 5 * time.Second
}

// client is the API client for this run. An expired broker session reopens once
// and the failed request is retried once.
func (s Session) client() *Client {
	client := &Client{BaseURL: s.BaseURL, Token: s.Token, dpopProof: s.dpopProof}
	client.refresh = func(ctx context.Context) error {
		return s.openBrokerAgent(ctx, client)
	}
	return client
}

// setupResult reports why broker setup stopped.
// Before step-up starts, a setup timeout is the request deadline.
// After the user has been asked to approve, that same timeout means step-up
// was not finished. A cancelled parent is returned as-is.
func setupResult(parent, setup context.Context, stepUpStarted bool) error {
	if parent.Err() != nil {
		return parent.Err()
	}
	if setup.Err() != nil {
		if stepUpStarted {
			return fmt.Errorf("step-up was not completed")
		}
		return setup.Err()
	}
	return nil
}

func safeUserCode(code string) string {
	code = strings.TrimSpace(code)
	if code == "" || len(code) > 64 {
		return ""
	}
	for _, r := range code {
		if (r < 'A' || r > 'Z') && (r < 'a' || r > 'z') && (r < '0' || r > '9') && r != '-' {
			return ""
		}
	}
	return code
}

// isDisplayableLoginURL is an http(s) URL on a host the opener may show.
// Loopback and metadata hosts stay hidden. http is included so a local Atrium
// issuer can be opened by hand when the https-only launcher refuses it.
func isDisplayableLoginURL(link string) bool {
	parsed, err := url.Parse(link)
	if err != nil || parsed.Host == "" || parsed.User != nil {
		return false
	}
	if parsed.Scheme != "https" && parsed.Scheme != "http" {
		return false
	}
	return !isUnsafeLoginHost(parsed.Hostname())
}

// openBrokerAgent opens the 15-minute agent for this access tree.
// Step-up opens the verification page once. A CLI device-code challenge is
// redeemed with this process's DPoP key, then the session open is retried.
// The long-lived auth login is not refreshed here.
func (s Session) openBrokerAgent(ctx context.Context, client *Client) error {
	// Setup calls must not trigger another refresh, or expiry would recurse.
	ctx = context.WithValue(ctx, skipBrokerRefreshKey{}, true)
	setupCtx, cancel := context.WithTimeout(ctx, s.setupDeadline())
	defer cancel()
	open := s.openLink
	if open == nil {
		open = openLoginLink
	}
	opener := &loginOpener{
		opened: map[string]bool{},
		open:   open,
	}
	// Each poll gets a fresh authorize_url (new OAuth state), so deduping by
	// URL would open a new tab every poll. Open the page at most once per call,
	// whether or not the open succeeded.
	stepUpOpened := false
	for {
		session, err := client.OpenBrokerSession(setupCtx, s.Access)
		if err == nil {
			if session.Name != "" || session.ExpiresAt != "" {
				s.errf("agent %s until %s", session.Name, session.ExpiresAt)
			}
			return nil
		}
		if done := setupResult(ctx, setupCtx, stepUpOpened); done != nil {
			return done
		}
		step, ok := err.(*StepUpError)
		if !ok {
			return err
		}
		if step.incompleteDeviceFlow() {
			return fmt.Errorf("step-up challenge was incomplete")
		}
		if !stepUpOpened {
			stepUpOpened = true
			s.promptStepUp(opener, step)
		}
		if step.deviceFlow() {
			token, redeemErr := client.redeemDeviceCode(setupCtx, step, s.devicePollWait(step.Interval))
			if redeemErr != nil {
				if done := setupResult(ctx, setupCtx, true); done != nil {
					return done
				}
				return redeemErr
			}
			if completeErr := client.completeCliStepUp(setupCtx, step, token); completeErr != nil {
				if done := setupResult(ctx, setupCtx, true); done != nil {
					return done
				}
				return completeErr
			}
			continue
		}
		select {
		case <-setupCtx.Done():
			if ctx.Err() != nil {
				return ctx.Err()
			}
			return fmt.Errorf("step-up was not completed")
		case <-time.After(s.pollEvery()):
		}
	}
}

func (s Session) promptStepUp(opener *loginOpener, step *StepUpError) {
	host := loginHost(step.AuthorizeURL)
	s.errf("step-up required: %s", host)
	if code := safeUserCode(step.UserCode); code != "" {
		s.errf("step-up code: %s", code)
	}
	if openErr := opener.Open(step.AuthorizeURL); openErr != nil {
		if isDisplayableLoginURL(step.AuthorizeURL) {
			// The user has to finish step-up by hand, so give them the link once.
			s.errf("could not open the step-up page for %s: %v; open %s", host, openErr, step.AuthorizeURL)
		} else {
			s.errf("could not open the step-up page for %s: %v", host, openErr)
		}
	}
}

func oauthNeedsUser(status string) bool {
	return status == "pending_auth" || status == "needs_reauth"
}

type oauthLoopbackCode struct {
	code  string
	state string
}

func startOAuthLoopback() (net.Listener, string, <-chan oauthLoopbackCode, error) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, "", nil, err
	}
	codes := make(chan oauthLoopbackCode, 1)
	mux := http.NewServeMux()
	mux.HandleFunc("/callback", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("error") != "" {
			http.Error(w, "authorization was not completed", http.StatusBadRequest)
			return
		}
		code := r.URL.Query().Get("code")
		state := r.URL.Query().Get("state")
		if code == "" || state == "" {
			http.Error(w, "authorization was not completed", http.StatusBadRequest)
			return
		}
		select {
		case codes <- oauthLoopbackCode{code: code, state: state}:
		default:
		}
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		_, _ = io.WriteString(w, "You can close this window.")
	})
	srv := &http.Server{Handler: mux, ReadHeaderTimeout: 5 * time.Second}
	go func() { _ = srv.Serve(ln) }()
	redirect := "http://" + ln.Addr().String() + "/callback"
	return ln, redirect, codes, nil
}

func (s Session) waitForOAuth(ctx context.Context, client *Client) error {
	deadline := time.Now().Add(s.setupDeadline())
	open := s.openLink
	if open == nil {
		open = openLoginLink
	}
	opener := &loginOpener{
		opened: map[string]bool{},
		open:   open,
	}
	var ln net.Listener
	var redirectURI string
	var codes <-chan oauthLoopbackCode
	defer func() {
		if ln != nil {
			_ = ln.Close()
		}
	}()
	for {
		tree, err := client.Tree(ctx, s.Access)
		if err != nil {
			return err
		}
		var pendingID string
		for _, item := range tree.Integrations {
			if oauthNeedsUser(item.Status) {
				pendingID = item.ID
				break
			}
		}
		if pendingID == "" {
			return nil
		}
		if ln == nil {
			started, uri, ch, startErr := startOAuthLoopback()
			if startErr != nil {
				return startErr
			}
			ln = started
			redirectURI = uri
			codes = ch
		}
		link, err := client.OAuthStart(ctx, s.Access, pendingID, redirectURI)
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
		case cb := <-codes:
			if err := client.OAuthCallback(ctx, s.Access, pendingID, cb.code, cb.state, redirectURI); err != nil {
				return err
			}
		case <-time.After(s.pollEvery()):
		}
	}
}
