package auth

import (
	"context"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/domain"
)

// LoginUseCase defines the interface for user authentication
type LoginUseCase interface {
	Execute(context.Context) (*LoginResponse, error)
	ExecuteWithOptions(ctx context.Context, opts LoginOptions) (*LoginResponse, error)
}

// LoginOptions controls how a login attempt is presented to the user.
type LoginOptions struct {
	NoBrowser bool // do not launch the system browser
	NoWait    bool // return as soon as the device code is issued
	JSON      bool // machine-readable output: suppress the spinner
}

// LogoutUseCase defines the interface for user logout
type LogoutUseCase interface {
	Execute(context.Context) error
}

// WhoamiUseCase defines the interface for getting current user info
type WhoamiUseCase interface {
	Execute(context.Context) (*WhoamiResponse, error)
}

// SwitchOrgUseCase lists memberships and persists the active organization.
type SwitchOrgUseCase interface {
	List(ctx context.Context) (*SwitchOrgResponse, error)
	Switch(ctx context.Context, orgID string) (*SwitchOrgResponse, error)
}

type SwitchOrgResponse struct {
	SelectedOrgID string                 `json:"selected_org_id,omitempty"`
	Memberships   []domain.OrgMembership `json:"memberships"`
}

// Request/Response types

type LoginRequest struct{}

type LoginResponse struct {
	Success    bool             `json:"success"`
	Message    string           `json:"message"`
	UserInfo   *domain.UserInfo `json:"user_info,omitempty"`
	DeviceInfo *DeviceCodeInfo  `json:"device_info,omitempty"`
}

type DeviceCodeInfo struct {
	VerificationURL string `json:"verification_url"`
	DeviceCode      string `json:"device_code"`
	UserCode        string `json:"user_code"`
	ExpiresIn       int    `json:"expires_in"`
}

type LogoutRequest struct{}

type WhoamiRequest struct{}

type WhoamiResponse struct {
	UserInfo   *domain.UserInfo `json:"user_info,omitempty"`
	IsLoggedIn bool             `json:"is_logged_in"`
	TokenValid bool             `json:"token_valid"`
}
