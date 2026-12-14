const SEARCH_HOME_LANGS = ['en', 'es'];

export function shouldActivateSearchHome({ isHomePage, lang, enabled }) {
  return isHomePage && SEARCH_HOME_LANGS.includes(lang) && enabled;
}

export async function prepareSearchHome(main) {
  const section = document.createElement('div');
  const block = document.createElement('div');
  block.className = 'search-home';
  section.append(block);
  main.replaceChildren(section);
}
