#!/usr/bin/env bash
# Build the wrap command and run a read-only dry run on the production host.
set -euo pipefail

require() {
	local name="$1"
	if [ -z "${!name:-}" ]; then
		echo "Missing required environment variable: ${name}" >&2
		exit 1
	fi
}

require PROD_SSH_HOST
require PROD_SSH_USER
require PROD_SSH_KEY_FILE

script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
repo_root=$(cd "${script_dir}/../.." && pwd)
remote_script="${script_dir}/production-member-key-dry-run-remote.sh"
chmod 600 "$PROD_SSH_KEY_FILE"

ssh_base=(
	ssh
	-o BatchMode=yes
	-o StrictHostKeyChecking=accept-new
	-o ServerAliveInterval=30
	-o ServerAliveCountMax=40
	-i "$PROD_SSH_KEY_FILE"
	"${PROD_SSH_USER}@${PROD_SSH_HOST}"
)

arch=$("${ssh_base[@]}" uname -m)
case "$arch" in
	aarch64 | arm64) goarch=arm64 ;;
	x86_64 | amd64) goarch=amd64 ;;
	*)
		echo "Unsupported host architecture" >&2
		exit 1
		;;
esac

binary="${RUNNER_TEMP:-/tmp}/minikms-wrap-member-keys"
CGO_ENABLED=0 GOOS=linux GOARCH="$goarch" go build -C "${repo_root}/minikms" -o "$binary" ./cmd/minikms-wrap-member-keys

scp \
	-o BatchMode=yes \
	-o StrictHostKeyChecking=accept-new \
	-i "$PROD_SSH_KEY_FILE" \
	"$binary" \
	"${PROD_SSH_USER}@${PROD_SSH_HOST}:/tmp/minikms-wrap-member-keys"

"${ssh_base[@]}" "sudo -n bash -s" < "$remote_script"
