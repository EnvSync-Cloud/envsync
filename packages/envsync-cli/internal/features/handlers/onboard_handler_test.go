package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"net/url"
	"strings"
	"testing"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/usecases/onboard"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/presentation/formatters"
)

func requireMCPOrigin(t *testing.T, rawURL string) {
	t.Helper()
	parsed, err := url.Parse(rawURL)
	if err != nil {
		t.Fatalf("mcp url %q: %v", rawURL, err)
	}
	if parsed.Scheme != "https" || parsed.Host != "mcp.envsync.cloud" || (parsed.Path != "" && parsed.Path != "/") {
		t.Fatalf("mcp url = %q", rawURL)
	}
}

func mcpURLFromJSON(t *testing.T, raw string) string {
	t.Helper()
	var payload struct {
		MCP *struct {
			URL string `json:"url"`
		} `json:"mcp"`
	}
	if err := json.Unmarshal([]byte(raw), &payload); err != nil {
		t.Fatalf("json: %v out=%s", err, raw)
	}
	if payload.MCP == nil {
		t.Fatalf("missing mcp: %s", raw)
	}
	return payload.MCP.URL
}

func outputHasMCPOrigin(out string) bool {
	for _, line := range strings.Split(out, "\n") {
		parsed, err := url.Parse(strings.TrimSpace(line))
		if err != nil {
			continue
		}
		if parsed.Scheme == "https" && parsed.Host == "mcp.envsync.cloud" && (parsed.Path == "" || parsed.Path == "/") {
			return true
		}
	}
	return false
}

var onboardSpec = flagSpec{
	bools: []string{"json", "no-browser", "no-wait", "force"},
	strs:  []string{"email"},
	durs:  []string{"timeout"},
}

type fakeOnboard struct {
	execute  func(context.Context, onboard.Options) (*onboard.Response, error)
	complete func(context.Context, onboard.CompleteOptions) (*onboard.Response, error)
}

func (f *fakeOnboard) Execute(ctx context.Context, opts onboard.Options) (*onboard.Response, error) {
	if f.execute != nil {
		return f.execute(ctx, opts)
	}
	return &onboard.Response{Success: true, Message: "ok", SessionID: "ob_1", UserCode: "WDJB-MJHT"}, nil
}

func (f *fakeOnboard) Complete(ctx context.Context, opts onboard.CompleteOptions) (*onboard.Response, error) {
	if f.complete != nil {
		return f.complete(ctx, opts)
	}
	return &onboard.Response{Success: true, Message: "done"}, nil
}

func TestOnboardNoWaitJSON(t *testing.T) {
	handler := NewOnboardHandler(&fakeOnboard{
		execute: func(_ context.Context, opts onboard.Options) (*onboard.Response, error) {
			if opts.Email != "ada@example.com" || !opts.NoWait || !opts.JSON {
				t.Fatalf("opts = %+v", opts)
			}
			return &onboard.Response{
				Success:    true,
				SessionID:  "ob_1",
				PollSecret: "secret",
				BrowserURL: "http://localhost:8002/onboard?sid=ob_1",
				UserCode:   "WDJB-MJHT",
			}, nil
		},
	}, formatters.NewOnboardFormatter())

	out, _, err := runCLI(t, onboardSpec, handler.Onboard, "--json", "--no-wait", "--email", "ada@example.com")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(out, `"session_id": "ob_1"`) {
		t.Fatalf("output = %s", out)
	}
	if !strings.Contains(out, `"poll_secret": "secret"`) {
		t.Fatalf("missing poll secret: %s", out)
	}
}

func TestOnboardSignupDisabledExit(t *testing.T) {
	handler := NewOnboardHandler(&fakeOnboard{
		execute: func(context.Context, onboard.Options) (*onboard.Response, error) {
			return nil, onboard.SignupDisabled("public signup is disabled on this deployment", nil)
		},
	}, formatters.NewOnboardFormatter())

	_, _, err := runCLI(t, onboardSpec, handler.Onboard)
	var rendered formatters.RenderedError
	if !errors.As(err, &rendered) {
		t.Fatalf("err = %v", err)
	}
	if rendered.ProcessExit() != onboard.ExitSignupDisabled {
		t.Fatalf("exit = %d", rendered.ProcessExit())
	}
}

func TestOnboardCompleteJSON(t *testing.T) {
	completeSpec := flagSpec{
		bools: []string{"json"},
		strs:  []string{"session-id", "poll-secret", "device-code", "client-id", "token-url", "user-code"},
		durs:  []string{"timeout"},
	}
	handler := NewOnboardHandler(&fakeOnboard{
		complete: func(_ context.Context, opts onboard.CompleteOptions) (*onboard.Response, error) {
			if opts.SessionID != "ob_1" || opts.PollSecret != "secret" || opts.DeviceCode != "device" {
				t.Fatalf("opts = %+v", opts)
			}
			return &onboard.Response{Success: true, Status: "completed", Message: "Onboarding complete"}, nil
		},
	}, formatters.NewOnboardFormatter())

	out, _, err := runCLI(t, completeSpec, handler.Complete,
		"--json",
		"--session-id", "ob_1",
		"--poll-secret", "secret",
		"--device-code", "device",
		"--client-id", "envsync-cli",
		"--token-url", "http://localhost:8080/oauth/token",
	)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(out, `"status": "completed"`) {
		t.Fatalf("output = %s", out)
	}
}

func TestOnboardAlreadyLoggedIn(t *testing.T) {
	handler := NewOnboardHandler(&fakeOnboard{
		execute: func(context.Context, onboard.Options) (*onboard.Response, error) {
			return &onboard.Response{Success: true, Message: "Already logged in", MCP: onboard.DefaultMCP()}, nil
		},
	}, formatters.NewOnboardFormatter())
	out, _, err := runCLI(t, onboardSpec, handler.Onboard)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(out, "Already logged in") {
		t.Fatalf("output = %s", out)
	}
	if !outputHasMCPOrigin(out) || !strings.Contains(out, "URL only") {
		t.Fatalf("missing MCP next step: %s", out)
	}
	if strings.Contains(out, "access_token") || strings.Contains(out, "poll_secret") {
		t.Fatalf("human output crossed token planes: %s", out)
	}
}

func TestOnboardJSONIncludesMCPURLOnly(t *testing.T) {
	handler := NewOnboardHandler(&fakeOnboard{
		execute: func(context.Context, onboard.Options) (*onboard.Response, error) {
			return &onboard.Response{
				Success: true,
				Message: "Onboarding complete",
				MCP:     onboard.DefaultMCP(),
			}, nil
		},
	}, formatters.NewOnboardFormatter())
	out, _, err := runCLI(t, onboardSpec, handler.Onboard, "--json")
	if err != nil {
		t.Fatal(err)
	}
	requireMCPOrigin(t, mcpURLFromJSON(t, out))
	if !strings.Contains(out, `"auth": "oauth_browser"`) {
		t.Fatalf("json = %s", out)
	}
	if strings.Contains(out, "access_token") {
		t.Fatalf("json included an access token: %s", out)
	}
}
