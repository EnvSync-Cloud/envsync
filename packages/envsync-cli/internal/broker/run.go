package broker

import (
	"context"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strings"
)

// ChildEnv builds the child environment. Access-tree env names are included.
// When the proxy is on, proxy variables point only at the broker and the CA
// file is the system bundle with the broker CA appended, so the child can
// reach both public https sites and the brokered host. When the proxy is off,
// no proxy or CA variable is touched. The EnvSync access token is not copied.
// mcpConfig, when set, is the session mcpServers file path (ENVSYNC_MCP_CONFIG).
// A parent ENVSYNC_MCP_CONFIG is always dropped so a previous session cannot leak.
func ChildEnv(base []string, values map[string]string, proxyURL, caFile string, mcpConfig ...string) []string {
	skip := map[string]struct{}{
		"ENVSYNC_ACCESS_TOKEN": {},
		"ENVSYNC_TOKEN":        {},
		mcpConfigEnv:           {},
	}
	if proxyURL != "" {
		for _, name := range []string{
			"HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY",
			"http_proxy", "https_proxy", "all_proxy", "no_proxy",
		} {
			skip[name] = struct{}{}
		}
	}
	if caFile != "" {
		for _, name := range []string{"SSL_CERT_FILE", "NODE_EXTRA_CA_CERTS", "REQUESTS_CA_BUNDLE"} {
			skip[name] = struct{}{}
		}
	}
	for name := range values {
		skip[name] = struct{}{}
	}
	out := make([]string, 0, len(base)+len(values)+8)
	for _, item := range base {
		name, _, ok := strings.Cut(item, "=")
		if !ok {
			continue
		}
		if _, drop := skip[name]; drop {
			continue
		}
		out = append(out, item)
	}
	for name, value := range values {
		out = append(out, name+"="+value)
	}
	if proxyURL != "" {
		const loopbackNoProxy = "127.0.0.1,localhost,::1"
		out = append(out,
			"HTTP_PROXY="+proxyURL,
			"HTTPS_PROXY="+proxyURL,
			"ALL_PROXY="+proxyURL,
			"NO_PROXY="+loopbackNoProxy,
			"http_proxy="+proxyURL,
			"https_proxy="+proxyURL,
			"all_proxy="+proxyURL,
			"no_proxy="+loopbackNoProxy,
		)
	}
	if caFile != "" {
		out = append(out,
			"SSL_CERT_FILE="+caFile,
			"NODE_EXTRA_CA_CERTS="+caFile,
			"REQUESTS_CA_BUNDLE="+caFile,
		)
	}
	if len(mcpConfig) > 0 && mcpConfig[0] != "" {
		out = append(out, mcpConfigEnv+"="+mcpConfig[0])
	}
	return out
}

func RunChild(ctx context.Context, argv []string, env []string, stdout, stderr io.Writer) error {
	if len(argv) == 0 || argv[0] == "" {
		return fmt.Errorf("a command is required after --")
	}
	cmd := exec.CommandContext(ctx, argv[0], argv[1:]...)
	cmd.Env = env
	cmd.Stdin = os.Stdin
	cmd.Stdout = stdout
	cmd.Stderr = stderr
	return cmd.Run()
}
