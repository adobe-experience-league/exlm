/**
 * Unit + integration coverage for multi-word facet values in Coveo hash fragments.
 * Run: node scripts/coveo-headless/facet-fragment.test.mjs
 *
 * Asserts against the vendored Headless URL manager (the same parser production uses) and the
 * production `migrateLegacyCourseUrlParams`. `scripts.js` cannot load in Node, so url-state.js gets
 * a stub module built from the real `xssSanitizeQueryParamValue` source.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { encodeFacetValues, normalizeFacetFragment } from './facet-fragment.js';
import * as headless from './libs/browser/headless.esm.js';

let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`ok - ${name}`);
  } catch (error) {
    failures += 1;
    console.error(`not ok - ${name}\n${error.stack}`);
  }
}

const CJA = 'Customer Journey Analytics';

function headlessFromFragment(fragment, fields = ['el_product', 'el_level']) {
  const engine = headless.buildSearchEngine({
    configuration: { organizationId: 'test', accessToken: 'test' },
    loggerOptions: { level: 'silent' },
  });
  fields.forEach((field) => headless.buildFacet(engine, { options: { field } }));
  const urlManager = headless.buildUrlManager(engine, { initialState: { fragment } });
  const selected = (field) =>
    engine.state.facetSet[field].request.currentValues
      .filter((value) => value.state === 'selected')
      .map((value) => value.value);
  return { selected, fragment: () => urlManager.state.fragment };
}

await test('leaves fragments without "+" untouched', () => {
  [
    '',
    'top',
    'f-el_product=Customer%20Journey%20Analytics',
    'f-el_product=A%2BB&q=x',
    'f-el_contenttype=Event|On%20Demand%20Event',
  ].forEach((fragment) => assert.equal(normalizeFacetFragment(fragment), fragment));
  assert.equal(normalizeFacetFragment(), '');
});

await test('rewrites form-encoded spaces in a facet value', () => {
  assert.equal(
    normalizeFacetFragment('f-el_product=Customer+Journey+Analytics'),
    'f-el_product=Customer%20Journey%20Analytics',
  );
});

await test('only rewrites the values that contain "+"', () => {
  assert.equal(
    normalizeFacetFragment('f-el_product=Experience%20Manager,Real-Time+CDP,Event|On%20Demand'),
    'f-el_product=Experience%20Manager,Real-Time%20CDP,Event|On%20Demand',
  );
});

await test('keeps an encoded plus ("%2B") as a plus', () => {
  assert.equal(normalizeFacetFragment('f-el_product=A+%2B+B'), 'f-el_product=A%20%2B%20B');
});

await test('handles every string facet prefix and skips range facets', () => {
  ['f', 'fExcluded', 'cf', 'sf', 'af'].forEach((prefix) => {
    assert.equal(normalizeFacetFragment(`${prefix}-el_product=A+B`), `${prefix}-el_product=A%20B`);
  });
  ['nf-size=1..2+3', 'df-date=2024/01/01@00:00:00..now+1'].forEach((fragment) =>
    assert.equal(normalizeFacetFragment(fragment), fragment),
  );
});

await test('does not touch non-facet parameters', () => {
  const fragment = 'q=journey+analytics&aq=(@a+@b)&sortCriteria=date+descending&tab=Courses&f-el_level=Beginner+Level';
  assert.equal(
    normalizeFacetFragment(fragment),
    'q=journey+analytics&aq=(@a+@b)&sortCriteria=date+descending&tab=Courses&f-el_level=Beginner%20Level',
  );
});

await test('preserves segment order, empty segments, and malformed values', () => {
  assert.equal(
    normalizeFacetFragment('f-el_level=A+B&&f-el_product=100%+off,C+D'),
    'f-el_level=A%20B&&f-el_product=100%+off,C%20D',
  );
});

await test('leaves content-type notation intact for the atomic-search content-type pass', () => {
  assert.equal(
    normalizeFacetFragment('f-el_contenttype=Community;Community|Questions,On+Demand+Event&f-el_product=Target'),
    'f-el_contenttype=Community;Community|Questions,On%20Demand%20Event&f-el_product=Target',
  );
});

await test('is idempotent', () => {
  const once = normalizeFacetFragment('f-el_product=Customer+Journey+Analytics,Target&q=a+b');
  assert.equal(normalizeFacetFragment(once), once);
});

await test('encodeFacetValues keeps commas and spaces inside values', () => {
  assert.equal(
    encodeFacetValues([CJA, 'A,B', 'Event|On Demand']),
    'Customer%20Journey%20Analytics,A%2CB,Event%7COn%20Demand',
  );
});

await test('Headless: "+" alone is read as a literal plus (the bug)', () => {
  assert.deepEqual(headlessFromFragment('f-el_product=Customer+Journey+Analytics').selected('el_product'), [
    'Customer+Journey+Analytics',
  ]);
});

await test('Headless: every link format selects the same product after normalizing', () => {
  [
    'f-el_product=Customer%20Journey%20Analytics',
    'f-el_product=Customer+Journey+Analytics',
    'f-el_product=Customer Journey Analytics',
    'f-el_product=Customer+Journey%20Analytics',
  ].forEach((fragment) => {
    assert.deepEqual(headlessFromFragment(normalizeFacetFragment(fragment)).selected('el_product'), [CJA], fragment);
  });
});

await test('Headless: multi-value nav links select every product', () => {
  const { selected } = headlessFromFragment(
    normalizeFacetFragment('f-el_product=Real-Time+Customer+Data+Platform+Collaboration,Real-Time+CDP'),
  );
  assert.deepEqual(selected('el_product'), ['Real-Time Customer Data Platform Collaboration', 'Real-Time CDP']);
});

await test('Headless: the healed fragment matches what Headless writes back', () => {
  const healed = normalizeFacetFragment('f-el_product=Customer+Journey+Analytics');
  const { fragment } = headlessFromFragment(healed);
  assert.equal(fragment(), healed);
  assert.equal(normalizeFacetFragment(fragment()), fragment());
});

await test('Headless: a Coveo-written plus still round-trips as a plus', () => {
  const written = `f-el_product=${encodeFacetValues(['A+B'])}`;
  assert.equal(normalizeFacetFragment(written), written);
  assert.deepEqual(headlessFromFragment(written).selected('el_product'), ['A+B']);
});

await test('Headless: locked facet params from encodeFacetValues parse back exactly', () => {
  const { selected } = headlessFromFragment(`f-el_contenttype=${encodeFacetValues(['Course', 'On Demand Event'])}`, [
    'el_contenttype',
  ]);
  assert.deepEqual(selected('el_contenttype'), ['Course', 'On Demand Event']);
});

const scriptsSource = readFileSync(new URL('../scripts.js', import.meta.url), 'utf8');
const sanitizer = scriptsSource.match(/export function xssSanitizeQueryParamValue\([\s\S]*?\n}/)?.[0];
assert.ok(sanitizer, 'xssSanitizeQueryParamValue not found in scripts.js');
const stubUrl = `data:text/javascript,${encodeURIComponent(sanitizer)}`;
const hooks = `export async function resolve(specifier, context, next) {
  if (specifier.endsWith('/scripts.js') && context.parentURL?.endsWith('/faceted-search/state/url-state.js')) {
    return { url: ${JSON.stringify(stubUrl)}, shortCircuit: true };
  }
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);
const { migrateLegacyCourseUrlParams } = await import('../faceted-search/state/url-state.js');

function visit(path) {
  let url = new URL(path, 'https://experienceleague.adobe.com');
  const writes = [];
  globalThis.document = { title: 'Courses' };
  globalThis.window = {
    get location() {
      return { href: url.href, pathname: url.pathname, search: url.search, hash: url.hash };
    },
    history: {
      replaceState(state, title, next) {
        writes.push(next);
        url = new URL(next, url);
      },
    },
  };
  migrateLegacyCourseUrlParams();
  return { writes, search: url.search, fragment: url.hash.slice(1) };
}

await test('Courses: header link "?product=A+B" becomes a %20 facet hash', () => {
  const { search, fragment } = visit('/en/courses?product=Customer+Journey+Analytics');
  assert.equal(search, '');
  assert.equal(fragment, 'f-el_product=Customer%20Journey%20Analytics');
  assert.deepEqual(headlessFromFragment(normalizeFacetFragment(fragment)).selected('el_product'), [CJA]);
});

await test('Courses: %20 and literal-space bookmarks behave the same', () => {
  ['/en/courses?product=Customer%20Journey%20Analytics', '/en/courses?product=Customer Journey Analytics'].forEach(
    (path) => assert.equal(visit(path).fragment, 'f-el_product=Customer%20Journey%20Analytics', path),
  );
});

await test('Courses: products, levels and unrelated params migrate together', () => {
  const { search, fragment } = visit(
    '/en/courses?product=Experience+Manager,Experience+Manager+Assets&level=Beginner,Intermediate&martech=off',
  );
  assert.equal(search, '?martech=off');
  assert.equal(
    fragment,
    'f-el_product=Experience%20Manager,Experience%20Manager%20Assets&f-el_level=Beginner,Intermediate',
  );
  const { selected } = headlessFromFragment(fragment);
  assert.deepEqual(selected('el_product'), ['Experience Manager', 'Experience Manager Assets']);
  assert.deepEqual(selected('el_level'), ['Beginner', 'Intermediate']);
});

await test('Courses: an existing hash facet wins and other hash params are kept verbatim', () => {
  const { search, fragment } = visit(
    '/en/courses?product=Target#f-el_product=Analytics&q=journey%20analytics&sortCriteria=%40el_view_count%20descending',
  );
  assert.equal(search, '');
  assert.equal(fragment, 'f-el_product=Analytics&q=journey%20analytics&sortCriteria=%40el_view_count%20descending');
});

await test('Courses: a bare anchor is replaced by the filter, kept without one', () => {
  assert.equal(visit('/en/courses?product=Target#top').fragment, 'f-el_product=Target');
  assert.equal(visit('/en/courses?product=#top').fragment, 'top');
});

await test('Courses: sanitizes values and skips empty ones', () => {
  assert.equal(visit('/en/courses?product=<script>Target,,%20').fragment, 'f-el_product=scriptTarget');
});

await test('Courses: no legacy params means no history write', () => {
  assert.deepEqual(visit('/en/courses#f-el_product=Target').writes, []);
  assert.deepEqual(visit('/en/courses?martech=off').writes, []);
});

if (failures) {
  console.error(`\n${failures} test(s) failed`);
  process.exit(1);
}
console.log('\nall facet-fragment tests passed');
