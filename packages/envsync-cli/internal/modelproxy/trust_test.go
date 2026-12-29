package modelproxy

import (
	"strings"
	"testing"
)

func TestTrustResultHelpers(t *testing.T) {
	skipped := skippedTrust("/tmp/ca.pem", "skipped")
	if !skipped.Skipped || !skipped.Hint || skipped.Trusted {
		t.Fatalf("skipped = %#v", skipped)
	}
	failed := failedTrust("/tmp/ca.pem", "failed")
	if failed.Trusted || failed.Skipped || !failed.Hint {
		t.Fatalf("failed = %#v", failed)
	}
	ok := trustedResult("/tmp/ca.pem", "trusted")
	if !ok.Trusted || ok.Hint {
		t.Fatalf("trusted = %#v", ok)
	}
	hint := linuxTrustHint("/tmp/ca.pem")
	if !strings.Contains(hint, "NODE_EXTRA_CA_CERTS") || !strings.Contains(hint, "'/tmp/ca.pem'") {
		t.Fatalf("hint = %q", hint)
	}
	spaced := linuxTrustHint("/home/ada/Application Support/ca.pem")
	if !strings.Contains(spaced, "'/home/ada/Application Support/ca.pem'") {
		t.Fatalf("spaced hint = %q", spaced)
	}
	quoted := linuxTrustHint(`/tmp/it's/ca.pem`)
	if !strings.Contains(quoted, `'/tmp/it'"'"'s/ca.pem'`) {
		t.Fatalf("quoted hint = %q", quoted)
	}
}
