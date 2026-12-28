package rotation

import (
	"context"
	"strings"

	sdk "github.com/EnvSync-Cloud/envsync/sdks/envsync-go-sdk/sdk"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/services"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/telemetry"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/trace"
)

type createPolicyUseCase struct {
	rotationService services.RotationService
}

func NewCreatePolicyUseCase() CreatePolicyUseCase {
	return &createPolicyUseCase{rotationService: services.NewRotationService()}
}

func (uc *createPolicyUseCase) Execute(ctx context.Context, req *sdk.CreateRotationPolicyRequest) (result *sdk.RotationPolicyResponse, err error) {
	ctx, end := telemetry.StartSpan(ctx, "rotation.create",
		trace.WithAttributes(attribute.String("app.id", req.AppId), attribute.String("env.id", req.EnvTypeId)))
	defer end(&err)

	if strings.TrimSpace(req.AppId) == "" || strings.TrimSpace(req.EnvTypeId) == "" || strings.TrimSpace(req.VariableKey) == "" {
		return nil, NewValidationError("app-id, env-type-id, and variable-key are required", ErrIDRequired)
	}
	if strings.TrimSpace(req.ScheduleCron) == "" {
		return nil, NewValidationError("schedule-cron is required", ErrIDRequired)
	}

	policy, err := uc.rotationService.CreatePolicy(ctx, req)
	if err != nil {
		return nil, NewServiceError("failed to create rotation policy", err)
	}
	return policy, nil
}
