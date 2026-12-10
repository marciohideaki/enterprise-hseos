# WAVE W1 — hooks que rodam de verdade · `feature/audit-gaps-w1-hooks` (base `40182ab1`, atualizada com `master` `8274312c`)

Achados cobertos (auditoria de 2026-12-08): **B2** (hooks Claude Code gravados num arquivo que o Claude Code não carrega; nove
entradas lendo variáveis de ambiente que o Claude Code não define) e **B1** (gate de "comando destrutivo" que só avisava e saía 0).

| Task | Commit | Validação governada (suíte completa) |
|---|---|---|
| T1.0 premissa (Commander) | — | evidência executada, abaixo |
| T1.1 hooks em `.claude/settings.json` | `2654c550` | exit 0 |
| T1.2 entrada por stdin + gate destrutivo + D7/D7b + D8 | `19b56cbb` | exit 0 |
| T1.3 guard do registro de hooks | `906b639e` | exit 0 |
| integração com `master` (W5) | merge desta onda | ver PR |

## T1.0 — premissa confirmada por execução (2026-12-10, Claude Code 2.1.341, cwd neste repositório)
`capability-intake-guard.sh` chamado à mão com `{"tool_name":"Write","tool_input":{"file_path":"$TMPDIR/…/.hseos/config/platform-bindings.yaml"}}`
→ exit 2, `permissionDecision: deny`. O mesmo `Write`, feito pela ferramenta da sessão, foi **aceito**: o hook declarado só em
`.claude/hooks.json` do projeto não rodou. Documentação oficial (https://code.claude.com/docs/en/hooks.md, "Hook locations"): hooks vêm de
`settings*.json`, política gerenciada, plugin e frontmatter; `.claude/hooks.json` de projeto não é local de hooks.

## T1.1 — adapter registra os hooks onde o Claude Code os lê
- `adapters/claude-code.js`: a chave `hooks` de `.claude/settings.json` recebe os hooks ativos (sem `description`), por merge que
  preserva entradas e chaves do usuário, idempotente (2ª compilação byte-idêntica), sem sobrescrever JSON inválido.
- `.claude/hooks.json` continua emitido como registro do conjunto gerenciado (é por ele que a próxima compilação e o uninstall
  distinguem o que é do HSEOS).
- Uninstall remove do `settings.json` só as entradas gerenciadas. `doctor` (`adapters_compiled`) e `audit` (`checkAdapterDrift`)
  passam a verificar o `settings.json`.
- Evidência do executor: casos (a)–(g) verdes; `test:install` 28/0, `test:verify` 25/0, `test:compiler-hooks` 65/0; mutações "gravar só
  `hooks.json`" e "audit lendo `hooks.json`" reprovam.

## T1.2 — entrada por stdin e gate destrutivo que decide
- Nenhuma ocorrência de `CLAUDE_TOOL_` resta em `.enterprise/governance/`, `.agents/`, `.claude/hooks.json`, `.codex/hseos-hooks.json` e
  `scripts/` (conferido pelo Commander: 0 arquivos). Handlers migrados para ler o stdin JSON, com o argumento posicional só como fallback
  quando o stdin vem vazio. Escopo ampliado pela própria regra: handlers `ado-*` e o plugin `hseos-hookify` usavam o mesmo contrato.
- `risky-command-gate.cjs` (Node, sem `jq`, nunca falha aberto) substitui o aviso. Analisa o comando inteiro (`&&`, `||`, `;`, `|`, `&`,
  `$()`, crases, `sh|bash -c`, `eval`, `sudo`, `xargs`). Conferido pelo Commander com entrada JSON real: `git push --force origin master`,
  `git push origin +HEAD:develop` e `bash -c "git branch -D main"` → deny; `cd x && rm -rf y` e `git reset --hard HEAD~1` → ask;
  `ls -la`, `rm file.txt`, `git push origin feature/x` → allow; entrada inválida → ask.
- D7/D7b: hooks de backup antes de Edit e de auto-format após Edit → `inactive` (o compilador aceita `active|inactive|pending|deprecated`).
- D8: `test/test-package-surface.js` — `ENTRY_CEILING` 1556 → 1559; `.enterprise` 472 → 474; `.agents` 207 → 208.
- O teste antigo do `claude-md-guard` passava o caminho como argumento, o que mascarava o defeito; agora usa stdin JSON.

## T1.3 — guard do registro
`test/test-blocking-hooks.js` reprova, em todo PR: (1) qualquer `CLAUDE_TOOL_` no registro; (2) hook ativo `blocking: true` que não
consiga bloquear (handler sem `permissionDecision`, `decision: block` ou exit 2), ou em evento que não aceita bloqueio; (3) handler
compilado ausente ou divergente da fonte (sha256); (4) hook ativo que não chegue à chave `hooks` do `settings.json` gerado, ou hook
inativo que chegue; mais uma fumaça do gate destrutivo. Mutação por regra reprova. Lista de eventos bloqueantes conforme a documentação
oficial (PreToolUse, UserPromptSubmit, Stop, SubagentStop, TeammateIdle, PreCompact, TaskCreated, TaskCompleted).
- **Defeito real achado pelo guard e corrigido**: `sessionstart-…-governance-context-invalidate` e `sessionend-…` estavam `blocking: true`,
  mas SessionStart/SessionEnd não aceitam bloqueio. Passaram a `false` (metadado: o adapter Claude ignora o campo; Codex/Goose só o copiam).
- 13 entradas bloqueantes ativas, cada uma com mecanismo identificado; `test:hooks` 65/0.

## Integração com a `master`
Merge sem conflitos. Na árvore combinada: `test:hooks` 65/0, `npm run lint` exit 0 (com o `no-undef` da W5), `test:kernel-quality` 16/0,
`test-package-surface.js` 1/1.

## Decisão pendente do owner (efeito da D9)
Este repositório não versiona `.claude/settings.json` com hooks (D9). Por isso, rodados à mão aqui, `agent-core compile --check`,
`agent-core doctor` e `agent-core audit` acusam 42 hooks ausentes do `settings.json`. Nenhum gate de CI ou teste roda esses comandos contra
a raiz do repositório (os testes compilam em `$TMPDIR`). Opções: (a) versionar `.claude/settings.json` aqui — os hooks do HSEOS passam a
valer nas sessões do owner neste repo (inclusive guard de liveness, gate destrutivo, guard de capacidade) e duplicam os que o
`~/.claude/settings.json` global já liga; (b) manter, aceitando o drift nesses três comandos neste repo.

## Não verificado
- Carregamento real dos hooks num projeto instalado por uma sessão Claude Code nova (a prova executada foi da premissa; a correção é
  provada por testes de compilação e pela documentação). Verificação recomendada ao owner: instalar num projeto e rodar `/hooks`.
- Codex: o contrato de entrada por stdin dos handlers vale para o Codex pelo precedente registrado (2026-08-24), não testado com Codex real.
- Node 22 local (prova pelo CI do PR).
