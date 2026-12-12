/* Watches the Brand Concierge conversation for its answer to a question and reduces it to a short spoken summary. */
const POLL_MS = 250;
// The Concierge shows the whole answer at once; it is final once its text has not changed for this long.
const SETTLE_MS = 1200;
const TIMEOUT_MS = 60000;
const MAX_SENTENCES = 3;
const MAX_SUMMARY_CHARS = 450;
const BLOCKS = 'p, li, h1, h2, h3, h4, h5, h6, div, tr';
const SENTENCE = /[^.!?]+[.!?]+["')\]]*(?=\s|$)/g;

const messages = () => document.querySelectorAll('.brand-concierge-container .concierge-message');

// The readable text of one answer: no citation chips, code, buttons or screen-reader labels, one line per block.
export function answerText(message) {
  const clone = message.cloneNode(true);
  clone
    .querySelectorAll('.sr-only, .citation-number, sup, button, pre, script, style')
    .forEach((node) => node.remove());
  clone.querySelectorAll(BLOCKS).forEach((node) => node.after('\n'));
  return clone.textContent
    .replace(/[ \t]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

// The Concierge opens with a direct statement, so its first sentences are the summary. Headings and list items
// are left for the screen.
export function leadSummary(text) {
  const picked = [];
  let length = 0;
  text.split('\n').forEach((line) => {
    (line.match(SENTENCE) || []).forEach((sentence) => {
      const clean = sentence.trim();
      if (picked.length >= MAX_SENTENCES || (picked.length && length + clean.length > MAX_SUMMARY_CHARS)) return;
      picked.push(clean);
      length += clean.length + 1;
    });
  });
  if (picked.length) return picked.join(' ');
  return text.split('\n').slice(0, 2).join('. ').slice(0, MAX_SUMMARY_CHARS);
}

// Resolves with the answer text for the first answer that appears after the conversation had `baseline` answers, or
// with null if none arrives. `cancel` stops watching and resolves with null.
export function watchAnswer(baseline) {
  let timer;
  let finish;
  const promise = new Promise((resolve) => {
    finish = (value) => {
      clearInterval(timer);
      resolve(value);
    };
    const startedAt = Date.now();
    let lastText = '';
    let changedAt = Date.now();
    timer = setInterval(() => {
      const all = messages();
      const last = all[all.length - 1];
      // Not an answer yet: nothing new, or the widget's loading placeholder ("Generating…", "Searching…").
      if (all.length <= baseline || last.querySelector('.message-loading')) {
        if (Date.now() - startedAt > TIMEOUT_MS) finish(null);
        return;
      }
      const text = answerText(last);
      if (text !== lastText) {
        lastText = text;
        changedAt = Date.now();
      } else if (text && Date.now() - changedAt > SETTLE_MS) {
        finish(text);
      }
    }, POLL_MS);
  });
  return { promise, cancel: () => finish(null) };
}
