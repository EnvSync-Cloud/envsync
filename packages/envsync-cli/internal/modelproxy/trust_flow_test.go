package modelproxy

import (
	"crypto/sha1"
	"crypto/x509"
	"encoding/hex"
	"errors"
	"os"
	"strings"
	"testing"
)

func TestDarwinTrustRequiresTrustEvaluation(t *testing.T) {
	dir := t.TempDir()
	current, err := EnsureMaterial(dir)
	if err != nil {
		t.Fatal(err)
	}
	previous, err := EnsureMaterial(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}

	t.Run("present and trusted", func(t *testing.T) {
		var added bool
		result := trustRootDarwin(current.CACertPath, func(args ...string) ([]byte, error) {
			switch args[0] {
			case "find-certificate":
				return current.CAPEM, nil
			case "verify-cert":
				return nil, nil
			case "add-trusted-cert":
				added = true
				return nil, nil
			default:
				return nil, errors.New(args[0])
			}
		})
		if !result.Trusted || result.Skipped || added {
			t.Fatalf("result=%#v added=%v", result, added)
		}
	})

	t.Run("present without trust", func(t *testing.T) {
		var added bool
		result := trustRootDarwin(current.CACertPath, func(args ...string) ([]byte, error) {
			switch args[0] {
			case "find-certificate":
				return current.CAPEM, nil
			case "verify-cert":
				return nil, errors.New("not trusted")
			case "add-trusted-cert":
				added = true
				return nil, nil
			default:
				return nil, errors.New(args[0])
			}
		})
		if !result.Trusted || !added {
			t.Fatalf("result=%#v added=%v", result, added)
		}
	})

	t.Run("previous ca does not satisfy current", func(t *testing.T) {
		var added bool
		result := trustRootDarwin(current.CACertPath, func(args ...string) ([]byte, error) {
			switch args[0] {
			case "find-certificate":
				return previous.CAPEM, nil
			case "verify-cert":
				t.Fatal("verify-cert ran for a different certificate")
				return nil, nil
			case "add-trusted-cert":
				added = true
				if args[len(args)-1] != current.CACertPath {
					t.Fatalf("installed %q", args[len(args)-1])
				}
				return nil, nil
			default:
				return nil, errors.New(args[0])
			}
		})
		if !result.Trusted || !added {
			t.Fatalf("result=%#v added=%v", result, added)
		}
	})
}

func TestLinuxTrustStaysUserScoped(t *testing.T) {
	dir := t.TempDir()
	mat, err := EnsureMaterial(dir)
	if err != nil {
		t.Fatal(err)
	}
	other, err := EnsureMaterial(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}

	t.Run("skips when certutil is missing", func(t *testing.T) {
		var commands []string
		result := trustRootLinux(mat.CACertPath, linuxTrustDeps{
			home:     t.TempDir(),
			lookPath: func(string) bool { return false },
			run: func(args ...string) ([]byte, error) {
				commands = append(commands, strings.Join(args, " "))
				return nil, nil
			},
		})
		if !result.Skipped || result.Trusted || len(commands) != 0 {
			t.Fatalf("result=%#v commands=%v", result, commands)
		}
	})

	t.Run("installs into the user nss db", func(t *testing.T) {
		var commands []string
		result := trustRootLinux(mat.CACertPath, linuxTrustDeps{
			home:     t.TempDir(),
			lookPath: func(name string) bool { return name == "certutil" },
			run: func(args ...string) ([]byte, error) {
				command := strings.Join(args, " ")
				commands = append(commands, command)
				if strings.Contains(command, "-N") || strings.Contains(command, "-A") || strings.Contains(command, "-D") {
					return nil, nil
				}
				return nil, errors.New("missing")
			},
			mkdirAll: os.MkdirAll,
		})
		if !result.Trusted || result.Skipped {
			t.Fatalf("result=%#v commands=%v", result, commands)
		}
		for _, command := range commands {
			if strings.Contains(command, "/usr/local/share") || strings.Contains(command, "update-ca-certificates") || strings.Contains(command, "update-ca-trust") || strings.HasPrefix(command, "trust ") {
				t.Fatalf("system trust command: %s", command)
			}
		}
		joined := strings.Join(commands, "\n")
		if !strings.Contains(joined, "-A") || !strings.Contains(joined, "sql:") {
			t.Fatalf("commands = %s", joined)
		}
	})

	t.Run("replaces a different certificate with the same name", func(t *testing.T) {
		var added bool
		result := trustRootLinux(mat.CACertPath, linuxTrustDeps{
			home:     t.TempDir(),
			lookPath: func(string) bool { return true },
			run: func(args ...string) ([]byte, error) {
				joined := strings.Join(args, " ")
				switch {
				case strings.Contains(joined, "-L") && strings.Contains(joined, "-a"):
					return other.CAPEM, nil
				case strings.Contains(joined, "-L"):
					return []byte("NSS db"), nil
				case strings.Contains(joined, "-D"):
					return nil, nil
				case strings.Contains(joined, "-A"):
					added = true
					return nil, nil
				default:
					return nil, errors.New(joined)
				}
			},
		})
		if !result.Trusted || !added {
			t.Fatalf("result=%#v added=%v", result, added)
		}
	})
}

func TestWindowsTrustMatchesCertificateHash(t *testing.T) {
	dir := t.TempDir()
	current, err := EnsureMaterial(dir)
	if err != nil {
		t.Fatal(err)
	}
	previous, err := EnsureMaterial(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}

	t.Run("previous certificate is not current", func(t *testing.T) {
		var added bool
		result := trustRootWindows(current.CACertPath, func(args ...string) ([]byte, error) {
			if len(args) >= 3 && args[2] == "-store" {
				return []byte(certutilDump(previous.CACert)), nil
			}
			if len(args) >= 3 && args[2] == "-addstore" {
				added = true
				if args[len(args)-1] != current.CACertPath {
					t.Fatalf("added %q", args[len(args)-1])
				}
				return []byte("CertUtil: -addstore command completed successfully."), nil
			}
			return nil, errors.New(strings.Join(args, " "))
		})
		if !result.Trusted || !added {
			t.Fatalf("result=%#v added=%v", result, added)
		}
	})

	t.Run("current hash is already trusted", func(t *testing.T) {
		var added bool
		result := trustRootWindows(current.CACertPath, func(args ...string) ([]byte, error) {
			if len(args) >= 3 && args[2] == "-store" {
				return []byte(certutilDump(previous.CACert) + certutilDump(current.CACert)), nil
			}
			added = true
			return nil, nil
		})
		if !result.Trusted || added {
			t.Fatalf("result=%#v added=%v", result, added)
		}
	})
}

func certutilDump(cert *x509.Certificate) string {
	sum := sha1.Sum(cert.Raw)
	var parts []string
	encoded := hex.EncodeToString(sum[:])
	for i := 0; i < len(encoded); i += 2 {
		parts = append(parts, encoded[i:i+2])
	}
	return "Subject: CN=" + caCommonName + "\nCert Hash(sha1): " + strings.Join(parts, " ") + "\n"
}
