package services

import (
	"context"
	"fmt"
	"runtime"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/repository"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/repository/responses"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/telemetry"
)

type OnboardService interface {
	CreateSession(ctx context.Context, email string) (responses.CreateOnboardSessionResponse, error)
	PollSession(ctx context.Context, sessionID, pollSecret string) (responses.PollOnboardSessionResponse, int, error)
	MarkCliReady(ctx context.Context, sessionID, pollSecret string) error
}

type onboard struct {
	repo repository.OnboardRepository
}

func NewOnboardService() OnboardService {
	return NewOnboardServiceWith(repository.NewOnboardRepository())
}

func NewOnboardServiceWith(repo repository.OnboardRepository) OnboardService {
	return &onboard{repo: repo}
}

func (s *onboard) CreateSession(ctx context.Context, email string) (result responses.CreateOnboardSessionResponse, err error) {
	ctx, end := telemetry.StartSpan(ctx, "svc.onboard.create_session")
	defer end(&err)
	return s.repo.CreateSession(ctx, email, fmt.Sprintf("envsync-cli on %s", runtime.GOOS))
}

func (s *onboard) PollSession(ctx context.Context, sessionID, pollSecret string) (result responses.PollOnboardSessionResponse, status int, err error) {
	ctx, end := telemetry.StartSpan(ctx, "svc.onboard.poll")
	defer end(&err)
	return s.repo.PollSession(ctx, sessionID, pollSecret)
}

func (s *onboard) MarkCliReady(ctx context.Context, sessionID, pollSecret string) (err error) {
	ctx, end := telemetry.StartSpan(ctx, "svc.onboard.cli_ready")
	defer end(&err)
	return s.repo.MarkCliReady(ctx, sessionID, pollSecret)
}
