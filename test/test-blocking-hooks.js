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

// ---------------------------------------------------------------------------
// Registry guard: a hook declared `blocking: true` must be able to block.
// The checks take explicit paths so each rule is exercised against mutated
// copies in a temp dir (negative cases) and against the real repository.
// ---------------------------------------------------------------------------

const yaml = require('yaml');
const crypto = require('node:crypto');

const COMPILED_REGISTRY = path.join(REPO_ROOT, '.agents', 'hooks', 'registry.yaml');
const SOURCE_REGISTRY = path.join(REPO_ROOT, '.enterprise', 'governance', 'hooks', 'registry.yaml');
const SOURCE_HANDLERS = path.join(REPO_ROOT, '.enterprise', 'governance', 'hooks', 'handlers');
const HANDLER_REF = /\.agents\/hooks\/handlers\/([\w.-]+)/g;
// Events where Claude Code honours a block decision (exit 2 or a decision payload).
// Source: https://code.claude.com/docs/en/hooks.md (exit code 2 / JSON decision control per event).
const BLOCK_CAPABLE_EVENTS = new Set([
  'PreToolUse',
  'UserPromptSubmit',
  'Stop',
  'SubagentStop',
  'TeammateIdle',
  'PreCompact',
  'TaskCreated',
  'TaskCompleted',
]);
const BLOCK_MECHANISM = /permissionDecision|["']?decision["']?\s*[:=]\s*["']?(?:block|deny)|exit\s+2\b|process\.exit\(2\)|exitCode\s*=\s*2/;

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function readHooks(registryPath) {
  return yaml.parse(fs.readFileSync(registryPath, 'utf8')).hooks || [];
}

function handlerRefs(command) {
  return [...String(command).matchAll(HANDLER_REF)].map((m) => m[1]);
}

/** Rule 1: no hook entry (any status) reads CLAUDE_TOOL_* variables. */
function findEnvContractOffenders(registryPath) {
  return readHooks(registryPath)
    .filter((hook) => JSON.stringify(hook).includes('CLAUDE_TOOL_'))
    .map((hook) => hook.id);
}

/** Rule 2: every active blocking hook can actually block. Returns { problems, report }. */
function findBlockingProblems(registryPath, handlersDir) {
  const problems = [];
  const report = [];
  for (const hook of readHooks(registryPath)) {
    if (hook.status !== 'active' || hook.blocking !== true) continue;
    if (!BLOCK_CAPABLE_EVENTS.has(hook.event)) {
      problems.push(`${hook.id}: blocking on ${hook.event}, an event that cannot block`);
      continue;
    }
    const refs = handlerRefs(hook.command);
    const sources = refs.length > 0 ? refs.map((name) => path.join(handlersDir, name)) : [null];
    let mechanism = null;
    for (const source of sources) {
      const text = source ? (fs.existsSync(source) ? fs.readFileSync(source, 'utf8') : '') : String(hook.command);
      const found = text.match(BLOCK_MECHANISM);
      if (found) mechanism = found[0];
    }
    report.push(`${hook.id} [${hook.event}] -> ${mechanism ?? 'NONE'}`);
    if (!mechanism) problems.push(`${hook.id}: blocking:true but no block mechanism (permissionDecision/decision/exit 2)`);
  }
  return { problems, report };
}

/** Rule 3: handlers of active hooks exist in the compiled dir and match the source byte for byte. */
function findHandlerProblems(registryPath, handlersDir, sourceHandlersDir) {
  const problems = [];
  const seen = new Set();
  for (const hook of readHooks(registryPath)) {
    if (hook.status !== 'active') continue;
    for (const name of handlerRefs(hook.command)) {
      if (seen.has(name)) continue;
      seen.add(name);
      const compiled = path.join(handlersDir, name);
      const source = path.join(sourceHandlersDir, name);
      if (!fs.existsSync(compiled)) problems.push(`${name}: compiled handler missing`);
      else if (!fs.existsSync(source)) problems.push(`${name}: source handler missing`);
      else if (sha256(compiled) !== sha256(source)) problems.push(`${name}: compiled handler differs from source`);
    }
  }
  return problems;
}

/** Rule 4: active claude-code hooks are all in settings.hooks, inactive/pending/deprecated ones never. */
function findAdapterProblems(registryPath, settings) {
  const emitted = [];
  for (const [event, groups] of Object.entries(settings.hooks || {})) {
    for (const group of groups) for (const entry of group.hooks) emitted.push(`${event}|${group.matcher}|${entry.command}`);
  }
  const problems = [];
  const expected = new Set();
  for (const hook of readHooks(registryPath)) {
    if (!(hook.platform_support || []).includes('claude-code')) continue;
    const key = `${hook.event}|${hook.matcher ?? '*'}|${hook.command}`;
    if (hook.status === 'active') {
      expected.add(key);
      if (!emitted.includes(key)) problems.push(`${hook.id}: active but not emitted to settings.json`);
    } else if (
      emitted.includes(key) &&
      !readHooks(registryPath).some((h) => h.status === 'active' && h.event === hook.event && h.command === hook.command)
    ) {
      problems.push(`${hook.id}: ${hook.status} but emitted to settings.json`);
    }
  }
  return problems;
}

async function compileSettings(registryPath, workDir) {
  const { AgentCoreCompiler } = require('../tools/cli/installers/lib/core/agent-core-compiler');
  const compiler = new AgentCoreCompiler();
  const hooks = await compiler.writeHookRegistry(workDir, registryPath, null);
  await compiler.writePlatformAdapters(workDir, hooks, ['claude-code']);
  return JSON.parse(fs.readFileSync(path.join(workDir, '.claude', 'settings.json'), 'utf8'));
}

async function testRegistryGuard() {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'hseos-registry-guard-'));
  try {
    // Mutated copies live in the temp dir; the repository files are never edited.
    const mutate = (name, transform) => {
      const file = path.join(work, name);
      fs.writeFileSync(file, transform(fs.readFileSync(COMPILED_REGISTRY, 'utf8')));
      return file;
    };

    // Rule 1 — no CLAUDE_TOOL_* contract.
    const envOffenders = [...findEnvContractOffenders(COMPILED_REGISTRY), ...findEnvContractOffenders(SOURCE_REGISTRY)];
    assertPass('registry guard 1: no entry reads CLAUDE_TOOL_* (compiled + source)', envOffenders.length === 0, envOffenders.join(', '));
    const claudeHooks = fs.readFileSync(path.join(REPO_ROOT, '.claude', 'hooks.json'), 'utf8');
    assertPass('registry guard 1: .claude/hooks.json has no CLAUDE_TOOL_*', !claudeHooks.includes('CLAUDE_TOOL_'));
    const mutatedEnv = mutate('env.yaml', (text) =>
      text.replace('node .agents/hooks/handlers/risky-command-gate.cjs', 'echo $CLAUDE_TOOL_COMMAND'),
    );
    assertPass('registry guard 1 (mutation): reintroduced CLAUDE_TOOL_ is rejected', findEnvContractOffenders(mutatedEnv).length > 0);

    // Rule 2 — blocking hooks can block.
    const blocking = findBlockingProblems(COMPILED_REGISTRY, HANDLERS);
    console.log(`  INFO  blocking entries: ${blocking.report.length}`);
    for (const line of blocking.report) console.log(`  INFO    ${line}`);
    assertPass('registry guard 2: every active blocking hook can block', blocking.problems.length === 0, blocking.problems.join(' | '));
    const echoOnly = mutate('echo-gate.yaml', (text) =>
      text.replace('node .agents/hooks/handlers/risky-command-gate.cjs', 'echo "risky command" >&2'),
    );
    assertPass(
      'registry guard 2 (mutation): blocking entry that only echoes is rejected',
      findBlockingProblems(echoOnly, HANDLERS).problems.some((p) => p.includes('risky-command-gate')),
    );
    const inlineExit = mutate('inline.yaml', (text) =>
      text.replace('node .agents/hooks/handlers/risky-command-gate.cjs', 'echo "no" >&2; exit 2'),
    );
    assertPass(
      'registry guard 2: inline command with exit 2 counts as a block mechanism',
      findBlockingProblems(inlineExit, HANDLERS).problems.every((p) => !p.includes('risky-command-gate')),
    );

    // Rule 3 — handlers exist and equal the source.
    const handlerProblems = findHandlerProblems(COMPILED_REGISTRY, HANDLERS, SOURCE_HANDLERS);
    assertPass('registry guard 3: handlers exist and match the source', handlerProblems.length === 0, handlerProblems.join(' | '));
    const copyDir = path.join(work, 'handlers');
    fs.mkdirSync(copyDir);
    for (const name of fs.readdirSync(HANDLERS)) fs.copyFileSync(path.join(HANDLERS, name), path.join(copyDir, name));
    fs.appendFileSync(path.join(copyDir, 'risky-command-gate.cjs'), '\n');
    assertPass(
      'registry guard 3 (mutation): a changed compiled handler is rejected',
      findHandlerProblems(COMPILED_REGISTRY, copyDir, SOURCE_HANDLERS).some((p) => p.includes('differs')),
    );
    fs.rmSync(path.join(copyDir, 'claude-md-guard.sh'));
    assertPass(
      'registry guard 3 (mutation): a missing compiled handler is rejected',
      findHandlerProblems(COMPILED_REGISTRY, copyDir, SOURCE_HANDLERS).some((p) => p.includes('missing')),
    );

    // Rule 4 — the Claude Code adapter emits every active hook and no other.
    const compileDir = path.join(work, 'compile');
    fs.mkdirSync(compileDir);
    const settings = await compileSettings(SOURCE_REGISTRY, compileDir);
    const adapterProblems = findAdapterProblems(COMPILED_REGISTRY, settings);
    assertPass(
      'registry guard 4: settings.json emits all active claude-code hooks',
      adapterProblems.length === 0,
      adapterProblems.join(' | '),
    );
    const trimmed = structuredClone(settings);
    trimmed.hooks.PreToolUse = trimmed.hooks.PreToolUse.map((group) => ({
      ...group,
      hooks: group.hooks.filter((entry) => !entry.command.includes('risky-command-gate')),
    }));
    assertPass(
      'registry guard 4 (mutation): an active hook missing from settings.json is rejected',
      findAdapterProblems(COMPILED_REGISTRY, trimmed).some((p) => p.includes('not emitted')),
    );
    const extra = structuredClone(settings);
    extra.hooks.PreToolUse.push({ matcher: 'Bash', hooks: [{ type: 'command', command: 'bash .agents/hooks/handlers/rtk-rewrite.sh' }] });
    assertPass(
      'registry guard 4 (mutation): an inactive hook emitted to settings.json is rejected',
      findAdapterProblems(COMPILED_REGISTRY, extra).some((p) => p.includes('emitted')),
    );
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }

  // Smoke: the compiled gate is wired to behaviour (deny / ask / allow / fail closed).
  const smoke = [
    [bashPayload('git push --force origin master'), 'deny'],
    [bashPayload('rm -rf build'), 'ask'],
    [bashPayload('ls'), 'allow'],
    ['{not json', 'ask'],
  ];
  for (const [input, expected] of smoke) {
    const { decision } = gateDecision(input);
    assertPass(`registry guard smoke: risky-command-gate → ${expected}`, (decision ? decision.permissionDecision : 'allow') === expected);
  }
}

console.log('blocking-hooks behavior tests');

const emptyProjectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hseos-gate-'));
testSwarmGateModelRouting(emptyProjectDir);
testSwarmGateDevSquadGate(emptyProjectDir);
testClaudeMdGuard();
testAdoBranchGuard();
testRiskyCommandGate();
testHandlersReadStdinContract();
fs.rmSync(emptyProjectDir, { recursive: true, force: true });

testRegistryGuard()
  .catch((error) => {
    console.error(`  FAIL  registry guard crashed - ${error.stack}`);
    failed++;
  })
  .then(() => {
    console.log(`\nBlocking-hook tests: ${passed} passed, ${failed} failed`);
    process.exit(failed === 0 ? 0 : 1);
  });
