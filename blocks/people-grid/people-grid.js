import { moveInstrumentation } from '../../scripts/utils/ue-utils.js';

const isInstrumented = (el) => !!el && [...el.attributes].some(({ name }) => name.startsWith('data-aue-'));

/**
 * Each authored row is one person. Cells follow the model order:
 * [photo, name, role, company]. Text fields arrive as bare text (not paragraphs), blank
 * fields as empty cells. If the three text fields are grouped into one cell they arrive
 * as headings/paragraphs in that same order, which is handled as well.
 */
function getTextCells(cells) {
  const textCells = cells.slice(1);
  if (textCells.length === 1) {
    const lines = [...textCells[0].querySelectorAll('h1, h2, h3, h4, h5, h6, p')];
    if (lines.length) return lines;
  }
  return textCells;
}

export default function decorate(block) {
  const list = document.createElement('ul');
  list.classList.add('people-grid-list');

  [...block.children].forEach((row) => {
    const cells = [...row.children];
    const picture = cells[0]?.querySelector('picture') || cells[0]?.querySelector('img');
    const [nameCell, ...captionCells] = getTextCells(cells);
    const hasText = [nameCell, ...captionCells].some((cell) => cell?.textContent.trim());
    // Rows that exist only in the editor (new, still empty) are kept so authors can fill them in.
    if (!picture && !hasText && !isInstrumented(row)) return;

    const item = document.createElement('li');
    item.classList.add('people-grid-item');
    moveInstrumentation(row, item);

    if (picture || isInstrumented(cells[0]) || isInstrumented(cells[0]?.firstElementChild)) {
      const photo = document.createElement('div');
      photo.classList.add('people-grid-photo');
      if (picture) photo.append(picture);
      else {
        moveInstrumentation(cells[0], photo);
        if (cells[0].firstElementChild) moveInstrumentation(cells[0].firstElementChild, photo);
      }
      item.append(photo);
    }

    // Empty fields are only kept in the editor, so authors can still click and fill them.
    const addText = (cell, tag, ...classes) => {
      const text = cell?.textContent.trim();
      if (!text && !isInstrumented(cell) && !isInstrumented(cell?.firstElementChild)) return;
      const el = document.createElement(tag);
      el.classList.add(...classes);
      el.textContent = text;
      moveInstrumentation(cell, el);
      if (cell.firstElementChild) moveInstrumentation(cell.firstElementChild, el);
      item.append(el);
    };

    addText(nameCell, 'h3', 'people-grid-name');
    addText(captionCells[0], 'p', 'people-grid-caption', 'people-grid-role');
    addText(captionCells[1], 'p', 'people-grid-caption', 'people-grid-company');

    list.append(item);
  });

  block.textContent = '';
  block.append(list);
}
