// Template: design-system lint gates (flat config). Kit-agnostic.
// Copy into the product (for example eslint-ds.config.mjs) and extend it from the product eslint.config.
//
// Rules covered (see ui-engineering SKILL.md):
//   UIW-01 raw elements where the kit has a component      (UX-H04-001)
//   UIW-02 no color literals in TSX / CSS-in-JS            (UX-H08-001)
//   UIW-03 no inline style outside an allowlist            (UX-C08-001)
//   UIW-04 no direct vendor imports                        (UX-DS003-001)
//   UIW-23 no raw HTML injection outside the approved renderer (UX-C26-005)
//   UX-DS003-002 no vendor CSS class prefixes
//
// Usage in the product eslint.config.mjs:
//   import { createDsConfig } from './eslint-ds.config.mjs';
//   import tsParser from '@typescript-eslint/parser';
//   export default [...baseConfig, ...createDsConfig({ parser: tsParser, vendorImports: [...], ... })];
//
// Enforcement: deterministic (lint fails closed). Heuristics on color regexes are syntactic, so they ignore
// comments and import specifiers; token files and the kit adapter folder are excluded through `adapterGlobs`.

const COLOR_LITERAL = String.raw`^\s*(#[0-9a-fA-F]{3,8}|(rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch)\()`;

/**
 * @param {object} options
 * @param {object} [options.parser] ESLint parser able to read TSX (for example @typescript-eslint/parser).
 * @param {string[]} [options.files] Product source globs to check.
 * @param {string[]} [options.adapterGlobs] Where vendor imports, raw elements and colors are allowed (kit adapters, token files).
 * @param {Array<string|{name:string,message?:string}>} [options.vendorImports] Vendor packages the product must not import directly.
 * @param {string[]} [options.vendorClassPrefixes] CSS class prefixes of vendor libraries (for example 'ant-', 'MuiButton').
 * @param {string[]} [options.rawElements] DOM elements that must come from the kit.
 * @param {string[]} [options.allowedStyleProps] Reserved: style properties permitted by an allowlist (document and review).
 * @param {string[]} [options.htmlInjectionAllowGlobs] Files of the approved sanitizing renderer.
 */
export function createDsConfig(options = {}) {
  const {
    parser,
    files = ['src/**/*.{ts,tsx,js,jsx}'],
    adapterGlobs = ['src/ui-adapters/**', 'src/design-tokens/**'],
    vendorImports = [],
    vendorClassPrefixes = [],
    rawElements = ['button', 'input', 'select', 'textarea', 'table', 'dialog'],
    htmlInjectionAllowGlobs = ['src/ui-adapters/safe-markdown/**'],
  } = options;

  const languageOptions = parser
    ? { parser, parserOptions: { ecmaFeatures: { jsx: true } } }
    : { parserOptions: { ecmaFeatures: { jsx: true } } };

  const colorSelectors = [
    {
      selector: `Literal[value=/${COLOR_LITERAL}/]`,
      message: 'DS003/UIW-02: use semantic design tokens instead of a literal color.',
    },
    {
      selector: `TemplateElement[value.raw=/${COLOR_LITERAL}/]`,
      message: 'DS003/UIW-02: use semantic design tokens instead of a literal color.',
    },
  ];

  const inlineStyle = {
    selector: "JSXAttribute[name.name='style']",
    message: 'UIW-03: inline style is forbidden; use kit props, variants or tokens. Allowlist only through a registered exception.',
  };

  const rawElementSelectors = rawElements.map((name) => ({
    selector: `JSXOpeningElement[name.name='${name}']`,
    message: `UIW-01: use the kit component instead of the raw <${name}> element (adapters are exempt).`,
  }));

  const vendorClassSelectors = vendorClassPrefixes.map((prefix) => ({
    selector: `Literal[value=/(^|\\s)${prefix}/]`,
    message: `DS003: do not depend on vendor CSS classes (${prefix}*).`,
  }));

  const htmlInjection = {
    selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
    message: 'DS157/UIW-23: raw HTML injection is allowed only inside the approved sanitizing renderer.',
  };

  return [
    {
      name: 'ds/product-source',
      files,
      ignores: adapterGlobs,
      languageOptions,
      rules: {
        'no-restricted-imports': vendorImports.length > 0 ? ['error', { paths: vendorImports }] : 'off',
        'no-restricted-syntax': ['error', ...colorSelectors, inlineStyle, ...rawElementSelectors, ...vendorClassSelectors],
      },
    },
    {
      name: 'ds/html-injection',
      files,
      ignores: [...adapterGlobs, ...htmlInjectionAllowGlobs],
      languageOptions,
      rules: {
        // Merged by the product: if it already sets no-restricted-syntax for these files, concatenate selectors.
        'no-restricted-syntax': ['error', ...colorSelectors, inlineStyle, ...rawElementSelectors, ...vendorClassSelectors, htmlInjection],
      },
    },
  ];
}

export default createDsConfig;
