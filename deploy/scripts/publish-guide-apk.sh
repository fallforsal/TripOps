#!/usr/bin/env bash
# Publish a prebuilt, verified TripOps Guide APK to the running production API.
# Usage (on VPS): bash deploy/scripts/publish-guide-apk.sh /tmp/app-release.apk
# Verify release signing and the production API URL before running this script.
set -euo pipefail

if [[ $# -ne 1 || ! -f "$1" || ! -s "$1" || ! -r "$1" ]]; then
  echo "Usage: $0 /path/to/app-release.apk (non-empty readable file)" >&2
  exit 2
fi
apk="$1"
repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
compose=(docker compose -f "$repo_root/deploy/compose.prod.yaml" --env-file "$repo_root/deploy/.env")

# APKs are ZIP archives; this check is not a substitute for apksigner verify.
if [[ "$(od -An -tx1 -N4 "$apk" | tr -d '[:space:]')" != "504b0304" ]]; then
  echo "Not an APK/ZIP archive." >&2
  exit 2
fi

expected="$(sha256sum < "$apk")"
expected="${expected%% *}"
echo "Publishing APK (SHA-256: $expected)..."

# Run as the API container's normal user, in its persistent App_Data volume.
# Stage and verify before replacing the current file, so interrupted uploads
# leave the existing download available. No API restart or image rebuild.
"${compose[@]}" exec -T api sh -eu -c '
  expected="$1"
  target=/app/App_Data/downloads/tripops-guide.apk
  case "${GuideApp__ApkPath:-}" in
    ""|App_Data/downloads/tripops-guide.apk|/app/App_Data/downloads/tripops-guide.apk) ;;
    *) echo "Custom GuideApp__ApkPath is configured; publish to that path instead." >&2; exit 2 ;;
  esac
  dir="$(dirname "$target")"
  mkdir -p "$dir"
  tmp="$(mktemp "$dir/.tripops-guide.XXXXXX")"
  trap '\''rm -f "$tmp"'\'' EXIT
  trap '\''exit 1'\'' HUP INT TERM
  cat > "$tmp"
  actual="$(sha256sum < "$tmp")"
  actual="${actual%% *}"
  if [ "$actual" != "$expected" ]; then
    echo "APK checksum mismatch; existing download was not replaced." >&2
    exit 1
  fi
  chmod 0644 "$tmp"
  mv -f "$tmp" "$target"
  printf "Published: %s (%s bytes)\n" "$target" "$(wc -c < "$target")"
' sh "$expected" < "$apk"

echo "Sign in as a guide and open the existing #/guide-app page to verify the download."
