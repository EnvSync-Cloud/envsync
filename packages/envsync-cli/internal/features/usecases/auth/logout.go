package auth

import (
	"context"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/services"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/telemetry"
)

type logoutUseCase struct {
	authService services.AuthService
}

func NewLogoutUseCase() LogoutUseCase {
	service := services.NewAuthService()
	return &logoutUseCase{
		authService: service,
	}
}

func (uc *logoutUseCase) Execute(ctx context.Context) (err error) {
	ctx, end := telemetry.StartSpan(ctx, "auth.logout")
	defer end(&err)

	if err := uc.authService.Logout(ctx); err != nil {
		return NewServiceError("failed to logout", err)
	}

	return nil
}
