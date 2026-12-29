package repository

import (
	"context"

	sdk "github.com/EnvSync-Cloud/envsync/sdks/envsync-go-sdk/sdk"
	sdkclient "github.com/EnvSync-Cloud/envsync/sdks/envsync-go-sdk/sdk/client"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/repository/responses"
)

type AIGatewayRepository interface {
	List(ctx context.Context) ([]responses.AIGateway, error)
}

type aiGatewayRepo struct {
	client *sdkclient.Client
}

func NewAIGatewayRepository() AIGatewayRepository {
	return &aiGatewayRepo{client: createSDKClient()}
}

func (r *aiGatewayRepo) List(ctx context.Context) ([]responses.AIGateway, error) {
	res, err := r.client.AiGateway.ListAiGateways(ctx)
	if err != nil {
		return nil, err
	}
	rows := res.GetGateways()
	out := make([]responses.AIGateway, 0, len(rows))
	for _, row := range rows {
		if row == nil {
			continue
		}
		out = append(out, sdkGatewayToResponse(row))
	}
	return out, nil
}

func sdkGatewayToResponse(row *sdk.AiGatewayResponse) responses.AIGateway {
	baseURL := ""
	if row.BaseUrl != nil {
		baseURL = *row.BaseUrl
	}
	authGroup := ""
	if row.AuthGroup != nil {
		authGroup = *row.AuthGroup
	}
	cap := ""
	if row.DailySpendCap != nil {
		cap = *row.DailySpendCap
	}
	models := make([]string, 0, len(row.AllowedModels))
	for _, model := range row.AllowedModels {
		if model != "" {
			models = append(models, model)
		}
	}
	return responses.AIGateway{
		ID:             row.GetId(),
		OrgID:          row.GetOrgId(),
		Name:           row.GetName(),
		Provider:       row.GetProvider(),
		BaseURL:        baseURL,
		AuthGroup:      authGroup,
		StepUpRequired: row.GetStepUpRequired(),
		AllowedModels:  models,
		IsDefault:      row.GetIsDefault(),
		DailySpendCap:  cap,
	}
}
