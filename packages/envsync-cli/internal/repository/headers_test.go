package repository

import (
	"net/http"
	"testing"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/config"
)

func TestApplyRequestHeadersSetsOrgId(t *testing.T) {
	headers := http.Header{}
	applyRequestHeaders(headers, config.AppConfig{
		AuthConfig: config.AuthConfig{OrgID: " org-99 "},
	}, "auth")

	if got := headers.Get("X-EnvSync-Org-Id"); got != "org-99" {
		t.Fatalf("X-EnvSync-Org-Id = %q, want org-99", got)
	}
	if got := headers.Get("X-CLI-CMD"); got != "auth" {
		t.Fatalf("X-CLI-CMD = %q, want auth", got)
	}
	if got := headers.Get("Content-Type"); got != "application/json" {
		t.Fatalf("Content-Type = %q", got)
	}
}

func TestApplyRequestHeadersOmitsEmptyOrgId(t *testing.T) {
	headers := http.Header{}
	applyRequestHeaders(headers, config.AppConfig{}, "whoami")
	if got := headers.Get("X-EnvSync-Org-Id"); got != "" {
		t.Fatalf("unexpected X-EnvSync-Org-Id %q", got)
	}
}
