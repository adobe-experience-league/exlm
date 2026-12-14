import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSuggestions, canSuggest, titlesFrom } from '../../scripts/search-home/search-suggestions.js';

test('needs at least three characters', () => {
  assert.equal(canSuggest('we'), false);
  assert.equal(canSuggest(' web '), true);
  assert.deepEqual(buildSuggestions({ typed: 'we', history: ['web sdk'], titles: ['Web SDK'] }), {
    recent: [],
    suggested: [],
  });
});

test('puts matching history first, then Cortex titles, without duplicates', () => {
  const result = buildSuggestions({
    typed: 'web sdk',
    history: ['web sdk setup', 'audience builder', 'Web SDK'],
    titles: ['Web SDK setup', 'Configure the Web SDK', 'Web SDK overview', 'Web SDK overview'],
  });
  assert.deepEqual(result.recent, ['web sdk setup']);
  assert.deepEqual(result.suggested, ['Configure the Web SDK', 'Web SDK overview']);
});

test('drops loosely related titles that do not contain the typed words', () => {
  const result = buildSuggestions({
    typed: 'web sd',
    titles: ['Stream format', 'Getting started with the Web SDK tag extension', 'Edit content using the web designer'],
  });
  assert.deepEqual(result.suggested, ['Getting started with the Web SDK tag extension']);
});

test('caps both lists and ignores blank titles', () => {
  const titles = Array.from({ length: 12 }, (_, index) => `Title ${index}`);
  const history = Array.from({ length: 6 }, (_, index) => `web ${index}`);
  const result = buildSuggestions({
    typed: 'web',
    history,
    titles: ['', '   ', ...titles.map((title) => `web ${title}`)],
  });
  assert.equal(result.recent.length, 3);
  assert.equal(result.suggested.length, 5);
});

test('titlesFrom trims the site suffix and drops empty titles', () => {
  assert.deepEqual(
    titlesFrom([{ title: 'Create audiences | Adobe Experience League' }, { title: '' }, {}, { title: 'Plain' }]),
    ['Create audiences', 'Plain'],
  );
  assert.deepEqual(titlesFrom(), []);
});
