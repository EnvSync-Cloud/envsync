#!/usr/bin/env bash
# Read-only dry run. Prints counts only. Does not update rows.
set -euo pipefail
umask 077

cid=$(docker ps -q --filter name=envsync_minikms | head -n 1)
if [ -z "$cid" ]; then
	echo "miniKMS container was not found" >&2
	exit 1
fi

envfile=$(mktemp)
chmod 600 "$envfile"
cleanup() {
	rm -f "$envfile" /tmp/minikms-wrap-member-keys
}
trap cleanup EXIT

docker inspect --format '{{json .Config.Env}}' "$cid" | python3 - "$envfile" <<'PY'
import json, sys
allowed = {
    "MINIKMS_DB_URL",
    "MINIKMS_ROOT_KEY",
    "MINIKMS_ROOT_KEY_FILE",
    "MINIKMS_HKDF_SALT",
}
raw = sys.stdin.read()
dest = sys.argv[1]
lines = []
for item in json.loads(raw):
    key, sep, value = item.partition("=")
    if sep and key in allowed:
        lines.append(key + "=" + value)
with open(dest, "w", encoding="utf-8") as handle:
    handle.write("\n".join(lines) + "\n")
PY

mounts=$(docker inspect --format '{{range .Mounts}}{{println .Source .Destination}}{{end}}' "$cid")
mount_args=()
while read -r source dest; do
	[ -n "${source:-}" ] || continue
	mount_args+=(-v "${source}:${dest}:ro")
done <<< "$mounts"

image=$(docker inspect --format '{{.Config.Image}}' "$cid")
errfile=$(mktemp)
chmod 600 "$errfile"
trap 'rm -f "$envfile" "$errfile" /tmp/minikms-wrap-member-keys' EXIT
set +e
docker run --rm \
	--network "container:${cid}" \
	--env-file "$envfile" \
	"${mount_args[@]}" \
	-v /tmp/minikms-wrap-member-keys:/wrap:ro \
	--user 0 \
	--entrypoint /wrap \
	"$image" 2>"$errfile"
status=$?
set -e
sed -E 's#(postgres(ql)?://)[^[:space:]]+#\1redacted#g' "$errfile" >&2
if [ "$status" -ne 0 ]; then
	echo "member-key dry run failed" >&2
	exit "$status"
fi
