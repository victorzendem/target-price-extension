import assert from 'node:assert/strict';
import test from 'node:test';
import { applySearchOutcome } from '../src/application/alertService';
import { evaluateListings, type PriceAlert } from '../src/domain/alert';
import {
  buildMercadoLivreSearchUrl,
  isBlockedChallengeHtml,
  parseMercadoLivreApi,
  parseMercadoLivreHtml,
} from '../src/infrastructure/providers/mercadoLivreClient';

test('buildMercadoLivreSearchUrl normalizes accents and spaces', () => {
  assert.equal(
    buildMercadoLivreSearchUrl('Fone Sem Fio Bluetooth!'),
    'https://lista.mercadolivre.com.br/fone-sem-fio-bluetooth'
  );
});

test('isBlockedChallengeHtml detects Mercado Livre verification pages', () => {
  assert.equal(
    isBlockedChallengeHtml('<html data-assets-prefix="https://http2.mlstatic.com/frontend-assets/suspicious-traffic-frontend/">'),
    true
  );
  assert.equal(isBlockedChallengeHtml('<html><body>Resultados normais</body></html>'), false);
});

test('parseMercadoLivreHtml extracts poly-card current price and ignores crossed-out/installment prices', () => {
  const sampleHtml = `
    <div class="poly-card">
      <a class="poly-component__title" href="https://produto.mercadolivre.com.br/MLB-123-mouse">Mouse Logitech G203</a>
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
    </div>
    <div class="poly-card">
      <a class="poly-component__title" href="https://produto.mercadolivre.com.br/MLB-456-pad">Cabo USB</a>
      <div class="poly-price__current">
        <span class="andes-money-amount__fraction">29</span>
      </div>
    </div>
  `;

  const listings = parseMercadoLivreHtml(sampleHtml);
  assert.deepEqual(listings, [
    {
      title: 'Mouse Logitech G203',
      price: 139.9,
      url: 'https://produto.mercadolivre.com.br/MLB-123-mouse',
    },
    {
      title: 'Cabo USB',
      price: 29,
      url: 'https://produto.mercadolivre.com.br/MLB-456-pad',
    },
  ]);
});

test('parseMercadoLivreHtml falls back to JSON-LD when cards are absent', () => {
  const html = `
    <script type="application/ld+json">
      {"@graph":[{"name":"Teclado Mecanico","url":"https://produto.mercadolivre.com.br/MLB-789","offers":{"price":199.5}}]}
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

test('parseMercadoLivreApi reads official search response', () => {
  const payload = {
    results: [
      { title: 'SSD 1TB', price: 320.0, permalink: 'https://mercadolivre.com.br/ssd' },
      { title: 'Invalido', price: 0, permalink: '' },
    ],
  };
  assert.deepEqual(parseMercadoLivreApi(payload), [
    { title: 'SSD 1TB', price: 320, url: 'https://mercadolivre.com.br/ssd' },
  ]);
});

test('evaluateListings respects targetPrice and optional minPrice', () => {
  const items = [
    { title: 'Cabo barato', price: 25, url: 'https://ml/1' },
    { title: 'Produto certo', price: 145, url: 'https://ml/2' },
    { title: 'Produto caro', price: 210, url: 'https://ml/3' },
  ];

  const matched = evaluateListings(items, 150, 80);
  assert.equal(matched.match?.title, 'Produto certo');
  assert.equal(matched.lowestSeen?.price, 145);

  const waiting = evaluateListings(items, 120, 80);
  assert.equal(waiting.match, null);
  assert.equal(waiting.lowestSeen?.price, 145);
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
  assert.equal(blocked.updated.errorMessage, 'Verificacao solicitada');
});
