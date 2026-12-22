import assert from 'node:assert/strict';
import test from 'node:test';
import { matchProduct } from '../../scripts/search-home/product-match.js';

test('names the product when the typed text mentions it', () => {
  assert.deepEqual(matchProduct('workfront'), {
    name: 'Workfront',
    url: 'https://experienceleague.adobe.com/en/docs/workfront',
  });
  assert.equal(matchProduct('How do I use Adobe Analytics?').url.endsWith('/docs/analytics'), true);
});

test('prefers the most specific product and understands aliases', () => {
  assert.equal(matchProduct('customer journey analytics segments').name, 'Customer Journey Analytics');
  assert.equal(matchProduct('aep audiences').name, 'Experience Platform');
  assert.equal(matchProduct('ajo journeys').name, 'Journey Optimizer');
});

test('stays quiet when the text does not name a product', () => {
  assert.equal(matchProduct('how to create an audience'), null);
  assert.equal(matchProduct(''), null);
  assert.equal(matchProduct('targeting rules'), null, 'a prefix of a word is not a mention');
  assert.equal(matchProduct('work'), null);
});
