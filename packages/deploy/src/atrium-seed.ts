// Optional scopes the deploy document grants. Atrium only keeps a requested
// scope when the client lists it and the catalog contains it. Identity scopes
// stay on `scopes`; these are the checkbox scopes.
export const ATRIUM_SCOPE_CATALOG = [
	{ name: "token_vault", label: "Provide agent access to Token Vault" },
	{ name: "step_up", label: "Step up for five minutes" },
] as const;

export const ATRIUM_WEB_OPTIONAL_SCOPES = ["step_up"] as const;
export const ATRIUM_CLI_OPTIONAL_SCOPES = ["token_vault"] as const;

const ATRIUM_SUPPORTED_SCOPE_NAMES = [
	"openid",
	"profile",
	"email",
	"address",
	"phone",
	"offline_access",
	...ATRIUM_SCOPE_CATALOG.map(scope => scope.name),
] as const;

export function atriumSupportedScopeLines(): string[] {
	return ATRIUM_SUPPORTED_SCOPE_NAMES.map(name => `    - ${name}`);
}

export function atriumOptionalScopeLines(quote: (value: string) => string): string[] {
	return ATRIUM_SCOPE_CATALOG.flatMap(scope => [
		`    - name: ${scope.name}`,
		`      label: ${quote(scope.label)}`,
	]);
}

function shellQuote(value: string): string {
	if (!/^[A-Za-z0-9:._ -]+$/.test(value)) {
		throw new Error(`Refusing to embed an unsafe Atrium seed value: ${value}`);
	}
	return `'${value}'`;
}

function scopeArgs(scopes: readonly string[]): string {
	return scopes.map(scope => ` ${shellQuote(scope)}`).join("");
}

// The seed container is curl + a POSIX shell. This script is the container
// command, so it cannot assume jq or python. ATRIUM_* overrides exist so tests
// can point the same script at a mock.
const ATRIUM_SEED_HEADER = String.raw`
set -eu
# An existing web client used to stop this job before restore. Restore with
# force replaces the live client secret and redirect URIs, so an upgrade merges
# optional scopes instead. Atrium's client PUT clears DPoP when that boolean is
# omitted, so the current value is sent back and nothing else is replaced.
base=$(printenv ATRIUM_BASE_URL || true)
if [ -z "$base" ]; then base="http://atrium:8080"; fi
clients_file=$(printenv ATRIUM_CLIENTS_FILE || true)
if [ -z "$clients_file" ]; then clients_file="/clients.json"; fi
work=$(printenv ATRIUM_SEED_WORKDIR || true)
if [ -z "$work" ]; then work="/tmp"; fi
mkdir -p "$work"

json_raw() {
  awk -v want="$2" '
    function skip_ws(s, i, n,    c) {
      while (i <= n) {
        c = substr(s, i, 1)
        if (c != " " && c != "\n" && c != "\r" && c != "\t") return i
        i++
      }
      return i
    }
    function read_string_end(s, i, n,    c, esc) {
      i++
      esc = 0
      while (i <= n) {
        c = substr(s, i, 1)
        if (esc) { esc = 0; i++; continue }
        if (c == "\\") { esc = 1; i++; continue }
        if (c == "\"") return i + 1
        i++
      }
      return i
    }
    function read_value_end(s, i, n,    c, depth, instr, esc) {
      c = substr(s, i, 1)
      if (c == "\"") return read_string_end(s, i, n)
      if (c != "{" && c != "[") {
        while (i <= n) {
          c = substr(s, i, 1)
          if (c == "," || c == "}" || c == "]" || c == " " || c == "\n" || c == "\r" || c == "\t") return i
          i++
        }
        return i
      }
      depth = 0
      instr = 0
      esc = 0
      while (i <= n) {
        c = substr(s, i, 1)
        if (instr) {
          if (esc) esc = 0
          else if (c == "\\") esc = 1
          else if (c == "\"") instr = 0
          i++
          continue
        }
        if (c == "\"") { instr = 1; i++; continue }
        if (c == "{" || c == "[") depth++
        else if (c == "}" || c == "]") {
          depth--
          i++
          if (depth == 0) return i
          continue
        }
        i++
      }
      return i
    }
    function top_value(s, name,    n, i, c, key, ks, vs) {
      n = length(s)
      i = skip_ws(s, 1, n)
      if (substr(s, i, 1) != "{") return ""
      i++
      while (i <= n) {
        i = skip_ws(s, i, n)
        if (i > n) return ""
        c = substr(s, i, 1)
        if (c == "}") return ""
        if (c == ",") { i++; continue }
        if (c != "\"") return ""
        ks = i
        i = read_string_end(s, i, n)
        key = substr(s, ks + 1, i - ks - 2)
        i = skip_ws(s, i, n)
        if (substr(s, i, 1) != ":") return ""
        i++
        i = skip_ws(s, i, n)
        vs = i
        i = read_value_end(s, i, n)
        if (key == name) return substr(s, vs, i - vs)
      }
      return ""
    }
    { src = src $0 "\n" }
    END { printf "%s", top_value(src, want) }
  ' "$1"
}

json_array_items() {
  raw=$(json_raw "$1" "$2")
  if [ -z "$raw" ] || [ "$raw" = "null" ]; then
    return 0
  fi
  printf '%s' "$raw" | awk '
    function hexbyte(h,    i, c, v) {
      v = 0
      for (i = 1; i <= length(h); i++) {
        c = substr(h, i, 1)
        v *= 16
        if (c >= "0" && c <= "9") v += index("0123456789", c) - 1
        else if (c >= "a" && c <= "f") v += index("abcdef", c) + 9
        else if (c >= "A" && c <= "F") v += index("ABCDEF", c) + 9
      }
      return v
    }
    { src = src $0 "\n" }
    END {
      n = length(src)
      i = 1
      while (i <= n && index(" \t\r\n", substr(src, i, 1)) > 0) i++
      if (substr(src, i, 4) == "null") exit 0
      if (substr(src, i, 1) != "[") exit 1
      i++
      while (i <= n) {
        while (i <= n && index(" \t\r\n", substr(src, i, 1)) > 0) i++
        if (i > n) exit 1
        c = substr(src, i, 1)
        if (c == "]") exit 0
        if (c == ",") { i++; continue }
        if (c != "\"") exit 1
        i++
        item = ""
        esc = 0
        while (i <= n) {
          c = substr(src, i, 1)
          if (esc) {
            esc = 0
            if (c == "n") item = item "\n"
            else if (c == "r") item = item "\r"
            else if (c == "t") item = item "\t"
            else if (c == "u") {
              item = item sprintf("%c", hexbyte(substr(src, i + 1, 4)))
              i += 4
            } else item = item c
            i++
            continue
          }
          if (c == "\\") { esc = 1; i++; continue }
          if (c == "\"") { i++; break }
          item = item c
          i++
        }
        printf "%s\n", item
      }
      exit 1
    }
  '
}

json_escape() {
  printf '%s' "$1" | awk '
    BEGIN { ORS = "" }
    {
      n = length($0)
      for (i = 1; i <= n; i++) {
        c = substr($0, i, 1)
        if (c == "\\") printf "\\\\"
        else if (c == "\"") printf "\\\""
        else printf "%s", c
      }
    }
  '
}

json_string_token() {
  raw=$(json_raw "$1" "$2")
  if [ -z "$raw" ]; then
    printf '%s' '""'
    return 0
  fi
  case "$raw" in
    \"*) printf '%s' "$raw" ;;
    *) echo "atrium client field $2 was not a string" >&2; exit 1 ;;
  esac
}

json_bool_token() {
  raw=$(json_raw "$1" "$2")
  case "$raw" in
    true|false) printf '%s' "$raw" ;;
    *) echo "atrium client $3 is missing $2" >&2; exit 1 ;;
  esac
}

ensure_scope() {
  name=$1
  label=$2
  case "$name" in
    ""|*[!A-Za-z0-9:._-]*) echo "atrium scope name is not safe to merge" >&2; exit 1 ;;
  esac
  body="{\"name\":\"$name\",\"label\":\"$(json_escape "$label")\",\"optional\":true,\"is_default\":false}"
  code=$(curl -s -o "$work/scope.json" -w "%{http_code}" -X POST "$base/api/scopes" \
    -H "Authorization: Bearer $token" \
    -H "Content-Type: application/json" \
    -d "$body" || true)
  case "$code" in
    200|201|404|409) ;;
    *) echo "atrium scope $name was not saved ($code)" >&2; exit 1 ;;
  esac
}

merge_client() {
  id=$1
  mode=$2
  shift 2
  if [ -z "$id" ] || [ "$#" -eq 0 ]; then
    return 0
  fi
  case "$id" in
    *[!A-Za-z0-9._-]*) echo "atrium client id is not safe to merge" >&2; exit 1 ;;
  esac
  case "$mode" in
    required|optional) ;;
    *) echo "atrium client merge mode is not valid" >&2; exit 1 ;;
  esac
  if [ "$id" = "$ATRIUM_WEB_CLIENT_ID" ] && [ -s "$work/web-client.json" ]; then
    cp "$work/web-client.json" "$work/client.json"
    code=200
  else
    code=$(curl -s -o "$work/client.json" -w "%{http_code}" \
      -H "Authorization: Bearer $token" \
      "$base/api/clients/$id" || true)
  fi
  if [ "$code" = "404" ] && [ "$mode" = "optional" ]; then
    echo "atrium client $id is not present; left it unchanged" >&2
    return 0
  fi
  if [ "$code" != "200" ]; then
    echo "atrium client $id lookup failed ($code)" >&2
    exit 1
  fi
  dpop=$(json_bool_token "$work/client.json" dpop_bound_access_tokens "$id") || exit 1
  par=$(json_bool_token "$work/client.json" require_pushed_authorization_requests "$id") || exit 1
  mode=$(json_string_token "$work/client.json" backchannel_token_delivery_mode) || exit 1
  endpoint=$(json_string_token "$work/client.json" backchannel_client_notification_endpoint) || exit 1
  alg=$(json_string_token "$work/client.json" backchannel_authentication_request_signing_alg) || exit 1
  logout=$(json_string_token "$work/client.json" backchannel_logout_uri) || exit 1
  if ! have=$(json_array_items "$work/client.json" optional_scopes); then
    echo "atrium client $id optional scopes could not be read" >&2
    exit 1
  fi
  changed=0
  merged=$have
  for want in "$@"; do
    case "$want" in
      ""|*[!A-Za-z0-9:._-]*) echo "atrium scope name is not safe to merge" >&2; exit 1 ;;
    esac
    if ! printf '%s\n' "$merged" | grep -F -x -q -- "$want"; then
      if [ -z "$merged" ]; then
        merged=$want
      else
        merged="$merged
$want"
      fi
      changed=1
    fi
  done
  if [ "$changed" -eq 0 ]; then
    echo "atrium client $id already allows the requested optional scopes" >&2
    return 0
  fi
  arr="["
  sep=""
  printf '%s\n' "$merged" > "$work/merge-scopes.txt"
  while IFS= read -r item; do
    if [ -z "$item" ]; then
      continue
    fi
    case "$item" in
      *[!A-Za-z0-9:._-]*) echo "atrium scope name is not safe to merge" >&2; exit 1 ;;
    esac
    arr="$arr$sep\"$(json_escape "$item")\""
    sep=","
  done < "$work/merge-scopes.txt"
  arr="$arr]"
  body="{\"optional_scopes\":$arr,\"dpop_bound_access_tokens\":$dpop,\"require_pushed_authorization_requests\":$par,\"backchannel_token_delivery_mode\":$mode,\"backchannel_client_notification_endpoint\":$endpoint,\"backchannel_authentication_request_signing_alg\":$alg,\"backchannel_logout_uri\":$logout}"
  code=$(curl -s -o "$work/client-put.json" -w "%{http_code}" -X PUT "$base/api/clients/$id" \
    -H "Authorization: Bearer $token" \
    -H "Content-Type: application/json" \
    -d "$body" || true)
  if [ "$code" != "200" ]; then
    echo "atrium client $id optional scope update failed ($code)" >&2
    exit 1
  fi
  saved=$(json_bool_token "$work/client-put.json" dpop_bound_access_tokens "$id") || exit 1
  if [ "$saved" != "$dpop" ]; then
    echo "atrium client $id DPoP setting changed during the scope update" >&2
    exit 1
  fi
  if ! saved_scopes=$(json_array_items "$work/client-put.json" optional_scopes); then
    echo "atrium client $id optional scopes could not be read after update" >&2
    exit 1
  fi
  for want in "$@"; do
    if ! printf '%s\n' "$saved_scopes" | grep -F -x -q -- "$want"; then
      echo "atrium client $id did not keep optional scope $want" >&2
      exit 1
    fi
  done
  echo "updated atrium client $id optional scopes" >&2
}

until curl -fsS "$base/health" >/dev/null; do sleep 1; done
token=$(curl -fsS -X POST "$base/oauth/token" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  --data-urlencode "grant_type=client_credentials" \
  --data-urlencode "client_id=$ATRIUM_MANAGEMENT_CLIENT_ID" \
  --data-urlencode "client_secret=$ATRIUM_MANAGEMENT_CLIENT_SECRET" \
  --data-urlencode "scope=management" \
  | sed -n 's/.*"access_token":"\([^"]*\)".*/\1/p')
test -n "$token"
code=$(curl -s -o "$work/web-client.json" -w "%{http_code}" \
  -H "Authorization: Bearer $token" \
  "$base/api/clients/$ATRIUM_WEB_CLIENT_ID" || true)
if [ "$code" = "404" ]; then
  curl -fsS -X POST "$base/api/restore?force=true" \
    -H "Authorization: Bearer $token" \
    -H "Content-Type: application/json" \
    --data-binary @"$clients_file"
  exit 0
fi
if [ "$code" != "200" ]; then
  echo "atrium web client lookup failed ($code)" >&2
  exit 1
fi
`.replace(/^\n/, "");

export function renderAtriumSeedScript(): string {
	const calls = [
		...ATRIUM_SCOPE_CATALOG.map(scope => `ensure_scope ${shellQuote(scope.name)} ${shellQuote(scope.label)}`),
		`merge_client "$ATRIUM_WEB_CLIENT_ID" required${scopeArgs(ATRIUM_WEB_OPTIONAL_SCOPES)}`,
		`merge_client "$ATRIUM_CLI_CLIENT_ID" optional${scopeArgs(ATRIUM_CLI_OPTIONAL_SCOPES)}`,
	];
	// The header is a shell script. The client-id lines are appended after the
	// fresh-install restore so an existing client is patched in place.
	return `${ATRIUM_SEED_HEADER}${calls.join("\n")}\n`;
}
