function decorateCard(row) {
  const [icon, label, image, title, description, link, appearance] = row.children;
  row.classList.add('feature-card-rail-card');

  if (appearance?.textContent.trim() === 'featured') row.classList.add('featured');
  if (appearance) appearance.classList.add('feature-card-rail-appearance');

  const heading = document.createElement('div');
  heading.className = 'feature-card-rail-card-header';
  if (icon) {
    icon.classList.add('feature-card-rail-icon');
    heading.append(icon);
  }
  if (label) {
    label.classList.add('feature-card-rail-label');
    heading.append(label);
  }

  if (image) image.classList.add('feature-card-rail-image');

  const content = document.createElement('div');
  content.className = 'feature-card-rail-content';
  if (title) {
    title.classList.add('feature-card-rail-card-title');
    content.append(title);
  }
  if (description) {
    description.classList.add('feature-card-rail-card-description');
    content.append(description);
  }
  if (link) {
    link.classList.add('feature-card-rail-link');
    content.append(link);
  }

  row.prepend(heading);
  if (image) row.append(image);
  row.append(content);
}

export default function decorate(block) {
  const [title, description, ...cards] = block.children;
  const header = document.createElement('div');
  header.className = 'feature-card-rail-header';
  if (title) {
    title.classList.add('feature-card-rail-title');
    header.append(title);
  }
  if (description) {
    description.classList.add('feature-card-rail-description');
    header.append(description);
  }

  const rail = document.createElement('div');
  rail.className = 'feature-card-rail-items';
  const headingText = title?.textContent.trim();
  if (headingText) {
    rail.setAttribute('role', 'region');
    rail.setAttribute('aria-label', headingText);
  }
  rail.tabIndex = 0;
  cards.forEach((card) => {
    decorateCard(card);
    rail.append(card);
  });
  block.append(header, rail);
}
