package model

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/domain"
)

type fakeModelService struct {
	rows []domain.ModelProvider
	err  error
}

func (f fakeModelService) ListProviders(context.Context) ([]domain.ModelProvider, error) {
	return f.rows, f.err
}

func TestListProvidersUseCase(t *testing.T) {
	rows := []domain.ModelProvider{{ID: "gw-1", Name: "openai-rearch-model", Provider: "openai"}}
	uc := NewListProvidersUseCaseWithService(fakeModelService{rows: rows})
	got, err := uc.Execute(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 || got[0].Name != "openai-rearch-model" {
		t.Fatalf("got %#v", got)
	}

	uc = NewListProvidersUseCaseWithService(fakeModelService{err: errors.New("boom")})
	_, err = uc.Execute(context.Background())
	if err == nil {
		t.Fatal("expected error")
	}
	var modelErr *Error
	if !errors.As(err, &modelErr) || modelErr.Code != ErrorCodeService {
		t.Fatalf("err = %v", err)
	}
}

func TestResolveProvider(t *testing.T) {
	rows := []domain.ModelProvider{
		{ID: "gw-1", Name: "openai-rearch-model", Provider: "openai"},
		{ID: "gw-2", Name: "claude-prod", Provider: "anthropic"},
	}

	got, err := ResolveProvider(rows, "openai-rearch-model")
	if err != nil || got.ID != "gw-1" {
		t.Fatalf("by name: %#v %v", got, err)
	}
	got, err = ResolveProvider(rows, "GW-2")
	if err != nil || got.Name != "claude-prod" {
		t.Fatalf("by id: %#v %v", got, err)
	}

	_, err = ResolveProvider(rows, "missing")
	if err == nil || !strings.Contains(err.Error(), "openai-rearch-model") || !strings.Contains(err.Error(), "claude-prod") {
		t.Fatalf("missing error = %v", err)
	}

	_, err = ResolveProvider(rows, "  ")
	if err == nil || !errors.Is(err, ErrProviderRequired) && !strings.Contains(err.Error(), "required") {
		t.Fatalf("empty error = %v", err)
	}

	_, err = ResolveProvider(nil, "x")
	if err == nil || !strings.Contains(err.Error(), "no Model Proxy providers") {
		t.Fatalf("empty list error = %v", err)
	}
}
