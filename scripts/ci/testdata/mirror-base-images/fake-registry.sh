#!/usr/bin/env bash
# Test double for `docker buildx imagetools` and `curl` used by
# scripts/ci/mirror-base-images.test.mjs. It is installed twice on PATH, as
# `docker` and as `curl`, and keeps registry state under $STATE:
#   $STATE/ref/<key>    digest a tag points at (key: the reference with / : @ as _)
#   $STATE/limit/<key>  copying this source answers 429 Too Many Requests
#   $STATE/flaky/<key>  copying this source fails this many more times
#   $STATE/mutate/<key> copying this source stores this digest instead
#   $STATE/badhead/<key> HEAD for this tag answers this Docker-Content-Digest
#   $STATE/calls        one line per registry call, for the assertions
set -u
key() { printf '%s' "$1" | tr '/:@' '___'; }
digest_for() {
  case "$1" in
    *@sha256:*) echo "${1##*@}" ;;
    *) [ -f "$STATE/ref/$(key "$1")" ] && cat "$STATE/ref/$(key "$1")" ;;
  esac
}

if [ "$(basename "$0")" = curl ]; then
  url="${*: -1}"
  case "$url" in
    https://auth.docker.io/*)
      echo "token args=$* stdin=$(cat)" >> "$STATE/calls"
      echo '{"token":"fake-hub-bearer-01"}'
      ;;
    https://registry-1.docker.io/v2/*)
      path="${url#https://registry-1.docker.io/v2/}"
      reference="docker.io/${path%/manifests/*}:${path##*/manifests/}"
      echo "head $reference args=$* stdin=$(cat)" >> "$STATE/calls"
      digest="$(digest_for "$reference")" || exit 22
      [ -f "$STATE/badhead/$(key "$reference")" ] && digest="$(cat "$STATE/badhead/$(key "$reference")")"
      [ -n "$digest" ] || exit 22
      printf 'HTTP/1.1 200 OK\r\ndocker-content-digest: %s\r\nratelimit-remaining: 87;w=21600\r\n\r\n' "$digest"
      ;;
    *) exit 7 ;;
  esac
  exit 0
fi

if [ "$1 $2 $3" = "buildx imagetools inspect" ]; then
  echo "inspect $4" >> "$STATE/calls"
  digest="$(digest_for "$4")"
  [ -n "$digest" ] || { echo "ERROR: $4: not found" >&2; exit 1; }
  echo "$digest"
  exit 0
fi

if [ "$1 $2 $3 $4" = "buildx imagetools create --tag" ]; then
  target="$5"
  source="$6"
  echo "create $source" >> "$STATE/calls"
  k="$(key "$source")"
  if [ -f "$STATE/limit/$k" ]; then
    echo "ERROR: failed to copy: httpReadSeeker: failed open: unexpected status from GET request to https://registry-1.docker.io/v2/x/manifests/y: 429 Too Many Requests" >&2
    echo "toomanyrequests: You have reached your pull rate limit for Docker Personal." >&2
    exit 1
  fi
  if [ -f "$STATE/flaky/$k" ] && [ "$(cat "$STATE/flaky/$k")" -gt 0 ]; then
    echo "$(($(cat "$STATE/flaky/$k") - 1))" > "$STATE/flaky/$k"
    echo "ERROR: failed to copy: read: connection reset by peer" >&2
    exit 1
  fi
  digest="$(digest_for "$source")"
  [ -n "$digest" ] || { echo "ERROR: $source: not found" >&2; exit 1; }
  [ -f "$STATE/mutate/$k" ] && digest="$(cat "$STATE/mutate/$k")"
  echo "$digest" > "$STATE/ref/$(key "$target")"
  exit 0
fi

echo "fake-registry: unexpected call: $*" >&2
exit 99
