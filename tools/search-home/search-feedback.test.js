import assert from 'node:assert/strict';
import test from 'node:test';
import { currentFeedback, readFeedback, recordFeedback } from '../../scripts/search-home/search-feedback.js';

function memoryStorage() {
  const data = {};
  return {
    getItem: (key) => (key in data ? data[key] : null),
    setItem: (key, value) => {
      data[key] = value;
    },
  };
}

test('records feedback per target and query, replacing an earlier vote', () => {
  const storage = memoryStorage();
  const entry = recordFeedback({ target: 'ai', value: 'up', query: 'web sdk' }, storage, () => 1);
  assert.deepEqual(entry, { target: 'ai', value: 'up', query: 'web sdk', at: 1 });
  recordFeedback({ target: 'ai', value: 'down', query: 'web sdk' }, storage, () => 2);
  recordFeedback({ target: 'results', value: 'up', query: 'web sdk' }, storage, () => 3);
  assert.equal(readFeedback(storage).length, 2);
  assert.equal(currentFeedback('ai', 'web sdk', storage), 'down');
  assert.equal(currentFeedback('results', 'web sdk', storage), 'up');
  assert.equal(currentFeedback('ai', 'other', storage), null);
});

test('rejects unknown targets and values, bounds the query, never throws on bad storage', () => {
  const storage = memoryStorage();
  assert.equal(recordFeedback({ target: 'x', value: 'up', query: 'q' }, storage), null);
  assert.equal(recordFeedback({ target: 'ai', value: 'meh', query: 'q' }, storage), null);
  assert.equal(recordFeedback({ target: 'ai', value: 'up', query: 'q'.repeat(400) }, storage).query.length, 200);
  const broken = {
    getItem: () => '{oops',
    setItem: () => {
      throw new Error('full');
    },
  };
  assert.doesNotThrow(() => recordFeedback({ target: 'ai', value: 'up', query: 'q' }, broken));
  assert.deepEqual(readFeedback(broken), []);
});

test('keeps only the newest 50 entries', () => {
  const storage = memoryStorage();
  for (let i = 0; i < 60; i += 1) recordFeedback({ target: 'ai', value: 'up', query: `q${i}` }, storage, () => i);
  const all = readFeedback(storage);
  assert.equal(all.length, 50);
  assert.equal(all[0].query, 'q10');
});
