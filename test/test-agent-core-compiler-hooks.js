/**
 * Agent Core Compiler Hook Adapter Tests
 *
 * Validates that the neutral .agents/hooks/registry.yaml is the source for
 * Claude Code hook adapter generation.
 */

const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const yaml = require('yaml');
const agentCoreCommand = require('../tools/cli/commands/agent-core');
const { AgentCoreCompiler } = require('../tools/cli/installers/lib/core/agent-core-compiler');
const { validateHookRegistryDocument } = require('../tools/cli/installers/lib/core/agent-core-compiler/sources/hooks-source');
const {
  writeClaudeAgents,
  removeClaudeManagedHooks,
} = require('../tools/cli/installers/lib/core/agent-core-compiler/adapters/claude-code');

let passed = 0;
let failed = 0;

function assertPass(label, condition, details = '') {
  if (condition) {
    console.log(`  PASS  ${label}`);
    passed++;
  } else {
    console.error(`  FAIL  ${label}${details ? ` — ${details}` : ''}`);
    failed++;
  }
}

async function withTempDir(fn) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hseos-compiler-hooks-test-'));
  try {
    return await fn(tempDir);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

async function testClaudeHookAdapterUsesActiveRegistryEntries() {
  await withTempDir(async (tempDir) => {
    const registryDir = path.join(tempDir, '.agents', 'hooks');
    fs.mkdirSync(registryDir, { recursive: true });
    const registryPath = path.join(registryDir, 'registry.yaml');
    fs.writeFileSync(
      registryPath,
      yaml.stringify({
        version: '1.1',
        hooks: [
          {
            id: 'active-plan-lint',
            event: 'PostToolUse',
            matcher: 'Write|Edit',
            type: 'command',
            command: 'bash .agents/hooks/handlers/plan-lint.sh "$CLAUDE_TOOL_FILE_PATH"',
            blocking: false,
            status: 'active',
            description: 'Lint plan files',
            platform_support: ['claude-code'],
          },
          {
            id: 'pending-precompact',
            event: 'PreCompact',
            matcher: '*',
            type: 'command',
            command: 'bash .agents/hooks/handlers/pre-compact.sh',
            blocking: false,
            status: 'pending',
            description: 'Pending pre-compact hook',
            platform_support: ['claude-code'],
          },
        ],
      }),
    );

    const compiler = new AgentCoreCompiler();
    const hooks = await compiler.writeHookRegistry(tempDir, registryPath, null);
    await compiler.writePlatformAdapters(tempDir, hooks, ['claude-code']);

    const claudeHooksPath = path.join(tempDir, '.claude', 'hooks.json');
    const claudeHooks = JSON.parse(fs.readFileSync(claudeHooksPath, 'utf8'));
    const postToolUse = claudeHooks.hooks.PostToolUse || [];
    const planLintGroup = postToolUse.find((group) => group.matcher === 'Write|Edit');
    const commands = JSON.stringify(claudeHooks);

    assertPass(
      'compiler emits active plan-lint hook to Claude adapter',
      Boolean(planLintGroup?.hooks?.some((hook) => hook.command.includes('plan-lint.sh'))),
      JSON.stringify(postToolUse),
    );
    assertPass(
      'compiler excludes pending hooks from Claude adapter',
      !commands.includes('pre-compact.sh') && !claudeHooks.hooks.PreCompact,
      commands,
    );
  });
}

function testCanonicalHookRegistryRequiresExplicitStatus() {
  const registryPath = path.join(__dirname, '..', '.enterprise', 'governance', 'hooks', 'registry.yaml');
  const registry = yaml.parse(fs.readFileSync(registryPath, 'utf8'));
  const result = validateHookRegistryDocument(registry);
  assertPass('canonical hook registry uses strict schema v2', result.strict && result.schemaVersion === '2.0');
  assertPass(
    'every canonical hook declares status',
    registry.hooks.every((hook) => hook.status),
  );
  const legacySessionHook = registry.hooks.find((hook) => hook.id === 'sessionstart-all-session-track-register-machine-store');
  const projectSessionHook = registry.hooks.find((hook) => hook.id === 'sessionstart-all-session-track-register-project-store');
  assertPass(
    'session registration keeps the old id deprecated and activates the project-store id',
    legacySessionHook?.status === 'deprecated' && projectSessionHook?.status === 'active',
  );

  const missingStatus = structuredClone(registry);
  delete missingStatus.hooks[0].status;
  let rejected = false;
  try {
    validateHookRegistryDocument(missingStatus);
  } catch (error) {
    rejected = /explicit status/.test(error.message);
  }
  assertPass('strict hook schema rejects omitted status', rejected);

  const legacy = { schema_version: '1.0', hooks: [{ ...registry.hooks[0] }] };
  delete legacy.hooks[0].status;
  let legacyAccepted = true;
  try {
    validateHookRegistryDocument(legacy);
  } catch {
    legacyAccepted = false;
  }
  assertPass('legacy hook schema remains a bounded compatibility input', legacyAccepted);
}

function claudeRegistry(tempDir, hooks) {
  const registryDir = path.join(tempDir, '.agents', 'hooks');
  fs.mkdirSync(registryDir, { recursive: true });
  const registryPath = path.join(registryDir, 'registry.yaml');
  fs.writeFileSync(
    registryPath,
    yaml.stringify({
      version: '1.1',
      hooks: hooks.map(([id, event, matcher, command]) => ({
        id,
        event,
        matcher,
        type: 'command',
        command,
        blocking: false,
        status: 'active',
        description: `desc ${id}`,
        platform_support: ['claude-code'],
      })),
    }),
  );
  return registryPath;
}

async function compileClaude(tempDir, registryPath) {
  const compiler = new AgentCoreCompiler();
  const hooks = await compiler.writeHookRegistry(tempDir, registryPath, null);
  await compiler.writePlatformAdapters(tempDir, hooks, ['claude-code']);
}

async function testClaudeSettingsHooksRegistration() {
  const A = ['hook-a', 'PreToolUse', 'Bash', 'bash a.sh'];
  const B = ['hook-b', 'PostToolUse', 'Write|Edit', 'bash b.sh'];
  const settingsPath = (d) => path.join(d, '.claude', 'settings.json');
  const readSettings = (d) => JSON.parse(fs.readFileSync(settingsPath(d), 'utf8'));
  const commandsOf = (doc) => [...JSON.stringify(doc).matchAll(/"command":"([^"]+)"/g)].map((m) => m[1]);

  // (a) clean install
  await withTempDir(async (d) => {
    await compileClaude(d, claudeRegistry(d, [A, B]));
    const settings = readSettings(d);
    const registry = JSON.parse(fs.readFileSync(path.join(d, '.claude', 'hooks.json'), 'utf8'));
    assertPass(
      'settings.json carries the active hooks and hooks.json registers the same set',
      commandsOf(settings.hooks).sort().join(',') === 'bash a.sh,bash b.sh' &&
        commandsOf(registry.hooks).sort().join(',') === 'bash a.sh,bash b.sh',
      JSON.stringify(settings),
    );
    assertPass('settings.json entries carry no description field', !JSON.stringify(settings).includes('description'));
  });

  // (b) user settings preserved, (c) idempotent, (d) removal from registry, (f) uninstall
  await withTempDir(async (d) => {
    fs.mkdirSync(path.join(d, '.claude'), { recursive: true });
    const user = {
      permissions: { allow: ['Bash(ls)'] },
      allowedMcpServers: [{ serverName: 'mine' }],
      hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'user.sh' }] }] },
    };
    fs.writeFileSync(settingsPath(d), JSON.stringify(user, null, 2));
    const registryPath = claudeRegistry(d, [A, B]);
    await compileClaude(d, registryPath);
    const first = fs.readFileSync(settingsPath(d), 'utf8');
    const s1 = JSON.parse(first);
    assertPass(
      'user permissions, allowedMcpServers and hook survive, user hook stays first',
      JSON.stringify(s1.permissions) === JSON.stringify(user.permissions) &&
        JSON.stringify(s1.allowedMcpServers) === JSON.stringify(user.allowedMcpServers) &&
        s1.hooks.PreToolUse[0].hooks[0].command === 'user.sh' &&
        s1.hooks.PreToolUse[0].hooks[1].command === 'bash a.sh',
      first,
    );

    await compileClaude(d, registryPath);
    assertPass('second compile leaves settings.json byte-identical', fs.readFileSync(settingsPath(d), 'utf8') === first);

    await compileClaude(d, claudeRegistry(d, [B]));
    const s2 = readSettings(d);
    assertPass(
      'hook dropped from the registry disappears from settings.json, user hook stays',
      !commandsOf(s2.hooks).includes('bash a.sh') && commandsOf(s2.hooks).includes('user.sh') && commandsOf(s2.hooks).includes('bash b.sh'),
      JSON.stringify(s2.hooks),
    );

    await removeClaudeManagedHooks(d);
    const s3 = readSettings(d);
    assertPass(
      'uninstall removes only managed entries',
      commandsOf(s3.hooks).join(',') === 'user.sh' &&
        s3.permissions.allow[0] === 'Bash(ls)' &&
        !fs.existsSync(path.join(d, '.claude', 'hooks.json')),
      JSON.stringify(s3),
    );
  });

  // (e) invalid settings.json untouched
  await withTempDir(async (d) => {
    fs.mkdirSync(path.join(d, '.claude'), { recursive: true });
    fs.writeFileSync(settingsPath(d), '{ not json');
    await compileClaude(d, claudeRegistry(d, [A]));
    assertPass('invalid settings.json is left untouched', fs.readFileSync(settingsPath(d), 'utf8') === '{ not json');
    assertPass('hooks.json is still emitted when settings.json is invalid', fs.existsSync(path.join(d, '.claude', 'hooks.json')));
  });
}

async function testAgentCoreCompileCommandEmitsClaudeAdapter() {
  await withTempDir(async (tempDir) => {
    await agentCoreCommand.action('compile', {
      directory: tempDir,
      target: 'claude-code',
    });

    const claudeHooksPath = path.join(tempDir, '.claude', 'hooks.json');
    const claudeHooks = JSON.parse(fs.readFileSync(claudeHooksPath, 'utf8'));
    const commands = JSON.stringify(claudeHooks);

    assertPass('agent-core compile --target claude-code emits Claude hooks adapter', commands.includes('plan-lint.sh'), commands);
    // pre-compact.sh is active in the current registry (W4 activated it) — both hooks should be present
    assertPass('agent-core compile emits pre-compact hook (status: active in registry)', commands.includes('pre-compact.sh'), commands);
  });
}

async function testAgentCoreCompileCommandEmitsCodexAdapter() {
  await withTempDir(async (tempDir) => {
    const agentsMcpDir = path.join(tempDir, '.agents', 'mcp');
    fs.mkdirSync(path.join(agentsMcpDir, 'bundles'), { recursive: true });
    fs.writeFileSync(
      path.join(agentsMcpDir, 'registry.yaml'),
      yaml.stringify({
        version: '2.0',
        bundles: {
          core: {
            file: 'bundles/core.yaml',
            required: true,
          },
        },
      }),
    );
    fs.writeFileSync(
      path.join(agentsMcpDir, 'bundles', 'core.yaml'),
      yaml.stringify({
        version: '1.0',
        bundle: 'core',
        required: true,
        servers: [
          {
            id: 'hseos-governance',
            transport: 'stdio',
            client_enabled: false,
            binary_resolver: [{ path: 'tools/mcp-hseos-governance/index.js', runtime: 'node' }],
          },
        ],
      }),
    );

    await agentCoreCommand.action('compile', {
      directory: tempDir,
      target: 'codex',
    });

    const codexConfigPath = path.join(tempDir, '.codex', 'config.toml');
    const codexHooksPath = path.join(tempDir, '.codex', 'hseos-hooks.json');
    const config = fs.readFileSync(codexConfigPath, 'utf8');
    const hooksMeta = JSON.parse(fs.readFileSync(codexHooksPath, 'utf8'));

    assertPass(
      'agent-core compile --target codex emits .codex/config.toml',
      fs.existsSync(codexConfigPath) && config.includes('[features]') && config.includes('[mcp_servers."hseos-governance"]'),
      config,
    );
    assertPass('agent-core compile preserves canonical MCP client activation', config.includes('enabled = false'), config);
    assertPass('agent-core compile --target codex emits hook metadata', Array.isArray(hooksMeta.hooks), JSON.stringify(hooksMeta));
  });
}

async function testAgentCoreCompileEmitsClaudeMdPointer() {
  await withTempDir(async (tempDir) => {
    await agentCoreCommand.action('compile', {
      directory: tempDir,
      target: 'claude-code',
    });

    const claudeMdPath = path.join(tempDir, 'CLAUDE.md');
    assertPass('agent-core compile --target claude-code emits CLAUDE.md', fs.existsSync(claudeMdPath), tempDir);

    const claudeMd = fs.existsSync(claudeMdPath) ? fs.readFileSync(claudeMdPath, 'utf8') : '';
    assertPass(
      // ADR-0006: the import is how the pointer is honoured, not the prose. With a CLAUDE.md
      // present the runtime ignores AGENTS.md by default, so a file that merely
      // *asks* the agent to read AGENTS.md routes nothing — the agent never sees
      // the request. Asserting the prose is what let the defect ship.
      'CLAUDE.md opens with the mandatory @AGENTS.md import',
      claudeMd.startsWith('@AGENTS.md\n') && /^# CLAUDE\.md/m.test(claudeMd),
      claudeMd,
    );
  });
}

async function testClaudeMdEmitterIsIdempotent() {
  await withTempDir(async (tempDir) => {
    const claudeMdPath = path.join(tempDir, 'CLAUDE.md');
    const custom = '# CUSTOM\n\nUser-authored content that must survive re-install.\n';
    fs.writeFileSync(claudeMdPath, custom);

    await agentCoreCommand.action('compile', { directory: tempDir, target: 'claude-code' });

    assertPass(
      'pre-existing CLAUDE.md is preserved on recompile',
      fs.readFileSync(claudeMdPath, 'utf8') === custom,
      fs.readFileSync(claudeMdPath, 'utf8'),
    );
  });
}

async function testClaudeMdNotEmittedWithoutClaudeCode() {
  await withTempDir(async (tempDir) => {
    await agentCoreCommand.action('compile', { directory: tempDir, target: 'codex' });

    assertPass(
      'CLAUDE.md is not emitted when claude-code is not a selected platform',
      !fs.existsSync(path.join(tempDir, 'CLAUDE.md')),
      tempDir,
    );
  });
}

async function testAgentCoreCompileRegistersAgents() {
  await withTempDir(async (tempDir) => {
    const peerDir = path.join(tempDir, '.hseos', 'agents');
    fs.mkdirSync(peerDir, { recursive: true });
    fs.writeFileSync(path.join(peerDir, 'swarm.agent.yaml'), yaml.stringify({ agent: { metadata: { code: 'SWARM', name: 'SWARM' } } }));
    // Core agent with no `code` — the catalog must derive one from the filename.
    const coreDir = path.join(tempDir, 'src', 'core', 'agents');
    fs.mkdirSync(coreDir, { recursive: true });
    fs.writeFileSync(path.join(coreDir, 'hseos-master.agent.yaml'), yaml.stringify({ agent: { metadata: { name: 'HSEOS Master' } } }));

    await agentCoreCommand.action('compile', { directory: tempDir, target: 'claude-code' });

    const manifest = yaml.parse(fs.readFileSync(path.join(tempDir, '.agents', 'manifest.yaml'), 'utf8'));
    const agents = manifest.agents || [];
    const codes = agents.map((a) => a.code);

    assertPass(
      'manifest registers agents with counts.agents',
      manifest.counts.agents === 2 && agents.length === 2,
      JSON.stringify(manifest.counts),
    );
    assertPass('manifest registers the peer agent code (SWARM)', codes.includes('SWARM'), codes.join(','));
    assertPass('manifest derives a code for the core agent (HSEOS-MASTER)', codes.includes('HSEOS-MASTER'), codes.join(','));
    assertPass(
      'each agent entry carries code, file, and a sha256',
      agents.every((a) => a.code && a.file && /^[a-f0-9]{64}$/.test(a.sha256 || '')),
      JSON.stringify(agents),
    );
  });
}

async function testAgentCoreCompileRegistersPlugins() {
  await withTempDir(async (tempDir) => {
    const pluginsDir = path.join(tempDir, '.agents', 'plugins');
    fs.mkdirSync(pluginsDir, { recursive: true });
    for (const id of ['hseos-skill-creator', 'hseos-pr-review']) {
      const definitionDir = path.join(pluginsDir, 'definitions', id);
      fs.mkdirSync(path.join(definitionDir, 'commands'), { recursive: true });
      fs.mkdirSync(path.join(definitionDir, 'tests'), { recursive: true });
      fs.writeFileSync(path.join(definitionDir, 'README.md'), `# ${id}\n`);
      fs.writeFileSync(path.join(definitionDir, 'commands', 'run.md'), `# ${id}\n`);
      fs.writeFileSync(path.join(definitionDir, 'tests', 'behavior.test.js'), `'use strict';\n`);
      fs.writeFileSync(
        path.join(definitionDir, 'plugin.yaml'),
        yaml.stringify({
          id,
          version: '0.1.0',
          description: id,
          license: 'MIT',
          extends: id === 'hseos-pr-review' ? 'official:pr-review-toolkit@1.2.0' : '',
          surfaces: { commands: ['commands/run.md'] },
          verification: { conformance_tests: 'tests/' },
        }),
      );
    }
    fs.writeFileSync(
      path.join(pluginsDir, 'registry.yaml'),
      yaml.stringify({
        version: '2.0',
        plugins: [
          { id: 'hseos-skill-creator', version: '0.1.0', status: 'active', extends: '' },
          { id: 'hseos-pr-review', version: '0.1.0', status: 'active', extends: 'official:pr-review-toolkit@1.2.0' },
          { id: 'hseos-future-plugin', version: '0.1.0', status: 'scaffolded', extends: '' },
        ],
      }),
    );

    await agentCoreCommand.action('compile', { directory: tempDir, target: 'claude-code' });
    const manifest = yaml.parse(fs.readFileSync(path.join(tempDir, '.agents', 'manifest.yaml'), 'utf8'));
    const plugins = manifest.plugins || [];
    const marketplace = JSON.parse(fs.readFileSync(path.join(tempDir, '.claude-plugin', 'marketplace.json'), 'utf8'));

    assertPass(
      'manifest registers plugins with counts.plugins',
      manifest.counts.plugins === 2 && plugins.length === 2,
      JSON.stringify(manifest.counts),
    );
    assertPass(
      'plugin extends is captured only when present',
      plugins.find((p) => p.id === 'hseos-pr-review')?.extends === 'official:pr-review-toolkit@1.2.0' &&
        plugins.find((p) => p.id === 'hseos-skill-creator')?.extends === undefined,
      JSON.stringify(plugins),
    );
    assertPass(
      'inactive plugin candidates are omitted from the compiled manifest',
      !plugins.some((p) => p.id === 'hseos-future-plugin'),
      JSON.stringify(plugins),
    );
    assertPass(
      'compiler emits only active plugin definitions to the platform marketplace',
      marketplace.plugins.length === 2 && !marketplace.plugins.some((p) => p.id === 'hseos-future-plugin'),
      JSON.stringify(marketplace.plugins),
    );
  });
}

async function testAgentCoreCompileRejectsActivePluginWithoutDefinition() {
  await withTempDir(async (tempDir) => {
    const pluginsDir = path.join(tempDir, '.agents', 'plugins');
    fs.mkdirSync(pluginsDir, { recursive: true });
    fs.writeFileSync(
      path.join(pluginsDir, 'registry.yaml'),
      yaml.stringify({
        version: '2.0',
        plugins: [{ id: 'missing-definition', version: '1.0.0', status: 'active' }],
      }),
    );

    let error;
    try {
      await agentCoreCommand.action('compile', { directory: tempDir, target: 'claude-code' });
    } catch (error_) {
      error = error_;
    }

    assertPass(
      'compile fails closed when an active plugin has no definition',
      error && /missing definition/.test(error.message),
      error && error.message,
    );
    assertPass('failed compile does not write a manifest', !fs.existsSync(path.join(tempDir, '.agents', 'manifest.yaml')));
    assertPass('failed compile does not write a marketplace', !fs.existsSync(path.join(tempDir, '.claude-plugin', 'marketplace.json')));
  });
}

async function testAgentCoreCompileRejectsFailingPluginConformance() {
  await withTempDir(async (tempDir) => {
    const pluginDir = path.join(tempDir, '.agents', 'plugins', 'definitions', 'broken-plugin');
    fs.mkdirSync(path.join(pluginDir, 'commands'), { recursive: true });
    fs.mkdirSync(path.join(pluginDir, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(pluginDir, 'README.md'), '# Broken plugin\n');
    fs.writeFileSync(path.join(pluginDir, 'commands', 'run.md'), '# Run\n');
    fs.writeFileSync(path.join(pluginDir, 'tests', 'behavior.test.js'), "require('node:assert').fail('fixture failure');\n");
    fs.writeFileSync(
      path.join(pluginDir, 'plugin.yaml'),
      yaml.stringify({
        id: 'broken-plugin',
        version: '1.0.0',
        description: 'Broken behavior fixture',
        license: 'MIT',
        surfaces: { commands: ['commands/run.md'] },
        verification: { conformance_tests: 'tests/' },
      }),
    );
    fs.writeFileSync(
      path.join(tempDir, '.agents', 'plugins', 'registry.yaml'),
      yaml.stringify({ plugins: [{ id: 'broken-plugin', version: '1.0.0', status: 'active' }] }),
    );

    // A parent that is itself a test runner exports NODE_TEST_CONTEXT; a nested `node --test` that inherits it exits 0
    // even when a test fails. The gate must hold either way, so run it with that variable present.
    const inheritedContext = process.env.NODE_TEST_CONTEXT;
    process.env.NODE_TEST_CONTEXT = 'child-v8';
    let error;
    try {
      await agentCoreCommand.action('compile', { directory: tempDir, target: 'claude-code' });
    } catch (error_) {
      error = error_;
    } finally {
      if (inheritedContext === undefined) delete process.env.NODE_TEST_CONTEXT;
      else process.env.NODE_TEST_CONTEXT = inheritedContext;
    }
    assertPass('compile rejects an active plugin with failing behavior tests', Boolean(error));
    assertPass('failed conformance writes no manifest', !fs.existsSync(path.join(tempDir, '.agents', 'manifest.yaml')));
    assertPass('failed conformance writes no marketplace', !fs.existsSync(path.join(tempDir, '.claude-plugin', 'marketplace.json')));
  });
}

async function testAgentCoreCompileRegistersMcpServers() {
  await withTempDir(async (tempDir) => {
    const mcpDir = path.join(tempDir, '.agents', 'mcp');
    fs.mkdirSync(path.join(mcpDir, 'bundles'), { recursive: true });
    fs.writeFileSync(
      path.join(mcpDir, 'registry.yaml'),
      yaml.stringify({
        version: '2.0',
        bundles: {
          core: { file: 'bundles/core.yaml', required: true },
          extended: { file: 'bundles/extended.yaml', required: false },
        },
      }),
    );
    fs.writeFileSync(
      path.join(mcpDir, 'bundles', 'core.yaml'),
      yaml.stringify({
        version: '1.0',
        bundle: 'core',
        servers: [{ id: 'filesystem', transport: 'stdio', package: '@modelcontextprotocol/server-filesystem', runtime: 'npx' }],
      }),
    );
    fs.writeFileSync(
      path.join(mcpDir, 'bundles', 'extended.yaml'),
      yaml.stringify({
        version: '1.0',
        bundle: 'extended',
        servers: [
          { id: 'axon-bridge', transport: 'stdio', binary_resolver: [{ path: 'tools/mcp-axon-bridge/index.js', runtime: 'node' }] },
        ],
      }),
    );
    const cfgDir = path.join(tempDir, '.hseos', 'config');
    fs.mkdirSync(cfgDir, { recursive: true });
    fs.writeFileSync(path.join(cfgDir, 'hseos.config.yaml'), yaml.stringify({ mcp_bundles_active: ['core', 'extended'] }));

    await agentCoreCommand.action('compile', { directory: tempDir, target: 'claude-code' });
    const manifest = yaml.parse(fs.readFileSync(path.join(tempDir, '.agents', 'manifest.yaml'), 'utf8'));
    const servers = manifest.mcp_servers || [];
    const ids = servers.map((s) => s.id);

    assertPass(
      'manifest registers mcp_bundles_active from config',
      JSON.stringify(manifest.mcp_bundles_active) === JSON.stringify(['core', 'extended']),
      JSON.stringify(manifest.mcp_bundles_active),
    );
    assertPass(
      'manifest enumerates servers across active bundles with counts',
      manifest.counts.mcp_servers === 2 && ids.includes('filesystem') && ids.includes('axon-bridge'),
      ids.join(','),
    );
    assertPass(
      'mcp server entries carry id, transport, and bundle',
      servers.every((s) => s.id && s.transport && s.bundle),
      JSON.stringify(servers),
    );
  });
}

async function testManifestOmitsCatalogsWhenAbsent() {
  await withTempDir(async (tempDir) => {
    await agentCoreCommand.action('compile', { directory: tempDir, target: 'claude-code' });
    const manifest = yaml.parse(fs.readFileSync(path.join(tempDir, '.agents', 'manifest.yaml'), 'utf8'));
    assertPass(
      'manifest omits agents/plugins/mcp catalogs when none are present',
      manifest.agents === undefined &&
        manifest.counts.agents === undefined &&
        manifest.plugins === undefined &&
        manifest.counts.plugins === undefined &&
        manifest.mcp_servers === undefined &&
        manifest.mcp_bundles_active === undefined &&
        manifest.counts.mcp_servers === undefined,
      JSON.stringify(manifest.counts),
    );
  });
}

async function testClaudeCodeAgentSurfaceFormat() {
  // The core currently ships zero governed agents, so a full compile never
  // exercises this emitter. Left uncovered it would rot silently and break the
  // first time an agent source appears. Drive it directly instead.
  await withTempDir(async (tempDir) => {
    const emitted = await writeClaudeAgents(tempDir, [
      { id: 'Release Manager', description: 'Ships releases\nsafely', tool_policy: { allowed_tools: ['Bash', 'Read'] } },
      { id: 'reviewer', name: 'Reviewer', description: 'Reviews diffs' },
    ]);
    assertPass(
      'claude-code agent surface emits one markdown file per agent',
      JSON.stringify(emitted) === JSON.stringify(['.claude/agents/release-manager.md', '.claude/agents/reviewer.md']),
      JSON.stringify(emitted),
    );

    const body = fs.readFileSync(path.join(tempDir, '.claude', 'agents', 'release-manager.md'), 'utf8');
    assertPass(
      'claude-code agent file carries the frontmatter Claude Code expects',
      body.startsWith('---\nname: release-manager\n') &&
        // A newline inside description would terminate the YAML scalar and
        // corrupt every field after it.
        body.includes('description: "Ships releases safely"') &&
        body.includes('tools: Bash, Read'),
      body.split('\n').slice(0, 5).join(' | '),
    );

    let collided = false;
    try {
      await writeClaudeAgents(tempDir, [{ id: 'dup-a' }, { id: 'Dup A' }]);
    } catch {
      collided = true;
    }
    assertPass('claude-code agent surface rejects colliding portable names', collided);
  });
}

async function testAgentCoreCompileEmitsClaudeCodeSkillAndAgentSurfaces() {
  await withTempDir(async (tempDir) => {
    await agentCoreCommand.action('compile', { directory: tempDir, target: 'claude-code' });

    // Claude Code discovers skills under `.claude/skills`, never under the
    // vendor-neutral `.agents/skills`. Before this surface existed the compiler
    // wrote every governed skill to disk and Claude Code could invoke none of
    // them — `hseos-goal-loop` included.
    const claudeSkillsDir = path.join(tempDir, '.claude', 'skills');
    const skillCount = fs.existsSync(claudeSkillsDir) ? fs.readdirSync(claudeSkillsDir).length : 0;
    assertPass('claude-code adapter mirrors the governed skills into .claude/skills', skillCount >= 40, String(skillCount));

    const goalLoop = path.join(claudeSkillsDir, 'hseos-goal-loop', 'SKILL.md');
    assertPass(
      'claude-code skill surface carries SKILL.md with real content',
      fs.existsSync(goalLoop) && fs.readFileSync(goalLoop, 'utf8').trim().length > 0,
      goalLoop,
    );

    // A surface the manifest advertises must be a surface the pipeline produces.
    const manifest = yaml.parse(fs.readFileSync(path.join(tempDir, '.agents', 'manifest.yaml'), 'utf8'));
    // The manifest key is `claude_code`, not `claude-code`. Reading the hyphenated
    // form yields undefined, and `Object.values({}).every()` is vacuously true —
    // the assertion would pass while advertising nothing.
    const surfaces = manifest.adapters?.claude_code || {};
    const declared = Object.values(surfaces);
    assertPass(
      'manifest advertises only claude-code surfaces that exist on disk',
      declared.length > 0 && declared.every((rel) => fs.existsSync(path.join(tempDir, rel))),
      JSON.stringify(surfaces),
    );

    // Reconciliation: a narrower profile must not leave a stale skill behind, or
    // the agent keeps invoking a procedure the profile no longer grants.
    const orphan = path.join(claudeSkillsDir, 'zz-orphan-skill', 'SKILL.md');
    fs.mkdirSync(path.dirname(orphan), { recursive: true });
    fs.writeFileSync(orphan, '# orphan\n', 'utf8');
    await agentCoreCommand.action('compile', { directory: tempDir, target: 'claude-code' });
    assertPass('claude-code skill surface is reconciled, not appended', !fs.existsSync(orphan), orphan);
  });
}

async function testAgentCoreCompileEmitsGooseAdapterAndTruthfulManifest() {
  await withTempDir(async (tempDir) => {
    await agentCoreCommand.action('compile', { directory: tempDir, target: 'goose' });

    const gooseConfigPath = path.join(tempDir, '.goose', 'config.yaml');
    assertPass('agent-core compile --target goose emits .goose/config.yaml', fs.existsSync(gooseConfigPath));

    const skillsDir = path.join(tempDir, '.goose', 'skills');
    const skillCount = fs.existsSync(skillsDir) ? fs.readdirSync(skillsDir).length : 0;
    assertPass('goose adapter mirrors the governed skills', skillCount >= 40, String(skillCount));

    const manifest = yaml.parse(fs.readFileSync(path.join(tempDir, '.agents', 'manifest.yaml'), 'utf8'));
    assertPass(
      'manifest platforms record exactly the emitted platform',
      JSON.stringify(manifest.platforms) === JSON.stringify(['goose']),
      JSON.stringify(manifest.platforms),
    );
    assertPass(
      'manifest adapters block is derived from emitted platforms only',
      Object.keys(manifest.adapters || {}).join(',') === 'goose',
      JSON.stringify(Object.keys(manifest.adapters || {})),
    );
    assertPass('goose adapter surface lists the emitted config path', manifest.adapters.goose?.config === '.goose/config.yaml');
  });
}

async function testUnknownPlatformTargetIsRejected() {
  let rejected = false;
  try {
    await agentCoreCommand.action('compile', { directory: os.tmpdir(), target: 'cursor' });
  } catch (error) {
    rejected = /No adapter emitter/.test(error.message);
  }
  assertPass('compile --target cursor is rejected (no emitter behind it)', rejected);
}

function writeMcpFixture(tempDir, servers) {
  const mcpDir = path.join(tempDir, '.agents', 'mcp');
  fs.mkdirSync(path.join(mcpDir, 'bundles'), { recursive: true });
  fs.writeFileSync(
    path.join(mcpDir, 'registry.yaml'),
    yaml.stringify({ version: '2.0', bundles: { core: { file: 'bundles/core.yaml', required: true } } }),
  );
  fs.writeFileSync(path.join(mcpDir, 'bundles', 'core.yaml'), yaml.stringify({ version: '1.0', bundle: 'core', servers }));
}

async function testClaudeCodeEmitsMcpSettingsAndMcpJson() {
  const servers = [
    { id: 'filesystem', transport: 'stdio', package: '@modelcontextprotocol/server-filesystem', runtime: 'npx', env: { A: '1' } },
    { id: 'axon-bridge', transport: 'stdio', binary_resolver: [{ path: 'tools/mcp-axon-bridge/index.js', runtime: 'node' }] },
    { id: 'disabled-one', client_enabled: false, transport: 'stdio', binary_resolver: [{ path: 'x.js', runtime: 'node' }] },
  ];

  await withTempDir(async (tempDir) => {
    writeMcpFixture(tempDir, servers);
    await agentCoreCommand.action('compile', { directory: tempDir, target: 'claude-code' });
    const settings = JSON.parse(fs.readFileSync(path.join(tempDir, '.claude', 'settings.json'), 'utf8'));
    const mcp = JSON.parse(fs.readFileSync(path.join(tempDir, '.mcp.json'), 'utf8'));
    assertPass(
      'bundle with 2 enabled servers -> settings.json allowedMcpServers has 2',
      settings.allowedMcpServers.length === 2 &&
        settings.allowedMcpServers
          .map((e) => e.serverName)
          .sort()
          .join(',') === 'axon-bridge,filesystem',
      JSON.stringify(settings),
    );
    assertPass(
      '.mcp.json carries the same 2 servers with command/args/env',
      Object.keys(mcp.mcpServers).sort().join(',') === 'axon-bridge,filesystem' &&
        mcp.mcpServers['axon-bridge'].command === 'node' &&
        mcp.mcpServers.filesystem.command === 'npx' &&
        mcp.mcpServers.filesystem.env.A === '1',
      JSON.stringify(mcp),
    );
    const advertised = yaml.parse(fs.readFileSync(path.join(tempDir, '.agents', 'manifest.yaml'), 'utf8')).adapters?.claude_code || {};
    assertPass(
      'manifest advertises settings.json and .mcp.json when they were emitted',
      advertised.settings === '.claude/settings.json' && advertised.mcp === '.mcp.json',
      JSON.stringify(advertised),
    );
    assertPass(
      'rules/ and workflows/ are not emitted',
      !fs.existsSync(path.join(tempDir, '.claude', 'rules')) && !fs.existsSync(path.join(tempDir, '.claude', 'workflows')),
    );
  });

  await withTempDir(async (tempDir) => {
    await agentCoreCommand.action('compile', { directory: tempDir, target: 'claude-code' });
    assertPass(
      'no MCP bundle -> no .mcp.json and settings.json carries hooks but no allowedMcpServers',
      !fs.existsSync(path.join(tempDir, '.mcp.json')) &&
        (() => {
          const doc = JSON.parse(fs.readFileSync(path.join(tempDir, '.claude', 'settings.json'), 'utf8'));
          return Boolean(doc.hooks) && !('allowedMcpServers' in doc);
        })(),
    );
    const bare = yaml.parse(fs.readFileSync(path.join(tempDir, '.agents', 'manifest.yaml'), 'utf8')).adapters?.claude_code || {};
    assertPass(
      'no MCP bundle -> manifest does not advertise mcp',
      bare.entrypoint === 'CLAUDE.md' && bare.settings === '.claude/settings.json' && !('mcp' in bare),
      JSON.stringify(bare),
    );
  });

  await withTempDir(async (tempDir) => {
    const userSettings = JSON.stringify({ permissions: { allow: ['Bash(ls)'] } });
    fs.mkdirSync(path.join(tempDir, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(tempDir, '.claude', 'settings.json'), userSettings);
    await agentCoreCommand.action('compile', { directory: tempDir, target: 'claude-code' });
    assertPass(
      'user settings.json without MCP bundle keeps its keys and gains only the hooks key',
      (() => {
        const doc = JSON.parse(fs.readFileSync(path.join(tempDir, '.claude', 'settings.json'), 'utf8'));
        return (
          JSON.stringify(doc.permissions) === JSON.stringify({ allow: ['Bash(ls)'] }) && Boolean(doc.hooks) && !('allowedMcpServers' in doc)
        );
      })(),
    );
    const userAdvertised = yaml.parse(fs.readFileSync(path.join(tempDir, '.agents', 'manifest.yaml'), 'utf8')).adapters?.claude_code || {};
    assertPass(
      'user settings.json without MCP bundle is still advertised in the manifest',
      userAdvertised.settings === '.claude/settings.json' && !('mcp' in userAdvertised),
      JSON.stringify(userAdvertised),
    );
  });

  await withTempDir(async (tempDir) => {
    writeMcpFixture(tempDir, servers);
    fs.mkdirSync(path.join(tempDir, '.claude'), { recursive: true });
    fs.writeFileSync(
      path.join(tempDir, '.claude', 'settings.json'),
      JSON.stringify({ permissions: { allow: ['Bash(ls)'] }, allowedMcpServers: [{ serverName: 'mine' }] }),
    );
    fs.writeFileSync(path.join(tempDir, '.mcp.json'), JSON.stringify({ mcpServers: { mine: { command: 'x' } }, extra: true }));
    await agentCoreCommand.action('compile', { directory: tempDir, target: 'claude-code' });
    await agentCoreCommand.action('compile', { directory: tempDir, target: 'claude-code' });
    const settings = JSON.parse(fs.readFileSync(path.join(tempDir, '.claude', 'settings.json'), 'utf8'));
    const mcp = JSON.parse(fs.readFileSync(path.join(tempDir, '.mcp.json'), 'utf8'));
    assertPass(
      'pre-existing settings.json keeps user keys and entries, idempotent merge',
      settings.permissions.allow[0] === 'Bash(ls)' &&
        settings.allowedMcpServers.length === 3 &&
        settings.allowedMcpServers[0].serverName === 'mine',
      JSON.stringify(settings),
    );
    assertPass(
      'pre-existing .mcp.json keeps user servers and keys',
      mcp.mcpServers.mine.command === 'x' && mcp.extra === true && Object.keys(mcp.mcpServers).length === 3,
      JSON.stringify(mcp),
    );
  });
}

async function run() {
  console.log('Agent core compiler hook adapter tests');
  testCanonicalHookRegistryRequiresExplicitStatus();
  await testClaudeHookAdapterUsesActiveRegistryEntries();
  await testClaudeSettingsHooksRegistration();
  await testAgentCoreCompileCommandEmitsClaudeAdapter();
  await testAgentCoreCompileCommandEmitsCodexAdapter();
  await testAgentCoreCompileEmitsClaudeMdPointer();
  await testClaudeMdEmitterIsIdempotent();
  await testClaudeMdNotEmittedWithoutClaudeCode();
  await testAgentCoreCompileRegistersAgents();
  await testAgentCoreCompileRegistersPlugins();
  await testAgentCoreCompileRejectsActivePluginWithoutDefinition();
  await testAgentCoreCompileRejectsFailingPluginConformance();
  await testAgentCoreCompileRegistersMcpServers();
  await testManifestOmitsCatalogsWhenAbsent();
  await testClaudeCodeAgentSurfaceFormat();
  await testAgentCoreCompileEmitsClaudeCodeSkillAndAgentSurfaces();
  await testAgentCoreCompileEmitsGooseAdapterAndTruthfulManifest();
  await testClaudeCodeEmitsMcpSettingsAndMcpJson();
  await testUnknownPlatformTargetIsRejected();

  console.log(`\nCompiler hook tests: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    process.exit(1);
  }
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
