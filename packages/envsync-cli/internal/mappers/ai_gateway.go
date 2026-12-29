package mappers

import (
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/domain"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/repository/responses"
)

func AIGatewayToDomain(row responses.AIGateway) domain.ModelProvider {
	status := "configured"
	if row.IsDefault {
		status = "default"
	}
	return domain.ModelProvider{
		ID:             row.ID,
		Name:           row.Name,
		Provider:       row.Provider,
		BaseURL:        row.BaseURL,
		AllowedModels:  append([]string(nil), row.AllowedModels...),
		IsDefault:      row.IsDefault,
		StepUpRequired: row.StepUpRequired,
		AuthGroup:      row.AuthGroup,
		Status:         status,
		DailySpendCap:  row.DailySpendCap,
	}
}
