export function shouldActivateSearchHome({ isHomePage, lang, enabled }) {
  return isHomePage && lang === 'en' && enabled;
}

export async function prepareSearchHome(main) {
  const section = document.createElement('div');
  const block = document.createElement('div');
  block.className = 'search-home';
  section.append(block);
  main.replaceChildren(section);
}
