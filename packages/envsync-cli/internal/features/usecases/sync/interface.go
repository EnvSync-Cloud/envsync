package sync

import (
	"context"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/domain"
)

// SyncOptions is the pull or push input. EnvName names the remote environment
// to sync and overrides the environment in the config file; an empty EnvName
// keeps the config-file behaviour. ConfigPath selects the config file.
//
// OutputPath, Force, and ConfirmOverwrite apply to pull only. An empty
// OutputPath keeps the default .env write. Force replaces a different existing
// output file without asking. ConfirmOverwrite, when set, is called before that
// replace; a nil confirmer with Force false refuses it. Push ignores these fields.
type SyncOptions struct {
	ConfigPath       string
	EnvName          string
	OutputPath       string
	Force            bool
	ConfirmOverwrite func(path string) (bool, error)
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
	// VariableCount is the number of variables in the pulled environment when
	// pull --output runs. It stays zero for the default .env pull and for push.
	VariableCount int `json:"variableCount,omitempty"`
	// UpToDate is true when pull --output found the same values already in the
	// target and wrote nothing.
	UpToDate bool `json:"upToDate,omitempty"`
}
