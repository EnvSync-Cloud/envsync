package services

import (
	"context"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/domain"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/mappers"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/repository"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/telemetry"
)

type ModelService interface {
	ListProviders(ctx context.Context) ([]domain.ModelProvider, error)
}

type modelService struct {
	repo repository.AIGatewayRepository
}

func NewModelService() ModelService {
	return NewModelServiceWithRepo(repository.NewAIGatewayRepository())
}

func NewModelServiceWithRepo(repo repository.AIGatewayRepository) ModelService {
	return &modelService{repo: repo}
}

func (s *modelService) ListProviders(ctx context.Context) (result []domain.ModelProvider, err error) {
	ctx, end := telemetry.StartSpan(ctx, "svc.model.list")
	defer end(&err)

	rows, err := s.repo.List(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]domain.ModelProvider, 0, len(rows))
	for _, row := range rows {
		out = append(out, mappers.AIGatewayToDomain(row))
	}
	return out, nil
}
