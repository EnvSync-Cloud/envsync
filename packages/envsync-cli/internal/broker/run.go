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
// Proxy variables point only at the broker. The EnvSync access token is not copied.
// The CA file is the system bundle with the broker CA appended, so the child
// can reach both public https sites and the brokered host.
func ChildEnv(base []string, values map[string]string, proxyURL, caFile string) []string {
	skip := map[string]struct{}{}
	for _, name := range []string{
		"HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy",
		"SSL_CERT_FILE", "NODE_EXTRA_CA_CERTS", "REQUESTS_CA_BUNDLE",
		"ENVSYNC_ACCESS_TOKEN", "ENVSYNC_TOKEN",
	} {
		skip[name] = struct{}{}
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
	out = append(out,
		"HTTP_PROXY="+proxyURL,
		"HTTPS_PROXY="+proxyURL,
		"ALL_PROXY="+proxyURL,
		"http_proxy="+proxyURL,
		"https_proxy="+proxyURL,
		"all_proxy="+proxyURL,
	)
	if caFile != "" {
		out = append(out,
			"SSL_CERT_FILE="+caFile,
			"NODE_EXTRA_CA_CERTS="+caFile,
			"REQUESTS_CA_BUNDLE="+caFile,
		)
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
