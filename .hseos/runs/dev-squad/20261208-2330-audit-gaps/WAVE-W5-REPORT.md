# WAVE W5 — higiene de testes e lint · `feature/audit-gaps-w5-tests` (base `40182ab1`)

| Task | Commit | Resultado | Validação governada (`worktree-manager.sh validate`, gates completos) |
|---|---|---|---|
| T5.3 `ag-t53-no-undef` | `081f4b0b` (merge `3bda1ad9`) | OK | exit 0 |
| T5.1 `ag-t51-f14v4-tmpdir` | `e0689a09` (merge `8f24c767`) | OK | exit 0, 2026-12-09T00:55Z |
| T5.2 `ag-t52-terminals-flake` | `9de15c92` (merge `fc646b9d`) | OK | exit 0, 2026-12-09T01:18Z |

## T5.3 — `no-undef` em `tools/**` e `scripts/**` (D5)
- `eslint.config.mjs`: `no-undef: error` para `tools/**` e `scripts/**`; `localStorage` declarado só para `tools/state-ui-server/web/**`.
  `no-unused-vars` e `test/**` inalterados.
- Dois defeitos reais corrigidos, ambos em funções sem chamadores: `tools/cli/lib/agent/compiler.js` (`xml` inexistente em
  `compileAgentFile`) e `tools/cli/lib/xml-handler.js` (`error` inexistente em `loadActivationTemplate`).
- Guard novo em `test/test-kernel-quality-surface.js`.
- Evidência do executor: `npm run lint` exit 0; arquivo de prova com chamada indefinida em `tools/` e em `scripts/` reprova por `no-undef`;
  `test:kernel-quality` 16/0; `test-package-surface.js` 1/0; `test-f14v4.js` 44/0.

## T5.1 — `test/test-f14v4.js` independente da localização do checkout
- Causa: o caso negativo usava `<repoRoot>/x-prepared` como "fora de `$TMPDIR`"; com o repositório sob `$TMPDIR` a recusa não ocorria e
  o teste gravava `x-prepared/` no repositório.
- Correção só no teste: o filho roda com `TMPDIR` próprio e o alvo negativo fica fora dele, ambos no scratch; asserção extra de que a
  recusa não cria o diretório. Produto intocado; o arquivo de teste não entra no hash de confirmação da F14 v4.
- Evidência do executor: repo sob `$TMPDIR`, antes: exit 1 (`0 !== 2` em `:1043`, sobra `x-prepared/`); depois: 44/44 dentro e fora de `$TMPDIR`.

## T5.2 — intermitência de `test/test-terminal-api.js:108`
- Causa raiz (defeito do teste): terminal em `mode: 'pty'`; o eco da entrada chega como evento `output` assíncrono
  (`tools/cli/lib/terminal-control.js:277`) e avança `current_sequence`; se chegasse entre a leitura da sequência e o `resize`, o produto
  recusava corretamente a sequência obsoleta (`terminal-control.js:170`) com 409 — a mesma mensagem do CI (run 46153891819).
- Correção só no teste: esperar o eco completo antes de ler a sequência. Sem retry, sem tolerância a 409, asserções de recusa inalteradas.
- Evidência do executor: baseline 0 falhas em 60 (não reproduz naturalmente); corrida forçada: antes exit 1 com a mensagem do CI, depois
  exit 0; 30/30 sob `heavy-run --pin`; `npm run test:terminals` 30/30.
- Não verificado: Node 22 (shard onde o CI falhou); o vínculo com o CI vem da mensagem idêntica, não de log com a ordem dos eventos.

## Backlog aberto (fora do escopo da onda)
- `compileAgent` (assíncrono) chamado sem `await` em `tools/cli/installers/lib/custom/handler.js:330` e
  `tools/cli/lib/agent/installer.js:206` — visto por leitura, não executado.

## Incidente de coordenação
Um laço de espera do Commander (`pgrep -f` casando com o próprio comando) atrasou as validações de T5.1 e T5.2 em cerca de 30 min.
Encerrado e substituído por fila sequencial simples; nenhum efeito no repositório.
