package sync

import (
	"errors"
	"fmt"
	"net/http"
	"strings"

	sdkcore "github.com/EnvSync-Cloud/envsync/sdks/envsync-go-sdk/sdk/core"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/constants"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/services"
)

// serviceForOptions keeps the config-file service when no environment is
// named, so pull and push without --env behave exactly as before. A named
// environment selects that remote environment instead of the one in the config
// file; the config file still supplies the application identity.
func serviceForOptions(base services.SyncService, opts SyncOptions) (services.SyncService, error) {
	envName := strings.TrimSpace(opts.EnvName)
	if envName == "" {
		return base, nil
	}

	configPath := opts.ConfigPath
	if configPath == "" {
		configPath = constants.DefaultProjectConfig
	}
	cfg, err := base.ReadConfigDataFromPath(configPath)
	if err != nil {
		return nil, NewFileSystemError("failed to read the project configuration", err)
	}
	cfg.EnvTypeName = envName
	cfg.EnvTypeID = ""
	return services.NewSyncServiceWithConfig(cfg), nil
}

// remoteError reports an unknown environment name as a not-found error whose
// text names only the environment, so no local or remote value can reach the
// error output. Other failures keep the generic service error.
func remoteError(opts SyncOptions, message string, err error) error {
	envName := strings.TrimSpace(opts.EnvName)
	var apiErr *sdkcore.APIError
	if envName != "" && errors.As(err, &apiErr) && apiErr.StatusCode == http.StatusNotFound {
		return NewNotFoundError(fmt.Sprintf("environment %q was not found", envName), err)
	}
	return NewServiceError(message, err)
}
