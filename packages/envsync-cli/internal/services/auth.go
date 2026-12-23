package services

import (
	"context"
	"errors"
	"fmt"
	"time"

	sessionauth "github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/auth"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/config"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/domain"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/mappers"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/repository"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/telemetry"
)

type AuthService interface {
	InitiateLogin(ctx context.Context) (*domain.LoginCredentials, error)
	CompleteLogin(ctx context.Context, credentials *domain.LoginCredentials) (*domain.AccessToken, error)
	PollForToken(ctx context.Context, credentials *domain.LoginCredentials) (*domain.AccessToken, error)
	SaveToken(token *domain.AccessToken, credentials *domain.LoginCredentials) error
	Whoami(ctx context.Context) (*domain.UserInfo, error)
	Logout() error
}

type auth struct {
	repo repository.AuthRepository
	cfg  config.AppConfig
}

func NewAuthService() AuthService {
	r := repository.NewAuthRepository()
	cfg := config.New()

	return &auth{
		repo: r,
		cfg:  cfg,
	}
}

// InitiateLogin starts the OAuth device flow and returns login credentials
func (s *auth) InitiateLogin(ctx context.Context) (result *domain.LoginCredentials, err error) {
	ctx, end := telemetry.StartSpan(ctx, "svc.auth.initiate_login")
	defer end(&err)

	deviceCodeResp, err := s.repo.LoginDeviceCode(ctx)
	if err != nil {
		return nil, fmt.Errorf("failed to initiate login: %w", err)
	}

	credentials := mappers.DeviceCodeResponseToDomain(deviceCodeResp)

	return credentials, nil
}

// CompleteLogin attempts to exchange device code for access token
func (s *auth) CompleteLogin(ctx context.Context, credentials *domain.LoginCredentials) (result *domain.AccessToken, err error) {
	ctx, end := telemetry.StartSpan(ctx, "svc.auth.complete_login")
	defer end(&err)

	tokenResp, err := s.repo.LoginToken(ctx, credentials.DeviceCode, credentials.ClientId, credentials.TokenUrl)
	if err != nil {
		return nil, err
	}

	token := mappers.LoginTokenResponseToDomain(tokenResp)
	return token, nil
}

// PollForToken polls the authorization server until user completes authentication
func (s *auth) PollForToken(ctx context.Context, credentials *domain.LoginCredentials) (result *domain.AccessToken, err error) {
	ctx, end := telemetry.StartSpan(ctx, "svc.auth.poll_for_token")
	defer end(&err)

	timeout := time.Now().Add(time.Duration(credentials.ExpiresIn) * time.Second)
	interval := time.Duration(credentials.Interval) * time.Second

	for time.Now().Before(timeout) {
		token, err := s.CompleteLogin(ctx, credentials)
		if err == nil {
			return token, nil
		}
		if errors.Is(err, repository.ErrAuthorizationPending) {
			time.Sleep(interval)
			continue
		}
		if errors.Is(err, repository.ErrSlowDown) {
			interval *= 2
			time.Sleep(interval)
			continue
		}
		return nil, err
	}

	return nil, fmt.Errorf("authentication timeout: user did not complete login within %d seconds", credentials.ExpiresIn)
}

// SaveToken persists the access token and the token endpoint details needed
// for later refresh grants to configuration
func IsDeviceApprovalPending(err error) bool {
	return errors.Is(err, repository.ErrDeviceApprovalPending)
}

func (s *auth) SaveToken(token *domain.AccessToken, credentials *domain.LoginCredentials) error {
	cfg := config.New()
	regErr := repository.RegisterDeviceSession(context.Background(), cfg.BackendURL, token.Token)
	pending := IsDeviceApprovalPending(regErr)
	if regErr != nil && !pending {
		return fmt.Errorf("failed to register device session: %w", regErr)
	}

	cfg.AuthConfig.AccessToken = token.Token
	cfg.AuthConfig.RefreshToken = token.RefreshToken
	cfg.AuthConfig.ExpiresAt = int(token.ExpiresAt.Unix())
	cfg.AuthConfig.ClientID = credentials.ClientId
	cfg.AuthConfig.TokenURL = credentials.TokenUrl
	cfg.AuthConfig.DeviceRegistrationPending = false
	cfg.AuthConfig.DeviceApprovalPending = pending

	if err := cfg.WriteConfigFile(); err != nil {
		return fmt.Errorf("failed to save refresh/access token: %w", err)
	}
	if pending {
		return repository.ErrDeviceApprovalPending
	}

	return nil
}

// Whoami retrieves the current user's information
func (s *auth) Whoami(ctx context.Context) (result *domain.UserInfo, err error) {
	ctx, end := telemetry.StartSpan(ctx, "svc.auth.whoami")
	defer end(&err)

	userInfoResp, err := s.repo.Whoami(ctx)
	if err != nil {
		return nil, fmt.Errorf("failed to retrieve user info: %w", err)
	}

	userInfo := mappers.UserInfoResponseToDomain(userInfoResp)
	return userInfo, nil
}

// Logout clears the stored credentials from configuration. The refresh token
// goes too: leaving it behind would let a later refresh resurrect the session.
func (s *auth) Logout() error {
	// TODO: Refactor this implementation to use a dedicated logout repository
	// which hits logout endpoint

	if path, err := sessionauth.KeyPath(); err == nil {
		_ = sessionauth.DeleteKey(path)
	}
	cfg := config.New()
	cfg.AuthConfig = config.AuthConfig{}

	if err := cfg.WriteConfigFile(); err != nil {
		return fmt.Errorf("failed to clear auth config: %w", err)
	}

	return nil
}
