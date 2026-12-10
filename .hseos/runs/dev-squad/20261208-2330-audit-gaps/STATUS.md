# STATUS — run `20261208-2330-audit-gaps`

Base: `40182ab1`. Plano: `PLAN.md`. Ordem de merge: W5 → W1 → W2 → W4 → W3.

| Gate | Estado |
|---|---|
| G2 (plano) | aprovado pelo owner em 2026-12-08, com D1–D6 conforme recomendações |
| T1.0 (verificação `/hooks` pelo owner) | pendente |
| D7 (hook "backup antes de Edit" ao ativar hooks reais) | pendente de decisão do owner |
| G4 (abertura dos PRs) | pendente: owner decide quem abre |

## Onda W5 — `feature/audit-gaps-w5-tests` — fechada, aguardando PR

| Task | Commit | Estado |
|---|---|---|
| T5.3 `no-undef` em `tools/**` e `scripts/**` | `081f4b0b` | integrada |
| T5.1 `test-f14v4.js` independente do checkout | `e0689a09` | integrada |
| T5.2 intermitência de `test-terminal-api.js:108` | `9de15c92` | integrada |

Relatório: `WAVE-W5-REPORT.md`.

## Onda W2 — `feature/audit-gaps-w2-isolation` — em execução

| Task | Commit | Estado |
|---|---|---|
| T2.1 `hseos sandbox executor-check` | `dbb6d7d3` | integrada na branch da onda |
| T2.2 recusa sem isolamento (teste) | `8fa887a9` | integrada na branch da onda |
| T2.4 cliente morto abruptamente (teste) | — | pronta; validação governada em execução |
| T2.3 F07 como dependência no gate de prontidão | — | em execução |

## Ondas W1, W4 e W3 — não iniciadas

W1 depende de T1.0 e D7. W3 fecha por último (texto final do README depende de W1 e W2).

## Backlog aberto pela run (fora do escopo)

- `compileAgent` assíncrono chamado sem `await` em `tools/cli/installers/lib/custom/handler.js:330` e
  `tools/cli/lib/agent/installer.js:206` (lido, não executado).
- Após um `resume` recusado por falta de isolamento, um novo `resume` daria `CONTROL_OUTCOME_UNCERTAIN` até `cancel`/`reconcile`,
  mesmo com o host corrigido (hipótese por leitura do código; não testada).
- Toda task que altere `tools/cli/command-manifest.json` ou `package.json` exige regenerar o ensaio da F14 v4 em modo fixture
  (o hash de confirmação cobre esses arquivos; OG-11).
