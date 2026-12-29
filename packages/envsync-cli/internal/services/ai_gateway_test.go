package services

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"testing"

	sdk "github.com/EnvSync-Cloud/envsync/sdks/envsync-go-sdk/sdk"
	core "github.com/EnvSync-Cloud/envsync/sdks/envsync-go-sdk/sdk/core"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/repository/responses"
)

type fakeAIGatewayRepo struct {
	rows []responses.AIGateway
	err  error
}

func (f fakeAIGatewayRepo) List(context.Context) ([]responses.AIGateway, error) {
	return f.rows, f.err
}

func TestListProvidersStripsSDKErrorBody(t *testing.T) {
	const secret = "sk-live-provider-key"
	body := `{"error":"denied ` + secret + `","code":"ai_gateway_forbidden"}`
	apiErr := core.NewAPIError(http.StatusForbidden, errors.New(body))
	forbidden := &sdk.ForbiddenError{APIError: apiErr}
	if err := json.Unmarshal([]byte(body), forbidden); err != nil {
		t.Fatal(err)
	}

	svc := NewModelServiceWithRepo(fakeAIGatewayRepo{err: forbidden})
	_, err := svc.ListProviders(context.Background())
	if err == nil {
		t.Fatal("expected error")
	}
	if strings.Contains(err.Error(), secret) || strings.Contains(err.Error(), "denied") {
		t.Fatalf("response body leaked: %v", err)
	}
	if !strings.Contains(err.Error(), "403") || !strings.Contains(err.Error(), "ai_gateway_forbidden") {
		t.Fatalf("metadata missing: %v", err)
	}

	plain := scrubSDKError(core.NewAPIError(http.StatusForbidden, errors.New("provider key "+secret)))
	if strings.Contains(plain.Error(), secret) || !strings.Contains(plain.Error(), "403") {
		t.Fatalf("plain body leaked: %v", plain)
	}

	other := errors.New("dial tcp: connection refused")
	if scrubSDKError(other) != other {
		t.Fatal("non-API error was replaced")
	}
}
