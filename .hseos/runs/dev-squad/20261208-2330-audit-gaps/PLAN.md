# Plano — cobertura dos gaps da auditoria proposta × implementação (HSEOS)

- Projeto: `enterprise-hseos` · base auditada: `40182ab1195024926cfb500d0bdbcbd22e92f036` (2026-12-08)
- Origem: auditoria cética de 2026-12-08, veredito **NÃO SUSTENTADA** (3 BLOCKER, 7 MAJOR, 14 MINOR)
- Estado: **proposta** — nada implementado; aguarda aprovação do owner e as decisões D1–D6

## 1. Objetivo e critério de sucesso

Levar o veredito para **PROPOSTA SUSTENTADA** (ou SUSTENTADA COM RESSALVAS declaradas) sem afrouxar nenhum gate:
cada alegação pública crítica passa a ser `VERIFICADO-*` por mecanismo determinístico, ou é reescrita para o
que o código prova. Regra de corte: **onde implementar for caro, corrigir a alegação; onde a alegação for de
segurança/governança e barata de implementar, implementar.**

Aceite global (verificável):
1. Reauditoria cega dos BLOCKER B1–B3 e MAJOR M1–M7 com classe `VERIFICADO-*` ou alegação removida/reescrita.
2. Um gate determinístico na suíte (`test:governance` ou novo `test:doc-claims`) que falha se README/docs voltarem
   a citar comando inexistente, versão divergente, slug errado ou link que não resolve no tarball.
3. `npm test` integral verde em `master` após as ondas, CI verde, 0 atribuição de IA.

## 2. Diagnóstico (gap → causa → decisão de tratamento)

| Achado | Causa raiz verificada | Tratamento |
|---|---|---|
| **B2** hooks Claude Code inertes | `adapters/claude-code.js:243-248` grava só `.claude/hooks.json` (não é local de hooks do Claude Code); `settings.json` recebe só `allowedMcpServers` | **Implementar**: mesclar a chave `hooks` gerenciada em `.claude/settings.json` (formato já idêntico — `buildClaudeHooksJson` retorna `{hooks:{…}}`) |
| **B2b** contrato de entrada errado | 9 hooks do registry leem `$CLAUDE_TOOL_COMMAND/FILE_PATH/NAME` (env); o Claude Code entrega a entrada em stdin JSON → inertes mesmo carregados (hipótese a confirmar no spike T1.0) | **Implementar**: helper único de leitura stdin JSON; migrar os 9 |
| **B1** HITL destrutivo só avisa | `registry.yaml:59-70`: `echo … >&2`, exit 0, `blocking: true` sem efeito; casa só prefixo | **Implementar** handler `risky-command-gate` com `permissionDecision` (ask/deny) sobre o comando inteiro (cadeias `&&`, `;`, `\|`, subshell) |
| **B3** "imutável" | Mecanismo real é change-control por metadados; `required_pull_request_reviews: null` | **Reescrever** alegação + **implementar** pin de digest da Constituição verificado em CI (ADR) — D1 |
| **M1** instalação documentada (v3.4.2) sem terminal/isolamento/API/SDK; "unpublished" falso | README mistura release estável e candidata v4 | **Reescrever** seção de instalação: estável × candidata (pré-release `ai-provider.6`), com tabela "o que cada release contém" — D2 |
| **M2** `engineering-check` testa backend errado | `engineering-sandbox-check.js:94-117` só sonda `ai-jail`; `remaining_gates` fixo | **Implementar** sonda do executor (`resourceParent` + launch bwrap trivial); backends reportados separados; gates calculados — D4 |
| **M3** F07 `not_verified_for_evolution` × ✅ na matriz | F07 é wave 7, fora do gate de prontidão, embora o terminal dependa dela | Nota na matriz + F07 como dependência no `terminal-readiness.json`; promoção do status = D3 |
| **M4** `hseos verify/audit/doctor` inexistentes | Texto do README desatualizado | **Reescrever** para `agent-core …` (sem aliases: evita superfície nova) |
| **M5** T9 "documentação factual" passa falsamente | `verify-doc-facts.sh` só confere skills/agents/CHANGELOG | **Implementar** gate de alegações de docs (T3.1) e religar T9 a ele |
| **M6** badge de versão / CHANGELOG `.6` ausente | Manual | Coberto por T3.1 (gate) + T3.2 (correção) |
| **M7** células de terceiros ❌ sem fonte | Matriz antiga | Trocar por `—` (não avaliado) ou citar fonte por célula |
| MINORs de docs (slug, 12 invariantes, 37 testes, MCP 3/4 e portas, plugins 4/9, W6 colidindo, Claude CLI obrigatório, PT-BR sem ATLAS, imagem quebrada, `[Unreleased]` fora de ordem, citação F20, F11 sem `test-job-recovery`) | Deriva documental | T3.2 / T3.4, protegidos por T3.1 |
| Links do README quebram no tarball (23/32) | Docs não empacotados | URLs absolutas do GitHub para docs não publicados + asserção em `test-package-surface.js` — sem mexer no orçamento |
| Desconexão abrupta de cliente não testada | Só detach gracioso na jornada | **Implementar** teste: SIGKILL do cliente durante attach/command → terminal segue `running`, cursor contínuo |
| Recusa de isolamento na criação não exercida sem privilégio | Sem injeção de falha | **Implementar** teste com injeção (DI/override de cgroup) → `ENGINEERING_ISOLATION_UNAVAILABLE` sem efeito |
| `test-f14v4` falha com repo sob `$TMPDIR` e suja o repo | Teste assume repoRoot fora de `$TMPDIR` | **Corrigir teste**: TMPDIR dedicado para o filho; nunca gravar no repo |
| `test:terminals` intermitente (409 `CONTROL_SEQUENCE_CONFLICT` no ramo autorizado) | Corrida de sequência no teste (a confirmar) | **Diagnosticar e corrigir**, limite de 3 rodadas (§3h) |
| Lint: `no-undef` desligado em `tools/**` fora do kernel | `eslint.config.mjs:114,126` | Ligar `no-undef` em `tools/**`/`scripts/**` — D5 |
| `tools/` 393/393 e `packages/` 137/137 no teto do pacote | Orçamento G3 | Restrição de execução: **não criar arquivo publicado novo** sem D6 |

Fora deste plano (backlog explícito, não iniciar): testes de comportamento das personas (KUBE/ORBIT/GHOST/BLITZ),
teste de instalação OpenCode, campanhas pagas de consumidor real (OG-02..OG-04), governança gerenciada (F24),
macOS/Windows, guard de HEAD destacado no pre-commit.

## Decisões consultadas

Busca com `decision-scan --project enterprise-hseos` (vault + repositório) em 2026-12-08.

| Termos | Decisão encontrada | Efeito no plano |
|---|---|---|
| `hooks.json` | vault `_decisions/2026-04-27-agent-core-agnostic-adapters.md:13-25` — `.agents/` é o core portátil; `.claude/hooks.json` foi o alvo do adapter Claude | T1.1 **mantém** a decisão (registry neutro → adapter) e corrige só o arquivo-alvo do adapter; atualizar `.agents/adapters/claude-code.yaml` e registrar a mudança em ADR curta ou adendo |
| `hooks.json` | vault `_decisions/2026-08-24-hooks-codex-espelham-claude-code.md:16-39` — Codex usa `hooks.json` (válido para o Codex); payload real capturado para validar matcher | T1.3 só confere paridade do contrato stdin no Codex, sem mudar o arquivo-alvo dele; reutilizar a técnica de captura de payload real no spike T1.0 |
| `ai-jail` | `ADR-0012-agent-os-sandboxing.md:18-24` — `ai-jail` é provider externo; HSEOS orquestra, não reimplementa | T2.1 **não** altera o `ai-jail`; a sonda atual vira "perfil do supervisor (ADR-0012)" |
| `F07 sandbox`, `ai-jail` | `ADR-0041-engineering-executor-boundary.md` (Accepted, candidato) — o executor de engenharia é o bwrap de `agent-isolation-attestation`; `ai-jail` 1.20.0 manteve o workspace só leitura mesmo com `rw-map`; sem fallback para execução sem isolamento | Explica o `blocked` da auditoria (`workspace_write_confirmed:false`). T2.1 adiciona a sonda do **executor bwrap** como diagnóstico das tarefas; T2.2 preserva "sem fallback" |
| `solo-maintainer` | `AGENTS.md:175` — revisão aprovadora separada não é exigida; checks obrigatórios e fronteira de PR são | D1 não reabre o modo solo por padrão; o pin de digest (T4.1) é o mecanismo compensatório |
| `teto G3` | `ADR-0047…:8` — teto do pacote só pelo número medido (G3); vault `2026-10-14-g3-da-b2-realocacao-de-orcamento-confirmada` | D6 segue o rito G3 (medir e pedir), nunca afrouxar o teste |
| `constituição imutável digest`, `engineering-check executor`, `orçamento pacote budget`, `no-undef lint tools` | nenhum resultado (não prova ausência) | D1, D5 tratados como decisões novas do owner |

## 3. Decisões do owner (bloqueiam só as tarefas indicadas)

| ID | Decisão | Recomendação | Bloqueia |
|---|---|---|---|
| D1 | "Imutável": reescrever para "change-controlled" e/ou pin de digest da Constituição em CI; exigir revisão de CODEOWNERS? | Reescrever **e** pin de digest (ADR nova); manter modo solo-maintainer declarado | T4.1 |
| D2 | Instalação do README: manter v3.4.2 como estável e documentar v4 como pré-release, ou promover a v4 | Separar estável × candidata com tabela de recursos por release | T3.2 (seção instalação) |
| D3 | F07: promover `deterministic` para escopo verificado (executor 13/13 existe) ou manter `not_verified` com nota | Manter + nota pública agora; promoção como decisão separada com evidência de T2.1/T2.2 | T2.3 |
| D4 | Política do gate destrutivo: `ask` geral; `deny` para force-push/delete em branch protegida? | `ask` geral + `deny` para protegidas | T1.2 |
| D5 | Ligar `no-undef` em `tools/**` e `scripts/**` | Sim (só `no-undef`; `no-unused-vars` fica no backlog) | T5.3 |
| D6 | Orçamento do pacote (G3): +N arquivos em `tools/` | Só se T1.2 precisar de handler novo publicado; preferir estender handler existente | T1.2 (se arquivo novo) |

## 4. Ondas e tarefas

Tamanhos: S ≤ ½ dia · M ≈ 1 dia · L > 1 dia (estimativa, não compromisso).

### W1 — Enforcement real no Claude Code (BLOCKER B1, B2) · branch `feature/audit-gaps-w1-hooks`

| Task | Escopo | Aceite verificável | Tam. |
|---|---|---|---|
| T1.0 spike | Confirmar contrato: locais de hooks (doc oficial já lida) e entrada por stdin; verificação manual do owner com `/hooks` numa sessão de projeto instalado (US$ 0, sem chamada a modelo) | Registro em `docs/…` com a evidência; se `/hooks` contradizer a doc, replanejar W1 antes de T1.1 | S |
| T1.1 | `claude-code.js`: mesclar `hooks` gerenciados em `.claude/settings.json` preservando entradas do usuário; identificar entradas gerenciadas por caminho de handler (`.agents/hooks/handlers/`) ou lockfile; idempotente; `uninstall` remove só as gerenciadas; `.claude/hooks.json` deixa de ser emitido (ou fica como espelho declarado); `doctor`/`audit` passam a ler `settings.json` | Testes: (a) instalação limpa gera `settings.json.hooks`; (b) hooks do usuário sobrevivem; (c) 2ª instalação não duplica; (d) uninstall remove só gerenciadas; (e) JSON inválido não é sobrescrito. Atualizar `test-agent-core-compiler-hooks`, `test-installation-components`, `test-agent-core-verify-audit-doctor`. Mutação: emitir só em `hooks.json` → teste falha | M |
| T1.2 | Contrato de entrada: helper único (stdin JSON → campos) e migração dos 9 hooks `$CLAUDE_TOOL_*`; novo/estendido handler `risky-command-gate` com `permissionDecision` conforme D4, analisando o comando inteiro | `test-blocking-hooks.js` alimenta stdin JSON real para cada hook bloqueante; casos: `git push --force origin master` → deny; `cd x && rm -rf y` → ask; `ls` → allow; mutação "handler sai 0" → teste falha | M |
| T1.3 | Guard determinístico do registry: todo `blocking: true` aponta para handler que emite decisão; nenhuma referência `$CLAUDE_TOOL_`; Codex (`.codex/hseos-hooks.json`) com o mesmo contrato | Teste novo na suíte; mutação reintroduzindo `$CLAUDE_TOOL_COMMAND` → falha | S |

### W2 — Verdade do isolamento (MAJOR M2, M3; lacunas de teste) · branch `feature/audit-gaps-w2-isolation`

| Task | Escopo | Aceite verificável | Tam. |
|---|---|---|---|
| T2.1 | `engineering-check`: sonda do executor bwrap (pré-requisitos de `resourceParent` + launch trivial via `executeIsolatedCommand`), conforme ADR-0041; a sonda `ai-jail` existente fica rotulada como perfil do supervisor (ADR-0012), sem alteração do provider; `remaining_gates` calculado; saída distingue `executor_ready` de `supervisor_sandbox_ready` | Teste: host com executor ok e ai-jail falho → `executor_ready:true`; injeção de cgroup não delegado → `blocked` com motivo; `docs/terminal.md:37-41` atualizado | M |
| T2.2 | Recusa na criação de tarefa sem isolamento: injeção de falha de pré-requisito → `ENGINEERING_ISOLATION_UNAVAILABLE`, nenhum efeito (sem workspace, sem evento de execução) | Teste novo sem privilégio; mutação "fallback sem isolamento" → teste falha | S |
| T2.3 | F07: dependência declarada no `terminal-readiness.json` + nota na matriz; promoção conforme D3 | `test-terminal-readiness.js` passa a exigir F07 listada com status e escopo | S |
| T2.4 | Desconexão abrupta: SIGKILL do processo cliente durante `terminal-attach` e durante `control command` | Terminal continua `running`; eventos sem lacuna no cursor; nenhum processo órfão | S |

### W3 — Documentação verdadeira e protegida por gate (M4–M7 + MINORs) · branch `feature/audit-gaps-w3-docs`

| Task | Escopo | Aceite verificável | Tam. |
|---|---|---|---|
| T3.1 | Gate `test:doc-claims` (ou extensão de `verify-doc-facts.sh`): versão do badge = `package.json`; todo `hseos <cmd> [ação]` em README/getting-started/terminal.md existe no `command-manifest.json`; slug `marciohideaki/enterprise-hseos`; contagens MCP/plugins/handlers derivadas dos arquivos; links relativos resolvem no repo **e** no tarball (ou são absolutos) | Na suíte e na CI; mutações (badge errado, `hseos verify`, slug `hseos`, link morto) → falha cada uma. **Escrito antes de T3.2 para provar que detecta os erros atuais** | M |
| T3.2 | Correções do README (EN e PT-BR): instalação (D2); `agent-core verify/audit/doctor`; remover "12 invariants"/"37 tests" ou citar fonte; MCP stdio por padrão; 9 plugins scaffolded; renomear ondas legadas (ex.: R0–R9) para não colidir com W6; Claude Code CLI opcional; ATLAS no PT-BR; matriz: "change-controlled" (D1), HITL com o gate de T1.2, isolamento com nota F07, terceiros `—` ou fonte; "unpublished" corrigido | T3.1 verde; `verify-doc-facts.sh` 0; revisão cética de docs contra código | M |
| T3.3 | CHANGELOG: entrada `4.0.0-ai-provider.6`, `[Unreleased]` no topo; `getting-started.md` imagem; `requirements.json`: F20 `MAPA.md:257-261`, F11 com `test-job-recovery.js` | Guards de inventário verdes | S |
| T3.4 | Readiness: `revision` atualizada; T9 religado ao gate de T3.1 | `test-terminal-readiness.js` verde | S |

Dependência: T3.2 consome os resultados de W1 (texto do HITL) e W2 (texto do isolamento) → entra por último.

### W4 — Mecanismo constitucional (B3) · branch `feature/audit-gaps-w4-constitution` · requer D1

| Task | Escopo | Aceite verificável | Tam. |
|---|---|---|---|
| T4.1 | ADR nova: Constituição change-controlled com pin de digest (sha256 em `.agents/manifest.yaml` ou arquivo próprio); `validate-constitutional-change.js` exige que a mudança de conteúdo atualize o digest **e** referencie ADR Accepted que cite o novo digest | Mutação: 1 byte na Constituição sem atualizar o pin → CI falha; com pin + ADR → passa | M |
| T4.2 | Mapa Sete Leis → mecanismo (hook/teste/CI) ou "texto", publicado e verificado por teste (cada mecanismo citado existe) | Teste de existência; README cita o mapa | S |

### W5 — Higiene de testes e lint · branch `feature/audit-gaps-w5-tests`

| Task | Escopo | Aceite verificável | Tam. |
|---|---|---|---|
| T5.1 | `test-f14v4.js:1043`: TMPDIR dedicado para o filho, independentemente de onde está o repo; nada gravado no repo | Passa com repo dentro e fora de `$TMPDIR`; `git status` limpo depois | S |
| T5.2 | Flake `test-terminal-api.js:108` (409 no ramo autorizado): causa raiz e correção; issue registrada | 20 execuções sob `heavy-run --pin` sem falha; máx. 3 rodadas (§3h) | S–M |
| T5.3 | `no-undef` em `tools/**`/`scripts/**` (D5) + correções | `npm run lint` 0; mutação da auditoria (chamada indefinida em `tools/`) → lint falha | S–M |

## 5. Sequência e caminho crítico

```
T1.0 ─▶ T1.1 ─▶ T1.2 ─▶ T1.3 ─┐
T2.1 ─▶ T2.2 ─▶ T2.3 ; T2.4 ──┼─▶ T3.2 ─▶ T3.4 ─▶ reauditoria cega final
T3.1 (cedo, independente) ────┤
T3.3 (independente) ──────────┘
T4.1 ─▶ T4.2 (após D1)          T5.1, T5.2, T5.3 (independentes)
```

Ordem de merge: W5 (destrava suíte limpa) → W1 → W2 → W4 → W3 (fecha a documentação sobre o estado final).

## 6. Riscos

- **Hooks em `settings.json` mudam comportamento de projetos já instalados** (gates passam a valer de fato): anunciar no
  CHANGELOG, permitir `--no-claude-hooks` e cobrir uninstall/rollback.
- **Gate destrutivo com falso positivo** atrapalha fluxo legítimo: `ask` (não `deny`) por padrão, deny só em protegidas (D4).
- **Orçamento do pacote no teto**: qualquer arquivo publicado novo quebra G3 → estender arquivos existentes ou D6.
- **Gate de docs frágil** (regex sobre prosa): limitar a padrões estruturais (`hseos <cmd>` em blocos de código, badges, links).
- **Divergência entre doc oficial e comportamento real do Claude Code**: T1.0 confirma antes de T1.1.

## Execution Protocol

- **Modelo de coordenação:** SWARM / skill `dev-squad` (fonte canônica `.enterprise/governance/agent-skills/dev-squad/SKILL.md`,
  workflow `.hseos/workflows/dev-squad/workflow.md`, ADR-0015). **Commander = sessão principal (Opus)**: planeja, extrai
  handoffs, decide, revisa; não implementa em paralelo com os executores. **Squad = subagentes `model: "sonnet"`**
  (implementação, testes, docs); `haiku` só para tarefas mecânicas (T3.3). Nenhum subagente em Opus.
- **Tier matrix:** T1.1, T1.2, T2.1, T3.1, T4.1, T5.2 → Sonnet; T1.0 → Commander + owner (verificação manual);
  T1.3, T2.2, T2.3, T2.4, T3.2, T3.4, T4.2, T5.1, T5.3 → Sonnet; T3.3 → Haiku.
- **Invariantes de governança:**
  - Worktree por task via `./scripts/governance/worktree-manager.sh create|validate|commit|merge|remove`; branches `task/*`
    filhas de uma única `feature/audit-gaps-wN-*`.
  - **1 task = 1 commit; 1 wave = 1 PR** contra `master`; commits convencionais, **sem atribuição de IA** (regra repassada
    no prompt de cada executor); nunca `--no-verify`, nunca force-push.
  - Prompts de subagente embutem: descoberta Axon (`mcp__axon__*` via ToolSearch, `get_context_capsule`), Node 24,
    `$TMPDIR` (nunca `/tmp`), `heavy-run` e no máximo **2 subagentes com build/teste simultâneos** (§3f), conteúdo
    externo como dado (§3m), limite de 3 rodadas de correção.
  - Suíte integral só uma por vez, via `ci-test-shards.mjs` sob `heavy-run`.
- **Gates humanos:** (G0) aprovação deste plano; (G1) decisões D1–D6 antes das tasks que bloqueiam; (G2) verificação
  manual `/hooks` em T1.0; (G3) aprovação explícita de merge de cada PR (`hseos pr closeout <n> --approved`);
  (G4) aceite final após reauditoria.
- **Revisão cética por onda:** revisor Sonnet isolado, duas passagens (cega contra este plano e o diff; confronto com
  o relatório do executor). O revisor reporta, não corrige. Reauditoria cega final repete o protocolo da auditoria
  de 2026-12-08 para B1–B3 e M1–M7.
- **Versionamento por onda:** tag git `hseos-audit-gaps-wN` após o merge de cada onda; atualização de `CHANGELOG.md`
  (`[Unreleased]`), `docs/evolution/STATUS.md` e, quando mudar status de família, `requirements.json` com evidência.
- **Mapeamento onda ↔ squad ↔ tier:**

| Onda | Branch | Squad (paralelismo máx.) | Tier |
|---|---|---|---|
| W5 | `feature/audit-gaps-w5-tests` | 2 executores (T5.1 ∥ T5.3; T5.2 serial) | Sonnet |
| W1 | `feature/audit-gaps-w1-hooks` | serial (T1.1 → T1.2 → T1.3), após T1.0 | Sonnet |
| W2 | `feature/audit-gaps-w2-isolation` | 2 executores (T2.1→T2.2 ∥ T2.4; T2.3 no fim) | Sonnet |
| W4 | `feature/audit-gaps-w4-constitution` | serial, após D1 | Sonnet |
| W3 | `feature/audit-gaps-w3-docs` | T3.1 cedo (paralelo a W1/W2); T3.2/T3.4 no fim; T3.3 Haiku | Sonnet/Haiku |

- **Enforcement deste protocolo:** parte determinística = hooks do repo (pre-commit, commit-msg), CI `governance`,
  `swarm-gate` ativo via `~/.claude/settings.json` neste host, testes novos de cada task. **NÃO DETERMINÍSTICO:**
  pertinência do escopo e qualidade da revisão → controle compensatório: revisão cética isolada por onda e
  reauditoria final.
