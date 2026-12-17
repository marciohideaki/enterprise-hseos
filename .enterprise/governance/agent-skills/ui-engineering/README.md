# ui-engineering — adoption guide

Capability `ui-engineering`: kit-agnostic UI engineering rules, contracts and CI gate templates. The product brings the kit (for example the Hideaki/Mirai Design System V2 with Helix, or `go-design-system`); this capability brings the verification.

## What is here

| Path | Role |
|---|---|
| `SKILL.md`, `SKILL-QUICK.md` | The skill (`ui-web-standards`): rules, enforcement declaration, Definition of Done |
| `contracts/heuristics.yaml` | Nielsen 1-10 + DS001-DS010 + chapter rules, each `automated`, `hybrid` or `manual` |
| `contracts/accessibility.yaml` | WCAG 2.2 AA criteria mapped to axe rules or manual checks |
| `contracts/page.schema.json` | Page contract (Design System V2 Annex I), JSON Schema 2020-12 |
| `gates/eslint-ds.config.mjs` | Lint gate: color literals, inline style, vendor imports, raw elements, HTML injection |
| `gates/axe.spec.template.ts` | Playwright + axe: serious/critical fail, per page state |
| `gates/ui-states.spec.template.ts` | Loading, empty, error (and others) rendered and exclusive |
| `gates/mobile-overflow.spec.template.ts` | No horizontal scroll at 390 and 320 px; touch targets 44x44 |
| `gates/ci-ui-gates.yaml` | CI workflow template (rename to `.yml` if the host expects it) |

## Adopting in a product

1. **Declare the kit** in the product `AGENTS.md`: kit package and version, catalog or `llms.txt` location, UI profile, where page contracts live, active exceptions with expiry. Without this the skill treats the kit as undeclared and asks for it.
2. **Copy the templates** from `gates/` into the product (they are templates, not a shared dependency). Fill the `TODO(product)` markers:
   - `eslint-ds.config.mjs`: `vendorImports` (packages the product must not import directly), `vendorClassPrefixes`, `adapterGlobs` (where adapters and tokens live), the allowed renderer for generated content.
   - Specs: replace the sample routes with the page contracts; ideally generate cases from `states[]`.
3. **Write a page contract** per page (`*.page.json`) validating against `contracts/page.schema.json`. The `states[].trigger` and `states[].test` fields say how each state is produced and where it is proven.
4. **Add the CI job** from `gates/ci-ui-gates.yaml`. Keep jobs selective (build only what changed or is impacted; a change to shared UI or the kit runs everything) and keep a scheduled full run.
5. **Record manual evidence** for `hybrid` and `manual` rules (checklist with date and reviewer). Missing evidence is reported as not verified, never as pass.

## Rules for the gates

- Do not weaken a gate to make a change pass. An exception is scoped to a rule, file or component and has a period and approvers (DS060). Changing the scanner or disabling a job is not an authorization.
- jsdom (vitest/jest) cannot compute color contrast: contrast and layout gates run in Playwright with a real browser.
- Playwright is a heavy workload. Run with one worker and one run at a time (`heavy-run`).
- Visual regression (not templated here because baselines are product-specific): control viewport, fonts, data, clock and animations; review each difference and explain it. No bulk approval.

## Validating the contracts of this capability

`npm run test:ui-engineering` (in the HSEOS repository) checks unique ids, enums, the automated/hybrid/manual consistency of the mechanisms and that `page.schema.json` is a valid 2020-12 schema, with positive and negative examples.

## Precedence and scope

In a product that has a design system, this capability overrides aesthetic skills (such as `frontend-design`). Native mobile (Flutter, React Native) stays with the `accessibility` skill. The normative authority is the Design System V2 specification; this capability does not restate it.
