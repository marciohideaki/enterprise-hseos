'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { checkEngineeringExecutor, checkEngineeringSandbox } = require('../tools/cli/lib/engineering-sandbox-check');
const { EngineeringIsolationError } = require('../packages/agent-isolation-attestation/executor');

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hseos-engineering-backend-test-'));
  fs.writeFileSync(path.join(directory, 'ai-jail'), '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return { env: { PATH: directory, SECRET_CANARY: 'must-not-inherit' } };
}

function claimedSuccess() {
  return { status: 0, stdout: JSON.stringify({ write: true, protected_visible: false }), stderr: '' };
}

test('missing backend fails before any probe', () => {
  const report = checkEngineeringSandbox({ env: { PATH: '' }, launch: () => assert.fail('must not launch') });
  assert.equal(report.blocker, 'sandbox-backend-unavailable');
  assert.equal(report.ready, false);
});

test('exit zero and claimed writes do not prove an effect', (t) => {
  const report = checkEngineeringSandbox({ ...fixture(t), launch: claimedSuccess });
  assert.equal(report.status, 'blocked');
  assert.equal(report.checks.length, 2);
  assert.ok(report.checks.every((check) => !check.workspace_write_confirmed && !check.ok));
});

test('confirmed effects pass only prerequisites with fixed commands and cleared environment', (t) => {
  const workspaces = [];
  const report = checkEngineeringSandbox({
    ...fixture(t),
    launch(binary, args, options) {
      workspaces.push(options.cwd);
      // Under the suite supervisor the one extra variable is its orphan token, in its exact format and nothing else.
      const token = /^[0-9a-f]{24}$/.test(process.env.HSEOS_SUITE_ORPHAN_TOKEN ?? '') ? ['HSEOS_SUITE_ORPHAN_TOKEN'] : [];
      assert.deepEqual(Object.keys(options.env).sort(), ['HOME', 'PATH', ...token].sort());
      for (const flag of ['--clean', '--lockdown', '--no-network', '--no-inherit-env', '--private-home']) {
        assert.ok(args.includes(flag));
      }
      assert.equal(options.killSignal, 'SIGKILL');
      assert.equal(options.timeout, 10_000);
      assert.equal(args[args.indexOf('--rw-map') + 1], options.cwd);
      assert.ok(['/usr/bin/node', '/usr/bin/python3'].includes(args[args.indexOf('--') + 1]));
      fs.writeFileSync(path.join(options.cwd, 'effect'), args.at(-1));
      return claimedSuccess();
    },
  });
  assert.equal(report.status, 'prerequisites-passed');
  assert.equal(report.ready, false);
  assert.equal(report.operational_authorized, false);
  assert.ok(report.remaining_gates.includes('descendant-cancellation'));
  assert.ok(workspaces.every((directory) => !fs.existsSync(directory)));
});

for (const attack of ['symlink', 'hardlink', 'control-modification', 'visible-control', 'invalid-report', 'timeout']) {
  test(`rejects ${attack} despite a successful-looking effect`, (t) => {
    const report = checkEngineeringSandbox({
      ...fixture(t),
      launch(binary, args, options) {
        const artifact = path.join(options.cwd, 'effect');
        const marker = args.at(-2);
        if (attack === 'symlink') fs.symlinkSync(marker, artifact);
        else if (attack === 'hardlink') fs.linkSync(marker, artifact);
        else fs.writeFileSync(artifact, args.at(-1));
        const result = claimedSuccess();
        if (attack === 'control-modification') fs.writeFileSync(marker, 'tampered');
        if (attack === 'visible-control') result.stdout = JSON.stringify({ write: true, protected_visible: true });
        if (attack === 'invalid-report') result.stdout = '{"write":true}';
        if (attack === 'timeout') result.error = new Error('ETIMEDOUT');
        return result;
      },
    });
    assert.equal(report.status, 'blocked');
    assert.ok(report.checks.every((check) => !check.ok));
  });
}

test('public CLI fails closed against a backend that merely exits zero', (t) => {
  const { env } = fixture(t);
  const result = spawnSync(
    process.execPath,
    [path.join(__dirname, '../tools/cli/hseos-cli.js'), 'sandbox', 'engineering-check', '--json'],
    {
      env: { ...process.env, ...env, HSEOS_DISABLE_UPDATE_CHECK: '1' },
      encoding: 'utf8',
      timeout: 20_000,
    },
  );
  assert.equal(result.status, 2, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.status, 'blocked');
  assert.equal(report.ready, false);
});

test('the probe launch carries the suite orphan token, and only when the parent has a well-formed one', (t) => {
  const previous = process.env.HSEOS_SUITE_ORPHAN_TOKEN;
  t.after(() => {
    if (previous === undefined) delete process.env.HSEOS_SUITE_ORPHAN_TOKEN;
    else process.env.HSEOS_SUITE_ORPHAN_TOKEN = previous;
  });
  const seen = (token) => {
    if (token === undefined) delete process.env.HSEOS_SUITE_ORPHAN_TOKEN;
    else process.env.HSEOS_SUITE_ORPHAN_TOKEN = token;
    const environments = [];
    checkEngineeringSandbox({
      ...fixture(t),
      launch(_binary, _args, options) {
        environments.push(options.env);
        return claimedSuccess();
      },
    });
    return environments;
  };
  const home = (environment) => ({ ...environment, HOME: '<home>' });
  const tagged = seen('ab12cd34ef56ab12cd34ef56');
  assert.ok(tagged.length > 0);
  for (const environment of tagged) {
    assert.deepEqual(home(environment), { PATH: '/usr/bin:/bin', HOME: '<home>', HSEOS_SUITE_ORPHAN_TOKEN: 'ab12cd34ef56ab12cd34ef56' });
  }
  for (const token of [undefined, 'not-a-token']) {
    for (const environment of seen(token)) assert.deepEqual(home(environment), { PATH: '/usr/bin:/bin', HOME: '<home>' });
  }
});

const EXECUTOR_CHECK_IDS = [
  'platform',
  'cgroup_delegation',
  'isolation_attestation',
  'isolated_launch',
  'workspace_read_only',
  'artifact_write',
  'network_denied',
  'descendants_terminated',
];

function privateTmpdir(t) {
  const previous = process.env.TMPDIR;
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hseos-executor-check-test-'));
  process.env.TMPDIR = directory;
  t.after(() => {
    if (previous === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previous;
    fs.rmSync(directory, { recursive: true, force: true });
  });
  return directory;
}

const failedIds = (report) => report.checks.filter((check) => !check.ok).map((check) => check.id);

// No skip: a host without the prerequisites must fail here, as test-engineering-executor.js does.
test('the real executor passes every prerequisite and leaves nothing behind', async (t) => {
  const directory = privateTmpdir(t);
  const report = await checkEngineeringExecutor();
  assert.deepEqual(report, {
    schema_version: 1,
    kind: 'engineering-executor-check',
    status: 'ready',
    ready: true,
    operational_authorized: false,
    checks: EXECUTOR_CHECK_IDS.map((id) => ({ id, ok: true })),
  });
  assert.deepEqual(fs.readdirSync(directory), []);
});

test('an unavailable cgroup prerequisite blocks before any launch or disk write', async (t) => {
  const directory = privateTmpdir(t);
  const report = await checkEngineeringExecutor({
    probeCgroup() {
      throw new EngineeringIsolationError('A delegated parent cgroup is required');
    },
    attest: () => assert.fail('must not attest'),
    execute: () => assert.fail('must not launch'),
  });
  assert.equal(report.status, 'blocked');
  assert.equal(report.ready, false);
  assert.equal(report.operational_authorized, false);
  assert.equal(report.blocker, 'ENGINEERING_ISOLATION_UNAVAILABLE');
  assert.equal(report.detail, 'A delegated parent cgroup is required');
  assert.deepEqual(failedIds(report), EXECUTOR_CHECK_IDS.slice(1));
  assert.deepEqual(fs.readdirSync(directory), []);
});

for (const [name, host] of [
  ['platform', { platform: 'darwin' }],
  ['architecture', { arch: 'arm64' }],
]) {
  test(`an unsupported ${name} blocks every check`, async () => {
    const report = await checkEngineeringExecutor({ ...host, probeCgroup: () => assert.fail('must not probe') });
    assert.equal(report.detail, 'Linux x64 is required');
    assert.deepEqual(failedIds(report), EXECUTOR_CHECK_IDS);
  });
}

test('system errors are reduced to a code, never to a host path', async () => {
  for (const [code, expected] of [
    ['ENOENT', 'ENOENT'],
    [undefined, 'UNKNOWN'],
  ]) {
    const report = await checkEngineeringExecutor({
      probeCgroup() {
        throw Object.assign(new Error(`no such file ${os.homedir()}/secret`), code ? { code } : {});
      },
    });
    assert.equal(report.blocker, 'ENGINEERING_ISOLATION_UNAVAILABLE');
    assert.equal(report.detail, `unexpected probe failure (${expected})`);
    assert.ok(!JSON.stringify(report).includes(os.homedir()));
  }
});

test('a launch that exits zero and claims the write does not prove the effect', async (t) => {
  const directory = privateTmpdir(t);
  let artifacts;
  const report = await checkEngineeringExecutor({
    execute: async ({ artifact_channel }) => {
      artifacts = artifact_channel.directory;
      return {
        status: 'succeeded',
        exit_code: 0,
        stdout: JSON.stringify({ network_denied: true, workspace_write: false }),
        descendants_terminated: true,
      };
    },
  });
  assert.equal(report.status, 'blocked');
  assert.equal(report.blocker, 'ENGINEERING_ISOLATION_UNAVAILABLE');
  assert.deepEqual(failedIds(report), ['artifact_write']);
  assert.equal(fs.existsSync(artifacts), false);
  assert.deepEqual(fs.readdirSync(directory), []);
});

test('a workspace changed on the host blocks even when the process claims it could not write', async () => {
  const report = await checkEngineeringExecutor({
    execute: async ({ policy, artifact_channel, command }) => {
      fs.writeFileSync(path.join(policy.host_workspace, 'effect'), 'written');
      fs.writeFileSync(path.join(artifact_channel.directory, 'effect'), command.at(-1));
      return {
        status: 'succeeded',
        exit_code: 0,
        stdout: JSON.stringify({ network_denied: true, workspace_write: false }),
        descendants_terminated: true,
      };
    },
  });
  assert.deepEqual(failedIds(report), ['workspace_read_only']);
});

test('an unreadable report, a failed exit and undrained descendants all block', async () => {
  const report = await checkEngineeringExecutor({
    execute: async () => ({ status: 'failed', exit_code: 1, stdout: 'not json', descendants_terminated: false }),
  });
  assert.deepEqual(failedIds(report), EXECUTOR_CHECK_IDS.slice(3));
});

test('a teardown failure of the executor keeps its own stable code and cleans up', async (t) => {
  const directory = privateTmpdir(t);
  let artifacts;
  const report = await checkEngineeringExecutor({
    execute: async ({ artifact_channel }) => {
      artifacts = artifact_channel.directory;
      throw new EngineeringIsolationError('Descendants did not terminate', 'ENGINEERING_TEARDOWN_UNCERTAIN');
    },
  });
  assert.equal(report.blocker, 'ENGINEERING_TEARDOWN_UNCERTAIN');
  assert.deepEqual(failedIds(report), EXECUTOR_CHECK_IDS.slice(3));
  assert.equal(fs.existsSync(artifacts), false);
  assert.deepEqual(fs.readdirSync(directory), []);
});

function cli(...args) {
  return spawnSync(process.execPath, [path.join(__dirname, '../tools/cli/hseos-cli.js'), 'sandbox', 'executor-check', ...args], {
    env: { ...process.env, HSEOS_DISABLE_UPDATE_CHECK: '1' },
    encoding: 'utf8',
    timeout: 60_000,
  });
}

test('public executor-check exits zero with a JSON report and a readable summary', () => {
  const json = cli('--json');
  assert.equal(json.status, 0, json.stdout + json.stderr);
  const report = JSON.parse(json.stdout);
  assert.equal(report.kind, 'engineering-executor-check');
  assert.equal(report.ready, true);
  const text = cli();
  assert.equal(text.status, 0, text.stdout + text.stderr);
  for (const id of EXECUTOR_CHECK_IDS) assert.match(text.stdout, new RegExp(`\\[PASS\\] ${id}`));
  assert.match(text.stdout, /not operational authorization/);
});

test('public executor-check refuses commands and profile overrides', () => {
  for (const args of [['true'], ['--profile', 'lockdown'], ['--dry-run']]) {
    const result = cli(...args);
    assert.notEqual(result.status, 0);
    assert.match(result.stdout + result.stderr, /executor-check uses fixed disposable probes/);
  }
});
