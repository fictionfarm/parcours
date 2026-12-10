#!/usr/bin/env bash
# Only authored, repository-owned data used by server-side mainline planning.
set -euo pipefail
mainline_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
mainline_runtime="${1:?usage: copy_mainline_content.sh RuntimeApp-directory}"
mkdir -p "$mainline_runtime/content/grammar" "$mainline_runtime/content/mainline" "$mainline_runtime/content/writing"
for mainline_file in connecteurs-a1a2.json connecteurs.json; do
  cp "$mainline_root/content/writing/$mainline_file" "$mainline_runtime/content/writing/$mainline_file"
done
for mainline_file in batch-01.json batch-02.json batch-03.json batch-04.json batch-05.json batch-06.json batch-07.json batch-08.json batch-09.json batch-10.json batch-11.json batch-12.json batch-13.json batch-14.json batch-15.json library-map.json points.json topics.json topic-map.json; do
  cp "$mainline_root/content/grammar/$mainline_file" "$mainline_runtime/content/grammar/$mainline_file"
done
for mainline_file in units-grammar.json units-grammar-a2.json units-grammar-b1.json units-grammar-b2.json book-chapters.json prompts.json; do
  cp "$mainline_root/content/mainline/$mainline_file" "$mainline_runtime/content/mainline/$mainline_file"
done
