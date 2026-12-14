package broker

import (
	"os/exec"
	"strings"
)

// keychainPutCommand builds the `security add-generic-password` write.
// The password flag is given last and without a value, so `security` reads the
// password from stdin (readpassphrase) instead of taking it as an argument.
// That keeps the secret out of the process args where `ps` can see it.
func keychainPutCommand(service, account, secret string) *exec.Cmd {
	cmd := exec.Command("security", "add-generic-password", "-U", "-s", service, "-a", account, "-w")
	cmd.Stdin = strings.NewReader(secret + "\n")
	return cmd
}
