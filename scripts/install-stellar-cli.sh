#!/usr/bin/env bash
# Installs the Stellar CLI version this project builds with into .tools/bin,
# leaving any global installation untouched.
set -euo pipefail

VERSION=30.1.0

case "$(uname -s)-$(uname -m)" in
  Linux-x86_64)
    target=x86_64-unknown-linux-gnu
    sha256=3b63e324c205273d06bced9a629b8b797b39bd160c75badfc261cebf0fcba67b
    ;;
  Linux-aarch64)
    target=aarch64-unknown-linux-gnu
    sha256=d2cd5fae943762bd0546e76c533e73e6948d1e6bd6f07b64d5dd016cce88eb4f
    ;;
  Darwin-arm64)
    target=aarch64-apple-darwin
    sha256=e3934674dbc787e9800f1a117b10184624eb54ba8c664407b848f81875d6c2da
    ;;
  Darwin-x86_64)
    target=x86_64-apple-darwin
    sha256=a306b6264c538aa679ca7a4e4fb6b22e4d60ae06859371bfc5b5f96dd6a4f148
    ;;
  *)
    echo "Unsupported platform. Install Stellar CLI $VERSION yourself." >&2
    exit 1
    ;;
esac

bin="$(cd "$(dirname "$0")/.." && pwd)/.tools/bin"
if [[ -x "$bin/stellar" && "$("$bin/stellar" --version)" == "stellar $VERSION "* ]]; then
  echo "Stellar CLI $VERSION is already installed"
  exit 0
fi

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
archive="$tmp/stellar.tar.gz"
curl --fail --silent --show-error --location --output "$archive" \
  "https://github.com/stellar/stellar-cli/releases/download/v$VERSION/stellar-cli-$VERSION-$target.tar.gz"

if command -v sha256sum >/dev/null; then
  echo "$sha256  $archive" | sha256sum --check --quiet
else
  echo "$sha256  $archive" | shasum -a 256 --check --quiet
fi

mkdir -p "$bin"
tar -xzf "$archive" -C "$bin" stellar
echo "Installed Stellar CLI $VERSION in $bin"
