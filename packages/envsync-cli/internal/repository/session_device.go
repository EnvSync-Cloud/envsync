package repository

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/telemetry"
)

// ErrDeviceApprovalPending means the device row was stored and is waiting.
// It is not a transport failure and must not be retried as one.
var ErrDeviceApprovalPending = errors.New("device is waiting for approval")

// RegisterDeviceSession records the CLI device for an access token before later API calls use it.
func RegisterDeviceSession(ctx context.Context, backendURL, accessToken string) error {
	if strings.TrimSpace(accessToken) == "" {
		return errors.New("device session requires an access token")
	}
	if strings.TrimSpace(backendURL) == "" {
		return errors.New("device session requires the API URL")
	}

	endpoint, err := url.JoinPath(strings.TrimRight(backendURL, "/"), "api/access/cli/session")
	if err != nil {
		return fmt.Errorf("failed to build device session URL: %w", err)
	}

	proof, err := sessionProof("POST", endpoint, accessToken)
	if err != nil {
		return fmt.Errorf("failed to sign device session: %w", err)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, nil)
	if err != nil {
		return fmt.Errorf("failed to build device session request: %w", err)
	}
	req.Header.Set("Authorization", "DPoP "+accessToken)
	req.Header.Set("DPoP", proof)

	client := &http.Client{
		Timeout:   10 * time.Second,
		Transport: telemetry.NewInstrumentedTransport(http.DefaultTransport),
	}
	res, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("failed to register device session: %w", err)
	}
	defer res.Body.Close()
	body, err := io.ReadAll(io.LimitReader(res.Body, 1<<16))
	if err != nil {
		return fmt.Errorf("failed to read device session response: %w", err)
	}

	if res.StatusCode != http.StatusOK && res.StatusCode != http.StatusNoContent {
		return &registrationStatusError{status: res.StatusCode}
	}
	if approvalPendingBody(body) {
		return ErrDeviceApprovalPending
	}
	return nil
}

func approvalPendingBody(body []byte) bool {
	if len(strings.TrimSpace(string(body))) == 0 {
		return false
	}
	var payload struct {
		Pending        bool   `json:"pending"`
		ApprovalStatus string `json:"approval_status"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return false
	}
	return payload.Pending || payload.ApprovalStatus == "pending"
}

type registrationStatusError struct {
	status int
}

func (e *registrationStatusError) Error() string {
	return fmt.Sprintf("device session registration failed: %d", e.status)
}

// registrationRetryable reports whether a later command should try the registration again.
// A rejected registration, including a revoked device, is not retried.
func registrationRetryable(err error) bool {
	if errors.Is(err, ErrDeviceApprovalPending) {
		return false
	}
	var statusErr *registrationStatusError
	if errors.As(err, &statusErr) {
		return statusErr.status == http.StatusRequestTimeout || statusErr.status == http.StatusTooManyRequests || statusErr.status >= 500
	}
	return true
}
