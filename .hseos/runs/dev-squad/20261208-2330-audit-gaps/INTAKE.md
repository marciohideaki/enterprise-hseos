# INTAKE — run `20261208-2330-audit-gaps`

- **Origem:** auditoria cética proposta × implementação de 2026-12-08 (base `40182ab1`), veredito NÃO SUSTENTADA
  (3 BLOCKER, 7 MAJOR, 14 MINOR).
- **Pedido do owner (2026-12-08):** plano aprovado; decisões D1–D6 aprovadas conforme as recomendações; executar via dev-squad.
- **Lote:** heterogêneo (correção de testes, lint, adapter de hooks, diagnóstico de isolamento, ADR, gate de docs, docs).
- **Ondas e ordem de merge:** W5 (testes/lint) → W1 (hooks) → W2 (isolamento) → W4 (constituição) → W3 (docs + gate).
- **Plano:** `PLAN.md` nesta pasta (cópia do plano aprovado, com `## Execution Protocol` e `## Decisões consultadas`).
- **Modelos:** Commander na sessão principal; executores `sonnet`; `haiku` só para T3.3.
- **Verificação das recomendações antes de executar:** D5 medida (`no-undef` em `tools/` e `scripts/`: 7 erros em 3 arquivos);
  as demais conferidas contra ADR-0012, ADR-0041, ADR-0047 e `AGENTS.md:175`.
