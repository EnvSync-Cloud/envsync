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

type createEnvUseCase struct {
	envService services.EnvTypeService
}

func NewCreateEnvUseCase() CreateEnvUseCase {
	return &createEnvUseCase{envService: services.NewEnvTypeService()}
}

func (uc *createEnvUseCase) Execute(ctx context.Context, env domain.EnvType) (result domain.EnvType, err error) {
	ctx, end := telemetry.StartSpan(ctx, "environment.create",
		trace.WithAttributes(attribute.String("env.name", env.Name), attribute.String("app.id", env.AppID)))
	defer end(&err)

	if strings.TrimSpace(env.Name) == "" {
		return domain.EnvType{}, NewValidationError(MsgEnvNameRequired, "name", ErrEmptyEnvName)
	}
	if strings.TrimSpace(env.AppID) == "" {
		return domain.EnvType{}, NewValidationError("application id is required", "app_id", ErrEnvValidationFailed)
	}

	created, err := uc.envService.CreateEnvType(ctx, &env)
	if err != nil {
		return domain.EnvType{}, NewServiceError("failed to create environment", err)
	}
	return created, nil
}
