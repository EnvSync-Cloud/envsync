package auth

import (
	"context"
	"strings"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/config"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/domain"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/services"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/telemetry"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/trace"
)

type switchOrgUseCase struct {
	authService services.AuthService
}

func NewSwitchOrgUseCase() SwitchOrgUseCase {
	return &switchOrgUseCase{
		authService: services.NewAuthService(),
	}
}

func (uc *switchOrgUseCase) List(ctx context.Context) (result *SwitchOrgResponse, err error) {
	ctx, end := telemetry.StartSpan(ctx, "auth.switch.list")
	defer end(&err)

	userInfo, err := uc.authService.Whoami(ctx)
	if err != nil {
		return nil, NewNotLoggedInError("failed to list organizations", err)
	}

	return &SwitchOrgResponse{
		SelectedOrgID: config.New().AuthConfig.OrgID,
		Memberships:   membershipsOrEmpty(userInfo),
	}, nil
}

func (uc *switchOrgUseCase) Switch(ctx context.Context, orgID string) (result *SwitchOrgResponse, err error) {
	orgID = strings.TrimSpace(orgID)
	ctx, end := telemetry.StartSpan(ctx, "auth.switch",
		trace.WithAttributes(attribute.String("org.id", orgID)))
	defer end(&err)

	if orgID == "" {
		return nil, NewValidationError("organization id is required", nil)
	}

	userInfo, err := uc.authService.Whoami(ctx)
	if err != nil {
		return nil, NewNotLoggedInError("failed to list organizations", err)
	}

	memberships := membershipsOrEmpty(userInfo)
	if !containsOrg(memberships, orgID) && (userInfo == nil || userInfo.OrgID != orgID) {
		return nil, NewValidationError("organization is not in your memberships", nil)
	}

	if err := uc.authService.SwitchOrg(orgID); err != nil {
		return nil, NewServiceError("failed to persist selected organization", err)
	}

	return &SwitchOrgResponse{
		SelectedOrgID: orgID,
		Memberships:   memberships,
	}, nil
}

func membershipsOrEmpty(userInfo *domain.UserInfo) []domain.OrgMembership {
	if userInfo == nil {
		return nil
	}
	return userInfo.Memberships
}

func containsOrg(memberships []domain.OrgMembership, orgID string) bool {
	for _, membership := range memberships {
		if membership.OrgID == orgID {
			return true
		}
	}
	return false
}
