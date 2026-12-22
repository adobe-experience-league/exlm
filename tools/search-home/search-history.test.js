import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addHistory,
  clearHistory,
  filterHistory,
  getHistory,
  removeHistory,
} from '../../scripts/search-home/search-history.js';

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    getItem: (key) => (key in data ? data[key] : null),
    setItem: (key, value) => {
      data[key] = value;
    },
    removeItem: (key) => {
      delete data[key];
    },
  };
}

test('history is newest first, de-duplicated case-insensitively and capped', () => {
  const storage = memoryStorage();
  ['a', 'b', 'A', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'].forEach((query) => addHistory(query, storage));
  const items = getHistory(storage);
  assert.equal(items.length, 8);
  assert.equal(items[0], 'j');
  assert.equal(items.filter((item) => item.toLowerCase() === 'a').length, 0, 'oldest entries fall off the end');
  addHistory('J', storage);
  assert.equal(getHistory(storage)[0], 'J');
  assert.equal(getHistory(storage).length, 8);
});

test('blank queries are ignored and long ones are bounded', () => {
  const storage = memoryStorage();
  addHistory('   ', storage);
  assert.deepEqual(getHistory(storage), []);
  addHistory('x'.repeat(500), storage);
  assert.equal(getHistory(storage)[0].length, 200);
});

test('corrupt storage reads as empty and a failing storage never throws', () => {
  assert.deepEqual(getHistory(memoryStorage({ search_home_history: '{not json' })), []);
  assert.deepEqual(getHistory(memoryStorage({ search_home_history: '{"a":1}' })), []);
  const broken = {
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('full');
    },
    removeItem: () => {
      throw new Error('blocked');
    },
  };
  assert.deepEqual(addHistory('x', memoryStorage()), ['x']);
  assert.doesNotThrow(() => addHistory('x', { ...broken, getItem: () => null }));
  assert.doesNotThrow(() => clearHistory(broken));
  assert.deepEqual(getHistory(broken), []);
});

test('remove, clear and typed filtering', () => {
  const storage = memoryStorage();
  ['web sdk setup', 'audience builder', 'web sdk events'].forEach((query) => addHistory(query, storage));
  assert.deepEqual(removeHistory('audience builder', storage), ['web sdk events', 'web sdk setup']);
  assert.deepEqual(filterHistory(['web sdk events', 'web sdk setup'], 'SETUP'), ['web sdk setup']);
  assert.deepEqual(filterHistory(['web sdk setup'], 'web sdk setup'), [], 'an exact match is not re-suggested');
  assert.deepEqual(filterHistory(['a', 'b'], ''), ['a', 'b']);
  assert.deepEqual(clearHistory(storage), []);
  assert.deepEqual(getHistory(storage), []);
});
