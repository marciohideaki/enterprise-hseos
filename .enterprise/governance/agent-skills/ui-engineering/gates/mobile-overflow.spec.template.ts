// Template: mobile gate (DS026, chapter 11). Kit-agnostic.
// Fails when a page has horizontal scroll at 390 px (and 320 px reflow), or when primary actions are under 44x44.
// Primary actions are marked by the product with data-primary-action (or override PRIMARY_SELECTOR).
// Two-dimensional data tables may scroll inside their own container, marked data-scroll-container.
// Enforcement: deterministic.
import { expect, test } from '@playwright/test';

const ROUTES = ['/example']; // TODO(product): generate from the page contracts.
const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 320, height: 640 },
];
const PRIMARY_SELECTOR = '[data-primary-action]';
const MIN_TARGET = 44;

for (const viewport of VIEWPORTS) {
  for (const route of ROUTES) {
    test(`mobile overflow ${viewport.width}px: ${route}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.goto(route);
      await page.waitForLoadState('networkidle');

      const overflow = await page.evaluate(() => {
        const root = document.documentElement;
        return { scrollWidth: root.scrollWidth, clientWidth: root.clientWidth };
      });
      expect(overflow.scrollWidth, 'document must not scroll horizontally').toBeLessThanOrEqual(overflow.clientWidth);

      // Elements overflowing the viewport outside an allowed scroll container.
      const offenders = await page.evaluate((limit) => {
        const bad: string[] = [];
        for (const el of document.querySelectorAll<HTMLElement>('body *')) {
          if (el.closest('[data-scroll-container]')) continue;
          const rect = el.getBoundingClientRect();
          if (rect.width > 0 && rect.right > limit + 1) bad.push(`${el.tagName.toLowerCase()}.${el.className}`.slice(0, 80));
        }
        return bad.slice(0, 10);
      }, viewport.width);
      expect(offenders, 'elements wider than the viewport').toEqual([]);

      if (viewport.width === 390) {
        const small = await page.locator(PRIMARY_SELECTOR).evaluateAll(
          (nodes, min) =>
            nodes
              .map((n) => ({ n: n.textContent?.trim().slice(0, 40), r: n.getBoundingClientRect() }))
              .filter(({ r }) => r.width < min || r.height < min)
              .map(({ n, r }) => `${n}: ${Math.round(r.width)}x${Math.round(r.height)}`),
          MIN_TARGET,
        );
        expect(small, 'primary actions under 44x44 CSS px').toEqual([]);
      }
    });
  }
}
