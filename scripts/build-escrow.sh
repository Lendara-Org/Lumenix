#!/usr/bin/env bash
# This is an offline test host. Nothing here submits a transaction.
set -euo pipefail
cd "$(dirname "$0")/.."
root="$PWD"
rev=3c52edde586f561b77221ef715ae1f7a41f3f090
cache="$root/.tools/tw-v2"
src="$cache/upstream"
export PATH="$root/.tools/bin:$PATH"
command -v stellar >/dev/null || { echo "Run pnpm setup:stellar first" >&2; exit 1; }
mkdir -p "$cache/config"
printf '[settings]\ndotenv_parent_resolution = false\n' > "$cache/config/config.toml"
if [[ ! -d "$src/.git" ]]; then
  git init -q "$src"
fi
if ! git -C "$src" cat-file -e "$rev^{commit}" 2>/dev/null; then
  git -C "$src" fetch --depth=1 https://github.com/Trustless-Work/trustlesswork-smart-contract-stellar.git "$rev"
fi
if ! git -C "$src" rev-parse --verify HEAD >/dev/null 2>&1; then
  git -C "$src" checkout -q --detach "$rev"
fi
[[ "$(git -C "$src" rev-parse HEAD)" == "$rev" && -z "$(git -C "$src" status --porcelain)" ]] ||
  { echo "Unexpected Trustless Work source tree" >&2; exit 1; }
# Keep the vendor demo and scripts outside the Peep workspace.
git -C "$src" sparse-checkout set contracts
(
  cd "$src"
  unset CARGO_TARGET_DIR
  stellar --config-dir "$cache/config" contract build --locked
)
node --input-type=module - "$src/target/wasm32v1-none/release/escrow.wasm" <<'JS'
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
const hash = createHash("sha256").update(readFileSync(process.argv[2])).digest("hex");
if (hash !== "276f12fefeadba63b8682cd82c7bc496f158a2e16188bdaf66df355ec439d379") {
  throw new Error("Unexpected Multi Release Wasm. Check Rust and Stellar CLI versions.");
}
JS
export CARGO_TARGET_DIR="$root/target"
cargo build --manifest-path tools/tw-host/Cargo.toml --locked
