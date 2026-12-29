package services

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"

	core "github.com/EnvSync-Cloud/envsync/sdks/envsync-go-sdk/sdk/core"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/domain"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/mappers"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/repository"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/telemetry"
)

type ModelService interface {
	ListProviders(ctx context.Context) ([]domain.ModelProvider, error)
}

type modelService struct {
	repo repository.AIGatewayRepository
}

func NewModelService() ModelService {
	return NewModelServiceWithRepo(repository.NewAIGatewayRepository())
}

func NewModelServiceWithRepo(repo repository.AIGatewayRepository) ModelService {
	return &modelService{repo: repo}
}

func (s *modelService) ListProviders(ctx context.Context) (result []domain.ModelProvider, err error) {
	ctx, end := telemetry.StartSpan(ctx, "svc.model.list")
	defer end(&err)

	rows, err := s.repo.List(ctx)
	if err != nil {
		// SDK errors embed the response body. Telemetry records err.Error().
		return nil, scrubSDKError(err)
	}
	out := make([]domain.ModelProvider, 0, len(rows))
	for _, row := range rows {
		out = append(out, mappers.AIGatewayToDomain(row))
	}
	return out, nil
}

var safeAPIErrorCode = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)

// scrubSDKError drops response bodies from SDK API errors. Status and a
// short error code are safe to put on a span; the JSON body is not.
func scrubSDKError(err error) error {
	var apiErr *core.APIError
	if err == nil || !errors.As(err, &apiErr) || apiErr == nil {
		return err
	}
	code := apiErrorCode(apiErr)
	if code != "" {
		return fmt.Errorf("request failed with status %d (%s)", apiErr.StatusCode, code)
	}
	return fmt.Errorf("request failed with status %d", apiErr.StatusCode)
}

func apiErrorCode(apiErr *core.APIError) string {
	inner := apiErr.Unwrap()
	if inner == nil {
		return ""
	}
	var body struct {
		Code string `json:"code"`
	}
	if err := json.Unmarshal([]byte(inner.Error()), &body); err != nil {
		return ""
	}
	if !safeAPIErrorCode.MatchString(body.Code) {
		return ""
	}
	return body.Code
}
