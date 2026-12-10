# STATUS — run `20261208-2330-audit-gaps`

Base: `40182ab1`. Plano: `PLAN.md` (versão aprovada; adendo de execução de 2026-12-10 na cópia de trabalho do Commander).
Ordem de merge: W5 → W2 → W1 → W4 → W3.

| Gate | Estado |
|---|---|
| G2 (plano) | aprovado pelo owner em 2026-12-08, com D1–D6 conforme recomendações |
| Autonomia | owner, 2026-12-10: "prossiga com autonomia conforme as recomendações"; PRs abertos pelo Commander, merge só do owner |
| T1.0 | resolvido por evidência executada (Claude Code 2.1.341): hook declarado só em `.claude/hooks.json` do projeto não roda |
| D7 / D7b | hooks de backup e de auto-format desativados (`inactive`) na W1 |
| D8 | orçamento do pacote +3 entradas (W1) |
| D9 | este repositório não versiona `.claude/settings.json` com hooks nesta run |

| Onda | Branch | Estado |
|---|---|---|
| W5 testes e lint | `feature/audit-gaps-w5-tests` | mergeada na `master` (PR #329, `8274312c`, autorizada pelo owner); tag `hseos-audit-gaps-w5` |
| W2 isolamento | `feature/audit-gaps-w2-isolation` | tasks integradas e `master` incorporada; PR aberto pelo Commander — ver `WAVE-W2-REPORT.md` |
| W1 hooks | `feature/audit-gaps-w1-hooks` | T1.1 integrada; T1.2 em validação; T1.3 especificada |
| W4 constituição | — | não iniciada (empilhada sobre a W1) |
| W3 docs | `feature/audit-gaps-w3-docs` | T3.1 (gate de alegações de docs) integrada; prosa do README por último |

## Backlog aberto pela run (fora do escopo)

- `compileAgent` assíncrono chamado sem `await` em `tools/cli/installers/lib/custom/handler.js:330` e `tools/cli/lib/agent/installer.js:206` (lido, não executado).
- Após um `resume` recusado por falta de isolamento, um novo `resume` daria `CONTROL_OUTCOME_UNCERTAIN` até `cancel`/`reconcile` (hipótese por leitura; não testada).
- Toda task que altere `tools/cli/command-manifest.json` ou `package.json` exige regenerar o ensaio da F14 v4 em modo fixture (OG-11).
- Ids de task entram na mensagem de merge do `worktree-manager.sh`; não usar nome de fornecedor no id (o hook de commit-msg recusa).
