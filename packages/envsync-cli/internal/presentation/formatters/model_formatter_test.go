package formatters

import (
	"bytes"
	"encoding/json"
	"strings"
	"testing"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/domain"
)

func TestFormatListTable(t *testing.T) {
	f := NewModelFormatter()
	var buf bytes.Buffer
	err := f.FormatListTable(&buf, []domain.ModelProvider{
		{
			ID:            "gw-1",
			Name:          "openai-rearch-model",
			Provider:      "openai",
			AllowedModels: []string{"gpt-4o-mini", "gpt-4o"},
			BaseURL:       "https://api.openai.com/v1",
			Status:        "default",
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	out := buf.String()
	for _, want := range []string{"NAME", "openai-rearch-model", "gw-1", "openai", "gpt-4o-mini", "default"} {
		if !strings.Contains(out, want) {
			t.Errorf("table missing %q in %q", want, out)
		}
	}

	buf.Reset()
	if err := f.FormatListTable(&buf, nil); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(buf.String(), "No Model Proxy providers") {
		t.Fatalf("empty = %q", buf.String())
	}
}

func TestFormatUpBannerAndJSON(t *testing.T) {
	f := NewModelFormatter()
	banner := UpBanner{
		ListenURL:    "https://localhost:14447",
		ProviderName: "openai-rearch-model",
		ProviderType: "openai",
		CAPath:       "/tmp/ca.pem",
		TrustStatus:  "skipped (--no-trust)",
		TrustHint:    true,
	}
	var buf bytes.Buffer
	if err := f.FormatUpBanner(&buf, banner); err != nil {
		t.Fatal(err)
	}
	out := buf.String()
	for _, want := range []string{
		"https://localhost:14447/v1",
		"https://localhost:14447/anthropic",
		"https://localhost:14447/model",
		"OPENAI_BASE_URL=https://localhost:14447/v1",
		"ANTHROPIC_BASE_URL=https://localhost:14447/anthropic",
		"NODE_EXTRA_CA_CERTS='/tmp/ca.pem'",
		"SSL_CERT_FILE='/tmp/ca.pem'",
	} {
		if !strings.Contains(out, want) {
			t.Errorf("banner missing %q", want)
		}
	}

	buf.Reset()
	if err := f.FormatUpJSON(&buf, banner); err != nil {
		t.Fatal(err)
	}
	var payload map[string]any
	if err := json.Unmarshal(buf.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if payload["openai_base_url"] != "https://localhost:14447/v1" {
		t.Fatalf("json = %s", buf.String())
	}

	buf.Reset()
	banner.CAPath = `/Users/ada/Library/Application Support/envsync/certs/it's-ca.pem`
	if err := f.FormatUpBanner(&buf, banner); err != nil {
		t.Fatal(err)
	}
	out = buf.String()
	for _, want := range []string{
		"NODE_EXTRA_CA_CERTS='/Users/ada/Library/Application Support/envsync/certs/it'\"'\"'s-ca.pem'",
		"SSL_CERT_FILE='/Users/ada/Library/Application Support/envsync/certs/it'\"'\"'s-ca.pem'",
	} {
		if !strings.Contains(out, want) {
			t.Errorf("banner missing %q in %q", want, out)
		}
	}
}
