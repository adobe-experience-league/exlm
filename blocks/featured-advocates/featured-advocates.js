import { getPathDetails, fetchLanguagePlaceholders } from '../../scripts/scripts.js';
import { decorateIcons } from '../../scripts/lib-franklin.js';
import {
  getFeaturedChampions,
  getRotatedChampions,
  getDesignationColor,
  getChampionsByPaths,
  sanitizeAdvocatePaths,
} from '../../scripts/utils/champion-utils.js';
import { moveInstrumentation } from '../../scripts/utils/ue-utils.js';
import {
  applyChampionSectionTheme,
  appendMoreFromSection,
  renderChampionDetailProfileHTML,
  renderPaginationHTML,
} from '../champion-detail/champion-detail.js';
import { renderChampionContentHTML } from '../champion-content/champion-content.js';
import { pushComponentClick, generateComponentID } from '../../scripts/analytics/lib-analytics.js';

/**
 * glassyEffect is first row (container) or last row (legacy). Skip `<ul>` rows.
 * @param {HTMLElement} block
 * @returns {{ glassyEffect: boolean, advocatePaths: string[] }}
 */
function readAuthoredFields(block) {
  const rows = [...block.children];
  if (!rows.length) return { glassyEffect: false, advocatePaths: [] };

  const isBoolText = (text) => text === 'true' || text === 'false';
  const firstRowText = rows[0]?.textContent.trim().toLowerCase();
  const lastRowText = rows[rows.length - 1]?.textContent.trim().toLowerCase();

  let glassyEffect = false;
  let pathRows;

  if (rows.length > 1 && isBoolText(firstRowText)) {
    glassyEffect = firstRowText === 'true';
    pathRows = rows.slice(1);
  } else if (isBoolText(lastRowText)) {
    glassyEffect = lastRowText === 'true';
    pathRows = rows.slice(0, -1);
  } else {
    pathRows = rows;
  }

  const hrefs = [];
  pathRows.forEach((row) => {
    if (row.querySelector('ul')) return;
    row.querySelectorAll('a[href]').forEach((anchor) => {
      const href = anchor.getAttribute('href');
      if (href) hrefs.push(href);
    });
  });

  return { glassyEffect, advocatePaths: sanitizeAdvocatePaths(hrefs) };
}

function buildAssociatedContentCard(item, championName, colorClass, placeholders, glassyEffect) {
  const card = document.createElement('div');
  card.classList.add('champion-content', 'block');
  if (colorClass) card.classList.add(`champion-content-${colorClass}`);
  if (glassyEffect) card.classList.add('glass-bg');
  card.innerHTML = renderChampionContentHTML(item, championName, placeholders);
  return card;
}

function buildAdvocatePanel(champion, total, placeholders, glassyEffect) {
  const { detail, associatedContent } = champion;
  const colorClass = getDesignationColor(detail.colorSelection);

  const panel = document.createElement('div');
  panel.classList.add('champion-detail', 'block', 'featured-advocates-panel');

  panel.innerHTML = renderChampionDetailProfileHTML(detail, colorClass, {
    paginationHTML: total > 1 ? renderPaginationHTML(`1/${total}`, 'advocate') : '',
    loading: 'lazy',
  });

  const cards = associatedContent.map((item) =>
    buildAssociatedContentCard(item, detail.name, colorClass, placeholders, glassyEffect),
  );
  appendMoreFromSection(panel, detail.name, cards, placeholders);

  return panel;
}

/**
 * Universal Editor only: each authored item row carries the Content-tree instrumentation (data-aue-*).
 * decorate() rebuilds the DOM, so without this the tree loses the items (Add/Duplicate then look like no-ops).
 * Move it onto the panel of the same advocate; items without one (empty/invalid/duplicate/auto mode) stay as empty rows.
 * @param {HTMLElement} block
 * @param {{ row: HTMLElement, path?: string }[]} itemRows
 * @param {Map<string, HTMLElement>} panelByPath
 */
function keepItemInstrumentation(block, itemRows, panelByPath) {
  itemRows.forEach(({ row, path }) => {
    const panel = panelByPath.get(path);
    if (panel) {
      panelByPath.delete(path);
      moveInstrumentation(row, panel);
      return;
    }
    row.replaceChildren();
    block.append(row);
  });
}

export default async function decorate(block) {
  const { glassyEffect, advocatePaths } = readAuthoredFields(block);
  const itemRows = [...block.children]
    .filter((row) => row.dataset.aueResource)
    .map((row) => ({
      row,
      path: sanitizeAdvocatePaths([row.querySelector('a[href]')?.getAttribute('href')])[0],
    }));
  block.textContent = '';

  const { lang } = getPathDetails();
  const placeholders = await fetchLanguagePlaceholders(lang);

  // Load champions: curated paths first, fail-open to auto champion-index
  // (empty curated, failed curated, or thrown fetch must not blank the block)
  let champions = [];
  try {
    if (advocatePaths.length) {
      champions = await getChampionsByPaths(advocatePaths);
    }
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('Error fetching curated featured advocates:', error);
  }
  if (!champions.length) {
    try {
      champions = await getFeaturedChampions(lang);
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error('Error fetching featured advocates:', error);
    }
  }
  if (!champions.length) {
    keepItemInstrumentation(block, itemRows, new Map());
    return;
  }

  const orderedChampions = getRotatedChampions(champions);
  const total = orderedChampions.length;

  const panelContainer = document.createElement('div');
  panelContainer.classList.add('panel-container');

  // shared container class (used for the section's own padding), same as the standalone champion page
  applyChampionSectionTheme(block.closest('.section'));

  let currentIndex = 0;

  function goTo(index) {
    currentIndex = (index + total) % total;
    [...panelContainer.children].forEach((panel, i) => panel.classList.toggle('active', i === currentIndex));
    panelContainer.querySelectorAll('.champion-detail-pagination-count').forEach((el) => {
      el.textContent = `${currentIndex + 1}/${total}`;
    });
  }

  const panelByPath = new Map();
  orderedChampions.forEach((champion, i) => {
    const panel = buildAdvocatePanel(champion, total, placeholders, glassyEffect);
    if (i === 0) panel.classList.add('active');
    panelContainer.append(panel);
    panelByPath.set(champion.path, panel);
  });

  if (total > 1) {
    panelContainer.addEventListener('click', (event) => {
      if (!event.target.closest('.champion-detail-prev, .champion-detail-next')) return;

      const isPrev = !!event.target.closest('.champion-detail-prev');
      const targetIndex = (currentIndex + (isPrev ? -1 : 1) + total) % total;

      pushComponentClick({
        component: 'Featured advocates carousel arrow',
        componentID: generateComponentID(block, 'featured-advocates'),
        sectionID: block.closest('.section')?.dataset?.sectionId || '',
        linkTitle: 'carousel arrow',
        linkType: 'carousel',
        position: targetIndex + 1,
      });

      goTo(targetIndex);
    });
  }

  block.append(panelContainer);
  keepItemInstrumentation(block, itemRows, panelByPath);

  decorateIcons(block);
}
