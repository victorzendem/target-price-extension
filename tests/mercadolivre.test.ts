import assert from 'node:assert/strict';
import test from 'node:test';
import { applySearchOutcome } from '../src/application/alertService';
import { evaluateListings, parseKeywordList, type PriceAlert, type SearchFilters } from '../src/domain/alert';
import {
  buildMercadoLivreSearchUrl,
  isBlockedChallengeHtml,
  parseMercadoLivreApi,
  parseMercadoLivreHtml,
} from '../src/infrastructure/providers/mercadoLivreClient';

test('buildMercadoLivreSearchUrl normalizes query and applies search filters', () => {
  assert.equal(
    buildMercadoLivreSearchUrl('Acer Nitro V15 Ryzen 7.'),
    'https://lista.mercadolivre.com.br/acer-nitro-v15-ryzen-7_OrderId_PRICE_NoIndex_True'
  );

  const custom: SearchFilters = {
    condition: 'new',
    sortBy: 'relevance',
    freeShipping: true,
    includeWords: [],
    excludeWords: [],
  };
  assert.equal(
    buildMercadoLivreSearchUrl('Samsung A17', custom),
    'https://lista.mercadolivre.com.br/samsung-a17_CostoEnvio_Gratis_ITEM*CONDITION_2230284_NoIndex_True'
  );
});

test('isBlockedChallengeHtml detects Mercado Livre verification pages', () => {
  assert.equal(
    isBlockedChallengeHtml('<html data-assets-prefix="https://http2.mlstatic.com/frontend-assets/suspicious-traffic-frontend/">'),
    true
  );
  assert.equal(isBlockedChallengeHtml('<html><body>Resultados normais</body></html>'), false);
});

test('parseMercadoLivreHtml handles href before class and ui-search-layout__item cards', () => {
  const sampleHtml = `
    <li class="ui-search-layout__item">
      <div class="poly-card">
        <a href="https://produto.mercadolivre.com.br/MLB-123-mouse" class="poly-component__title">Mouse Logitech G203</a>
        <div class="poly-component__price">
          <s class="andes-money-amount andes-money-amount--previous">
            <span class="andes-money-amount__fraction">249</span>
          </s>
          <div class="poly-price__current">
            <span class="andes-money-amount__fraction">139</span>
            <span class="andes-money-amount__cents">90</span>
          </div>
          <span class="poly-price__installments">12x <span class="andes-money-amount__fraction">13</span></span>
        </div>
        <span>Frete grátis</span>
      </div>
    </li>
  `;

  const listings = parseMercadoLivreHtml(sampleHtml);
  assert.deepEqual(listings, [
    {
      title: 'Mouse Logitech G203',
      price: 139.9,
      url: 'https://produto.mercadolivre.com.br/MLB-123-mouse',
      freeShipping: true,
    },
  ]);
});

test('parseMercadoLivreHtml extracts items from __PRELOADED_STATE__', () => {
  const html = `
    <script id="__PRELOADED_STATE__" type="application/json">
      {"initialState":{"results":[{"polycard":{"metadata":{"url":"https://www.mercadolivre.com.br/acer-nitro"},"components":[{"type":"title","title":{"text":"Notebook Acer Nitro V15 Ryzen 7"}},{"type":"price","price":{"current_price":{"value":5499}}}]}}]}}
    </script>
  `;
  assert.deepEqual(parseMercadoLivreHtml(html), [
    {
      title: 'Notebook Acer Nitro V15 Ryzen 7',
      price: 5499,
      url: 'https://www.mercadolivre.com.br/acer-nitro',
    },
  ]);
});

test('parseMercadoLivreHtml falls back to JSON-LD ItemList', () => {
  const html = `
    <script type="application/ld+json">
      {"@type":"ItemList","itemListElement":[{"@type":"ListItem","item":{"name":"Teclado Mecanico","url":"https://produto.mercadolivre.com.br/MLB-789","offers":{"price":199.5}}}]}
    </script>
  `;
  assert.deepEqual(parseMercadoLivreHtml(html), [
    {
      title: 'Teclado Mecanico',
      price: 199.5,
      url: 'https://produto.mercadolivre.com.br/MLB-789',
    },
  ]);
});

test('parseMercadoLivreApi reads official search response with condition and shipping', () => {
  const payload = {
    results: [
      {
        title: 'SSD 1TB',
        price: 320.0,
        permalink: 'https://mercadolivre.com.br/ssd',
        condition: 'new',
        shipping: { free_shipping: true },
      },
      { title: 'Invalido', price: 0, permalink: '' },
    ],
  };
  assert.deepEqual(parseMercadoLivreApi(payload), [
    {
      title: 'SSD 1TB',
      price: 320,
      url: 'https://mercadolivre.com.br/ssd',
      condition: 'new',
      freeShipping: true,
    },
  ]);
});

test('evaluateListings filters by includeWords, excludeWords, condition, and prices', () => {
  const items = [
    { title: 'Capa Película Samsung A17', price: 45, url: 'https://ml/1', condition: 'new' as const },
    { title: 'Samsung Galaxy A17 128GB Usado', price: 690, url: 'https://ml/2', condition: 'used' as const },
    { title: 'Samsung Galaxy A17 128GB Lacrado', price: 740, url: 'https://ml/3', condition: 'new' as const, freeShipping: true },
  ];

  const filters: SearchFilters = {
    condition: 'new',
    sortBy: 'price_asc',
    freeShipping: true,
    includeWords: parseKeywordList('128gb'),
    excludeWords: parseKeywordList('capa, pelicula'),
  };

  const matched = evaluateListings(items, 750, 600, filters);
  assert.equal(matched.match?.title, 'Samsung Galaxy A17 128GB Lacrado');
  assert.equal(matched.lowestSeen?.price, 740);
});

test('applySearchOutcome transitions alert state on match and block', () => {
  const base: PriceAlert = {
    id: '1',
    query: 'Mouse G203',
    targetPrice: 150,
    minPrice: 80,
    status: 'watching',
    createdAt: 1000,
  };

  const matched = applySearchOutcome(
    base,
    { ok: true, source: 'web', listings: [{ title: 'Mouse G203', price: 140, url: 'https://ml/ok' }] },
    2000
  );
  assert.equal(matched.newlyMatched, true);
  assert.equal(matched.updated.status, 'found');
  assert.equal(matched.updated.matchedProduct?.price, 140);

  const blocked = applySearchOutcome(
    base,
    { ok: false, reason: 'blocked', message: 'Verificacao solicitada' },
    3000
  );
  assert.equal(blocked.newlyMatched, false);
  assert.equal(blocked.updated.status, 'blocked');
});
