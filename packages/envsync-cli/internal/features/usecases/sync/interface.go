package sync

import (
	"context"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/domain"
)

// SyncOptions is the pull or push input. EnvName names the remote environment
// to sync and overrides the environment in the config file; an empty EnvName
// keeps the config-file behaviour. ConfigPath selects the config file.
type SyncOptions struct {
	ConfigPath string
	EnvName    string
}

type PushUseCase interface {
	Execute(context.Context, SyncOptions) (SyncResponse, error)
}

type PullUseCase interface {
	Execute(context.Context, SyncOptions) (SyncResponse, error)
}

type SyncResponse struct {
	Added     []domain.EnvironmentVariable `json:"added"`
	Updated   []domain.EnvironmentVariable `json:"updated"`
	Deleted   []domain.EnvironmentVariable `json:"deleted"`
	Conflicts []domain.EnvironmentVariable `json:"conflicts"`
	Warnings  []string                     `json:"warnings,omitempty"`
}
