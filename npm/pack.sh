#!/usr/bin/env bash
# Run from the built release checkout. Write the npm tarball to an existing directory.
set -euo pipefail

version=${1:?expected a release version}
output=$(cd "${2:?expected an output directory}" && pwd)
packaging=$(cd "$(dirname "$0")" && pwd)
revision=$(git rev-parse HEAD)
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT

cp "$packaging/package.template.json" "$stage/package.json"
cp "$packaging/README.md" "$stage/"
cp -R build/browser/{LICENSE,LICENSES,THIRD_PARTY_NOTICES.md} "$stage/"
cp build/browser/{index.js,index.d.ts,interpreter.js,interpreter.d.ts,tcltk.html,tcltk.mjs,tcltk.wasm,tcltk.data,app.html} "$stage/"

cd "$stage"
npm pkg set "version=$version" "gitHead=$revision"
npm pack --ignore-scripts --pack-destination "$output"
