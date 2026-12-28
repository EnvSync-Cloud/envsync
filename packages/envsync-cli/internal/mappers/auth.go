package mappers

import (
	"time"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/domain"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/repository/responses"
)

// DeviceCodeResponseToDomain converts repository response to domain model
func DeviceCodeResponseToDomain(resp responses.DeviceCodeResponse) *domain.LoginCredentials {
	return &domain.LoginCredentials{
		DeviceCode:      resp.DeviceCode,
		UserCode:        resp.UserCode,
		VerificationUri: resp.VerificationUri,
		ExpiresIn:       resp.ExpiresIn,
		Interval:        resp.Interval,
		ClientId:        resp.ClientId,
		TokenUrl:        resp.TokenUrl,
	}
}

// LoginTokenResponseToDomain converts repository response to domain model
func LoginTokenResponseToDomain(resp responses.LoginTokenResponse) *domain.AccessToken {
	expiresAt := time.Now().Add(time.Duration(resp.ExpiresIn) * time.Second)

	return &domain.AccessToken{
		Token:        resp.AccessToken,
		RefreshToken: resp.RefreshToken,
		ExpiresAt:    expiresAt,
		TokenType:    resp.TokenType,
	}
}

// UserInfoResponseToDomain converts user info response to domain model
func UserInfoResponseToDomain(resp responses.UserInfoResponse) *domain.UserInfo {
	memberships := make([]domain.OrgMembership, 0, len(resp.Memberships))
	for _, m := range resp.Memberships {
		memberships = append(memberships, domain.OrgMembership{
			UserID:    m.UserID,
			OrgID:     m.OrgID,
			OrgName:   m.OrgName,
			OrgSlug:   m.OrgSlug,
			RoleID:    m.RoleID,
			RoleName:  m.RoleName,
			IsAdmin:   m.IsAdmin,
			IsMaster:  m.IsMaster,
			IsActive:  m.IsActive,
			IsCurrent: m.IsCurrent,
		})
	}
	return &domain.UserInfo{
		UserId:      resp.User.Id,
		Email:       resp.User.Email,
		Org:         resp.Org.Name,
		OrgID:       resp.Org.Id,
		Role:        resp.Role.Name,
		Memberships: memberships,
	}
}
