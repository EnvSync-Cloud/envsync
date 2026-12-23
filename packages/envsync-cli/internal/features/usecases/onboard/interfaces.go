package onboard

import "context"

type Options struct {
	Email     string
	NoBrowser bool
	NoWait    bool
	Force     bool
	JSON      bool
	Timeout   int // seconds; 0 uses the session expires_in
}

type CompleteOptions struct {
	SessionID  string
	PollSecret string
	DeviceCode string
	ClientID   string
	TokenURL   string
	UserCode   string
	JSON       bool
	Timeout    int
}

const DefaultMCPURL = "https://mcp.envsync.cloud"

type MCPInfo struct {
	URL       string `json:"url"`
	Transport string `json:"transport"`
	Auth      string `json:"auth"`
}

func DefaultMCP() *MCPInfo {
	return &MCPInfo{
		URL:       DefaultMCPURL,
		Transport: "streamable-http",
		Auth:      "oauth_browser",
	}
}

func MCPFromPoll(url, transport string) *MCPInfo {
	mcp := DefaultMCP()
	if url != "" {
		mcp.URL = url
	}
	if transport != "" {
		mcp.Transport = transport
	}
	return mcp
}

type CliLoginInfo struct {
	DeviceCode              string `json:"device_code"`
	UserCode                string `json:"user_code"`
	VerificationURIComplete string `json:"verification_uri_complete"`
	ExpiresIn               int    `json:"expires_in"`
	Interval                int    `json:"interval"`
	ClientID                string `json:"client_id"`
	TokenURL                string `json:"token_url"`
}

type Response struct {
	Success    bool          `json:"success"`
	Message    string        `json:"message"`
	SessionID  string        `json:"session_id,omitempty"`
	PollSecret string        `json:"poll_secret,omitempty"`
	UserCode   string        `json:"user_code,omitempty"`
	BrowserURL string        `json:"browser_url,omitempty"`
	ExpiresIn  int           `json:"expires_in,omitempty"`
	Status     string        `json:"status,omitempty"`
	OrgName    string        `json:"org_name,omitempty"`
	CliLogin   *CliLoginInfo `json:"cli_login,omitempty"`
	MCP        *MCPInfo      `json:"mcp,omitempty"`
}

type UseCase interface {
	Execute(ctx context.Context, opts Options) (*Response, error)
	Complete(ctx context.Context, opts CompleteOptions) (*Response, error)
}
