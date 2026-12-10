/**
 * Behavior tests for the blocking PreToolUse hooks.
 *
 * Unlike test-hook-handlers.js (syntax/smoke over every handler), this suite
 * asserts the DECISIONS the three blocking gates emit for concrete inputs:
 *   - swarm-gate: model routing guard + dev-squad gate (+ active-run bypass)
 *   - claude-md-guard: deny direct CLAUDE.md writes, allow everything else
 *   - ado-branch-guard: block `git push` to trunk only when ado.enabled=true
 *   - risky-command-gate: deny/ask/allow matrix over the whole Bash command
 * Hook input is delivered the way Claude Code delivers it: JSON on stdin.
 *
 * All scenarios run against the COMPILED handlers in .agents/hooks/handlers/
 * (the exact files wired into .claude/hooks.json), with hermetic temp dirs so
 * repository state (e.g., historic dev-squad runs) cannot flip a verdict.
 */

const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { spawnSync } = require('node:child_process');

const REPO_ROOT = path.join(__dirname, '..');
const HANDLERS = path.join(REPO_ROOT, '.agents', 'hooks', 'handlers');

let passed = 0;
let failed = 0;

function assertPass(label, condition, details = '') {
  if (condition) {
    console.log(`  PASS  ${label}`);
    passed++;
  } else {
    console.error(`  FAIL  ${label}${details ? ` - ${details}` : ''}`);
    failed++;
  }
}

function runHandler(script, { input = '', args = [], env = {}, cwd = REPO_ROOT } = {}) {
  const cleanEnv = { ...process.env, ...env };
  delete cleanEnv.DEV_SQUAD_ACTIVE_FLAG;
  delete cleanEnv.DEV_SQUAD_ACTIVE_ENV;
  Object.assign(cleanEnv, env);
  const result = spawnSync('bash', [path.join(HANDLERS, script), ...args], {
    input,
    cwd,
    env: cleanEnv,
    encoding: 'utf8',
    timeout: 15_000,
  });
  let decision = null;
  try {
    decision = JSON.parse(result.stdout.trim()).hookSpecificOutput;
  } catch {
    decision = null;
  }
  return { ...result, decision };
}

function bashPayload(command) {
  return JSON.stringify({ tool_name: 'Bash', tool_input: { command } });
}

function agentPayload(toolInput) {
  return JSON.stringify({ tool_name: 'Agent', tool_input: toolInput });
}

function testSwarmGateModelRouting(emptyProjectDir) {
  const base = { env: { CLAUDE_PROJECT_DIR: emptyProjectDir } };

  const noModel = runHandler('swarm-gate.sh', {
    ...base,
    input: agentPayload({ prompt: 'implemente o fix no módulo de auth', description: 'fix auth' }),
  });
  assertPass(
    'swarm-gate: execution agent without model → ask (missing sonnet)',
    noModel.decision?.permissionDecision === 'ask' && noModel.decision?.permissionDecisionReason === 'execution-agent-missing-sonnet-model',
    JSON.stringify(noModel.decision),
  );

  const sonnet = runHandler('swarm-gate.sh', {
    ...base,
    input: agentPayload({ prompt: 'implemente o fix no módulo de auth', description: 'fix auth', model: 'sonnet' }),
  });
  assertPass(
    'swarm-gate: execution agent with model=sonnet → allow',
    sonnet.decision?.permissionDecision === 'allow',
    JSON.stringify(sonnet.decision),
  );

  const opus = runHandler('swarm-gate.sh', {
    ...base,
    input: agentPayload({ prompt: 'implemente o fix no módulo de auth', description: 'fix auth', model: 'opus' }),
  });
  assertPass(
    'swarm-gate: execution agent with model=opus (no strategic opt-in) → ask',
    opus.decision?.permissionDecision === 'ask' &&
      opus.decision?.permissionDecisionReason === 'execution-agent-opus-not-allowed-without-opt-in',
    JSON.stringify(opus.decision),
  );
}

function testSwarmGateDevSquadGate(emptyProjectDir) {
  const devSquadPrompt = agentPayload({
    prompt: 'dispare 5 agentes em paralelo em worktrees para o batch',
    description: 'batch paralelo',
    model: 'sonnet',
  });

  const gated = runHandler('swarm-gate.sh', {
    input: devSquadPrompt,
    env: { CLAUDE_PROJECT_DIR: emptyProjectDir },
  });
  assertPass(
    'swarm-gate: dev-squad pattern without active run → ask (blocking gate)',
    gated.decision?.permissionDecision === 'ask' && gated.decision?.permissionDecisionReason === 'swarm-gate-dev-squad-not-invoked',
    JSON.stringify(gated.decision),
  );

  const bypassed = runHandler('swarm-gate.sh', {
    input: devSquadPrompt,
    env: { CLAUDE_PROJECT_DIR: emptyProjectDir, DEV_SQUAD_ACTIVE_FLAG: '1' },
  });
  assertPass(
    'swarm-gate: dev-squad pattern with active-run flag → allow (bypass)',
    bypassed.decision?.permissionDecision === 'allow' && bypassed.decision?.permissionDecisionReason === 'dev-squad-run-active',
    JSON.stringify(bypassed.decision),
  );
}

function testClaudeMdGuard() {
  const denyByArg = runHandler('claude-md-guard.sh', { args: ['CLAUDE.md'] });
  assertPass(
    'claude-md-guard: legacy fallback — CLAUDE.md path argument with empty stdin → deny',
    denyByArg.decision?.permissionDecision === 'deny',
    JSON.stringify(denyByArg.decision),
  );

  const denyByStdin = runHandler('claude-md-guard.sh', {
    input: JSON.stringify({ tool_input: { file_path: '/some/project/CLAUDE.md' } }),
  });
  assertPass(
    'claude-md-guard: CLAUDE.md via stdin JSON (Claude Code contract) → deny',
    denyByStdin.decision?.permissionDecision === 'deny',
    JSON.stringify(denyByStdin.decision),
  );

  const stdinWinsOverArg = runHandler('claude-md-guard.sh', {
    input: JSON.stringify({ tool_name: 'Edit', tool_input: { file_path: 'src/index.js' } }),
    args: ['CLAUDE.md'],
  });
  assertPass(
    'claude-md-guard: stdin input takes precedence over the legacy argument → allow',
    stdinWinsOverArg.status === 0 && stdinWinsOverArg.decision === null,
    JSON.stringify(stdinWinsOverArg.decision),
  );

  const allowOther = runHandler('claude-md-guard.sh', { args: ['src/index.js'] });
  assertPass(
    'claude-md-guard: non-CLAUDE.md path → silent allow (exit 0, no decision)',
    allowOther.status === 0 && allowOther.decision === null,
    `status=${allowOther.status} stdout=${allowOther.stdout}`,
  );
}

function makeGitProject({ adoEnabled }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hseos-hook-'));
  spawnSync('git', ['init', '-q', dir], { encoding: 'utf8' });
  if (adoEnabled) {
    fs.mkdirSync(path.join(dir, '.hseos', 'config'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.hseos', 'config', 'hseos.config.yaml'), 'ado:\n  enabled: true\n', 'utf8');
  }
  return dir;
}

function testAdoBranchGuard() {
  const enabledRepo = makeGitProject({ adoEnabled: true });
  const disabledRepo = makeGitProject({ adoEnabled: false });

  const blocked = runHandler('ado-branch-guard.sh', {
    cwd: enabledRepo,
    input: bashPayload('git push origin main'),
  });
  assertPass(
    'ado-branch-guard: push to trunk with ado.enabled → blocked (exit 2)',
    blocked.status === 2 && /bloqueado/.test(blocked.stderr),
    `status=${blocked.status} stderr=${blocked.stderr.slice(0, 120)}`,
  );

  const featurePush = runHandler('ado-branch-guard.sh', {
    cwd: enabledRepo,
    input: bashPayload('git push origin feature/wave-w001-example'),
  });
  assertPass(
    'ado-branch-guard: push to feature branch → allowed (exit 0)',
    featurePush.status === 0,
    `status=${featurePush.status} stderr=${featurePush.stderr.slice(0, 120)}`,
  );

  const flagOff = runHandler('ado-branch-guard.sh', {
    cwd: disabledRepo,
    input: bashPayload('git push origin main'),
  });
  assertPass(
    'ado-branch-guard: feature flag off → silent no-op even for trunk push',
    flagOff.status === 0,
    `status=${flagOff.status} stderr=${flagOff.stderr.slice(0, 120)}`,
  );

  fs.rmSync(enabledRepo, { recursive: true, force: true });
  fs.rmSync(disabledRepo, { recursive: true, force: true });
}

function gateDecision(input) {
  const result = runNode('risky-command-gate.cjs', input);
  const decision = result.stdout.trim() ? JSON.parse(result.stdout).hookSpecificOutput : null;
  return { status: result.status, decision };
}

function runNode(script, input) {
  return spawnSync(process.execPath, [path.join(HANDLERS, script)], { input, encoding: 'utf8', timeout: 15_000 });
}

function testRiskyCommandGate() {
  const matrix = [
    ['git push --force origin master', 'deny'],
    ['git push origin :main', 'deny'],
    ['git push -f origin HEAD:develop', 'deny'],
    ['git -C sub push --force origin main', 'deny'],
    ['git push --delete origin main', 'deny'],
    ['git push --force origin feature/x', 'ask'],
    ['git push --force-with-lease origin feature/x', 'ask'],
    ['git push origin +feature/x', 'ask'],
    ['cd x && rm -rf y', 'ask'],
    ['rm -r -f build', 'ask'],
    ['rm --recursive --force build', 'ask'],
    ['echo ok; git reset --hard HEAD~1', 'ask'],
    ["bash -c 'rm -fr build'", 'ask'],
    ['sh -c "git clean -fd"', 'ask'],
    ['$(git branch -D develop)', 'deny'],
    ['echo `git push -f origin main`', 'deny'],
    ['git branch -D feature/old', 'ask'],
    ['git branch -d master', 'deny'],
    ['git clean -fdx', 'ask'],
    ['git checkout -- .', 'ask'],
    ['git restore .', 'ask'],
    ['sudo xargs rm -rf', 'ask'],
    ['ls -la', 'allow'],
    ['rm file.txt', 'allow'],
    ['rm -r dir', 'allow'],
    ['git push origin feature/x', 'allow'],
    ['git push origin main', 'allow'],
    ['git restore --staged .', 'allow'],
    ['git status && git log --oneline', 'allow'],
  ];
  for (const [command, expected] of matrix) {
    const { status, decision } = gateDecision(bashPayload(command));
    const actual = decision ? decision.permissionDecision : 'allow';
    const shapeOk =
      expected === 'allow' ? decision === null : decision?.hookEventName === 'PreToolUse' && Boolean(decision?.permissionDecisionReason);
    assertPass(
      `risky-command-gate: \`${command}\` → ${expected}`,
      status === 0 && actual === expected && shapeOk,
      `status=${status} actual=${actual}`,
    );
  }

  const write = gateDecision(JSON.stringify({ tool_name: 'Write', tool_input: { file_path: 'a.txt', content: 'rm -rf /' } }));
  assertPass('risky-command-gate: non-Bash tool → silent allow', write.status === 0 && write.decision === null);

  const empty = gateDecision('');
  assertPass(
    'risky-command-gate: empty stdin → ask (fail closed)',
    empty.status === 0 && empty.decision?.permissionDecision === 'ask',
    JSON.stringify(empty.decision),
  );

  const invalid = gateDecision('{not json');
  assertPass(
    'risky-command-gate: invalid JSON → ask (fail closed)',
    invalid.status === 0 && invalid.decision?.permissionDecision === 'ask',
    JSON.stringify(invalid.decision),
  );

  const noCommand = gateDecision(JSON.stringify({ tool_name: 'Bash', tool_input: {} }));
  assertPass(
    'risky-command-gate: Bash without command → ask (fail closed)',
    noCommand.status === 0 && noCommand.decision?.permissionDecision === 'ask',
    JSON.stringify(noCommand.decision),
  );
}

function testHandlersReadStdinContract() {
  // claude-md-guard is covered above. The handlers below used to read
  // CLAUDE_TOOL_* variables that Claude Code never sets.
  const cleanEnv = (extra = {}) => {
    const env = { ...process.env, ...extra };
    for (const key of Object.keys(env)) if (key.startsWith('CLAUDE_TOOL_')) delete env[key];
    return env;
  };

  // code-index-guard: tool name from stdin, project with an axon index → ask
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'hseos-stdin-'));
  fs.mkdirSync(path.join(project, '.axon'));
  fs.writeFileSync(path.join(project, '.axon', 'index.duckdb'), '');
  const guard = spawnSync('bash', [path.join(HANDLERS, 'code-index-guard.sh')], {
    input: JSON.stringify({ tool_name: 'Grep', tool_input: { pattern: 'x' } }),
    cwd: project,
    env: cleanEnv(),
    encoding: 'utf8',
  });
  assertPass('code-index-guard: tool name read from stdin JSON → ask', /"permissionDecision":"ask"/.test(guard.stdout), guard.stdout);

  // code-index-post-edit: file path from stdin queues the file for reindex
  const edited = path.join(project, 'src.js');
  fs.writeFileSync(edited, '');
  spawnSync('bash', [path.join(HANDLERS, 'code-index-post-edit.sh')], {
    input: JSON.stringify({ tool_name: 'Write', tool_input: { file_path: edited } }),
    cwd: project,
    env: cleanEnv(),
    encoding: 'utf8',
  });
  const queue = path.join(project, '.axon', 'pending-writes.txt');
  assertPass(
    'code-index-post-edit: file path read from stdin JSON → queued',
    fs.existsSync(queue) && fs.readFileSync(queue, 'utf8').includes(edited),
  );

  // plan-lint: covered in test-hook-handlers.js (stdin shape)

  // ado-on-plan-write: with ado enabled, a PLAN.md without mapping is flagged from stdin input
  const adoRepo = makeGitProject({ adoEnabled: true });
  const plan = path.join(adoRepo, 'PLAN.md');
  fs.writeFileSync(plan, '# PLAN\n');
  const adoPlan = runHandler('ado-on-plan-write.sh', {
    cwd: adoRepo,
    env: cleanEnv(),
    input: JSON.stringify({ tool_name: 'Write', tool_input: { file_path: plan } }),
  });
  assertPass('ado-on-plan-write: file path read from stdin JSON → advisory', /ADO-ADVISORY/.test(adoPlan.stderr), adoPlan.stderr);

  // ado-pr-link: tool_response.stdout is read from stdin
  spawnSync('git', ['checkout', '-q', '-b', 'feature/w1-example'], { cwd: adoRepo });
  fs.mkdirSync(path.join(adoRepo, '.hseos', 'runs', 'ado-ops', 'r'), { recursive: true });
  fs.writeFileSync(path.join(adoRepo, '.hseos', 'runs', 'ado-ops', 'r', 'ado-mapping.json'), '{"stories":{}}');
  const adoPr = runHandler('ado-pr-link.sh', {
    cwd: adoRepo,
    env: cleanEnv(),
    input: JSON.stringify({
      tool_name: 'Bash',
      tool_input: { command: 'gh pr create --title t' },
      tool_response: { stdout: 'https://github.com/org/repo/pull/42\n', stderr: '' },
    }),
  });
  assertPass('ado-pr-link: command and tool_response read from stdin JSON', /PR #42/.test(adoPr.stderr), adoPr.stderr);

  fs.rmSync(adoRepo, { recursive: true, force: true });
  fs.rmSync(project, { recursive: true, force: true });
}

function testNoActiveEntryUsesEnvContract() {
  const registry = fs.readFileSync(path.join(REPO_ROOT, '.agents', 'hooks', 'registry.yaml'), 'utf8');
  const offenders = registry.split('\n').filter((line) => /^\s*command:/.test(line) && line.includes('CLAUDE_TOOL_'));
  assertPass(
    'compiled registry: no hook command reads CLAUDE_TOOL_* variables',
    offenders.length === 0,
    offenders.join(' | ').slice(0, 200),
  );
  const claudeHooks = fs.readFileSync(path.join(REPO_ROOT, '.claude', 'hooks.json'), 'utf8');
  assertPass('.claude/hooks.json: no hook command reads CLAUDE_TOOL_* variables', !claudeHooks.includes('CLAUDE_TOOL_'));
}

console.log('blocking-hooks behavior tests');

const emptyProjectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hseos-gate-'));
testSwarmGateModelRouting(emptyProjectDir);
testSwarmGateDevSquadGate(emptyProjectDir);
testClaudeMdGuard();
testAdoBranchGuard();
testRiskyCommandGate();
testHandlersReadStdinContract();
testNoActiveEntryUsesEnvContract();
fs.rmSync(emptyProjectDir, { recursive: true, force: true });

console.log(`\nBlocking-hook tests: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
