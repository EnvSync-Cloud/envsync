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
inspectfile=$(mktemp)
chmod 600 "$envfile" "$inspectfile"
cleanup() {
	rm -f "$envfile" "$inspectfile" /tmp/minikms-wrap-member-keys
}
trap cleanup EXIT

docker inspect --format '{{json .Config.Env}}' "$cid" > "$inspectfile"
python3 - "$envfile" "$inspectfile" <<'PY'
import json, sys
allowed = {
    "MINIKMS_DB_URL",
    "MINIKMS_ROOT_KEY",
    "MINIKMS_ROOT_KEY_FILE",
    "MINIKMS_HKDF_SALT",
}
dest, source = sys.argv[1], sys.argv[2]
with open(source, encoding="utf-8") as handle:
    raw = handle.read()
lines = []
for item in json.loads(raw):
    key, sep, value = item.partition("=")
    if sep and key in allowed:
        lines.append(key + "=" + value)
if not any(line.startswith("MINIKMS_DB_URL=") for line in lines):
    raise SystemExit("database setting was not found")
if not any(line.startswith("MINIKMS_ROOT_KEY") for line in lines):
    raise SystemExit("root key setting was not found")
with open(dest, "w", encoding="utf-8") as handle:
    handle.write("\n".join(lines) + "\n")
PY

mounts=$(docker inspect --format '{{range .Mounts}}{{println .Source .Destination}}{{end}}' "$cid")
mount_args=()
while read -r source dest; do
	[ -n "${source:-}" ] || continue
	mount_args+=(-v "${source}:${dest}:ro")
done <<< "$mounts"

keyfile=$(python3 - "$envfile" <<'PY'
import sys
path = ""
with open(sys.argv[1], encoding="utf-8") as handle:
    for line in handle:
        if line.startswith("MINIKMS_ROOT_KEY_FILE="):
            path = line.split("=", 1)[1].strip()
if path:
    print(path)
PY
)
keycopy=""
if [ -n "$keyfile" ]; then
	keycopy=$(mktemp)
	chmod 600 "$keycopy"
	docker cp "${cid}:${keyfile}" "$keycopy"
	mount_args+=(-v "${keycopy}:${keyfile}:ro")
fi

image=$(docker inspect --format '{{.Config.Image}}' "$cid")
errfile=$(mktemp)
chmod 600 "$errfile"
trap 'rm -f "$envfile" "$inspectfile" "$errfile" "$keycopy" /tmp/minikms-wrap-member-keys' EXIT
set +e
docker run --rm \
	--network "container:${cid}" \
	--env-file "$envfile" \
	"${mount_args[@]}" \
	-v /tmp/minikms-wrap-member-keys:/wrap:ro \
	--user 0 \
	--entrypoint /wrap \
	"$image" --confirm 2>"$errfile"
status=$?
set -e
sed -E 's#(postgres(ql)?://)[^[:space:]]+#\1redacted#g' "$errfile" >&2
if [ "$status" -ne 0 ]; then
	echo "member-key dry run failed" >&2
	exit "$status"
fi
