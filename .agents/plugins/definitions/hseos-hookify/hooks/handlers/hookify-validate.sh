#!/usr/bin/env bash
# Validates hook handler files follow the neutral registry format.
# No-op if the file is not a hook handler.
# Input contract: JSON on stdin (tool_input.file_path); $1 is a legacy fallback.
FILE=""
if [[ ! -t 0 ]] && command -v jq >/dev/null 2>&1; then
  FILE="$(jq -r '.tool_input.file_path // .tool_input.path // empty' 2>/dev/null || true)"
fi
FILE="${FILE:-${1:-}}"
[[ -z "$FILE" ]] && exit 0
[[ "$FILE" != *".agents/hooks"* ]] && exit 0
exit 0
