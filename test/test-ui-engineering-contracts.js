'use strict';

// Structural validation of the ui-engineering capability contracts (deterministic gate; DF-2/DF-5).
// Checks: unique ids, enums, automated/hybrid/manual vs mechanism consistency, and that
// page.schema.json is a valid JSON Schema 2020-12 that accepts a valid page and rejects broken ones.

const { describe, test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const yaml = require('yaml');
const Ajv2020 = require('ajv/dist/2020');

const DIR = path.join(__dirname, '..', '.enterprise', 'governance', 'agent-skills', 'ui-engineering');
const readYaml = (rel) => yaml.parse(fs.readFileSync(path.join(DIR, rel), 'utf8'));
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(DIR, rel), 'utf8'));

const VALIDATION = new Set(['automated', 'hybrid', 'manual']);
const GATE_KINDS = new Set(['eslint', 'axe', 'playwright', 'schema']);
const ID_PATTERN = /^UX-(H(0[1-9]|10)|DS0(0[1-9]|10)|C\d{2})-\d{3}$/;
const SOURCE_PATTERN = /^(Nielsen (\d|10)|DS\d{3}|cap\. \d{1,2}( \(DS\d{3}(, DS\d{3})*\))?)$/;

function mechanismKinds(mechanism) {
  return mechanism.split(' + ').map((item) => item.trim().split(':')[0]);
}

describe('heuristics.yaml', () => {
  const doc = readYaml('contracts/heuristics.yaml');

  test('has rules with required fields and unique ids', () => {
    assert.ok(Array.isArray(doc.rules) && doc.rules.length > 0);
    const seen = new Set();
    for (const rule of doc.rules) {
      for (const field of ['id', 'title', 'source', 'validation', 'mechanism', 'test_hint']) {
        assert.ok(typeof rule[field] === 'string' && rule[field].length > 0, `${rule.id}: missing ${field}`);
      }
      assert.match(rule.id, ID_PATTERN, `${rule.id}: id format`);
      assert.ok(!seen.has(rule.id), `${rule.id}: duplicate id`);
      seen.add(rule.id);
      assert.match(rule.source, SOURCE_PATTERN, `${rule.id}: source "${rule.source}"`);
      assert.ok(VALIDATION.has(rule.validation), `${rule.id}: validation enum`);
    }
  });

  test('id prefix agrees with its source (Nielsen n -> Hnn, DSxxx -> DSxxx, cap. n -> Cnn)', () => {
    for (const rule of doc.rules) {
      const prefix = rule.id.split('-')[1];
      if (rule.source.startsWith('Nielsen')) {
        const n = rule.source.split(' ')[1].padStart(2, '0');
        assert.strictEqual(prefix, `H${n}`, `${rule.id}: Nielsen number`);
      } else if (rule.source.startsWith('cap.')) {
        const n = rule.source.match(/^cap\. (\d{1,2})/)[1].padStart(2, '0');
        assert.strictEqual(prefix, `C${n}`, `${rule.id}: chapter number`);
      } else if (rule.id.startsWith('UX-DS')) {
        assert.strictEqual(prefix, rule.source, `${rule.id}: DS principle`);
      }
    }
  });

  test('mechanism kind is consistent with the validation class', () => {
    for (const rule of doc.rules) {
      const kinds = mechanismKinds(rule.mechanism);
      for (const kind of kinds) assert.ok(GATE_KINDS.has(kind) || kind === 'review', `${rule.id}: mechanism kind ${kind}`);
      const gates = kinds.filter((k) => GATE_KINDS.has(k));
      const reviews = kinds.filter((k) => k === 'review');
      if (rule.validation === 'automated')
        assert.ok(gates.length > 0 && reviews.length === 0, `${rule.id}: automated needs a gate and no review`);
      if (rule.validation === 'manual') assert.ok(gates.length === 0 && reviews.length > 0, `${rule.id}: manual is review only`);
      if (rule.validation === 'hybrid') assert.ok(gates.length > 0 && reviews.length > 0, `${rule.id}: hybrid needs a gate and a review`);
    }
  });

  test('covers Nielsen 1-10 and DS001-DS010', () => {
    const sources = new Set(doc.rules.map((r) => r.source));
    for (let n = 1; n <= 10; n += 1) assert.ok(sources.has(`Nielsen ${n}`), `Nielsen ${n} missing`);
    for (let n = 1; n <= 10; n += 1) assert.ok(sources.has(`DS${String(n).padStart(3, '0')}`), `DS${n} missing`);
  });
});

describe('accessibility.yaml', () => {
  const doc = readYaml('contracts/accessibility.yaml');

  test('criteria have unique ids, valid enums and consistent automation', () => {
    assert.strictEqual(doc.standard, 'WCAG 2.2');
    const ids = new Set();
    const criteria = new Set();
    for (const c of doc.criteria) {
      assert.match(c.criterion, /^\d\.\d{1,2}\.\d{1,2}$/, `${c.id}: criterion format`);
      assert.strictEqual(c.id, `A11Y-${c.criterion.replaceAll('.', '-')}`, `${c.id}: id derives from criterion`);
      assert.ok(!ids.has(c.id), `${c.id}: duplicate id`);
      ids.add(c.id);
      criteria.add(c.criterion);
      assert.ok(['A', 'AA'].includes(c.level), `${c.id}: level`);
      assert.ok(VALIDATION.has(c.validation), `${c.id}: validation enum`);
      assert.ok(Array.isArray(c.axe_rules), `${c.id}: axe_rules array`);
      assert.ok(typeof c.manual_check === 'string' && c.manual_check.length > 0, `${c.id}: manual_check`);
      if (c.validation === 'automated') assert.ok(c.axe_rules.length > 0, `${c.id}: automated needs axe rules`);
      if (c.validation === 'manual') assert.strictEqual(c.axe_rules.length, 0, `${c.id}: manual has no axe rules`);
      for (const rule of c.axe_rules) assert.match(rule, /^[a-z][a-z0-9-]*$/, `${c.id}: axe rule id ${rule}`);
    }
    assert.ok(!criteria.has('4.1.1'), '4.1.1 Parsing is removed in WCAG 2.2');
    for (const required of ['1.4.3', '2.4.7', '2.4.11', '2.5.8', '3.3.8', '4.1.2'])
      assert.ok(criteria.has(required), `${required} missing`);
  });

  test('records that jsdom cannot compute color-contrast', () => {
    assert.match(doc.environment_notes.join(' '), /jsdom/);
    const contrast = doc.criteria.find((c) => c.criterion === '1.4.3');
    assert.ok(contrast.axe_rules.includes('color-contrast'));
  });
});

describe('page.schema.json', () => {
  const schema = readJson('contracts/page.schema.json');
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  const validate = ajv.compile(schema);

  const state = (id) => ({ id, trigger: `fixture ${id}`, test: `e2e/page.spec.ts ${id}` });
  const validPage = () => ({
    schemaVersion: '1.0.0',
    pageId: 'customers.list',
    pageContractVersion: '1.0.0',
    owner: 'customer-platform',
    kit: { name: 'example-kit', version: '1.2.3' },
    route: '/customers',
    surfaceProfile: 'corporateOperations',
    runtimeProfile: 'web-react',
    archetype: 'listing',
    interactionRisk: 'read',
    remoteData: true,
    componentIds: ['AppShell', 'DataTable'],
    states: ['loading', 'ready', 'empty', 'error'].map(state),
    actions: [{ id: 'openDetail', kind: 'navigate', risk: 'read', confirmation: { type: 'none' } }],
    permissions: ['customers.read'],
    a11y: { axeTags: ['wcag2aa', 'wcag22aa'], checks: [{ id: 'A11Y-1-4-3', method: 'axe' }] },
    i18n: { locales: ['pt-BR', 'en'], defaultLocale: 'pt-BR', keyNamespace: 'customers' },
    acceptance: ['GA02', 'GA14'],
  });

  test('is a valid JSON Schema 2020-12 document', () => {
    assert.strictEqual(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
    assert.ok(ajv.validateSchema(schema), JSON.stringify(ajv.errors));
  });

  test('accepts a valid read-only listing page', () => {
    assert.ok(validate(validPage()), JSON.stringify(validate.errors));
  });

  test('rejects a remote-data page without the error state', () => {
    const page = validPage();
    page.states = page.states.filter((s) => s.id !== 'error');
    assert.ok(!validate(page));
  });

  test('requires the partial state when the page has independent regions', () => {
    const page = validPage();
    page.multiRegion = true;
    assert.ok(!validate(page));
    page.states.push(state('partial'));
    assert.ok(validate(page), JSON.stringify(validate.errors));
  });

  test('rejects a state without trigger or test (how it is produced and proven)', () => {
    const page = validPage();
    delete page.states[0].trigger;
    assert.ok(!validate(page));
  });

  test('risk and confirmation must be proportional (DS007, DS167)', () => {
    const page = validPage();
    page.states.push(state('success'));
    const mutate = (risk, type) => ({
      ...page,
      actions: [{ id: 'save', kind: 'mutate', risk, confirmation: { type }, authorizedBy: 'PUT /api/x' }],
    });
    assert.ok(validate(mutate('reversibleChange', 'undo')), JSON.stringify(validate.errors));
    assert.ok(validate(mutate('irreversibleChange', 'explicit')), JSON.stringify(validate.errors));
    assert.ok(!validate(mutate('irreversibleChange', 'none')), 'irreversible without explicit confirmation must fail');
    assert.ok(!validate(mutate('sensitiveChange', 'none')), 'sensitive change needs review');
    assert.ok(!validate(mutate('read', 'explicit')), 'read must not interrupt the user');
  });

  test('a mutating page must declare the authority and the success state', () => {
    const page = validPage();
    page.actions = [{ id: 'save', kind: 'mutate', risk: 'reversibleChange', confirmation: { type: 'none' }, authorizedBy: 'PUT /api/x' }];
    assert.ok(!validate(page), 'missing success state must fail');
    page.states.push(state('success'));
    assert.ok(validate(page), JSON.stringify(validate.errors));
    delete page.actions[0].authorizedBy;
    assert.ok(!validate(page), 'missing authorizedBy must fail');
  });

  test('AI content pages must declare the ai block (label, evidence, separation)', () => {
    const page = validPage();
    page.aiContent = true;
    assert.ok(!validate(page));
    page.ai = { generatedLabelMarker: '[data-ai-generated]', evidenceShown: true, recommendationSeparatedFromAction: true };
    assert.ok(validate(page), JSON.stringify(validate.errors));
    page.ai.evidenceShown = false;
    assert.ok(!validate(page));
  });

  test('requires the WCAG 2.2 axe tag and i18n declaration', () => {
    const noTag = validPage();
    noTag.a11y.axeTags = ['wcag2aa'];
    assert.ok(!validate(noTag));
    const noI18n = validPage();
    delete noI18n.i18n;
    assert.ok(!validate(noI18n));
  });

  test('the Annex I example, completed with the mandatory fields, validates', () => {
    const page = validPage();
    page.pageId = 'customers.list';
    page.states = ['loading', 'ready', 'empty', 'noResults', 'error', 'unavailable', 'forbidden', 'stale'].map(state);
    page.requirements = ['DS067', 'DS164'];
    assert.ok(validate(page), JSON.stringify(validate.errors));
  });
});
