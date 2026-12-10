import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

const ORIGIN = 'https://at-a-glance.test';
const BLOCK_PATH = fileURLToPath(new URL('../../blocks/at-a-glance/at-a-glance.js', import.meta.url));

test.beforeEach(async ({ page }) => {
  await page.route(`${ORIGIN}/**`, async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/') {
      await route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' });
    } else if (pathname === '/blocks/at-a-glance/at-a-glance.js') {
      await route.fulfill({ contentType: 'text/javascript', path: BLOCK_PATH });
    } else if (pathname === '/scripts/scripts.js') {
      await route.fulfill({
        contentType: 'text/javascript',
        body: "export const getConfig = () => ({ eventsURL: '/events' });",
      });
    } else {
      await route.abort();
    }
  });
  await page.goto(ORIGIN);
});

[
  { name: 'legacy product', field: null, label: 'Product', values: ['Analytics'], facet: 'f-el_product' },
  { name: 'legacy series', field: null, label: 'Series', values: ['The Skill Exchange'], facet: 'f-el_event_series' },
  { name: 'legacy mixed case', field: null, label: 'PRODUCT', values: ['Analytics'], facet: 'f-el_product' },
  { name: 'German product', field: 'product', label: 'Produkt', values: ['Analytics'], facet: 'f-el_product' },
  {
    name: 'German series',
    field: 'series',
    label: 'Event-Reihe',
    values: ['The Skill Exchange'],
    facet: 'f-el_event_series',
  },
  { name: 'French product', field: 'product', label: 'Produit', values: ['Analytics'], facet: 'f-el_product' },
  { name: 'Japanese product', field: 'product', label: '製品', values: ['Analytics'], facet: 'f-el_product' },
  {
    name: 'Japanese series',
    field: 'series',
    label: 'イベントシリーズ',
    values: ['The Skill Exchange'],
    facet: 'f-el_event_series',
  },
  {
    name: 'canonical field precedence',
    field: 'series',
    label: 'Product',
    values: ['The Skill Exchange'],
    facet: 'f-el_event_series',
  },
  { name: 'empty field legacy fallback', field: '', label: 'Product', values: ['Analytics'], facet: 'f-el_product' },
  {
    name: 'multiple products',
    field: 'product',
    label: 'Produkt',
    values: ['Analytics', 'Workfront'],
    facet: 'f-el_product',
  },
  {
    name: 'encoded series values',
    field: 'series',
    label: 'Serie',
    values: ['Marketo & Mochas'],
    facet: 'f-el_event_series',
  },
  { name: 'existing role behavior', field: 'role', label: '役割', values: ['ユーザー'], facet: null },
  {
    name: 'translated role values',
    field: 'role',
    label: 'Rolle',
    values: ['Entwickler', 'Benutzende'],
    facet: null,
  },
  { name: 'Chinese product', field: 'product', label: '產品', values: ['Analytics'], facet: 'f-el_product' },
  { name: 'unknown fields', field: 'other', label: 'Other', values: ['Value'], facet: null },
].forEach(({ name, field, label, values, facet }) => {
  test(`at-a-glance links support ${name}`, async ({ page }) => {
    await page.evaluate(
      async (input) => {
        document.body.innerHTML = '<div class="at-a-glance-wrapper"><div class="at-a-glance"><p></p></div></div>';
        const paragraph = document.querySelector('p');
        if (input.field !== null) paragraph.dataset.field = input.field;
        paragraph.textContent = `${input.label}: ${input.values.join(',')}`;
        const moduleURL = new URL('/blocks/at-a-glance/at-a-glance.js', window.location.href).href;
        const { default: decorate } = await import(moduleURL);
        decorate(document.querySelector('.at-a-glance'));
      },
      { field, label, values },
    );

    const links = page.locator('.at-a-glance a');
    await expect(links).toHaveCount(values.length);
    await expect(links).toHaveText(values);
    await expect(page.locator('.at-a-glance p')).toHaveText(`${label}: ${values.join(' ')}`);
    await Promise.all(
      values.map(async (value, index) => {
        const filter = facet ? `&${facet}=${encodeURIComponent(value)}` : '';
        await expect(links.nth(index)).toHaveAttribute(
          'href',
          `/events#f-el_contenttype=Event|On Demand Event${filter}`,
        );
        await expect(links.nth(index)).toHaveAttribute('target', '_blank');
      }),
    );
  });
});
