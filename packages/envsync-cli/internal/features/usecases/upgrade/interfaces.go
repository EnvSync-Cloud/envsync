package upgrade

import "context"

const (
	StatusUpToDate  = "up_to_date"
	StatusAvailable = "available"
	StatusUpgraded  = "upgraded"
)

type Options struct {
	CurrentVersion string
	TargetVersion  string
	Check          bool
	Force          bool
}

type Result struct {
	Status  string `json:"status"`
	Current string `json:"current"`
	Target  string `json:"target"`
	Path    string `json:"path,omitempty"`
	Message string `json:"message"`
}

type UseCase interface {
	Execute(ctx context.Context, opts Options) (*Result, error)
}
