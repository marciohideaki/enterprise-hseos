// Template: automatic accessibility gate (Playwright + @axe-core/playwright). Kit-agnostic.
// Copy to the product e2e folder, replace PAGES with the page contract list, and run in a real browser:
//   npx playwright test axe.spec.ts
// Enforcement: deterministic. serious/critical violations fail the build, on every declared page state.
// Contrast is only reliable here (a real browser); jsdom cannot compute color-contrast.
// A green run does not prove WCAG conformance: manual checks in accessibility.yaml remain mandatory (DS059).
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

type PageState = {
  pageId: string;
  route: string;
  state: string;
  // Prepare the state: route mocks, fixtures, clock, permissions (the page contract states[].trigger).
  arrange?: (page: import('@playwright/test').Page) => Promise<void>;
};

// TODO(product): generate from the page contracts (states[]) instead of listing by hand.
const PAGE_STATES: PageState[] = [
  { pageId: 'example.list', route: '/example', state: 'ready' },
];

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const FAIL_ON = new Set(['serious', 'critical']);

for (const entry of PAGE_STATES) {
  test(`axe: ${entry.pageId} [${entry.state}]`, async ({ page }) => {
    await entry.arrange?.(page);
    await page.goto(entry.route);
    await page.waitForLoadState('networkidle');

    const results = await new AxeBuilder({ page })
      .withTags(AXE_TAGS)
      // Exceptions: scoped to a rule and selector, with expiry, registered in the page contract (DS060).
      // .disableRules(['rule-id'])
      .analyze();

    const blocking = results.violations.filter((violation) => FAIL_ON.has(violation.impact ?? ''));
    const summary = blocking.map((violation) => `${violation.id} (${violation.impact}): ${violation.nodes.length} node(s)`);
    expect(blocking, summary.join('\n')).toEqual([]);
  });
}
