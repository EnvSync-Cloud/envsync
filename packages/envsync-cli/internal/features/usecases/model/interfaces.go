package model

import (
	"context"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/domain"
)

type ListProvidersUseCase interface {
	Execute(ctx context.Context) ([]domain.ModelProvider, error)
}
