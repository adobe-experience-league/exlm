import { getPathDetails, fetchLanguagePlaceholders } from '../../scripts/scripts.js';
import { decorateIcons } from '../../scripts/lib-franklin.js';
import {
  getFeaturedChampions,
  getRotatedChampions,
  getDesignationColor,
  getChampionsByPaths,
  sanitizeAdvocatePaths,
} from '../../scripts/utils/champion-utils.js';
import {
  applyChampionSectionTheme,
  appendMoreFromSection,
  renderChampionDetailProfileHTML,
  renderPaginationHTML,
} from '../champion-detail/champion-detail.js';
import { renderChampionContentHTML } from '../champion-content/champion-content.js';
import { pushComponentClick, generateComponentID } from '../../scripts/analytics/lib-analytics.js';

/**
 * Parse authored fields for Featured Advocates.
 *
 * Supports two authoring patterns:
 *   a) Legacy (prior PR): rows = advocate paths, last row optionally "true"|"false" for glassyEffect.
 *   b) New container/item: first row optionally "true"|"false" for glassyEffect (block-level field),
 *      remaining rows are repeatable items each containing an advocate anchor link.
 *
 * Detection:
 *   - If first row text is exactly "true"|"false" (and not last row), use new pattern.
 *   - Otherwise, if last row text is exactly "true"|"false", use legacy pattern.
 *   - Skip any row containing `<ul>` (legacy multi-field residue); such pages stay on auto.
 *
 * Fail-open: if curated paths yield no champions, decorate falls back to getFeaturedChampions.
 * Runtime cap: sanitizeAdvocatePaths enforces MAX_CHAMPIONS (currently 18).
 *
 * @param {HTMLElement} block
 * @returns {{ glassyEffect: boolean, advocatePaths: string[] }}
 */
function readAuthoredFields(block) {
  const rows = [...block.children];
  if (!rows.length) return { glassyEffect: false, advocatePaths: [] };

  const isBoolText = (text) => text === 'true' || text === 'false';
  const firstRowText = rows[0]?.textContent.trim().toLowerCase();
  const lastRowText = rows[rows.length - 1]?.textContent.trim().toLowerCase();

  // Detect pattern: new container/item has glassyEffect as FIRST row; legacy has it as LAST
  let glassyEffect = false;
  let pathRows;

  if (rows.length > 1 && isBoolText(firstRowText)) {
    // New container pattern: glassyEffect is the first row (block-level field)
    glassyEffect = firstRowText === 'true';
    pathRows = rows.slice(1);
  } else if (isBoolText(lastRowText)) {
    // Legacy pattern: glassyEffect is the last row
    glassyEffect = lastRowText === 'true';
    pathRows = rows.slice(0, -1);
  } else {
    // No glassyEffect row; all rows are path rows
    pathRows = rows;
  }

  const hrefs = [];
  pathRows.forEach((row) => {
    // Skip entire row if it contains a <ul> (legacy multi-field residue)
    if (row.querySelector('ul')) return;
    // Collect hrefs from anchor tags anywhere in the row (items nest a field row)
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

export default async function decorate(block) {
  const { glassyEffect, advocatePaths } = readAuthoredFields(block);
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
  if (!champions.length) return;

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

  orderedChampions.forEach((champion, i) => {
    const panel = buildAdvocatePanel(champion, total, placeholders, glassyEffect);
    if (i === 0) panel.classList.add('active');
    panelContainer.append(panel);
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

  decorateIcons(block);
}
