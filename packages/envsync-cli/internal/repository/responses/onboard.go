package responses

type OnboardCliLogin struct {
	DeviceCode               string `json:"device_code"`
	UserCode                 string `json:"user_code"`
	VerificationUriComplete  string `json:"verification_uri_complete"`
	ExpiresIn                int    `json:"expires_in"`
	Interval                 int    `json:"interval"`
	ClientId                 string `json:"client_id"`
	TokenUrl                 string `json:"token_url"`
}

type OnboardMcp struct {
	URL       string `json:"url"`
	Transport string `json:"transport"`
	Auth      string `json:"auth"`
}

type CreateOnboardSessionResponse struct {
	SessionID   string          `json:"session_id"`
	PollSecret  string          `json:"poll_secret"`
	UserCode    string          `json:"user_code"`
	BrowserURL  string          `json:"browser_url"`
	PollURL     string          `json:"poll_url"`
	StatusURL   string          `json:"status_url"`
	ExpiresIn   int             `json:"expires_in"`
	Interval    int             `json:"interval"`
	CliLogin    OnboardCliLogin `json:"cli_login"`
}

type PollOnboardSessionResponse struct {
	Status    string     `json:"status"`
	UserCode  string     `json:"user_code"`
	ExpiresIn int        `json:"expires_in"`
	Interval  int        `json:"interval"`
	OrgName   *string    `json:"org_name"`
	MCP       OnboardMcp `json:"mcp"`
	Error     string     `json:"error,omitempty"`
	Code      string     `json:"code,omitempty"`
}
