package handlers

import (
	"context"
	"errors"
	"testing"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/domain"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/presentation/formatters"
)

type fakeRunConfig struct{}

func (fakeRunConfig) Execute(context.Context) (*domain.SyncConfig, error) {
	return &domain.SyncConfig{}, nil
}

type fakeRunApp struct{}

func (fakeRunApp) Execute(context.Context, *domain.SyncConfig) (*domain.Application, error) {
	return &domain.Application{}, nil
}

type fakeRunValues struct{}

func (fakeRunValues) Execute(context.Context) (map[string]string, error) {
	return map[string]string{}, nil
}

type fakeRunChild int

func (c fakeRunChild) Execute(context.Context, []string, map[string]string) int { return int(c) }

func TestRunHandlerReturnsChildExitCode(t *testing.T) {
	silenceTTY(t)
	spec := flagSpec{bools: []string{"json"}, strs: []string{"command", "private-key"}}

	for _, code := range []int{0, 1, 7, 130} {
		h := NewRunHandler(fakeRunChild(code), fakeRunValues{}, fakeRunValues{}, fakeRunApp{}, fakeRunConfig{}, formatters.NewRunFormatter())
		_, _, err := runCLI(t, spec, h.Run, "--command", "child")

		if code == 0 {
			if err != nil {
				t.Fatalf("successful child returned %v", err)
			}
			continue
		}
		var rendered formatters.RenderedError
		if !errors.As(err, &rendered) {
			t.Fatalf("child status %d returned %v, want a RenderedError", code, err)
		}
		if rendered.ProcessExit() != code {
			t.Fatalf("process exit = %d, want %d", rendered.ProcessExit(), code)
		}
	}
}
