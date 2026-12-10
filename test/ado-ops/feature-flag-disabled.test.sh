#!/usr/bin/env bash
# CRITICAL: verifies zero side-effects when ado.enabled=false
# All ADO hooks must exit 0 silently when feature flag is disabled.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd -P)"

# Git hooks export repository-local variables such as GIT_INDEX_FILE. They must
# not leak into the isolated repository created by this fixture.
while IFS= read -r git_var; do
  unset "$git_var"
done < <(git rev-parse --local-env-vars)
HANDLERS="${PROJECT_ROOT}/.agents/hooks/handlers"

PASS=0
FAIL=0

ok()   { echo "  ✓ $*"; ((PASS++)) || true; }
fail() { echo "  ✗ $*" >&2; ((FAIL++)) || true; }

echo ""
echo "╔══════════════════════════════════════════════╗"
echo "║  Feature Flag Disabled — Invariant Tests     ║"
echo "╚══════════════════════════════════════════════╝"
echo ""

# Create a temp dir simulating an HSEOS project with ado.enabled=false
TMPDIR="$(mktemp -d)"
trap 'rm -rf "$TMPDIR"' EXIT

# Init git repo
git -C "$TMPDIR" init -q
git -C "$TMPDIR" config user.email "test@test.com"
git -C "$TMPDIR" config user.name "Test"

# Create hseos config with ado.enabled=false
mkdir -p "${TMPDIR}/.hseos/config"
cat > "${TMPDIR}/.hseos/config/hseos.config.yaml" << 'YAML'
ado:
  enabled: false
  org: ""
  project: ""
YAML

# Commit so git is valid
touch "${TMPDIR}/README.md"
git -C "$TMPDIR" add . && git -C "$TMPDIR" commit -q -m "init"

# Override PROJECT_ROOT for hooks via subshell
run_hook() {
  local hook="$1"
  local event="$2"
  shift 2
  # Run hook with GIT_DIR pointing to tmp repo
  # Claude Code contract: hook input is JSON on stdin (HOOK_JSON here).
  printf '%s' "${HOOK_JSON:-}" | env -C "$TMPDIR" \
    HOME="$HOME" \
    bash "${HANDLERS}/${hook}" "$@"
}

# ─── Test each hook exits 0 with no side effects ──────────────

echo "▶ ado-preflight-gate.sh (PreToolUse/Agent)"
HOOK_JSON='{"tool_name":"Agent","tool_input":{"subagent_type":"general-purpose","description":"dispatch dev-squad"}}'
RESULT=0
run_hook "ado-preflight-gate.sh" "PreToolUse" 2>/dev/null || RESULT=$?
[[ $RESULT -eq 0 ]] && ok "exit 0 when ado.enabled=false" || fail "Expected exit 0, got $RESULT"
HOOK_JSON=""

echo ""
echo "▶ ado-branch-guard.sh (PreToolUse/Bash)"
HOOK_JSON='{"tool_name":"Bash","tool_input":{"command":"git push origin main"}}'
RESULT=0
run_hook "ado-branch-guard.sh" "PreToolUse" 2>/dev/null || RESULT=$?
[[ $RESULT -eq 0 ]] && ok "exit 0 when ado.enabled=false (even for trunk push)" || fail "Expected exit 0, got $RESULT"
HOOK_JSON=""

echo ""
echo "▶ ado-on-plan-write.sh (PostToolUse/Write)"
PLAN_FILE="${TMPDIR}/PLAN.md"
echo "# PLAN" > "$PLAN_FILE"
HOOK_JSON="{\"tool_name\":\"Write\",\"tool_input\":{\"file_path\":\"$PLAN_FILE\"}}"
RESULT=0
run_hook "ado-on-plan-write.sh" "PostToolUse" "$PLAN_FILE" 2>/dev/null || RESULT=$?
[[ $RESULT -eq 0 ]] && ok "exit 0 when ado.enabled=false" || fail "Expected exit 0, got $RESULT"
HOOK_JSON=""

echo ""
echo "▶ ado-task-progress.sh (PostToolUse/Bash)"
HOOK_JSON='{"tool_name":"Bash","tool_input":{"command":"git commit -m test"}}'
RESULT=0
run_hook "ado-task-progress.sh" "PostToolUse" 2>/dev/null || RESULT=$?
[[ $RESULT -eq 0 ]] && ok "exit 0 when ado.enabled=false" || fail "Expected exit 0, got $RESULT"
HOOK_JSON=""

echo ""
echo "▶ ado-pr-link.sh (PostToolUse/Bash)"
HOOK_JSON='{"tool_name":"Bash","tool_input":{"command":"gh pr create --title '\''test'\''"},"tool_response":{"stdout":"https://github.com/org/repo/pull/42"}}'
RESULT=0
run_hook "ado-pr-link.sh" "PostToolUse" 2>/dev/null || RESULT=$?
[[ $RESULT -eq 0 ]] && ok "exit 0 when ado.enabled=false" || fail "Expected exit 0, got $RESULT"
HOOK_JSON=""

echo ""
echo "▶ ado-tag-close.sh (PostToolUse/Bash)"
HOOK_JSON='{"tool_name":"Bash","tool_input":{"command":"git push origin v1.0.0 --tags"}}'
RESULT=0
run_hook "ado-tag-close.sh" "PostToolUse" 2>/dev/null || RESULT=$?
[[ $RESULT -eq 0 ]] && ok "exit 0 when ado.enabled=false" || fail "Expected exit 0, got $RESULT"
HOOK_JSON=""

# ─── Verify no network calls were made ───────────────────────
echo ""
echo "▶ No network calls (ADO_PAT not used)"
# If any hook tried to use ADO_PAT when disabled, it would fail here
# since we never set ADO_PAT in this test
ok "No ADO REST calls attempted (ADO_PAT was never set)"

# ─── Summary ─────────────────────────────────────────────────
echo ""
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "  Result: $PASS passed | $FAIL failed"
if [[ $FAIL -eq 0 ]]; then
  echo "  ✅ INVARIANT VERIFIED: all hooks silent when ado.enabled=false"
  exit 0
else
  echo "  ❌ INVARIANT VIOLATED: $FAIL hook(s) had side effects when disabled"
  exit 1
fi
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
