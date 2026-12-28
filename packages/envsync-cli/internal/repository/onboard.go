package repository

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"

	"resty.dev/v3"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/config"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/repository/responses"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/telemetry"
)

type OnboardRepository interface {
	CreateSession(ctx context.Context, email, deviceLabel string) (responses.CreateOnboardSessionResponse, error)
	PollSession(ctx context.Context, sessionID, pollSecret string) (responses.PollOnboardSessionResponse, int, error)
	MarkCliReady(ctx context.Context, sessionID, pollSecret string) error
}

type onboardRepo struct {
	httpClient *resty.Client
}

func NewOnboardRepository() OnboardRepository {
	return NewOnboardRepositoryWithBaseURL(config.New().BackendURL)
}

func NewOnboardRepositoryWithBaseURL(baseURL string) OnboardRepository {
	return &onboardRepo{
		// Plain client: poll_secret is the Authorization value. The shared
		// CLI session transport would overwrite it with a DPoP access token.
		httpClient: resty.New().
			SetLoggerWarnLevel(false).
			SetBaseURL(baseURL).
			SetHeader("Content-Type", "application/json").
			SetTransport(telemetry.NewInstrumentedTransport(http.DefaultTransport)),
	}
}

func (s *onboardRepo) CreateSession(ctx context.Context, email, deviceLabel string) (responses.CreateOnboardSessionResponse, error) {
	body := map[string]string{"client": "cli"}
	if email != "" {
		body["email"] = email
	}
	if deviceLabel != "" {
		body["device_label"] = deviceLabel
	}

	var result responses.CreateOnboardSessionResponse
	res, err := s.httpClient.R().
		SetContext(ctx).
		SetBody(body).
		Post("/api/onboard/sessions")
	if err != nil {
		return responses.CreateOnboardSessionResponse{}, fmt.Errorf("failed to create onboard session: %w", err)
	}
	raw := res.Bytes()
	if res.StatusCode() != http.StatusCreated {
		var apiErr struct {
			Error string `json:"error"`
			Code  string `json:"code"`
		}
		_ = json.Unmarshal(raw, &apiErr)
		if apiErr.Code != "" || apiErr.Error != "" {
			return responses.CreateOnboardSessionResponse{}, &APIStatusError{Status: res.StatusCode(), Code: apiErr.Code, Message: apiErr.Error}
		}
		return responses.CreateOnboardSessionResponse{}, fmt.Errorf("failed to create onboard session: status %d", res.StatusCode())
	}
	if err := json.Unmarshal(raw, &result); err != nil {
		return responses.CreateOnboardSessionResponse{}, fmt.Errorf("failed to parse onboard session: %w", err)
	}
	return result, nil
}

func (s *onboardRepo) PollSession(ctx context.Context, sessionID, pollSecret string) (responses.PollOnboardSessionResponse, int, error) {
	var result responses.PollOnboardSessionResponse
	res, err := s.httpClient.R().
		SetContext(ctx).
		SetHeader("Authorization", "Bearer "+pollSecret).
		SetHeader("X-EnvSync-Onboard-Poll", pollSecret).
		Get("/api/onboard/sessions/" + url.PathEscape(sessionID))
	if err != nil {
		return responses.PollOnboardSessionResponse{}, 0, fmt.Errorf("failed to poll onboard session: %w", err)
	}
	if err := json.Unmarshal(res.Bytes(), &result); err != nil {
		return responses.PollOnboardSessionResponse{}, res.StatusCode(), fmt.Errorf("failed to parse onboard poll: %w", err)
	}
	return result, res.StatusCode(), nil
}

func (s *onboardRepo) MarkCliReady(ctx context.Context, sessionID, pollSecret string) error {
	res, err := s.httpClient.R().
		SetContext(ctx).
		SetHeader("Authorization", "Bearer "+pollSecret).
		SetHeader("X-EnvSync-Onboard-Poll", pollSecret).
		Post("/api/onboard/sessions/" + url.PathEscape(sessionID) + "/cli-ready")
	if err != nil {
		return fmt.Errorf("failed to mark CLI ready: %w", err)
	}
	if res.StatusCode() >= 300 {
		return fmt.Errorf("failed to mark CLI ready: status %d", res.StatusCode())
	}
	return nil
}

type APIStatusError struct {
	Status  int
	Code    string
	Message string
}

func (e *APIStatusError) Error() string {
	if e.Message != "" {
		return e.Message
	}
	return e.Code
}
