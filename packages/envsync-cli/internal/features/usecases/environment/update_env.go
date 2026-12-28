package environment

import (
	"context"
	"strings"

	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/trace"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/domain"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/services"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/telemetry"
)

type updateEnvUseCase struct {
	envService services.EnvTypeService
}

func NewUpdateEnvUseCase() UpdateEnvUseCase {
	return &updateEnvUseCase{envService: services.NewEnvTypeService()}
}

func (uc *updateEnvUseCase) Execute(ctx context.Context, env domain.EnvType) (result domain.EnvType, err error) {
	ctx, end := telemetry.StartSpan(ctx, "environment.update",
		trace.WithAttributes(attribute.String("env.id", env.ID), attribute.String("env.name", env.Name)))
	defer end(&err)

	if strings.TrimSpace(env.ID) == "" {
		return domain.EnvType{}, NewValidationError("environment id is required", "id", ErrEnvValidationFailed)
	}
	if strings.TrimSpace(env.Name) == "" {
		return domain.EnvType{}, NewValidationError(MsgEnvNameRequired, "name", ErrEmptyEnvName)
	}

	updated, err := uc.envService.UpdateEnvType(ctx, &env)
	if err != nil {
		return domain.EnvType{}, NewServiceError("failed to update environment", err)
	}
	return updated, nil
}
