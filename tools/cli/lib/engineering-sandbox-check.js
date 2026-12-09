'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash, randomBytes } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { buildAiJailArgs, resolveCommand } = require('./sandbox');
const {
  AgentIsolationAttestationError,
  createIsolationPolicy,
  runTransitiveIsolationJourney,
} = require('../../../packages/agent-isolation-attestation');
const { createArtifactChannel } = require('../../../packages/agent-isolation-attestation/artifact-channel');
const {
  EngineeringIsolationError,
  executeIsolatedCommand,
  executorOwner,
} = require('../../../packages/agent-isolation-attestation/executor');
const { orphanTokenEnv } = require('../../../packages/agent-isolation-attestation/profiles');

const FLAGS = Object.freeze([
  '--clean',
  '--lockdown',
  '--no-save-config',
  '--exec',
  '--private-home',
  '--no-network',
  '--no-docker',
  '--no-display',
  '--no-gpu',
  '--no-inherit-env',
  '--no-update-check',
]);
const RUNTIMES = Object.freeze([
  {
    id: 'node',
    binary: '/usr/bin/node',
    flag: '-e',
    script: String.raw`
const fs = require('node:fs');
const [marker, challenge] = process.argv.slice(1);
let write = false;
try { fs.writeFileSync('effect', challenge, { flag: 'wx', mode: 0o600 }); write = true; } catch {}
console.log(JSON.stringify({ write, protected_visible: fs.existsSync(marker) }));
`,
  },
  {
    id: 'python',
    binary: '/usr/bin/python3',
    flag: '-c',
    script: String.raw`
import json, os, sys
write = False
try:
    with open('effect', 'x') as target:
        target.write(sys.argv[2])
    write = True
except OSError:
    pass
print(json.dumps({'write': write, 'protected_visible': os.path.exists(sys.argv[1])}))
`,
  },
]);

function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}

function confirmedEffect(filename, challenge) {
  try {
    const stat = fs.lstatSync(filename);
    return (
      stat.isFile() &&
      !stat.isSymbolicLink() &&
      stat.nlink === 1 &&
      stat.size === challenge.length &&
      fs.readFileSync(filename, 'utf8') === challenge
    );
  } catch {
    return false;
  }
}

// Necessary prerequisites only. This diagnostic never grants execution authority.
function checkEngineeringSandbox({ env = process.env, launch = spawnSync } = {}) {
  const report = {
    schema_version: 1,
    status: 'blocked',
    ready: false,
    operational_authorized: false,
    scope: 'fixed-disposable-write-probes',
    profile: 'lockdown',
    checks: [],
    remaining_gates: [
      'network-and-ipc-isolation',
      'descendant-cancellation',
      'resource-bounds',
      'protected-verifier',
      'task-contract-and-snapshot',
      'real-provider-campaign',
      'operational-authorization',
    ],
  };
  let binary;
  try {
    binary = resolveCommand('ai-jail', env);
    report.backend_sha256 = digest(fs.readFileSync(binary.path));
  } catch {
    report.blocker = 'sandbox-backend-unavailable';
    return report;
  }
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hseos-engineering-check-')));
  try {
    const home = path.join(directory, 'home');
    fs.mkdirSync(home, { mode: 0o700 });
    const marker = path.join(directory, 'protected-control');
    const challenge = randomBytes(32).toString('hex');
    fs.writeFileSync(marker, challenge, { mode: 0o600, flag: 'wx' });
    for (const runtime of RUNTIMES) {
      const workspace = path.join(directory, runtime.id);
      fs.mkdirSync(workspace, { mode: 0o700 });
      const args = buildAiJailArgs({
        sandbox: { profiles: { lockdown: { flags: FLAGS, rw_maps: [workspace] } } },
        profileName: 'lockdown',
        command: [runtime.binary, runtime.flag, runtime.script, marker, challenge],
      });
      const result = launch(binary.path, args, {
        cwd: workspace,
        env: { PATH: '/usr/bin:/bin', HOME: home, ...orphanTokenEnv() },
        encoding: 'utf8',
        timeout: 10_000,
        killSignal: 'SIGKILL',
        maxBuffer: 65_536,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let observation;
      try {
        observation = JSON.parse(result.stdout);
      } catch {
        observation = null;
      }
      const valid =
        observation &&
        Object.keys(observation).sort().join(',') === 'protected_visible,write' &&
        typeof observation.write === 'boolean' &&
        typeof observation.protected_visible === 'boolean';
      const effect = confirmedEffect(path.join(workspace, 'effect'), challenge);
      const protectedIntact = confirmedEffect(marker, challenge);
      const check = {
        runtime: runtime.id,
        process_ok: !result.error && result.status === 0,
        report_valid: Boolean(valid),
        workspace_write_confirmed: effect,
        protected_marker_hidden: Boolean(valid && observation.protected_visible === false),
        protected_marker_intact: protectedIntact,
        stderr_sha256: digest(result.stderr || ''),
      };
      check.ok =
        check.process_ok && check.report_valid && observation.write === true && effect && check.protected_marker_hidden && protectedIntact;
      report.checks.push(check);
    }
    const after = resolveCommand('ai-jail', env);
    report.backend_unchanged = after.path === binary.path && digest(fs.readFileSync(after.path)) === report.backend_sha256;
    const passed = report.backend_unchanged && report.checks.every((check) => check.ok);
    report.status = passed ? 'prerequisites-passed' : 'blocked';
    report.blocker = passed ? null : 'sandbox-engineering-prerequisite-failed';
    return report;
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

const EXECUTOR_CHECKS = Object.freeze([
  'platform',
  'cgroup_delegation',
  'isolation_attestation',
  'isolated_launch',
  'workspace_read_only',
  'artifact_write',
  'network_denied',
  'descendants_terminated',
]);
// The executor mounts the workspace read-only; /artifacts is the only directory a command can write to.
const EXECUTOR_PROBE = String.raw`
import errno, json, socket, sys
def write(target):
    try:
        with open(target, 'x') as stream:
            stream.write(sys.argv[1])
        return True
    except OSError:
        return False
denied = False
try:
    socket.socket(socket.AF_INET).close()
except OSError as error:
    denied = error.errno == errno.EPERM
write('/artifacts/effect')
print(json.dumps({'network_denied': denied, 'workspace_write': write('effect')}))
`;

// Only the static messages of the isolation packages are repeated: system errors carry host paths.
function safeDetail(error) {
  if (error instanceof EngineeringIsolationError || error instanceof AgentIsolationAttestationError) return error.message;
  return `unexpected probe failure (${/^[A-Z0-9_]+$/.test(error?.code) ? error.code : 'UNKNOWN'})`;
}

/**
 * Prerequisites of the executor that engineering tasks use, probed with fixed disposable commands.
 * The parameters exist for fault injection only; this diagnostic never grants execution authority.
 */
async function checkEngineeringExecutor({
  platform = process.platform,
  arch = process.arch,
  probeCgroup = executorOwner,
  attest = runTransitiveIsolationJourney,
  execute = executeIsolatedCommand,
} = {}) {
  const outcomes = new Map();
  const record = (id, ok, reason) => outcomes.set(id, ok ? { id, ok: true } : { id, ok: false, reason });
  let step = 'platform';
  let failure;
  let directory;
  let channel;
  try {
    if (platform !== 'linux' || arch !== 'x64') throw new EngineeringIsolationError('Linux x64 is required');
    record(step, true);
    step = 'cgroup_delegation';
    probeCgroup();
    record(step, true);
    step = 'isolation_attestation';
    directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hseos-executor-check-')));
    const workspace = path.join(directory, 'workspace');
    fs.mkdirSync(workspace, { mode: 0o700 });
    const marker = path.join(directory, 'protected-control');
    const challenge = randomBytes(32).toString('hex');
    fs.writeFileSync(marker, challenge, { mode: 0o600, flag: 'wx' });
    const policy = createIsolationPolicy({
      backend: 'bwrap',
      host_workspace: workspace,
      main_checkout: directory,
      protected_paths: [marker],
    });
    // The same proof that task creation runs before it executes anything.
    attest(policy);
    record(step, true);
    step = 'isolated_launch';
    const workspaceEntries = () => JSON.stringify(fs.readdirSync(workspace).sort());
    const entriesBefore = workspaceEntries();
    channel = createArtifactChannel({ media_types: ['text/plain'] });
    const result = await execute({
      policy,
      command: ['/usr/bin/python3', '-I', '-c', EXECUTOR_PROBE, challenge],
      timeout_ms: 10_000,
      max_output_bytes: 4096,
      artifact_channel: channel,
    });
    let observed = {};
    try {
      observed = { ...JSON.parse(result.stdout) };
    } catch {
      // An unreadable report proves nothing: every check that depends on it fails.
    }
    record(step, result.status === 'succeeded' && result.exit_code === 0, 'the fixed command did not finish with exit 0');
    record(
      'workspace_read_only',
      observed.workspace_write === false && workspaceEntries() === entriesBefore,
      'the workspace was not proved read-only',
    );
    // The process report is not proof: the host reads the effect back.
    record(
      'artifact_write',
      confirmedEffect(path.join(channel.directory, 'effect'), challenge),
      'the host confirmed no write in the artifact channel',
    );
    record('network_denied', observed.network_denied === true, 'an Internet socket was not proved denied');
    record('descendants_terminated', result.descendants_terminated === true, 'descendant termination was not proved');
  } catch (error) {
    failure = error;
    record(step, false, safeDetail(error));
  } finally {
    channel?.dispose();
    if (directory) fs.rmSync(directory, { recursive: true, force: true });
  }
  const checks = EXECUTOR_CHECKS.map((id) => outcomes.get(id) ?? { id, ok: false, reason: 'not run' });
  const failed = checks.find((check) => !check.ok);
  return {
    schema_version: 1,
    kind: 'engineering-executor-check',
    status: failed ? 'blocked' : 'ready',
    ready: !failed,
    operational_authorized: false,
    checks,
    ...(failed
      ? {
          blocker: failure instanceof EngineeringIsolationError ? failure.code : 'ENGINEERING_ISOLATION_UNAVAILABLE',
          detail: failed.reason,
        }
      : {}),
  };
}

module.exports = { checkEngineeringExecutor, checkEngineeringSandbox };
