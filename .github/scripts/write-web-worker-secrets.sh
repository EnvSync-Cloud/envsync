#!/usr/bin/env bash
# Write the JSON file for `wrangler --secrets-file`. Values stay in the environment.
set -euo pipefail

out="${1:?path to the secrets file}"
umask 077

python3 - "$out" <<'PY'
import json
import os
import sys

out = sys.argv[1]
session = os.environ.get("ENVSYNC_WEB_SESSION_SECRET", "")
if len(session) < 32:
    print(
        "ENVSYNC_WEB_SESSION_SECRET must be set to 32 characters or more.",
        file=sys.stderr,
    )
    raise SystemExit(1)

secrets = {"WEB_SESSION_SECRET": session}
for source, name in (
    ("ENVSYNC_POSTHOG_KEY", "POSTHOG_KEY"),
    ("ENVSYNC_HYPERDX_API_KEY", "HYPERDX_API_KEY"),
):
    value = os.environ.get(source, "")
    if value:
        secrets[name] = value

with open(out, "w", encoding="utf-8") as handle:
    json.dump(secrets, handle)
    handle.write("\n")
PY
