#!/usr/bin/env bash
# Tests for ado-tag-close.sh
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd -P)"
HANDLER="${PROJECT_ROOT}/.agents/hooks/handlers/ado-tag-close.sh"
PASS=0; FAIL=0
ok() { echo "  ✓ $*"; ((PASS++)) || true; }
fail() { echo "  ✗ $*" >&2; ((FAIL++)) || true; }
echo ""; echo "▶ tag-close tests"

bash -n "$HANDLER" && ok "syntax check" || fail "syntax check"

# Non-tag commands should pass
R=0; printf '%s' '{"tool_name":"Bash","tool_input":{"command":"git status"}}' | bash "$HANDLER" 2>/dev/null || R=$?
[[ $R -eq 0 ]] && ok "non-tag command skipped" || fail "expected exit 0 for non-tag command"

echo ""; echo "  Result: $PASS passed | $FAIL failed"
[[ $FAIL -eq 0 ]] && exit 0 || exit 1
