# WAVE W2 — verdade do isolamento · `feature/audit-gaps-w2-isolation` (base `40182ab1`, atualizada com `master` `8274312c`)

Achados cobertos (auditoria de 2026-12-08): M2 (diagnóstico documentado sondava outro backend), M3 (F07 fora do gate de
prontidão), C27 (recusa sem isolamento só exercida num caso lateral), C32 (queda abrupta do cliente não testada).

| Task | Commit | Validação governada (suíte completa) |
|---|---|---|
| T2.1 `hseos sandbox executor-check` | `dbb6d7d3` | exit 0 |
| T2.2 recusa sem isolamento (teste) | `8fa887a9` | exit 0 |
| T2.4 cliente morto abruptamente (teste) | `7ec5b09d` | exit 0 |
| T2.3 F07 como dependência do terminal | `b94a4451` | exit 0 |
| integração com `master` (W5) | merge desta onda | ver PR |

## T2.1 — diagnóstico do executor que as tarefas usam
- Ação nova `hseos sandbox executor-check [--json]` (exit 0 `ready`, 2 `blocked`), em `tools/cli/lib/engineering-sandbox-check.js`
  (`checkEngineeringExecutor`), sobre a API real de `packages/agent-isolation-attestation`. Checks: `platform`, `cgroup_delegation`,
  `isolation_attestation` (a mesma prova que a criação de tarefa roda), `isolated_launch`, `workspace_read_only`, `artifact_write`
  (efeito confirmado pelo host no canal de artefatos), `network_denied`, `descendants_terminated`. `operational_authorized` sempre `false`.
- `engineering-check` e o provider `ai-jail` (ADR-0012) inalterados; o `blocked` dele é a limitação registrada na ADR-0041.
- `docs/terminal.md` e `docs/sandbox.md` apontam o diagnóstico novo. Nenhum arquivo publicado novo.
- `tools/cli/command-manifest.json` entra no hash de confirmação da F14 v4 → ensaio regenerado em **modo fixture** (sem chave, sem
  chamada a provedor) pelo próprio script: `CRITERION MET`, 42 execuções, `protocol_issues: []`, `confirmation_sha256` = `--print-confirmation`.
  86 arquivos em `docs/evolution/w3/evidence/stab3-f14v4/rehearsal/`.
- Evidência do executor: `test/test-engineering-sandbox-check.js` 22/22, cobertura do arquivo 100% linhas e branches; `test-f14v4.js` 44/44.
- Desvio de spec tratado: o executor monta o workspace somente leitura; o check de escrita passou a ser `artifact_write` + `workspace_read_only`.

## T2.2 — criação de tarefa recusa sem isolamento e não deixa efeito
- `test/test-engineering-control.js`: um teste por pré-requisito (cgroup não unificado, pai não delegado, controladores `memory`/`pids`
  ausentes), simulado sem privilégio num processo filho, mais controle positivo.
- Comportamento real observado: na **criação**, `execute()` não lança; a tarefa fica `blocked` com `reason: ENGINEERING_ISOLATION_UNAVAILABLE`,
  0 lançamentos, 0 grupos de cgroup, workspace intacto. No **resume**, rejeita com `error.code ENGINEERING_ISOLATION_UNAVAILABLE`, sem evento novo.
- Mutação: remover cada `throw` de `executor.js` faz o teste correspondente falhar.

## T2.4 — cliente morto abruptamente não cancela trabalho
- `test/test-terminal-api.js`, contra servidor de controle real: (A) CLI `control terminal-attach` morto com SIGKILL enquanto o programa está
  bloqueado; depois, o terminal segue `running`, aceita entrada e o cursor entrega `tick-01..20` contíguos e uma vez cada, inclusive saída
  posterior à morte; (B1) socket destruído com corpo pela metade → nada aplicado, repetição aplica uma vez; (B2) socket destruído após o
  controlador aceitar → aplicado uma vez, repetição com o mesmo `command_id` não duplica.
- Sem janela de tempo: o programa do fixture avança por condição (rodada de correção 1). 20/20 sob `heavy-run --pin`; 5/5 com carga na mesma CPU.

## T2.3 — F07 declarada como dependência do terminal
- `terminal-readiness.json` ganha `dependencies` com a F07 (eixos copiados de `requirements.json`, evidências e `not_covered`);
  `test/test-terminal-readiness.js` impõe a coerência (39/39; mutações "remover F07" e "trocar eixo" reprovam).
- Nenhum `status.*` de `requirements.json` mudou (D3). `docs/terminal.md` ganha "Isolamento (F07)" em "O que não está certificado".

## Verificação da integração com a `master`
Merge sem conflitos. T5.2 e T2.4 alteraram `test/test-terminal-api.js` em regiões distintas; na árvore combinada,
`npm run test:terminals` 32/32 e `test-terminal-readiness.js` + `test-engineering-sandbox-check.js` 61/61.

## Não verificado / backlog
- Falta de bubblewrap ou de `pidfd` não é simulada; `pidfd` não é sondado pelo `executor-check` (dito na doc).
- Após um `resume` recusado, um novo `resume` daria `CONTROL_OUTCOME_UNCERTAIN` até `cancel`/`reconcile`, mesmo com o host corrigido
  (hipótese por leitura do código; não testada).
- Node 22 local não executado (prova pelo CI do PR).
