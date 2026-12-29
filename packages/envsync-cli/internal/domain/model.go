package domain

// ModelProvider is one org-configured AI gateway (Model Proxy provider).
// Responses never include provider keys; key_hint from the API is dropped.
type ModelProvider struct {
	ID             string   `json:"id"`
	Name           string   `json:"name"`
	Provider       string   `json:"provider"`
	BaseURL        string   `json:"base_url,omitempty"`
	AllowedModels  []string `json:"allowed_models"`
	IsDefault      bool     `json:"is_default"`
	StepUpRequired bool     `json:"step_up_required"`
	AuthGroup      string   `json:"auth_group,omitempty"`
	Status         string   `json:"status"`
	DailySpendCap  string   `json:"daily_spend_cap,omitempty"`
}
