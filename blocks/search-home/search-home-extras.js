import {
  addHistory,
  clearHistory,
  filterHistory,
  getHistory,
  removeHistory,
} from '../../scripts/search-home/search-history.js';
import { currentFeedback, recordFeedback } from '../../scripts/search-home/search-feedback.js';
import { buildSuggestions, canSuggest, titlesFrom } from '../../scripts/search-home/search-suggestions.js';
import { matchProduct } from '../../scripts/search-home/product-match.js';

function make(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function thumbButton(direction, label) {
  const button = make('button', `search-home-feedback-btn is-${direction}`);
  button.type = 'button';
  button.setAttribute('aria-label', label);
  button.setAttribute('aria-pressed', 'false');
  button.innerHTML = `<img src="/icons/thumb-${direction}-gray.svg" alt="" width="18" height="18">`;
  return button;
}

function buildFeedback(target, prompt) {
  const row = make('div', `search-home-feedback search-home-feedback-${target}`);
  row.setAttribute('role', 'group');
  row.setAttribute('aria-label', prompt);
  const text = make('span', 'search-home-feedback-prompt', prompt);
  const up = thumbButton('up', 'Helpful');
  const down = thumbButton('down', 'Not helpful');
  const thanks = make('span', 'search-home-feedback-thanks');
  thanks.setAttribute('role', 'status');
  row.append(text, up, down, thanks);
  return { row, up, down, thanks };
}

function paintFeedback({ up, down, thanks }, value) {
  [
    [up, 'up'],
    [down, 'down'],
  ].forEach(([button, direction]) => {
    const selected = value === direction;
    button.setAttribute('aria-pressed', String(selected));
    button.querySelector('img').src = `/icons/thumb-${direction}-${selected ? 'selected' : 'gray'}.svg`;
  });
  thanks.textContent = value ? 'Thanks for your feedback.' : '';
}

function mountFeedback(block, getQuery) {
  const overview = block.querySelector('.search-home-overview');
  const searchPanel = block.querySelector('.search-home-search-panel');
  const controls = [
    ['ai', 'Was this AI answer helpful?', overview, null],
    ['results', 'Were these results helpful?', searchPanel, block.querySelector('.search-home-results')],
  ].map(([target, prompt, parent, before]) => {
    const control = { target, ...buildFeedback(target, prompt) };
    if (before?.parentNode === parent) before.after(control.row);
    else parent.append(control.row);
    [
      ['up', control.up],
      ['down', control.down],
    ].forEach(([value, button]) => {
      button.addEventListener('click', () => {
        const query = getQuery();
        const entry = recordFeedback({ target, value, query });
        if (!entry) return;
        paintFeedback(control, value);
        block.dispatchEvent(new CustomEvent('search-home:feedback', { bubbles: true, detail: entry }));
      });
    });
    return control;
  });
  return (query) => controls.forEach((control) => paintFeedback(control, currentFeedback(control.target, query)));
}

function mountDropdown(form, input, api) {
  const list = make('ul', 'search-home-history');
  list.id = 'search-home-history';
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', 'Search suggestions');
  list.hidden = true;
  form.append(list);
  input.setAttribute('aria-controls', list.id);
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  let active = -1;
  let timer = 0;
  let controller = null;
  let titles = [];
  let titlesFor = '';
  let optionCount = 0;

  const close = () => {
    clearTimeout(timer);
    controller?.abort();
    list.hidden = true;
    active = -1;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  };
  const openProduct = (url) => {
    close();
    window.open(url, '_blank', 'noopener');
  };
  const choose = (value) => {
    input.value = value;
    close();
    form.requestSubmit();
  };
  const highlight = (index) => {
    const options = [...list.querySelectorAll('[role=option]')];
    active = options.length ? (index + options.length) % options.length : -1;
    options.forEach((option, position) => option.setAttribute('aria-selected', String(position === active)));
    if (active >= 0) input.setAttribute('aria-activedescendant', options[active].id);
    else input.removeAttribute('aria-activedescendant');
  };
  const addOption = (text, { removable = false, onRemove } = {}) => {
    const option = make('li', 'search-home-history-item');
    option.id = `search-home-option-${optionCount}`;
    optionCount += 1;
    option.setAttribute('role', 'option');
    option.setAttribute('aria-selected', 'false');
    option.append(make('span', 'search-home-history-text', text));
    if (removable) {
      const remove = make('button', 'search-home-history-remove');
      remove.type = 'button';
      remove.setAttribute('aria-label', `Remove ${text} from recent searches`);
      remove.textContent = '×';
      remove.addEventListener('mousedown', (event) => {
        event.preventDefault();
        event.stopPropagation();
        onRemove();
      });
      option.append(remove);
    }
    option.addEventListener('mousedown', (event) => {
      event.preventDefault();
      choose(text);
    });
    list.append(option);
  };
  const render = () => {
    const typed = input.value;
    const history = getHistory();
    const { recent, suggested } = canSuggest(typed)
      ? buildSuggestions({ typed, history, titles: titlesFor === typed.trim() ? titles : [] })
      : { recent: filterHistory(history, typed), suggested: [] };
    const product = matchProduct(typed);
    list.replaceChildren();
    optionCount = 0;
    if (!recent.length && !suggested.length && !product) {
      list.hidden = true;
      return;
    }
    if (product) {
      list.append(make('li', 'search-home-history-title', 'Go straight to the product'));
      const option = make('li', 'search-home-history-item search-home-product-option');
      option.id = `search-home-option-${optionCount}`;
      optionCount += 1;
      option.dataset.url = product.url;
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', 'false');
      option.append(make('span', 'search-home-history-text', `Adobe ${product.name}`));
      option.append(make('span', 'search-home-product-cta', 'Open the documentation hub ↗'));
      option.addEventListener('mousedown', (event) => {
        event.preventDefault();
        openProduct(option.dataset.url);
      });
      list.append(option);
    }
    if (recent.length) {
      list.append(
        make('li', 'search-home-history-title', typed.trim() ? 'Matching recent searches' : 'Recent searches'),
      );
      recent.forEach((item) =>
        addOption(item, {
          removable: true,
          onRemove: () => {
            removeHistory(item);
            render();
          },
        }),
      );
    }
    if (suggested.length) {
      list.append(make('li', 'search-home-history-title', 'Suggested searches'));
      suggested.forEach((item) => addOption(item));
    }
    if (recent.length && !typed.trim()) {
      const clear = make('li', 'search-home-history-clear');
      const clearButton = make('button', 'search-home-history-clear-button', 'Clear history');
      clearButton.type = 'button';
      clearButton.addEventListener('mousedown', (event) => {
        event.preventDefault();
        clearHistory();
        close();
      });
      clear.append(clearButton);
      list.append(clear);
    }
    list.hidden = false;
    active = -1;
    input.setAttribute('aria-expanded', 'true');
  };
  const fetchTitles = () => {
    const typed = input.value.trim();
    clearTimeout(timer);
    controller?.abort();
    if (!canSuggest(typed) || typed === titlesFor) return;
    timer = setTimeout(async () => {
      controller = new AbortController();
      try {
        const response = await api.search({ query: typed, locale: 'en', signal: controller.signal });
        if (input.value.trim() !== typed) return;
        titles = titlesFrom(response.items);
        titlesFor = typed;
        if (document.activeElement === input) render();
      } catch {
        // Suggestions are optional; a failed lookup just leaves the list as it is.
      }
    }, 450);
  };

  input.addEventListener('click', render);
  input.addEventListener('input', () => {
    render();
    fetchTitles();
  });
  input.addEventListener('blur', close);
  input.addEventListener('keydown', (event) => {
    if (list.hidden && event.key === 'ArrowDown') render();
    if (list.hidden) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      highlight(active + 1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      highlight(active - 1);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      close();
    } else if (event.key === 'Enter' && active >= 0) {
      event.preventDefault();
      const picked = list.querySelectorAll('[role=option]')[active];
      if (picked.dataset.url) openProduct(picked.dataset.url);
      else choose(picked.querySelector('.search-home-history-text').textContent);
    }
  });
  form.addEventListener('submit', close);
}

export default function mountExtras(block, { getQuery, api }) {
  const form = block.querySelector('.search-home-form');
  const input = form.querySelector('input');
  mountDropdown(form, input, api);
  const syncFeedback = mountFeedback(block, getQuery);
  return {
    onSearch(query) {
      addHistory(query);
      syncFeedback(query);
    },
  };
}
