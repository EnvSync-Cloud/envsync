package onboard

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/domain"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/repository"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/repository/responses"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/services"
)

type capturedStderr struct {
	mu     sync.Mutex
	buf    strings.Builder
	old    *os.File
	slot   **os.File
	r      *os.File
	w      *os.File
	done   chan struct{}
	closed bool
}

func (c *capturedStderr) snapshot() string {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.buf.String()
}

func (c *capturedStderr) finalize() string {
	c.mu.Lock()
	if c.closed {
		c.mu.Unlock()
		return c.buf.String()
	}
	c.closed = true
	c.mu.Unlock()
	if c.slot != nil {
		*c.slot = c.old
	} else {
		os.Stderr = c.old
	}
	_ = c.w.Close()
	<-c.done
	_ = c.r.Close()
	return c.snapshot()
}

func captureStderr(t *testing.T) *capturedStderr {
	t.Helper()
	return captureFile(t, &os.Stderr)
}

func captureStdout(t *testing.T) *capturedStderr {
	t.Helper()
	return captureFile(t, &os.Stdout)
}

func captureFile(t *testing.T, slot **os.File) *capturedStderr {
	t.Helper()
	r, w, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	captured := &capturedStderr{
		old:  *slot,
		slot: slot,
		r:    r,
		w:    w,
		done: make(chan struct{}),
	}
	*slot = w
	go func() {
		defer close(captured.done)
		buf := make([]byte, 1024)
		for {
			n, readErr := r.Read(buf)
			if n > 0 {
				captured.mu.Lock()
				captured.buf.Write(buf[:n])
				captured.mu.Unlock()
			}
			if readErr != nil {
				return
			}
		}
	}()
	t.Cleanup(func() {
		_ = captured.finalize()
	})
	return captured
}

type fakeOnboardService struct {
	create func(context.Context, string) (responses.CreateOnboardSessionResponse, error)
	poll   func(context.Context, string, string) (responses.PollOnboardSessionResponse, int, error)
	ready  func(context.Context, string, string) error
}

func (f *fakeOnboardService) CreateSession(ctx context.Context, email string) (responses.CreateOnboardSessionResponse, error) {
	if f.create != nil {
		return f.create(ctx, email)
	}
	return responses.CreateOnboardSessionResponse{
		SessionID:  "ob_1",
		PollSecret: "poll",
		UserCode:   "WDJB-MJHT",
		BrowserURL: "http://localhost:8002/onboard?sid=ob_1",
		PollURL:    "http://localhost:4000/api/onboard/sessions/ob_1",
		StatusURL:  "http://localhost:4000/api/onboard/sessions/ob_1/status",
		ExpiresIn:  900,
		Interval:   1,
		CliLogin: responses.OnboardCliLogin{
			DeviceCode: "device",
			ClientId:   "envsync-cli",
			TokenUrl:   "http://localhost:8080/oauth/token",
			UserCode:   "WDJB-MJHT",
			ExpiresIn:  900,
			Interval:   1,
		},
	}, nil
}

func (f *fakeOnboardService) PollSession(ctx context.Context, sessionID, pollSecret string) (responses.PollOnboardSessionResponse, int, error) {
	if f.poll != nil {
		return f.poll(ctx, sessionID, pollSecret)
	}
	org := "Acme"
	return responses.PollOnboardSessionResponse{
		Status:   "pending_cli",
		UserCode: "WDJB-MJHT",
		OrgName:  &org,
		MCP:      responses.OnboardMcp{URL: "https://mcp.envsync.cloud", Transport: "streamable-http", Auth: "pending_oauth"},
	}, 200, nil
}

func (f *fakeOnboardService) MarkCliReady(ctx context.Context, sessionID, pollSecret string) error {
	if f.ready != nil {
		return f.ready(ctx, sessionID, pollSecret)
	}
	return nil
}

type fakeAuthService struct {
	whoami   func(context.Context) (*domain.UserInfo, error)
	complete func(context.Context, *domain.LoginCredentials) (*domain.AccessToken, error)
	save     func(*domain.AccessToken, *domain.LoginCredentials) error
}

func (f *fakeAuthService) InitiateLogin(context.Context) (*domain.LoginCredentials, error) {
	return nil, errors.New("unused")
}
func (f *fakeAuthService) PollForToken(context.Context, *domain.LoginCredentials) (*domain.AccessToken, error) {
	return nil, errors.New("unused")
}
func (f *fakeAuthService) Whoami(ctx context.Context) (*domain.UserInfo, error) {
	if f.whoami != nil {
		return f.whoami(ctx)
	}
	return nil, errors.New("not logged in")
}
func (f *fakeAuthService) CompleteLogin(ctx context.Context, credentials *domain.LoginCredentials) (*domain.AccessToken, error) {
	if f.complete != nil {
		return f.complete(ctx, credentials)
	}
	return &domain.AccessToken{Token: "cli-token", TokenType: "DPoP", ExpiresAt: time.Now().Add(time.Hour)}, nil
}
func (f *fakeAuthService) SaveToken(token *domain.AccessToken, credentials *domain.LoginCredentials) error {
	if f.save != nil {
		return f.save(token, credentials)
	}
	return nil
}
func (f *fakeAuthService) SwitchOrg(string) error       { return nil }
func (f *fakeAuthService) Logout(context.Context) error { return nil }

var _ services.OnboardService = (*fakeOnboardService)(nil)
var _ services.AuthService = (*fakeAuthService)(nil)

func TestExecuteAlreadyLoggedIn(t *testing.T) {
	uc := NewUseCaseWith(&fakeOnboardService{}, &fakeAuthService{
		whoami: func(context.Context) (*domain.UserInfo, error) {
			return &domain.UserInfo{Email: "ada@example.com"}, nil
		},
	})
	res, err := uc.Execute(context.Background(), Options{})
	if err != nil {
		t.Fatal(err)
	}
	if res.Message != "Already logged in" {
		t.Fatalf("message = %s", res.Message)
	}
	if res.MCP == nil || res.MCP.URL != DefaultMCPURL || res.MCP.Auth != "oauth_browser" {
		t.Fatalf("mcp = %+v", res.MCP)
	}
}

func TestExecuteSignupDisabled(t *testing.T) {
	uc := NewUseCaseWith(&fakeOnboardService{
		create: func(context.Context, string) (responses.CreateOnboardSessionResponse, error) {
			return responses.CreateOnboardSessionResponse{}, &repository.APIStatusError{Status: 403, Code: "PUBLIC_ORG_SIGNUP_DISABLED", Message: "disabled"}
		},
	}, &fakeAuthService{})
	_, err := uc.Execute(context.Background(), Options{Force: true})
	var onboardErr *Error
	if !errors.As(err, &onboardErr) || onboardErr.ExitCode != ExitSignupDisabled {
		t.Fatalf("err = %v", err)
	}
}

func TestExecuteNoWaitIncludesCliLogin(t *testing.T) {
	stderr := captureStderr(t)
	uc := NewUseCaseWith(&fakeOnboardService{}, &fakeAuthService{})
	res, err := uc.Execute(context.Background(), Options{NoWait: true, JSON: true, Email: "ada@example.com", Force: true})
	if err != nil {
		t.Fatal(err)
	}
	if res.SessionID != "ob_1" || res.PollSecret != "poll" || res.CliLogin == nil || res.CliLogin.DeviceCode != "device" {
		t.Fatalf("response = %+v", res)
	}
	if res.MCP == nil || res.MCP.URL != DefaultMCPURL || res.MCP.Auth != "oauth_browser" {
		t.Fatalf("mcp = %+v", res.MCP)
	}
	if got := stderr.finalize(); strings.Contains(got, "Open this URL") {
		t.Fatalf("--no-wait --json must not print wait instructions: %q", got)
	}
}

func TestJSONWaitPrintsSessionStartedNDJSONOnStderrBeforePoll(t *testing.T) {
	inPoll := make(chan struct{})
	release := make(chan struct{})
	uc := NewUseCaseWith(&fakeOnboardService{
		poll: func(ctx context.Context, _, _ string) (responses.PollOnboardSessionResponse, int, error) {
			select {
			case <-inPoll:
			default:
				close(inPoll)
			}
			select {
			case <-release:
			case <-ctx.Done():
				return responses.PollOnboardSessionResponse{}, 0, ctx.Err()
			}
			org := "Acme"
			return responses.PollOnboardSessionResponse{
				Status:   "pending_cli",
				UserCode: "WDJB-MJHT",
				OrgName:  &org,
				MCP:      responses.OnboardMcp{URL: "https://mcp.envsync.cloud", Transport: "streamable-http", Auth: "pending_oauth"},
			}, 200, nil
		},
	}, &fakeAuthService{})

	stdout := captureStdout(t)
	stderr := captureStderr(t)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	errCh := make(chan error, 1)
	go func() {
		_, err := uc.Execute(ctx, Options{JSON: true, NoBrowser: true, Force: true, Timeout: 5})
		errCh <- err
	}()

	select {
	case <-inPoll:
	case <-time.After(3 * time.Second):
		t.Fatal("poll did not start")
	}
	deadline := time.Now().Add(time.Second)
	var event map[string]string
	for {
		got := stderr.snapshot()
		line := strings.TrimSpace(got)
		if line != "" {
			if err := json.Unmarshal([]byte(line), &event); err == nil && event["event"] == "session_started" {
				break
			}
		}
		if time.Now().After(deadline) {
			t.Fatalf("stderr before poll completed = %q", got)
		}
		time.Sleep(10 * time.Millisecond)
	}
	if event["session_id"] != "ob_1" {
		t.Fatalf("session_id = %q", event["session_id"])
	}
	if event["browser_url"] != "http://localhost:8002/onboard?sid=ob_1" {
		t.Fatalf("browser_url = %q", event["browser_url"])
	}
	if event["user_code"] != "WDJB-MJHT" {
		t.Fatalf("user_code = %q", event["user_code"])
	}
	if event["status_url"] != "http://localhost:4000/api/onboard/sessions/ob_1/status" {
		t.Fatalf("status_url = %q", event["status_url"])
	}
	if out := stdout.snapshot(); strings.TrimSpace(out) != "" {
		t.Fatalf("stdout must stay empty until completion JSON: %q", out)
	}
	close(release)
	if err := <-errCh; err != nil {
		t.Fatal(err)
	}
}

func TestHumanWaitPrintsBrowserURLAndPairingCode(t *testing.T) {
	stderr := captureStderr(t)
	uc := NewUseCaseWith(&fakeOnboardService{}, &fakeAuthService{})
	if _, err := uc.Execute(context.Background(), Options{NoBrowser: true, Force: true, Timeout: 5}); err != nil {
		t.Fatal(err)
	}
	got := stderr.finalize()
	if !strings.Contains(got, "Open this URL to continue:") || !strings.Contains(got, "Pairing code: WDJB-MJHT") {
		t.Fatalf("human stderr = %q", got)
	}
	if strings.Contains(got, `"event":"session_started"`) {
		t.Fatalf("human mode emitted JSON: %q", got)
	}
}

func TestWaitCompletesCLILogin(t *testing.T) {
	ready := false
	uc := NewUseCaseWith(&fakeOnboardService{
		ready: func(context.Context, string, string) error {
			ready = true
			return nil
		},
	}, &fakeAuthService{})
	res, err := uc.Execute(context.Background(), Options{NoBrowser: true, Force: true, Timeout: 5})
	if err != nil {
		t.Fatal(err)
	}
	if !res.Success || res.Status != "completed" || !ready {
		t.Fatalf("response = %+v ready=%v", res, ready)
	}
	if res.MCP == nil || res.MCP.URL != DefaultMCPURL || res.MCP.Auth != "oauth_browser" {
		t.Fatalf("mcp = %+v", res.MCP)
	}
}

func TestWaitDenied(t *testing.T) {
	uc := NewUseCaseWith(&fakeOnboardService{
		poll: func(context.Context, string, string) (responses.PollOnboardSessionResponse, int, error) {
			return responses.PollOnboardSessionResponse{Code: "ONBOARD_DENIED", Error: "cancelled"}, 409, nil
		},
	}, &fakeAuthService{})
	_, err := uc.Execute(context.Background(), Options{NoBrowser: true, Force: true, Timeout: 5})
	var onboardErr *Error
	if !errors.As(err, &onboardErr) || onboardErr.ExitCode != ExitDenied {
		t.Fatalf("err = %v", err)
	}
}

func TestCompleteRequiresDeviceCode(t *testing.T) {
	uc := NewUseCaseWith(&fakeOnboardService{}, &fakeAuthService{})
	_, err := uc.Complete(context.Background(), CompleteOptions{SessionID: "ob_1", PollSecret: "poll"})
	if err == nil {
		t.Fatal("expected error")
	}
}

func TestWaitRetriesPollError(t *testing.T) {
	calls := 0
	uc := NewUseCaseWith(&fakeOnboardService{
		poll: func(context.Context, string, string) (responses.PollOnboardSessionResponse, int, error) {
			calls++
			if calls == 1 {
				return responses.PollOnboardSessionResponse{}, 0, errors.New("temporary")
			}
			org := "Acme"
			return responses.PollOnboardSessionResponse{
				Status:   "pending_cli",
				UserCode: "WDJB-MJHT",
				OrgName:  &org,
				MCP:      responses.OnboardMcp{URL: "https://mcp.envsync.cloud", Transport: "streamable-http", Auth: "pending_oauth"},
			}, 200, nil
		},
	}, &fakeAuthService{})
	res, err := uc.Execute(context.Background(), Options{NoBrowser: true, Force: true, Timeout: 5})
	if err != nil {
		t.Fatal(err)
	}
	if calls < 2 || !res.Success || res.Status != "completed" {
		t.Fatalf("calls=%d response=%+v", calls, res)
	}
}
