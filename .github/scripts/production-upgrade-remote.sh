#!/usr/bin/env bash
# Runs on the production host as root. Caller exports RELEASE_VERSION.
set -euo pipefail

if [ -z "${RELEASE_VERSION:-}" ]; then
	echo "Missing required environment variable: RELEASE_VERSION" >&2
	exit 1
fi

workdir=$(mktemp -d /tmp/envsync-deploy-install.XXXXXX)
cleanup() { rm -rf "$workdir"; }
trap cleanup EXIT
cd "$workdir"

ok=0
for attempt in 1 2 3 4 5 6; do
	if npm pack "@envsync-cloud/deploy-enterprise@${RELEASE_VERSION}" --registry=https://npm.pkg.github.com; then
		ok=1
		break
	fi
	echo "deploy-enterprise ${RELEASE_VERSION} is not on GitHub Packages yet (attempt ${attempt})" >&2
	sleep 20
done
if [ "$ok" -ne 1 ]; then
	echo "Could not download @envsync-cloud/deploy-enterprise@${RELEASE_VERSION}" >&2
	exit 1
fi

npm install -g ./*.tgz
installed=$(node -p "require('/usr/lib/node_modules/@envsync-cloud/deploy-enterprise/package.json').version")
if [ "$installed" != "$RELEASE_VERSION" ]; then
	echo "Installed deploy CLI ${installed}, expected ${RELEASE_VERSION}" >&2
	exit 1
fi

# Hosted proof checks. Self-host renders stay off unless that deploy env sets a mode.
envsync-deploy-enterprise set-env MINIKMS_DPOP_MODE enforce --force
# Hosted vault writes stay hybrid. The renderer keeps this on the miniKMS service.
envsync-deploy-enterprise set-env MINIKMS_HYBRID_KEM_MODE on --force
# 0.2.0-rc.16 refills at the per-second value. Both stay 200, the previous steady cap.
envsync-deploy-enterprise set-env MINIKMS_RATE_LIMIT_PER_SECOND 200 --force
envsync-deploy-enterprise set-env MINIKMS_RATE_LIMIT_BURST 200 --force
envsync-deploy-enterprise upgrade "$RELEASE_VERSION"

# Releases before the issuer audience change render the API origin. Correct the running service.
issuer=$(python3 - <<'PY'
import pathlib, re
text = pathlib.Path("/etc/envsync/deploy.env").read_text()
match = re.search(r"(?m)^ATRIUM_ISSUER=(.*)$", text)
if not match:
    raise SystemExit(0)
print(match.group(1).strip().strip('"').strip("'").rstrip("/"))
PY
)
if [ -z "$issuer" ]; then
	echo "ATRIUM_ISSUER is missing from deploy.env" >&2
	exit 1
fi
service=$(docker service ls --format '{{.Name}}' | awk '/_minikms$/ {print; exit}')
if [ -z "$service" ]; then
	echo "miniKMS service was not found" >&2
	exit 1
fi
echo "Setting proof audience, hybrid KEM, and rate limit on ${service}"
docker service update --detach=false \
	--env-add "MINIKMS_DPOP_AUDIENCE=${issuer}" \
	--env-add "MINIKMS_HYBRID_KEM_MODE=on" \
	--env-add "MINIKMS_RATE_LIMIT_PER_SECOND=200" \
	--env-add "MINIKMS_RATE_LIMIT_BURST=200" \
	"$service"
