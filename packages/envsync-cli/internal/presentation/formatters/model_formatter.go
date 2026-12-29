package formatters

import (
	"fmt"
	"io"
	"strings"
	"text/tabwriter"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/domain"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/presentation/style"
)

type ModelFormatter struct {
	*BaseFormatter
}

func NewModelFormatter() *ModelFormatter {
	return &ModelFormatter{BaseFormatter: NewBaseFormatter()}
}

func (f *ModelFormatter) FormatListTable(writer io.Writer, rows []domain.ModelProvider) error {
	if len(rows) == 0 {
		_, err := writer.Write([]byte("No Model Proxy providers are configured in this organization.\n"))
		return err
	}

	w := tabwriter.NewWriter(writer, 0, 0, 2, ' ', 0)
	fmt.Fprintln(w, "NAME\tID\tPROVIDER\tMODELS\tBASE URL\tSTATUS")
	fmt.Fprintln(w, "----\t--\t--------\t------\t--------\t------")
	for _, row := range rows {
		models := strings.Join(row.AllowedModels, ", ")
		if models == "" {
			models = "-"
		}
		base := row.BaseURL
		if base == "" {
			base = "-"
		}
		fmt.Fprintf(w, "%s\t%s\t%s\t%s\t%s\t%s\n", row.Name, row.ID, row.Provider, models, base, row.Status)
	}
	return w.Flush()
}

// UpBanner is the copy-pasteable startup text for `envsync model up`.
type UpBanner struct {
	ListenURL    string
	ProviderName string
	ProviderType string
	CAPath       string
	TrustStatus  string
	TrustHint    bool
}

func (f *ModelFormatter) FormatUpBanner(writer io.Writer, b UpBanner) error {
	var sb strings.Builder
	sb.WriteString("EnvSync local Model Proxy\n\n")
	sb.WriteString(fmt.Sprintf("Provider:  %s (%s)\n", b.ProviderName, b.ProviderType))
	sb.WriteString(fmt.Sprintf("Listen:    %s\n", b.ListenURL))
	sb.WriteString(fmt.Sprintf("CA:        %s\n", b.CAPath))
	sb.WriteString(fmt.Sprintf("Trust:     %s\n\n", b.TrustStatus))
	sb.WriteString("Routes:\n")
	sb.WriteString(fmt.Sprintf("  OpenAI-compatible  %s/v1\n", b.ListenURL))
	sb.WriteString(fmt.Sprintf("  Anthropic          %s/anthropic\n", b.ListenURL))
	sb.WriteString(fmt.Sprintf("  Generic            %s/model\n", b.ListenURL))
	sb.WriteString(fmt.Sprintf("  Health             %s/healthz\n\n", b.ListenURL))
	sb.WriteString(fmt.Sprintf("export OPENAI_BASE_URL=%s/v1\n", b.ListenURL))
	sb.WriteString(fmt.Sprintf("export ANTHROPIC_BASE_URL=%s/anthropic\n", b.ListenURL))
	if b.TrustHint {
		sb.WriteString("\nThe OS keychain was not updated. Point TLS clients at the CA:\n")
		quotedCA := posixSingleQuote(b.CAPath)
		sb.WriteString(fmt.Sprintf("  export NODE_EXTRA_CA_CERTS=%s\n", quotedCA))
		sb.WriteString(fmt.Sprintf("  export SSL_CERT_FILE=%s\n", quotedCA))
	}
	sb.WriteString("\nPress Ctrl+C to stop.\n")

	_, err := writer.Write([]byte(style.Render(style.BoxStyle, sb.String())))
	return err
}

// posixSingleQuote wraps a path for a POSIX shell. The default CA path contains
// spaces, and a single quote inside the path must not end the quoted string.
func posixSingleQuote(value string) string {
	return "'" + strings.ReplaceAll(value, "'", `'"'"'`) + "'"
}

func (f *ModelFormatter) FormatUpJSON(writer io.Writer, b UpBanner) error {
	payload := map[string]any{
		"provider":            b.ProviderName,
		"provider_type":       b.ProviderType,
		"listen":              b.ListenURL,
		"openai_base_url":     b.ListenURL + "/v1",
		"anthropic_base_url":  b.ListenURL + "/anthropic",
		"model_base_url":      b.ListenURL + "/model",
		"health":              b.ListenURL + "/healthz",
		"ca_path":             b.CAPath,
		"trust":               b.TrustStatus,
		"trust_hint":          b.TrustHint,
		"node_extra_ca_certs": b.CAPath,
		"ssl_cert_file":       b.CAPath,
	}
	return f.FormatJSON(writer, payload)
}
