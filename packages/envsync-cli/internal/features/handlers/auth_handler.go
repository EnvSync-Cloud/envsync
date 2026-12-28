package handlers

import (
	"context"
	"fmt"

	"github.com/urfave/cli/v3"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/domain"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/usecases/auth"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/presentation/formatters"
)

type AuthHandler struct {
	loginUseCase     auth.LoginUseCase
	logoutUseCase    auth.LogoutUseCase
	whoamiUseCase    auth.WhoamiUseCase
	switchOrgUseCase auth.SwitchOrgUseCase
	formatter        *formatters.AuthFormatter
}

func NewAuthHandler(
	loginUseCase auth.LoginUseCase,
	logoutUseCase auth.LogoutUseCase,
	whoamiUseCase auth.WhoamiUseCase,
	switchOrgUseCase auth.SwitchOrgUseCase,
	formatter *formatters.AuthFormatter,
) *AuthHandler {
	return &AuthHandler{
		loginUseCase:     loginUseCase,
		logoutUseCase:    logoutUseCase,
		whoamiUseCase:    whoamiUseCase,
		switchOrgUseCase: switchOrgUseCase,
		formatter:        formatter,
	}
}

func (h *AuthHandler) Login(ctx context.Context, cmd *cli.Command) error {
	noBrowser := cmd.Bool("no-browser")
	noWait := cmd.Bool("no-wait")
	jsonOutput := cmd.Bool("json")

	response, err := h.loginUseCase.ExecuteWithOptions(ctx, auth.LoginOptions{
		NoBrowser: noBrowser,
		NoWait:    noWait,
		JSON:      jsonOutput,
	})
	if err != nil {
		return h.formatUseCaseError(cmd, err)
	}

	if jsonOutput {
		return h.formatter.FormatJSON(cmd.Writer, response)
	}

	if response.Success {
		if err := h.formatter.FormatSuccess(cmd.Writer, response.Message); err != nil {
		}

		if response.UserInfo != nil {
			return h.formatUserInfo(cmd, response.UserInfo)
		}
	}

	return nil
}

func (h *AuthHandler) Logout(ctx context.Context, cmd *cli.Command) error {
	if err := h.logoutUseCase.Execute(ctx); err != nil {
		return h.formatUseCaseError(cmd, err)
	}

	return h.formatter.FormatSuccess(cmd.Writer, "Logout successful. Directory session revoked.")
}

func (h *AuthHandler) Switch(ctx context.Context, cmd *cli.Command) error {
	orgID := cmd.String("org-id")
	listOnly := cmd.Bool("list")

	var (
		response *auth.SwitchOrgResponse
		err      error
	)
	if orgID != "" && !listOnly {
		response, err = h.switchOrgUseCase.Switch(ctx, orgID)
	} else {
		response, err = h.switchOrgUseCase.List(ctx)
	}
	if err != nil {
		return h.formatUseCaseError(cmd, err)
	}

	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, response)
	}

	if orgID != "" && !listOnly {
		if err := h.formatter.FormatSuccess(cmd.Writer, "Active organization set to "+response.SelectedOrgID); err != nil {
			return err
		}
	}

	fmt.Fprintln(cmd.Writer, "Organizations:")
	for _, membership := range response.Memberships {
		marker := " "
		if membership.OrgID == response.SelectedOrgID || membership.IsCurrent {
			marker = "*"
		}
		fmt.Fprintf(cmd.Writer, "%s %s\t%s\t%s\n", marker, membership.OrgID, membership.OrgName, membership.RoleName)
	}
	return nil
}

func (h *AuthHandler) Whoami(ctx context.Context, cmd *cli.Command) error {
	// Execute use case
	response, err := h.whoamiUseCase.Execute(ctx)
	if err != nil {
		return h.formatUseCaseError(cmd, err)
	}

	return h.formatWhoamiResponse(cmd, response)
}

// Helper methods

func (h *AuthHandler) formatWhoamiResponse(cmd *cli.Command, response *auth.WhoamiResponse) error {
	if !response.IsLoggedIn {
		return h.formatter.FormatWarning(cmd.Writer, "You are not logged in. Run 'envsync auth login' to authenticate.")
	}

	// Display user information
	if err := h.formatter.FormatSuccess(cmd.Writer, "You are logged in!"); err != nil {
		return err
	}

	if response.UserInfo != nil {
		return h.formatUserInfo(cmd, response.UserInfo)
	}

	return nil
}

func (h *AuthHandler) formatUserInfo(cmd *cli.Command, userInfo interface{}) error {
	// Format user info in a readable way
	fmt.Println("\n👤 User Information:")
	fmt.Println("━━━━━━━━━━━━━━━━━━━━")

	// Format user info in a readable plain text format with emojis
	if user, ok := userInfo.(*domain.UserInfo); ok {
		if user.UserId != "" {
			fmt.Printf("🏷️  UserID: %v\n", user.UserId)
		}
		if user.Email != "" {
			fmt.Printf("📧 Email: %v\n", user.Email)
		}
		if user.Org != "" {
			fmt.Printf("🏢 Organization: %v\n", user.Org)
		}
		if user.Role != "" {
			fmt.Printf("👤 Role: %v\n", user.Role)
		}
	} else {
		// Fallback if userInfo is not the expected type
		return h.formatter.FormatJSON(cmd.Writer, userInfo)
	}
	return nil
}

func (h *AuthHandler) formatUseCaseError(cmd *cli.Command, err error) error {
	// Handle different types of use case errors
	switch e := err.(type) {
	case *auth.AuthError:
		switch e.Code {
		case auth.AuthErrorCodeNotLoggedIn:
			return h.formatter.FormatWarning(cmd.Writer, "Not logged in: "+e.Message)
		case auth.AuthErrorCodeLoginFailed:
			return h.formatter.FormatError(cmd.ErrWriter, "Login failed: "+e.Message)
		case auth.AuthErrorCodeTokenInvalid:
			return h.formatter.FormatError(cmd.ErrWriter, "Token invalid: "+e.Message)
		case auth.AuthErrorCodeTokenExpired:
			return h.formatter.FormatError(cmd.ErrWriter, "Token expired: "+e.Message)
		case auth.AuthErrorCodeTimeout:
			return h.formatter.FormatError(cmd.ErrWriter, "Authentication timeout: "+e.Message)
		case auth.AuthErrorCodeCancelled:
			return h.formatter.FormatWarning(cmd.Writer, "Authentication cancelled: "+e.Message)
		case auth.AuthErrorCodeNetworkError:
			return h.formatter.FormatError(cmd.ErrWriter, "Network error: "+e.Message)
		default:
			return h.formatter.FormatError(cmd.ErrWriter, "Authentication error: "+e.Message)
		}
	default:
		return h.formatter.FormatError(cmd.ErrWriter, "Unexpected error: "+err.Error())
	}
}
