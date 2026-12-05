#!/usr/bin/env bash
# Real rejection proof for the CSS budget test: raw-only and gzip-only bloat, then exact restore.
set -u
cd "$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
F=packages/fresh-ui/registry/components/ui/hero.css
CARRIERS="$F packages/fresh-ui/registry.generated.ts packages/fresh-ui/src/registry/assets/registry.generated.ts packages/cli/src/kernel/assets/embedded.generated.ts"
cp "$F" .llm/tmp/2584/hero.css.orig
regen() { (cd packages/fresh-ui && deno task registry:embed >/dev/null 2>&1) && deno task gen:assets-barrel >/dev/null 2>&1; }
measure() { (cd packages/fresh-ui && deno test --allow-read --allow-write --allow-run --allow-env --lock=deno.lock --frozen tests/publish-size.test.ts --filter "shipped component CSS" 2>&1 | grep -E '^\{"componentCss|componentCss (raw|gzip) \.\.\.|passed.*failed' | sed 's/\x1b\[[0-9;]*m//g'); }
echo "== baseline"; sha256sum $CARRIERS | tee .llm/tmp/2584/carriers.before; measure
echo "== raw-only bloat (+720 bytes: the file's first 360 bytes, twice)"
for _ in 1 2; do head -c 360 .llm/tmp/2584/hero.css.orig >> "$F"; done; regen; measure
cp .llm/tmp/2584/hero.css.orig "$F"; regen
echo "== restored"; sha256sum $CARRIERS > .llm/tmp/2584/carriers.after1; diff .llm/tmp/2584/carriers.before .llm/tmp/2584/carriers.after1 && echo "carriers byte-identical"; measure
echo "== gzip-only bloat (+~305 incompressible bytes)"
printf '/*%s*/\n' "$(head -c 225 /dev/urandom | base64 -w0)" >> "$F"; regen; measure
cp .llm/tmp/2584/hero.css.orig "$F"; regen
echo "== restored"; sha256sum $CARRIERS > .llm/tmp/2584/carriers.after2; diff .llm/tmp/2584/carriers.before .llm/tmp/2584/carriers.after2 && echo "carriers byte-identical"; measure
