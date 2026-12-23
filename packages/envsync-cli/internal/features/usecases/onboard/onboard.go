package onboard

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"
	"time"

	"github.com/pkg/browser"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/domain"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/presentation/spinner"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/repository"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/repository/responses"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/services"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/telemetry"
)

type useCase struct {
	onboard services.OnboardService
	auth    services.AuthService
}

func NewUseCase() UseCase {
	return &useCase{
		onboard: services.NewOnboardService(),
		auth:    services.NewAuthService(),
	}
}

func NewUseCaseWith(onboard services.OnboardService, auth services.AuthService) UseCase {
	return &useCase{onboard: onboard, auth: auth}
}

func (uc *useCase) Execute(ctx context.Context, opts Options) (response *Response, err error) {
	ctx, end := telemetry.StartSpan(ctx, "onboard.start")
	defer end(&err)

	if !opts.Force {
		if info, whoErr := uc.auth.Whoami(ctx); whoErr == nil && info != nil {
			return &Response{Success: true, Message: "Already logged in", MCP: DefaultMCP()}, nil
		}
	}

	session, err := uc.onboard.CreateSession(ctx, opts.Email)
	if err != nil {
		return nil, mapCreateError(err)
	}

	if opts.NoWait {
		return sessionResponse(session, "Open the browser URL, then run envsync onboard complete"), nil
	}

	// Stderr is flushed immediately so --json wait mode is not a silent hang
	// for agents that only watch logs until stdout JSON arrives.
	printSessionStarted(session, opts.JSON)
	if !opts.NoBrowser {
		_ = browser.OpenURL(session.BrowserURL)
	}

	return uc.wait(ctx, session, opts.JSON, opts.Timeout)
}

func statusURL(session responses.CreateOnboardSessionResponse) string {
	if session.StatusURL != "" {
		return session.StatusURL
	}
	if session.PollURL != "" {
		return strings.TrimRight(session.PollURL, "/") + "/status"
	}
	return ""
}

func printSessionStarted(session responses.CreateOnboardSessionResponse, jsonOut bool) {
	if jsonOut {
		_ = json.NewEncoder(os.Stderr).Encode(map[string]string{
			"event":       "session_started",
			"session_id":  session.SessionID,
			"browser_url": session.BrowserURL,
			"user_code":   session.UserCode,
			"status_url":  statusURL(session),
		})
		_ = os.Stderr.Sync()
		return
	}
	_, _ = fmt.Fprintf(os.Stderr, "Open this URL to continue:\n%s\n\nPairing code: %s\n", session.BrowserURL, session.UserCode)
	_ = os.Stderr.Sync()
}

func (uc *useCase) Complete(ctx context.Context, opts CompleteOptions) (response *Response, err error) {
	ctx, end := telemetry.StartSpan(ctx, "onboard.complete")
	defer end(&err)
	if opts.SessionID == "" || opts.PollSecret == "" {
		return nil, Failed("session-id and poll-secret are required", nil)
	}
	if opts.DeviceCode == "" || opts.ClientID == "" || opts.TokenURL == "" {
		return nil, Failed("device-code, client-id, and token-url are required to finish CLI login", nil)
	}
	session := responses.CreateOnboardSessionResponse{
		SessionID:  opts.SessionID,
		PollSecret: opts.PollSecret,
		UserCode:   opts.UserCode,
		ExpiresIn:  900,
		Interval:   2,
		CliLogin: responses.OnboardCliLogin{
			DeviceCode: opts.DeviceCode,
			ClientId:   opts.ClientID,
			TokenUrl:   opts.TokenURL,
			UserCode:   opts.UserCode,
			ExpiresIn:  900,
			Interval:   5,
		},
	}
	return uc.wait(ctx, session, opts.JSON, opts.Timeout)
}

func (uc *useCase) wait(ctx context.Context, session responses.CreateOnboardSessionResponse, jsonOut bool, timeoutSec int) (*Response, error) {
	expires := session.ExpiresIn
	if timeoutSec > 0 && (expires == 0 || timeoutSec < expires) {
		expires = timeoutSec
	}
	if expires <= 0 {
		expires = 900
	}
	deadline := time.Now().Add(time.Duration(expires) * time.Second)
	interval := time.Duration(session.Interval) * time.Second
	if interval <= 0 {
		interval = 2 * time.Second
	}

	sp := spinner.New(
		fmt.Sprintf("Waiting for you to finish in the browser… (code: %s)", session.UserCode),
		!jsonOut && spinner.IsTerminal(os.Stderr),
		os.Stderr,
	)
	sp.Start()
	defer sp.Stop()

	var credentials *domain.LoginCredentials
	if session.CliLogin.DeviceCode != "" {
		credentials = &domain.LoginCredentials{
			DeviceCode:      session.CliLogin.DeviceCode,
			UserCode:        session.CliLogin.UserCode,
			VerificationUri: session.CliLogin.VerificationUriComplete,
			ExpiresIn:       session.CliLogin.ExpiresIn,
			Interval:        session.CliLogin.Interval,
			ClientId:        session.CliLogin.ClientId,
			TokenUrl:        session.CliLogin.TokenUrl,
		}
	}

	for time.Now().Before(deadline) {
		select {
		case <-ctx.Done():
			return nil, Failed("onboarding cancelled", ctx.Err())
		default:
		}

		poll, status, err := uc.onboard.PollSession(ctx, session.SessionID, session.PollSecret)
		if err != nil {
			time.Sleep(interval)
			continue
		}
		switch status {
		case 410:
			return nil, Timeout("onboarding timed out", nil)
		case 409:
			if poll.Code == "ONBOARD_DENIED" {
				return nil, Denied("onboarding was cancelled", nil)
			}
			message := poll.Error
			if message == "" {
				message = "onboarding failed"
			}
			return nil, Failed(message, nil)
		case 403:
			return nil, SignupDisabled("public signup is disabled on this deployment", nil)
		case 401, 404:
			message := poll.Error
			if message == "" {
				message = "onboarding session is not available"
			}
			return nil, Failed(message, nil)
		}

		if credentials != nil && (poll.Status == "pending_cli" || poll.Status == "completed") {
			token, tokenErr := uc.auth.CompleteLogin(ctx, credentials)
			if tokenErr == nil {
				if saveErr := uc.auth.SaveToken(token, credentials); saveErr != nil {
					return nil, Failed("could not save CLI credentials", saveErr)
				}
				_ = uc.onboard.MarkCliReady(ctx, session.SessionID, session.PollSecret)
				orgName := ""
				if poll.OrgName != nil {
					orgName = *poll.OrgName
				}
				return &Response{
					Success:   true,
					Message:   "Onboarding complete",
					SessionID: session.SessionID,
					Status:    "completed",
					OrgName:   orgName,
					MCP:       MCPFromPoll(poll.MCP.URL, poll.MCP.Transport),
				}, nil
			}
			if errors.Is(tokenErr, repository.ErrSlowDown) {
				interval *= 2
			} else if errors.Is(tokenErr, repository.ErrDeviceCodeExpired) {
				return nil, Timeout("CLI login expired", tokenErr)
			} else if errors.Is(tokenErr, repository.ErrDeviceAccessDenied) {
				return nil, Denied("CLI login was denied", tokenErr)
			}
		}

		if poll.Interval > 0 {
			pollInterval := time.Duration(poll.Interval) * time.Second
			if pollInterval > interval {
				interval = pollInterval
			}
		}
		time.Sleep(interval)
	}
	return nil, Timeout("onboarding timed out", nil)
}

func sessionResponse(session responses.CreateOnboardSessionResponse, message string) *Response {
	return &Response{
		Success:    true,
		Message:    message,
		SessionID:  session.SessionID,
		PollSecret: session.PollSecret,
		UserCode:   session.UserCode,
		BrowserURL: session.BrowserURL,
		ExpiresIn:  session.ExpiresIn,
		CliLogin: &CliLoginInfo{
			DeviceCode:              session.CliLogin.DeviceCode,
			UserCode:                session.CliLogin.UserCode,
			VerificationURIComplete: session.CliLogin.VerificationUriComplete,
			ExpiresIn:               session.CliLogin.ExpiresIn,
			Interval:                session.CliLogin.Interval,
			ClientID:                session.CliLogin.ClientId,
			TokenURL:                session.CliLogin.TokenUrl,
		},
		MCP: DefaultMCP(),
	}
}

func mapCreateError(err error) error {
	var apiErr *repository.APIStatusError
	if errors.As(err, &apiErr) {
		if apiErr.Code == "PUBLIC_ORG_SIGNUP_DISABLED" || apiErr.Status == 403 {
			return SignupDisabled("public signup is disabled on this deployment", err)
		}
		return Failed(apiErr.Error(), err)
	}
	return Network("could not reach EnvSync", err)
}
