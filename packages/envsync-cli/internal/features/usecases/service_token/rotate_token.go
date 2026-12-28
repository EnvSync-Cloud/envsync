package service_token

import (
	"context"
	"strings"

	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/trace"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/domain"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/services"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/telemetry"
)

type rotateServiceTokenUseCase struct {
	service services.ServiceTokenService
}

func NewRotateServiceTokenUseCase() RotateServiceTokenUseCase {
	return &rotateServiceTokenUseCase{service: services.NewServiceTokenService()}
}

func (uc *rotateServiceTokenUseCase) Execute(ctx context.Context, id string, graceHours *int) (result *domain.ServiceToken, err error) {
	ctx, end := telemetry.StartSpan(ctx, "service_token.rotate", trace.WithAttributes(attribute.String("token.id", id)))
	defer end(&err)

	if strings.TrimSpace(id) == "" {
		return nil, NewServiceTokenValidationError("service token ID is required", ErrTokenIDRequired)
	}

	resp, err := uc.service.RotateServiceToken(ctx, id, graceHours)
	if err != nil {
		return nil, NewServiceTokenServiceError("failed to rotate service token", err)
	}
	return &resp, nil
}
