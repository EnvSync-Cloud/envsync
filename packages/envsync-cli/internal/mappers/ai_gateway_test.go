package mappers

import (
	"testing"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/repository/responses"
)

func TestAIGatewayToDomain(t *testing.T) {
	row := responses.AIGateway{
		ID:            "gw-1",
		Name:          "openai-rearch-model",
		Provider:      "openai",
		BaseURL:       "https://api.openai.com/v1",
		AllowedModels: []string{"gpt-4o-mini"},
		IsDefault:     true,
		AuthGroup:     "research",
		DailySpendCap: "25.000000",
	}
	got := AIGatewayToDomain(row)
	if got.Status != "default" {
		t.Fatalf("status = %q", got.Status)
	}
	if got.Name != row.Name || got.Provider != "openai" || got.AuthGroup != "research" {
		t.Fatalf("got %#v", got)
	}
	row.IsDefault = false
	if AIGatewayToDomain(row).Status != "configured" {
		t.Fatal("expected configured")
	}
}
