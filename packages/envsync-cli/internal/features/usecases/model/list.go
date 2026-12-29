package model

import (
	"context"
	"fmt"
	"strings"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/domain"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/services"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/telemetry"
)

type listProvidersUseCase struct {
	service services.ModelService
}

func NewListProvidersUseCase() ListProvidersUseCase {
	return NewListProvidersUseCaseWithService(services.NewModelService())
}

func NewListProvidersUseCaseWithService(service services.ModelService) ListProvidersUseCase {
	return &listProvidersUseCase{service: service}
}

func (uc *listProvidersUseCase) Execute(ctx context.Context) (result []domain.ModelProvider, err error) {
	ctx, end := telemetry.StartSpan(ctx, "app.model.list")
	defer end(&err)

	rows, err := uc.service.ListProviders(ctx)
	if err != nil {
		return nil, NewServiceError("failed to list Model Proxy providers", err)
	}
	return rows, nil
}

// ResolveProvider matches --provider against id or name (case-insensitive).
func ResolveProvider(providers []domain.ModelProvider, ref string) (domain.ModelProvider, error) {
	needle := strings.TrimSpace(ref)
	if needle == "" {
		return domain.ModelProvider{}, NewValidationError("provider is required", ErrProviderRequired)
	}
	if len(providers) == 0 {
		return domain.ModelProvider{}, NewNotFoundError("no Model Proxy providers are configured in this organization", ErrNoProviders)
	}

	for _, row := range providers {
		if strings.EqualFold(row.ID, needle) || strings.EqualFold(row.Name, needle) {
			return row, nil
		}
	}

	names := make([]string, 0, len(providers))
	for _, row := range providers {
		label := row.Name
		if label == "" {
			label = row.ID
		}
		names = append(names, label)
	}
	return domain.ModelProvider{}, NewNotFoundError(
		fmt.Sprintf("provider %q was not found. Available: %s", needle, strings.Join(names, ", ")),
		ErrProviderNotFound,
	)
}
