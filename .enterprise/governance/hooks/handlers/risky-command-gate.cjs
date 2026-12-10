'use strict';

/**
 * HSEOS risky-command gate.
 *
 * Event:    PreToolUse (matcher: Bash)
 * Blocking: true
 * Input:    Claude Code hook input as JSON on stdin
 *           ({ tool_name, tool_input: { command } }).
 * Output:   JSON on stdout, exit 0, in the documented PreToolUse shape:
 *           { hookSpecificOutput: { hookEventName: 'PreToolUse',
 *             permissionDecision: 'deny' | 'ask', permissionDecisionReason } }
 *           Silence (no output) means allow.
 *
 * Decisions
 *   deny  git push that forces or deletes main|master|develop;
 *         git branch -d|-D|--delete of main|master|develop.
 *   ask   any other forced/deleting git push; git reset --hard; git clean -f;
 *         rm with recursive + force (any order/combination); git branch -D;
 *         git checkout -- . / git restore . (working-tree discard).
 *   allow everything else (no output).
 *
 * The WHOLE command is analysed: it is split into segments on && || ; | & and
 * newlines, and the content of $( ... ), backticks, `sh|bash|zsh -c '...'` and
 * `eval ...` is analysed recursively. Leading wrappers (sudo, env, xargs,
 * timeout, ...) and VAR=value assignments are skipped. This is best-effort
 * static analysis, not a full shell parser: indirection through variables or
 * generated scripts cannot be seen, which is why a command name taken from a
 * variable together with destructive-looking arguments also asks.
 *
 * Fail-closed: empty/invalid input, a missing command, excessive nesting or any
 * unexpected internal error produces `ask`, never silent allow. No jq
 * dependency, no network, no side effects.
 */

const fs = require('node:fs');

const PROTECTED_BRANCHES = new Set(['main', 'master', 'develop']);
const MAX_DEPTH = 5;

const WRAPPERS = new Set([
  'sudo',
  'doas',
  'env',
  'command',
  'builtin',
  'exec',
  'nohup',
  'time',
  'nice',
  'ionice',
  'timeout',
  'stdbuf',
  'setsid',
  'xargs',
  'chronic',
]);
const KEYWORDS = new Set(['{', '!', 'then', 'do', 'else', 'elif', 'if', 'while', 'until']);
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh']);
const INTERESTING = new Set(['git', 'rm', 'eval', ...SHELLS]);

const base = (word) => word.replace(/^.*\//, '');

/** Index of the char closing a `$(` opened just before `from`. */
function matchParen(src, from) {
  let depth = 1;
  let i = from;
  while (i < src.length) {
    const c = src[i];
    if (c === '\\') {
      i += 2;
      continue;
    }
    if (c === "'") {
      const j = src.indexOf("'", i + 1);
      i = j === -1 ? src.length : j + 1;
      continue;
    }
    if (c === '(') depth += 1;
    else if (c === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  return src.length;
}

/** Split a command string into command word lists plus nested snippets. */
function parse(src) {
  const commands = [];
  const nested = [];
  let words = [];
  let word = null;
  const pushWord = () => {
    if (word !== null) {
      words.push(word);
      word = null;
    }
  };
  const endCommand = () => {
    pushWord();
    if (words.length > 0) commands.push(words);
    words = [];
  };
  const append = (text) => {
    word = (word === null ? '' : word) + text;
  };
  const takeSubstitution = (i) => {
    // src[i] === '$' and src[i + 1] === '('
    const end = matchParen(src, i + 2);
    nested.push(src.slice(i + 2, end));
    return end + 1;
  };
  const takeBacktick = (i) => {
    const j = src.indexOf('`', i + 1);
    const end = j === -1 ? src.length : j;
    nested.push(src.slice(i + 1, end));
    return end + 1;
  };

  let i = 0;
  while (i < src.length) {
    const c = src[i];
    switch (c) {
      case '\\': {
        if (src[i + 1] === '\n') {
          i += 2;
          continue;
        }
        append(src[i + 1] ?? '');
        i += 2;

        break;
      }
      case "'": {
        const j = src.indexOf("'", i + 1);
        const end = j === -1 ? src.length : j;
        append(src.slice(i + 1, end));
        i = end + 1;

        break;
      }
      case '"': {
        append('');
        i += 1;
        while (i < src.length && src[i] !== '"') {
          if (src[i] === '\\') {
            append(src[i + 1] ?? '');
            i += 2;
          } else if (src[i] === '$' && src[i + 1] === '(') {
            i = takeSubstitution(i);
          } else if (src[i] === '`') {
            i = takeBacktick(i);
          } else {
            append(src[i]);
            i += 1;
          }
        }
        i += 1;

        break;
      }
      default: {
        if (c === '$' && src[i + 1] === '(') {
          i = takeSubstitution(i);
        } else
          switch (c) {
            case '`': {
              i = takeBacktick(i);

              break;
            }
            case ' ':
            case '\t':
            case '\r': {
              pushWord();
              i += 1;

              break;
            }
            case '\n':
            case ';': {
              endCommand();
              i += 1;

              break;
            }
            case '&':
            case '|': {
              const redirect = c === '&' && (/[<>]$/.test(word ?? '') || src[i + 1] === '>');
              if (redirect) {
                append(c);
                i += 1;
              } else {
                endCommand();
                i += 1;
                while (src[i] === '&' || src[i] === '|') i += 1;
              }

              break;
            }
            case '(':
            case ')': {
              endCommand();
              i += 1;

              break;
            }
            default: {
              append(c);
              i += 1;
            }
          }
      }
    }
  }
  endCommand();
  return { commands, nested };
}

const isShortCluster = (arg) => /^-[A-Za-z]+$/.test(arg);
const hasShort = (args, letter) => args.some((a) => isShortCluster(a) && a.includes(letter));
const normaliseBranch = (name) => name.replace(/^refs\/heads\//, '');

function analysePush(args, out) {
  const positional = [];
  let force = false;
  let del = false;
  let mirror = false;
  for (let k = 0; k < args.length; k += 1) {
    const a = args[k];
    if (a === '--') {
      positional.push(...args.slice(k + 1));
      break;
    }
    if (a === '-o' || a === '--push-option' || a === '--repo' || a === '--receive-pack' || a === '--exec') {
      k += 1;
    } else if (a === '--force' || a === '-f' || a.startsWith('--force-with-lease') || a === '--force-if-includes') {
      force = true;
    } else if (a === '--delete') {
      del = true;
    } else if (a === '--mirror') {
      mirror = true;
    } else if (isShortCluster(a)) {
      if (a.includes('f')) force = true;
      if (a.includes('d')) del = true;
    } else if (!a.startsWith('-')) {
      positional.push(a);
    }
  }
  // positional[0] is the remote when present; the rest are refspecs.
  const refspecs = positional.slice(1);
  let protectedHit = null;
  let refspecDelete = false;
  let refspecForce = false;
  for (const spec of refspecs) {
    let s = spec;
    let specForce = false;
    if (s.startsWith('+')) {
      specForce = true;
      s = s.slice(1);
    }
    let dst = s;
    let specDelete = false;
    if (s.includes(':')) {
      const [src, to] = [s.slice(0, s.indexOf(':')), s.slice(s.indexOf(':') + 1)];
      dst = to;
      if (src === '') specDelete = true;
    }
    if (specForce) refspecForce = true;
    if (specDelete) refspecDelete = true;
    const dangerous = force || del || specForce || specDelete;
    if (dangerous && PROTECTED_BRANCHES.has(normaliseBranch(dst))) protectedHit = normaliseBranch(dst);
  }
  if (protectedHit) {
    out.push({
      level: 'deny',
      reason: `git push that forces or deletes the protected branch '${protectedHit}' is blocked. Use a pull request; never rewrite or delete main/master/develop.`,
    });
    return;
  }
  if (force || del || mirror || refspecForce || refspecDelete) {
    const what = mirror ? '--mirror' : force || refspecForce ? 'forced' : 'deleting';
    out.push({
      level: 'ask',
      reason: `${what} git push can rewrite or remove remote history. Confirm this is intended.`,
    });
  }
}

function analyseBranch(args, out) {
  const names = args.filter((a) => !a.startsWith('-'));
  const del = args.includes('--delete') || hasShort(args, 'd') || hasShort(args, 'D');
  if (!del) return;
  const hit = names.map((n) => normaliseBranch(n)).find((n) => PROTECTED_BRANCHES.has(n));
  if (hit) {
    out.push({ level: 'deny', reason: `Deleting the protected branch '${hit}' is blocked.` });
    return;
  }
  const hard =
    hasShort(args, 'D') || ((args.includes('--delete') || hasShort(args, 'd')) && (args.includes('--force') || hasShort(args, 'f')));
  if (hard) out.push({ level: 'ask', reason: 'git branch -D force-deletes a branch even when unmerged. Confirm this is intended.' });
}

function analyseGit(args, out) {
  // Skip git global options to reach the subcommand.
  const withValue = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--config-env']);
  let k = 0;
  while (k < args.length && args[k].startsWith('-')) {
    k += withValue.has(args[k]) ? 2 : 1;
  }
  const sub = args[k];
  const rest = args.slice(k + 1);
  switch (sub) {
    case 'push': {
      analysePush(rest, out);
      break;
    }
    case 'branch': {
      analyseBranch(rest, out);
      break;
    }
    case 'reset': {
      if (rest.includes('--hard'))
        out.push({ level: 'ask', reason: 'git reset --hard discards uncommitted work. Confirm this is intended.' });
      break;
    }
    case 'clean': {
      if (rest.includes('--force') || hasShort(rest, 'f'))
        out.push({ level: 'ask', reason: 'git clean -f deletes untracked files permanently. Confirm this is intended.' });
      break;
    }
    case 'checkout': {
      if (rest.includes('.'))
        out.push({ level: 'ask', reason: 'git checkout -- . discards all working-tree changes. Confirm this is intended.' });
      break;
    }
    case 'restore': {
      const stagedOnly = (rest.includes('--staged') || rest.includes('-S')) && !(rest.includes('--worktree') || rest.includes('-W'));
      if (rest.includes('.') && !stagedOnly)
        out.push({ level: 'ask', reason: 'git restore . discards all working-tree changes. Confirm this is intended.' });
      break;
    }
    default:
  }
}

function analyseRm(args, out) {
  let recursive = false;
  let force = false;
  for (const a of args) {
    if (a === '--') break;
    if (a === '--recursive') recursive = true;
    else if (a === '--force') force = true;
    else if (isShortCluster(a)) {
      if (/[rR]/.test(a)) recursive = true;
      if (a.includes('f')) force = true;
    }
  }
  if (recursive && force)
    out.push({ level: 'ask', reason: 'rm with recursive + force deletes files without recovery. Confirm this is intended.' });
}

function analyseWords(words, depth, out) {
  let k = 0;
  let wrapped = false;
  for (;;) {
    const w = words[k];
    if (w === undefined) return;
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w) || KEYWORDS.has(w)) {
      k += 1;
    } else if (WRAPPERS.has(base(w))) {
      wrapped = true;
      k += 1;
      while (
        k < words.length &&
        (words[k].startsWith('-') || /^\d+(\.\d+)?[smhd]?$/.test(words[k]) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[k]))
      )
        k += 1;
    } else {
      break;
    }
  }
  if (wrapped) {
    const found = words.findIndex((w, idx) => idx >= k && INTERESTING.has(base(w)));
    if (found !== -1) k = found;
  }
  const name = base(words[k]);
  const args = words.slice(k + 1);
  switch (name) {
    case 'git': {
      analyseGit(args, out);
      break;
    }
    case 'rm': {
      analyseRm(args, out);
      break;
    }
    case 'eval': {
      analyse(args.join(' '), depth + 1, out);
      break;
    }
    default: {
      if (SHELLS.has(name)) {
        const c = args.findIndex((a) => /^-[A-Za-z]*c[A-Za-z]*$/.test(a));
        if (c !== -1 && args[c + 1] !== undefined) analyse(args[c + 1], depth + 1, out);
      } else if (
        /^\$\{?[A-Za-z_][A-Za-z0-9_]*\}?$/.test(words[k]) &&
        args.some((a) => /^-[A-Za-z]*[rRfD]/.test(a) || ['push', 'reset', 'clean', '--force', '--hard'].includes(a))
      ) {
        out.push({
          level: 'ask',
          reason: 'The command name comes from a variable, so its destructive arguments cannot be verified. Confirm this is intended.',
        });
      }
    }
  }
}

function analyse(src, depth, out) {
  if (depth > MAX_DEPTH) {
    out.push({ level: 'ask', reason: 'Command nesting is too deep to analyse. Confirm this is intended.' });
    return;
  }
  const { commands, nested } = parse(src);
  for (const words of commands) analyseWords(words, depth, out);
  for (const inner of nested) analyse(inner, depth + 1, out);
}

function emit(decision, reason) {
  process.stdout.write(
    `${JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: decision,
        permissionDecisionReason: `[HSEOS risky-command-gate] ${reason}`,
      },
    })}\n`,
  );
}

function decide() {
  if (process.stdin.isTTY) return { decision: 'ask', reason: 'no hook input on stdin; cannot verify the command.' };
  const raw = fs.readFileSync(0, 'utf8');
  if (!raw.trim()) return { decision: 'ask', reason: 'empty hook input; cannot verify the command.' };
  let input;
  try {
    input = JSON.parse(raw);
  } catch {
    return { decision: 'ask', reason: 'hook input is not valid JSON; cannot verify the command.' };
  }
  if (input === null || typeof input !== 'object') {
    return { decision: 'ask', reason: 'hook input is not a JSON object; cannot verify the command.' };
  }
  if (typeof input.tool_name === 'string' && input.tool_name !== 'Bash') return null;
  const command = input.tool_input && input.tool_input.command;
  if (typeof command !== 'string' || !command.trim()) {
    return { decision: 'ask', reason: 'hook input has no tool_input.command; cannot verify the command.' };
  }
  const findings = [];
  analyse(command, 0, findings);
  const denies = findings.filter((f) => f.level === 'deny');
  const asks = findings.filter((f) => f.level === 'ask');
  const pick = denies.length > 0 ? denies : asks;
  if (pick.length === 0) return null;
  return { decision: denies.length > 0 ? 'deny' : 'ask', reason: [...new Set(pick.map((f) => f.reason))].join(' ') };
}

try {
  const result = decide();
  if (result) emit(result.decision, result.reason);
} catch (error) {
  emit('ask', `internal error while analysing the command (${error && error.message ? error.message : 'unknown'}); confirm manually.`);
}
process.exitCode = 0;
