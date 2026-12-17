// Template: state rendering gate (DS005, DS019, DS120-DS123). Kit-agnostic.
// For each page, render loading, empty, error (and partial/stale/forbidden when declared) by controlling the
// network, and assert a state marker. The product decides the marker; the default is data-state="<id>".
// Enforcement: deterministic. Missing or non-exclusive state markers fail the build.
import { expect, test } from '@playwright/test';

type StateCase = {
  pageId: string;
  route: string;
  state: 'loading' | 'ready' | 'empty' | 'error' | 'partial' | 'stale' | 'forbidden' | 'unavailable' | 'noResults';
  // Network the state depends on (the page contract states[].trigger).
  api: string; // URL glob, for example '**/api/example'
  respond: (route: import('@playwright/test').Route) => Promise<void>;
  // Selector override; default is [data-state="<state>"].
  marker?: string;
  // For error: the recovery control that must exist (retry, back).
  recovery?: string;
  // For pending mutations: success marker that must NOT exist before confirmation (DS005).
  successMarker?: string;
};

// TODO(product): generate from the page contracts.
const CASES: StateCase[] = [
  {
    pageId: 'example.list',
    route: '/example',
    state: 'empty',
    api: '**/api/example',
    respond: (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  },
  {
    pageId: 'example.list',
    route: '/example',
    state: 'error',
    api: '**/api/example',
    respond: (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"correlationId":"test-123"}' }),
    recovery: 'button:has-text("Retry")',
  },
  {
    pageId: 'example.list',
    route: '/example',
    state: 'loading',
    api: '**/api/example',
    // Never answers: keeps the page in loading.
    respond: () => new Promise(() => {}),
  },
];

for (const c of CASES) {
  test(`state: ${c.pageId} [${c.state}]`, async ({ page }) => {
    await page.route(c.api, c.respond);
    await page.goto(c.route, { waitUntil: 'domcontentloaded' });

    const marker = page.locator(c.marker ?? `[data-state="${c.state}"]`);
    await expect(marker).toBeVisible();

    // Exclusive: no other state marker is visible at the same time.
    const visibleStates = await page.locator('[data-state]:visible').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-state')));
    expect(new Set(visibleStates)).toEqual(new Set([c.state]));

    if (c.recovery) await expect(page.locator(c.recovery)).toBeVisible();
    if (c.successMarker) await expect(page.locator(c.successMarker)).toHaveCount(0);
  });
}
