import { moveInstrumentation } from '../../scripts/utils/ue-utils.js';

const HEADING_SELECTOR = 'h1, h2, h3, h4, h5, h6';

function getHeading(cell, fallbackTag) {
  let heading = cell?.querySelector(HEADING_SELECTOR);
  if (!heading || heading.tagName.toLowerCase() === 'h1') {
    const fallback = document.createElement(fallbackTag);
    fallback.textContent = cell?.textContent.trim() || '';
    // keep Universal Editor instrumentation from the replaced markup
    if (cell) [cell, ...cell.querySelectorAll('*')].forEach((el) => moveInstrumentation(el, fallback));
    heading = fallback;
  }
  return heading;
}

function buildHeader(block, eyebrowRow, titleRow, descRow) {
  const hasEyebrow = eyebrowRow?.textContent.trim();
  const hasTitle = titleRow?.textContent.trim();
  const hasDesc = descRow?.textContent.trim();

  if (block.classList.contains('no-header') || !(hasEyebrow || hasTitle || hasDesc)) {
    [eyebrowRow, titleRow, descRow].forEach((row) => row?.remove());
    return null;
  }

  const header = document.createElement('div');
  header.classList.add('horizontal-cards-header', 'block-header');

  if (hasEyebrow) {
    eyebrowRow.classList.add('horizontal-cards-eyebrow');
    header.append(eyebrowRow);
  } else {
    eyebrowRow?.remove();
  }

  if (hasTitle) {
    const heading = getHeading(titleRow, 'h2');
    heading.classList.add('horizontal-cards-title');
    titleRow.remove();
    header.append(heading);
  } else {
    titleRow?.remove();
  }

  if (hasDesc) {
    descRow.classList.add('horizontal-cards-description');
    header.append(descRow);
  } else {
    descRow?.remove();
  }

  return header;
}

function buildCard(cardRow, index, isVideo) {
  const [titleCell, descCell, imageCell, bylineCell] = cardRow.children;
  const picture = imageCell?.querySelector('picture');

  const content = document.createElement('div');
  content.classList.add('horizontal-card-content');

  if (titleCell?.textContent.trim()) {
    const heading = getHeading(titleCell, 'h3');
    heading.classList.add('horizontal-card-title');
    content.append(heading);
  }

  if (descCell?.textContent.trim()) {
    descCell.classList.add('horizontal-card-description');
    content.append(descCell);
  }

  if (bylineCell?.textContent.trim()) {
    bylineCell.classList.add('horizontal-card-byline');
    content.append(bylineCell);
  }

  cardRow.textContent = '';
  cardRow.classList.add('horizontal-card', 'glass-bg');
  cardRow.dataset.cardPosition = index + 1;

  if (picture) {
    const media = document.createElement('div');
    media.classList.add('horizontal-card-media');
    media.append(picture);
    if (isVideo) {
      const play = document.createElement('span');
      play.classList.add('horizontal-card-play');
      play.setAttribute('aria-hidden', 'true');
      media.append(play);
    }
    cardRow.append(media);
  }

  cardRow.append(content);
  return cardRow;
}

export default function decorate(block) {
  const [eyebrowRow, titleRow, descRow, ...cardRows] = [...block.children];
  const isVideo = block.classList.contains('video');

  const header = buildHeader(block, eyebrowRow, titleRow, descRow);
  if (header) block.append(header);

  const list = document.createElement('div');
  list.classList.add('horizontal-cards-list');
  cardRows.forEach((cardRow, index) => list.append(buildCard(cardRow, index, isVideo)));
  block.append(list);
}
