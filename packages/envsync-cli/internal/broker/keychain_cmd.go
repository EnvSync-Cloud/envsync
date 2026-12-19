package broker

import (
	"encoding/hex"
	"fmt"
	"io"
	"os/exec"
	"strings"
)

// securityBin is absolute so a PATH entry named security cannot see the secret.
const securityBin = "/usr/bin/security"

// keychainPutCommand builds a `security -i` write.
// The secret is hex on stdin, never in argv. `security -w` prompts on the
// controlling terminal and, with no terminal, stores an empty password and
// exits 0.
func keychainPutCommand(service, account, secret, keychainPath string) (*exec.Cmd, error) {
	if keychainControl(service) || keychainControl(account) || keychainControl(keychainPath) {
		return nil, fmt.Errorf("keychain name contains a control character")
	}
	encoded := hex.EncodeToString([]byte(secret))
	var line strings.Builder
	line.WriteString("add-generic-password -U -s ")
	line.WriteString(quoteSecurity(service))
	line.WriteString(" -a ")
	line.WriteString(quoteSecurity(account))
	line.WriteString(" -X ")
	line.WriteString(quoteSecurity(encoded))
	if keychainPath != "" {
		line.WriteByte(' ')
		line.WriteString(quoteSecurity(keychainPath))
	}
	line.WriteByte('\n')
	cmd := exec.Command(securityBin, "-i")
	cmd.Stdin = strings.NewReader(line.String())
	// A rejected command echoes the hex line. Drop both streams.
	cmd.Stdout = io.Discard
	cmd.Stderr = io.Discard
	return cmd, nil
}

func keychainControl(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] < 0x20 || s[i] == 0x7f {
			return true
		}
	}
	return false
}

func quoteSecurity(s string) string {
	var b strings.Builder
	b.Grow(len(s) + 2)
	b.WriteByte('"')
	for i := 0; i < len(s); i++ {
		if s[i] == '\\' || s[i] == '"' {
			b.WriteByte('\\')
		}
		b.WriteByte(s[i])
	}
	b.WriteByte('"')
	return b.String()
}

// secretStored reports whether find-generic-password printed secret.
// Non-printable values come back as hex. A printable value is compared raw,
// so a secret that is itself hex is not decoded.
func secretStored(secret, got string) bool {
	if got == secret {
		return true
	}
	decoded, err := hex.DecodeString(got)
	return err == nil && string(decoded) == secret
}
