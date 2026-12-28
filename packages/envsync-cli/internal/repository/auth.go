package repository

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"

	sdk "github.com/EnvSync-Cloud/envsync/sdks/envsync-go-sdk/sdk"
	sdkclient "github.com/EnvSync-Cloud/envsync/sdks/envsync-go-sdk/sdk/client"
	"github.com/EnvSync-Cloud/envsync/sdks/envsync-go-sdk/sdk/option"
	"resty.dev/v3"

	sessionauth "github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/auth"
	config "github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/config"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/repository/responses"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/telemetry"
)

type AuthRepository interface {
	LoginDeviceCode(ctx context.Context) (responses.DeviceCodeResponse, error)
	LoginToken(ctx context.Context, deviceCode, clientID, TokenUrl string) (responses.LoginTokenResponse, error)
	Whoami(ctx context.Context) (responses.UserInfoResponse, error)
	LogoutCliSession(ctx context.Context, accessToken, refreshToken string) error
}

type authRepo struct {
	httpClient *resty.Client
	sdkClient  *sdkclient.Client
}

// NewAuthRepository creates a new instance of AuthRepository
func NewAuthRepository() AuthRepository {
	httpClient := createHTTPClient()
	sdkClient := createSDKClient()

	return &authRepo{
		httpClient: httpClient,
		sdkClient:  sdkClient,
	}
}

// LoginDeviceCode retrieves a device code and verification uri for the authentication flow
func (s *authRepo) LoginDeviceCode(ctx context.Context) (responses.DeviceCodeResponse, error) {
	resp, err := s.sdkClient.Access.CreateCliLogin(
		ctx,
		option.WithBaseURL(config.New().BackendURL),
	)
	if err != nil {
		return responses.DeviceCodeResponse{}, fmt.Errorf("failed to get login URL: %w", err)
	}

	extra := resp.GetExtraProperties()

	var result responses.DeviceCodeResponse
	result.Message = resp.GetMessage()
	if v, ok := extra["device_code"].(string); ok {
		result.DeviceCode = v
	}
	if v, ok := extra["user_code"].(string); ok {
		result.UserCode = v
	}
	if v, ok := extra["verification_uri_complete"].(string); ok {
		result.VerificationUri = v
	}
	if v, ok := extra["expires_in"].(float64); ok {
		result.ExpiresIn = int(v)
	}
	if v, ok := extra["interval"].(float64); ok {
		result.Interval = int(v)
	}
	if v, ok := extra["client_id"].(string); ok {
		result.ClientId = v
	}
	if v, ok := extra["token_url"].(string); ok {
		result.TokenUrl = v
	}

	return result, nil
}

// LoginToken exchanges a device code for an authentication token
func (s *authRepo) LoginToken(ctx context.Context, deviceCode, clientID, TokenUrl string) (responses.LoginTokenResponse, error) {
	var resBody responses.LoginTokenResponse

	request := s.httpClient.
		SetBaseURL(TokenUrl).
		R()
	if path, err := sessionauth.KeyPath(); err == nil {
		if key, err := sessionauth.LoadOrCreateKey(path); err == nil {
			if proof, err := key.Proof("POST", TokenUrl, ""); err == nil {
				request.SetHeader("DPoP", proof)
			}
		}
	}
	res, err := request.
		SetFormData(map[string]string{
			"grant_type":  "urn:ietf:params:oauth:grant-type:device_code",
			"device_code": deviceCode,
			"client_id":   clientID,
		}).
		Post(TokenUrl)

	if err != nil {
		return responses.LoginTokenResponse{}, fmt.Errorf("failed to get login token: %w", err)
	}

	body := res.Bytes()
	if parseErr := ParseDeviceTokenStatus(res.StatusCode(), body); parseErr != nil {
		return responses.LoginTokenResponse{}, parseErr
	}
	if err := json.Unmarshal(body, &resBody); err != nil {
		return responses.LoginTokenResponse{}, fmt.Errorf("failed to parse login token: %w", err)
	}
	if resBody.AccessToken == "" {
		return responses.LoginTokenResponse{}, fmt.Errorf("login token response was empty")
	}

	return resBody, nil
}

func (s *authRepo) Whoami(ctx context.Context) (responses.UserInfoResponse, error) {
	resp, err := s.sdkClient.Authentication.Whoami(ctx, option.WithBaseURL(config.New().BackendURL))
	if err != nil {
		return responses.UserInfoResponse{}, fmt.Errorf("failed to get user info: %w", err)
	}

	var result responses.UserInfoResponse

	if resp.User != nil {
		result.User.Id = resp.User.Id
		result.User.Email = resp.User.Email
		result.User.OrgId = resp.User.OrgId
		result.User.RoleId = resp.User.RoleId
		result.User.FullName = resp.User.FullName
		result.User.IsActive = resp.User.IsActive
		result.User.CreatedAt = resp.User.CreatedAt
		result.User.UpdatedAt = resp.User.UpdatedAt
		if resp.User.ProfilePictureUrl != nil {
			result.User.ProfilePictureUrl = *resp.User.ProfilePictureUrl
		}
	}

	if resp.Org != nil {
		result.Org.Id = resp.Org.Id
		result.Org.Name = resp.Org.Name
		result.Org.Slug = resp.Org.Slug
		result.Org.Metadata = resp.Org.Metadata
		result.Org.CreatedAt = resp.Org.CreatedAt
		result.Org.UpdatedAt = resp.Org.UpdatedAt
		if resp.Org.LogoUrl != nil {
			result.Org.LogoUrl = *resp.Org.LogoUrl
		}
		if resp.Org.Size != nil {
			result.Org.Size = *resp.Org.Size
		}
		if resp.Org.Website != nil {
			result.Org.Website = *resp.Org.Website
		}
	}

	if resp.Role != nil {
		result.Role.Id = resp.Role.Id
		result.Role.OrgId = resp.Role.OrgId
		result.Role.Name = resp.Role.Name
		result.Role.IsAdmin = resp.Role.IsAdmin
		result.Role.CanView = resp.Role.CanView
		result.Role.CanEdit = resp.Role.CanEdit
		result.Role.HavingBillingOptions = resp.Role.HaveBillingOptions
		result.Role.HavingApiAccess = resp.Role.HaveApiAccess
		result.Role.HavingWebhookAccess = resp.Role.HaveWebhookAccess
		result.Role.IsMaster = resp.Role.IsMaster
		result.Role.CreatedAt = resp.Role.CreatedAt
		result.Role.UpdatedAt = resp.Role.UpdatedAt
	}

	for _, membership := range resp.GetMemberships() {
		if membership == nil {
			continue
		}
		result.Memberships = append(result.Memberships, responses.OrgMembershipResponse{
			UserID:    membership.UserId,
			OrgID:     membership.OrgId,
			OrgName:   membership.OrgName,
			OrgSlug:   membership.OrgSlug,
			RoleID:    membership.RoleId,
			RoleName:  membership.RoleName,
			IsAdmin:   membership.IsAdmin,
			IsMaster:  membership.IsMaster,
			IsActive:  membership.IsActive,
			IsCurrent: membership.IsCurrent,
		})
	}

	return result, nil
}

func (s *authRepo) LogoutCliSession(ctx context.Context, accessToken, refreshToken string) error {
	request := &sdk.LogoutCliRequest{}
	if refreshToken != "" {
		request.RefreshToken = &refreshToken
	}

	opts := []option.RequestOption{option.WithBaseURL(config.New().BackendURL)}
	if token := strings.TrimSpace(accessToken); token != "" {
		opts = append(opts, option.WithHTTPClient(&http.Client{
			Transport: &sessionProofTransport{
				base:  telemetry.NewInstrumentedTransport(http.DefaultTransport),
				token: token,
			},
		}))
	}

	client := sdkclient.NewClient(opts...)
	_, err := client.Authentication.LogoutCliSession(ctx, request)
	if err != nil {
		return fmt.Errorf("failed to revoke directory session: %w", err)
	}
	return nil
}
