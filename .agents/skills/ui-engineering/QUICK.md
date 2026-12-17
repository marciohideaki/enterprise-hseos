---
name: ui-engineering
tier: quick
version: "1.0.0"
description: "Use when building, changing or reviewing web UI in a product that declares a canonical design-system kit"
---

# UI Engineering — Quick Check (ui-web-standards)

> Tier 1. Load SKILL.md (Tier 2) for rule enforcement details, DoD and contracts.
> In a product with a design system this skill overrides aesthetic skills (`frontend-design`).

## Before generating
- [ ] Read the kit declared in the product `AGENTS.md`; read or create the page contract (`contracts/page.schema.json`).
- [ ] Reuse kit components; record a gap instead of inventing a substitute.

## Build rules
- [ ] No color literals, no inline `style` (outside allowlist), no direct vendor imports (DS003). Gate: `gates/eslint-ds.config.mjs`.
- [ ] Loading, empty, error, partial and success states exist and are tested (DS005). Gate: `ui-states` spec.
- [ ] "Saved/sent/applied" only after backend confirmation (DS005, DS128).
- [ ] Confirmation proportional to risk: none for read/simple reversible; explicit for irreversible/transaction (DS007).
- [ ] WCAG 2.2 AA: axe serious/critical = fail, in a real browser (jsdom has no color-contrast). Keyboard operable, focus visible.
- [ ] 390 px: no horizontal scroll; touch targets 44x44.
- [ ] i18n: no literal user strings; locale-aware dates/numbers.
- [ ] AI content: labeled as AI-generated, shows evidence/basis, recommendation separate from authorized action (DS152-DS157).

## Done when
Page contract valid, lint 0, axe 0 serious/critical, states tested, mobile OK, manual/hybrid rules with recorded evidence, delivery note with real command results.
