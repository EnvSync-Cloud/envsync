package responses

// AIGateway is the public gateway row from GET /api/ai/gateways.
// It carries no key material.
type AIGateway struct {
	ID             string   `json:"id"`
	OrgID          string   `json:"org_id"`
	Name           string   `json:"name"`
	Provider       string   `json:"provider"`
	BaseURL        string   `json:"base_url,omitempty"`
	AuthGroup      string   `json:"auth_group,omitempty"`
	StepUpRequired bool     `json:"step_up_required"`
	AllowedModels  []string `json:"allowed_models"`
	IsDefault      bool     `json:"is_default"`
	DailySpendCap  string   `json:"daily_spend_cap,omitempty"`
}
