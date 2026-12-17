---
trigger: creating or editing a web page, screen, component, form, dialog, table, dashboard or AI-assistant surface; reviewing a UI diff; adding UI quality gates to a product
skip: "backend-only change; native mobile (Flutter/React Native: use accessibility); non-UI script; the product has no UI"
name: ui-engineering
description: Use when building, changing or reviewing web UI (pages, components, forms, states, overlays, AI-generated content) in a product that declares a canonical design-system kit
version: 1.0.0
owner: platform-governance
tier: full
source: .enterprise/governance/agent-skills/ui-engineering/SKILL.md
quick: .enterprise/governance/agent-skills/ui-engineering/SKILL-QUICK.md
portable: true
license: Apache-2.0
---

# UI Engineering — ui-web-standards

Kit-agnostic rules for how any agent builds and reviews web UI. The normative authority is the Design System V2 core specification (chapters 1-39, DS001-DS010, ADR001-ADR010, accepted 2026-12-16). This skill does not redefine it; it turns it into executable rules, contracts and CI gate templates. The visual and component decisions come from the **product's canonical kit**, never from this skill.

## 1. Precedence

1. The product `AGENTS.md` (declares the canonical kit, UI profile, exceptions).
2. This skill.
3. Aesthetic or generic UI skills (for example `frontend-design`).

In a product that has a design system, this skill **overrides** aesthetic skills. `frontend-design` may only be used for decisions the kit leaves open (for example an illustration), and never to choose colors, typography, spacing, components or states that the kit already defines. A product without a declared kit follows this skill with the kit "to be declared": record the gap and propose the kit, do not improvise one per page.

Enforcement: **NÃO DETERMINÍSTICO** (precedence between skills is agent judgment). Compensating control: the review step (section 8) and the DoD item "kit declared and consulted"; the product `AGENTS.md` must name the kit (checked by `contracts/page.schema.json` field `kit` on every page contract).

## 2. Required context before generating UI (DS062)

Read, in this order, and record in the delivery note:

1. The kit declared in the product `AGENTS.md` (package, version, catalog, tokens, llms.txt or equivalent index).
2. The page contract (`page.schema.json` instance) of the page being changed, or create it (Annex I of the spec).
3. The existing components that cover the need. Missing component: record the gap (RFC or issue) and compose from primitives; do not create a parallel substitute.
4. Declared exceptions and their expiry.

Missing domain information (data, permission, metric, commercial condition, state) stays visible as a gap. Never invent it.

Enforcement: **NÃO DETERMINÍSTICO** for "read before generating". Deterministic part: a page without a valid contract instance fails `page-contract` validation in CI (`gates/ci-ui-gates.yaml`, job `page-contract`).

## 3. Rules

Each rule declares its enforcement mechanism per the deterministic-first policy (DF-5). IDs map to `contracts/heuristics.yaml` (`UX-*`) and `contracts/accessibility.yaml` (`A11Y-*`).

### 3.1 Kit and composition (DS001-DS004)

- **UIW-01 Use the kit.** Use the kit component when one exists; never hand-build an equivalent (button, field, table, dialog, toast, badge). Enforcement: partly deterministic: lint rule `no-restricted-syntax` on raw `<button>`, `<input>`, `<select>`, `<table>`, `<dialog>` outside the kit adapter directory (template `gates/eslint-ds.config.mjs`, option `rawElements`). The decision that "a kit component exists for this" is **NÃO DETERMINÍSTICO**; compensating control: review checks the page `componentIds` against the kit catalog.
- **UIW-02 No literal colors (DS003/DS002).** No hex, `rgb()`, `hsl()` or named color literals in TSX, CSS-in-JS or CSS modules; use semantic tokens. Enforcement: deterministic, lint (`gates/eslint-ds.config.mjs`, rule `ds/no-color-literals` via `no-restricted-syntax` selectors) and a CSS scan in CI.
- **UIW-03 No inline styles.** `style={{...}}` is forbidden except the allowlist of properties enumerated by the product (dynamic geometry such as `width` of a progress bar). Enforcement: deterministic, lint `react/forbid-dom-props` or `no-restricted-syntax` (template).
- **UIW-04 No direct vendor imports (DS003).** Products import only the kit public API; vendor libraries (UI libraries, icon sets, chart libs) are imported only inside adapters or inventoried legacy areas. Enforcement: deterministic, lint `no-restricted-imports` with the product's configured list.
- **UIW-05 Documented variants only (DS004).** Use only variants, slots and props documented in the kit contract; do not override internal classes. Enforcement: partly deterministic (TypeScript rejects undocumented props; lint forbids `className` selectors on private kit classes if configured). Residual: **NÃO DETERMINÍSTICO**; compensating control: review.

### 3.2 States and truth (DS005, DS019-DS020, DS120-DS123)

- **UIW-06 Five states per remote region.** Every region fed by remote data renders loading, empty, error, partial and success as distinct states (ready/empty/error/stale/forbidden as the page contract lists). Enforcement: deterministic: `gates/ui-states.spec.template.ts` renders each declared state (by route mock or fixture) and asserts the state marker; the page contract lists how each state is triggered and tested (`states[].trigger`, `states[].test`).
- **UIW-07 True state wording (DS005, DS128).** "Saved", "sent", "published", "applied", "approved" appear only after the responsible authority (normally the backend) confirmed. Before that, use "request sent" or a pending state. No optimistic success for financial, access or irreversible effects (DS123). Enforcement: partly deterministic: the state spec asserts that a pending mutation does not show a success marker before the mocked confirmation. Wording quality: **NÃO DETERMINÍSTICO**; compensating control: review.
- **UIW-08 Errors recoverable.** Error states explain the problem and the available action; systemic failures show a support identifier (correlation id) without internals (DS019, DS122). Enforcement: deterministic for presence of the error marker and a recovery control (`ui-states.spec.template.ts`); copy quality is **NÃO DETERMINÍSTICO**, review.
- **UIW-09 Empty and no-results are different.** Empty (no data exists) and no-results (filters hide data) have distinct messages and next actions. Enforcement: deterministic when the page contract lists both states (`ui-states` spec iterates the declared states).
- **UIW-10 Unavailable is not zero (GA15).** A missing indicator is shown as unavailable, never as 0. Enforcement: **NÃO DETERMINÍSTICO**; compensating control: acceptance scenario GA15 in the page contract `acceptance` and review.

### 3.3 Prevention of error (DS007, DS129, DS132)

- **UIW-11 Proportional confirmation.** Classify each action: `read`, `reversibleChange`, `sensitiveChange`, `irreversibleChange`, `domainTransaction` (DS167). `read` and simple reversible changes get no confirmation dialog. `sensitiveChange` shows scope review (diff or summary). `irreversibleChange` and `domainTransaction` require an explicit command naming the object, scope and consequence. Enforcement: deterministic on the contract: `page.schema.json` requires `confirmation` consistent with `risk` (irreversibleChange/domainTransaction require `confirmation.type` of `explicit` or `review-and-explicit`; `read` allows only `none`); the schema is validated in CI. Whether the classification matches the real effect is **NÃO DETERMINÍSTICO**; compensating control: review of the action table, with risk raised, never lowered, by security or domain policy.
- **UIW-12 Backend is the authority (DS008).** Hiding a control is not authorization. The UI never relies on hidden controls for permission. Enforcement: **NÃO DETERMINÍSTICO** in the UI repo; compensating control: the page contract `permissions` is integration information and the backend test suite must assert denial (cross-repo review item in DoD).

### 3.4 Accessibility and responsiveness (DS006, DS023-DS027)

- **UIW-13 WCAG 2.2 AA on the composed page.** Evaluate full pages and processes, not isolated components. Enforcement: deterministic subset: `gates/axe.spec.template.ts` (serious and critical fail the build) on each page state. Automated scanners cover only part of the criteria; the remainder is a manual checklist in `contracts/accessibility.yaml`. A green axe run never proves conformance (DS059).
- **UIW-14 Keyboard and focus.** Every function is keyboard operable; focus is always visible (also in error and pending); dialogs have a name, initial focus, containment and return to the trigger; submit error moves focus to the error summary. Enforcement: partly deterministic: Playwright keyboard checks in the page test; axe rules for names and roles. Focus order and meaning: **NÃO DETERMINÍSTICO**; compensating control: manual checklist (`accessibility.yaml`, `validation: manual`).
- **UIW-15 Mobile 390 px.** No horizontal scroll at 390 px width (except two-dimensional data tables inside their own scroll container); primary touch targets at least 44x44 CSS px (internal goal; WCAG 2.5.8 minimum is 24x24). Enforcement: deterministic: `gates/mobile-overflow.spec.template.ts` (document width vs viewport) and a target-size check in the same spec.
- **UIW-16 No color-only meaning; contrast.** Status never depends on color alone (icon or text too). Contrast 4.5:1 text, 3:1 large text and UI parts. Enforcement: contrast is deterministic **only in a real browser** (axe `color-contrast` in Playwright); jsdom cannot compute it, so a jsdom/vitest axe run must not be counted as the contrast gate. Color-only meaning: **NÃO DETERMINÍSTICO**; compensating control: review.
- **UIW-17 Reduced motion and zoom.** Honor `prefers-reduced-motion`; layout works at 200% text zoom and 320 CSS px reflow. Enforcement: partly deterministic (reflow at 320 px in `mobile-overflow` spec with a 320 variant); zoom and motion: **NÃO DETERMINÍSTICO**, manual checklist.

### 3.5 Content and i18n (DS023 chapter 23)

- **UIW-18 No hard-coded user-visible strings.** All text goes through the product i18n layer with keys; dates, numbers and currency use locale-aware formatting; `date-only` and instants are not converted into each other (GA22). Enforcement: deterministic when the product configures an i18n lint (for example `eslint-plugin-i18next` `no-literal-string`, template option `i18n`); otherwise **NÃO DETERMINÍSTICO** with review as the control. The page contract records `i18n.locales` and `i18n.keyNamespace`.
- **UIW-19 Long content.** Long names, expanded-text languages and zoom do not truncate critical information irrecoverably (GA21). Enforcement: **NÃO DETERMINÍSTICO**; compensating control: acceptance scenario GA21 plus a long-content fixture in the state spec.

### 3.6 AI-generated content (DS152-DS157, chapter 26)

- **UIW-20 Label generated content.** Content produced by a model carries a visible, accessible "AI-generated" label distinct from verified facts. Enforcement: deterministic when the surface declares `aiContent: true` in the page contract: the state spec asserts the label marker (`data-ai-generated`) exists on every generated block (template option). Without the declaration, **NÃO DETERMINÍSTICO** (review must classify the surface).
- **UIW-21 Show evidence and basis.** A recommendation or answer that depends on data shows its sources, the data date or version and access limits; links are never invented; numeric confidence only with a validated, documented method (DS154). Enforcement: partly deterministic (marker for source list presence on declared AI surfaces); correctness of references: **NÃO DETERMINÍSTICO**; compensating control: review against the source system.
- **UIW-22 Recommendation is not authorized action.** Answer, suggest, prepare and execute are distinct states. An action with relevant effect shows object, scope, data and consequence and waits for the authorization the policy requires; stopping generation never promises to cancel an accepted tool action (DS152, DS153, DS155). Enforcement: deterministic on the contract: a page that declares `aiContent: true` must list each executable action with `risk` and `confirmation` (schema `if/then`); the runtime separation is **NÃO DETERMINÍSTICO**; compensating control: scenarios GA28-GA30 in `acceptance`.
- **UIW-23 Generated content under the render contract (DS157).** Markdown, links, tables and widgets from a model pass the sanitizing renderer; model text cannot inject arbitrary HTML or alter permissions. Enforcement: deterministic: lint `no-restricted-syntax` forbidding `dangerouslySetInnerHTML` outside the approved renderer (template), plus a unit test of the renderer owned by the product.
- **UIW-24 Streaming accessibility.** Streaming output does not announce every token to screen readers and does not move controls under the pointer (DS153). Enforcement: **NÃO DETERMINÍSTICO**; compensating control: manual checklist with a screen reader.

## 4. Definition of Done for UI

A UI change is done only when all hold, with evidence from tool output (not assertion):

1. The kit and its version are named; no component was invented where the kit has one; gaps are recorded.
2. The page contract instance validates against `contracts/page.schema.json`.
3. Lint gate (`eslint-ds`) passes: 0 color literals, 0 disallowed inline styles, 0 vendor imports.
4. All five states exist and their tests pass (`ui-states` spec).
5. axe: 0 serious and 0 critical violations on each declared state, in a real browser.
6. Mobile 390 px has no horizontal overflow; keyboard focus is visible.
7. The critical flow has a Playwright test; screenshots, when used, are taken with controlled viewport, fonts, data and time, and differences are reviewed and explained.
8. Rules with `validation: hybrid` or `manual` in the contracts have recorded evidence (checklist with date and reviewer).
9. AI surfaces satisfy UIW-20..UIW-24.
10. The delivery note lists the components used, requirements and acceptance scenarios covered, contract changes, commands run with their real result, and known limitations (DS064). Demo data is labeled as such.

Enforcement: items 2-7 are deterministic gates (`gates/ci-ui-gates.yaml`). Items 1, 8, 9 (runtime part) and 10 are **NÃO DETERMINÍSTICO**; compensating control: skeptical review (delivery-flow review) of the diff against this list.

## 5. Contracts shipped with this skill

| File | Purpose |
|---|---|
| `contracts/heuristics.yaml` | Nielsen 1-10 + DS001-DS010 + chapter rules, each with validation class and mechanism |
| `contracts/accessibility.yaml` | WCAG 2.2 AA criteria mapped to axe rules or manual checks |
| `contracts/page.schema.json` | Page contract manifest (Annex I), JSON Schema 2020-12 |
| `gates/*` | Kit-agnostic templates (lint, axe, states, mobile overflow, CI) |
| `README.md` | Adoption guide per product |

Structural validation of the contracts: `npm run test:ui-engineering` (ids unique, enums, schema validity).

Packaging: the npm package of HSEOS ships only this skill (`SKILL.md`, `SKILL-QUICK.md` and the compiled mirror) because the package entry budgets are fixed (`test/test-package-surface.js`). `contracts/`, `gates/` and `README.md` stay in the Git repository at the same path; products copy them from there, pinned to a release tag.

## 6. Adoption per product

1. Declare in the product `AGENTS.md`: kit (package and version), UI profile, path of the page contracts, exceptions with expiry.
2. Copy the templates from `gates/` and extend them (vendor list, allowlists, routes). Do not weaken a rule to make a change pass; an exception is scoped to a rule, file or component, with period and approvers (DS060).
3. Add the CI job from `gates/ci-ui-gates.yaml`.

See `README.md` in this directory.

## 7. Heavy workload

Playwright and full test suites are heavy: run through `heavy-run`, one at a time, never as a monorepo-root fan-out without a worker cap.

## 8. Review

A UI review reports against section 4 and the contract rule ids, with evidence per item. Review reports and does not fix. A rule marked `manual` that has no recorded evidence is reported as not verified, never as pass.


## Quick Mode

For low-context activation, load `.enterprise/governance/agent-skills/ui-engineering/SKILL-QUICK.md` or `QUICK.md` first. Load this full skill for deep analysis, violation fixing, or formal review gates.

