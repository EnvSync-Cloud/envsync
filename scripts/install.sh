#!/bin/sh
# EnvSync CLI installer. Downloads a GoReleaser archive from GitHub Releases,
# verifies SHA-256, and installs the `envsync` binary.
#
# Optional environment:
#   ENVSYNC_VERSION     Tag or version (v0.27.0-rc.94 or 0.27.0-rc.94)
#   INSTALL_DIR         Default /usr/local/bin (uses sudo when not writable)
#   GITHUB_TOKEN        Optional; raises GitHub API rate limits
#
# With no ENVSYNC_VERSION, installs the newest published GitHub release,
# including prerelease/rc tags. Drafts are skipped.
set -eu

REPO="EnvSync-Cloud/envsync"
GITHUB_API="https://api.github.com/repos/${REPO}"
GITHUB_DOWNLOAD="https://github.com/${REPO}/releases/download"
INSTALL_DIR="${INSTALL_DIR:-/usr/local/bin}"
BINARY_NAME="envsync"

die() {
  printf '%s\n' "$*" >&2
  exit 1
}

need_cmd() {
  command -v "$1" >/dev/null 2>&1 || die "Error: '$1' is required"
}

detect_os() {
  case "$(uname -s)" in
    Linux) echo "Linux" ;;
    Darwin) echo "Darwin" ;;
    MINGW*|MSYS*|CYGWIN*) echo "Windows" ;;
    *) die "Error: unsupported OS '$(uname -s)'" ;;
  esac
}

detect_arch() {
  case "$(uname -m)" in
    x86_64|amd64) echo "x86_64" ;;
    aarch64|arm64) echo "arm64" ;;
    *) die "Error: unsupported architecture '$(uname -m)'" ;;
  esac
}

github_curl() {
  url=$1
  out=$2
  if [ -n "${GITHUB_TOKEN:-}" ]; then
    curl -fsSL --retry 3 -A "envsync-install" \
      -H "Accept: application/vnd.github+json" \
      -H "Authorization: Bearer ${GITHUB_TOKEN}" \
      -o "$out" "$url"
  else
    curl -fsSL --retry 3 -A "envsync-install" \
      -H "Accept: application/vnd.github+json" \
      -o "$out" "$url"
  fi
}

github_get() {
  # Print response body to stdout. Returns non-zero on HTTP/network failure.
  tmp=$(mktemp)
  if github_curl "$1" "$tmp"; then
    cat "$tmp"
    rm -f "$tmp"
    return 0
  fi
  rm -f "$tmp"
  return 1
}

pick_release_candidates() {
  # Prints "timestamp<TAB>tag" for each non-draft release (prereleases included).
  # Walks tag_name/draft/published_at/created_at in document order.
  awk '
    function flush() {
      if (tag == "") return
      if (draft != "false") {
        tag = ""; draft = ""; published = ""; created = ""
        return
      }
      ts = published
      if (ts == "") ts = created
      print ts "\t" tag
      tag = ""; draft = ""; published = ""; created = ""
    }
    {
      line = $0
      while (length(line) > 0) {
        t_start = 0; t_len = 0
        d_start = 0; d_len = 0
        p_start = 0; p_len = 0
        c_start = 0; c_len = 0
        if (match(line, /"tag_name"[[:space:]]*:[[:space:]]*"[^"]+"/)) {
          t_start = RSTART; t_len = RLENGTH
        }
        if (match(line, /"draft"[[:space:]]*:[[:space:]]*(true|false)/)) {
          d_start = RSTART; d_len = RLENGTH
        }
        if (match(line, /"published_at"[[:space:]]*:[[:space:]]*"[^"]*"/)) {
          p_start = RSTART; p_len = RLENGTH
        }
        if (match(line, /"created_at"[[:space:]]*:[[:space:]]*"[^"]*"/)) {
          c_start = RSTART; c_len = RLENGTH
        }
        nstart = 0; nlen = 0; kind = ""
        if (t_start != 0 && (nstart == 0 || t_start < nstart)) { nstart = t_start; nlen = t_len; kind = "tag" }
        if (d_start != 0 && (nstart == 0 || d_start < nstart)) { nstart = d_start; nlen = d_len; kind = "draft" }
        if (p_start != 0 && (nstart == 0 || p_start < nstart)) { nstart = p_start; nlen = p_len; kind = "published" }
        if (c_start != 0 && (nstart == 0 || c_start < nstart)) { nstart = c_start; nlen = c_len; kind = "created" }
        if (kind == "") break
        token = substr(line, nstart, nlen)
        if (kind == "tag") {
          flush()
          sub(/^"tag_name"[[:space:]]*:[[:space:]]*"/, "", token)
          sub(/"$/, "", token)
          tag = token
        } else if (kind == "draft") {
          if (token ~ /true$/) draft = "true"
          else draft = "false"
        } else if (kind == "published") {
          if (published == "") {
            sub(/^"published_at"[[:space:]]*:[[:space:]]*"/, "", token)
            sub(/"$/, "", token)
            published = token
          }
        } else if (kind == "created") {
          if (created == "") {
            sub(/^"created_at"[[:space:]]*:[[:space:]]*"/, "", token)
            sub(/"$/, "", token)
            created = token
          }
        }
        line = substr(line, nstart + nlen)
      }
    }
    END { flush() }
  '
}

normalize_tag() {
  version=$1
  case "$version" in
    v*) printf '%s\n' "$version" ;;
    *) printf 'v%s\n' "$version" ;;
  esac
}

version_from_tag() {
  tag=$1
  case "$tag" in
    v*) printf '%s\n' "${tag#v}" ;;
    *) printf '%s\n' "$tag" ;;
  esac
}

resolve_tag() {
  if [ -n "${ENVSYNC_VERSION:-}" ]; then
    normalize_tag "$ENVSYNC_VERSION"
    return 0
  fi

  page=1
  best_line=""
  while [ "$page" -le 10 ]; do
    body=$(github_get "${GITHUB_API}/releases?per_page=100&page=${page}") || die "Error: failed to list GitHub releases"
    compact=$(printf '%s' "$body" | tr -d '[:space:]')
    if [ -z "$compact" ] || [ "$compact" = "[]" ]; then
      break
    fi
    page_lines=$(printf '%s\n' "$body" | pick_release_candidates || true)
    if [ -n "$page_lines" ]; then
      if [ -n "$best_line" ]; then
        best_line=$(printf '%s\n%s\n' "$best_line" "$page_lines" | sort | tail -n 1)
      else
        best_line=$(printf '%s\n' "$page_lines" | sort | tail -n 1)
      fi
      break
    fi
    page=$((page + 1))
  done
  tag=$(printf '%s\n' "$best_line" | awk -F '\t' '{print $2}')
  [ -n "${tag:-}" ] || die "Error: could not resolve a published release tag from GitHub"
  printf '%s\n' "$tag"
}

archive_name() {
  version=$1
  os=$2
  arch=$3
  case "$os" in
    Darwin)
      printf 'envsync-cli_%s_Darwin_all.tar.gz\n' "$version"
      ;;
    Linux)
      printf 'envsync-cli_%s_Linux_%s.tar.gz\n' "$version" "$arch"
      ;;
    *)
      die "Error: this script does not install on ${os}. Use install.ps1 on Windows."
      ;;
  esac
}

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  else
    die "Error: need sha256sum or shasum to verify the download"
  fi
}

expected_sha256() {
  sums_file=$1
  archive=$2
  awk -v name="$archive" '
    $2 == name { print $1; found=1; exit }
    END { if (!found) exit 1 }
  ' "$sums_file"
}

find_extracted_binary() {
  dir=$1
  if [ -f "${dir}/${BINARY_NAME}" ]; then
    printf '%s\n' "${dir}/${BINARY_NAME}"
    return 0
  fi
  # GoReleaser universal Darwin binaries currently ship as envsync-cli.
  if [ -f "${dir}/envsync-cli" ]; then
    printf '%s\n' "${dir}/envsync-cli"
    return 0
  fi
  die "Error: archive did not contain an envsync binary"
}

install_binary() {
  src=$1
  dest_dir=$2
  dest="${dest_dir}/${BINARY_NAME}"

  if mkdir -p "$dest_dir" 2>/dev/null && [ -w "$dest_dir" ]; then
    cp "$src" "$dest"
    chmod +x "$dest"
    return 0
  fi

  echo "Need sudo to install to ${dest_dir}"
  need_cmd sudo
  sudo mkdir -p "$dest_dir"
  sudo cp "$src" "$dest"
  sudo chmod +x "$dest"
}

main() {
  need_cmd curl
  need_cmd tar
  need_cmd awk
  need_cmd sed

  os=$(detect_os)
  if [ "$os" = "Windows" ]; then
    echo "For Windows, use install.ps1:"
    echo "  irm https://raw.githubusercontent.com/${REPO}/main/scripts/install.ps1 | iex"
    exit 1
  fi
  arch=$(detect_arch)

  tag=$(resolve_tag)
  version=$(version_from_tag "$tag")
  archive=$(archive_name "$version" "$os" "$arch")
  download_url="${GITHUB_DOWNLOAD}/${tag}/${archive}"
  checksums_url="${GITHUB_DOWNLOAD}/${tag}/checksums.txt"

  echo "Installing ${BINARY_NAME} ${tag}"
  echo "  OS:      ${os}"
  echo "  Arch:    ${arch}"
  echo "  Archive: ${archive}"
  echo "  URL:     ${download_url}"

  workdir=$(mktemp -d)
  trap 'rm -rf "$workdir"' EXIT INT HUP TERM

  github_curl "$checksums_url" "${workdir}/checksums.txt" || die "Error: failed to download checksums.txt"
  github_curl "$download_url" "${workdir}/${archive}" || die "Error: failed to download ${archive}"

  expected=$(expected_sha256 "${workdir}/checksums.txt" "$archive") \
    || die "Error: ${archive} is not listed in checksums.txt"
  actual=$(sha256_of "${workdir}/${archive}")
  expected_lc=$(printf '%s' "$expected" | tr 'A-F' 'a-f')
  actual_lc=$(printf '%s' "$actual" | tr 'A-F' 'a-f')
  [ "$expected_lc" = "$actual_lc" ] || die "Error: SHA-256 mismatch for ${archive}"

  tar -xzf "${workdir}/${archive}" -C "$workdir"
  src=$(find_extracted_binary "$workdir")
  chmod +x "$src"
  install_binary "$src" "$INSTALL_DIR"

  echo ""
  echo "Installed ${BINARY_NAME} to ${INSTALL_DIR}/${BINARY_NAME}"
  if [ -x "${INSTALL_DIR}/${BINARY_NAME}" ]; then
    echo "Version: $("${INSTALL_DIR}/${BINARY_NAME}" --version 2>/dev/null || echo unknown)"
  fi
  echo "Run 'envsync --help' to get started."
}

main "$@"
