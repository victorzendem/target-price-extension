import { DEFAULT_SEARCH_FILTERS, type ProductListing, type SearchFilters } from '../../domain/alert';

export type SearchOutcome =
  | { ok: true; listings: ProductListing[]; source: 'api' | 'web' }
  | { ok: false; reason: 'blocked' | 'http_error' | 'network_error'; message: string };

const CONDITION_URL_SUFFIX: Record<SearchFilters['condition'], string> = {
  all: '',
  new: '_ITEM*CONDITION_2230284',
  used: '_ITEM*CONDITION_2230581',
};

export function buildMercadoLivreSearchUrl(query: string, filters?: SearchFilters): string {
  const f = filters ?? DEFAULT_SEARCH_FILTERS;
  const slug = query
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  const parts = [encodeURIComponent(slug || query.trim())];
  if (f.sortBy === 'price_asc') parts.push('_OrderId_PRICE');
  if (f.freeShipping) parts.push('_CostoEnvio_Gratis');
  if (CONDITION_URL_SUFFIX[f.condition]) parts.push(CONDITION_URL_SUFFIX[f.condition]);
  if (parts.length > 1) parts.push('_NoIndex_True');

  return `https://lista.mercadolivre.com.br/${parts.join('')}`;
}

export function isBlockedChallengeHtml(html: string): boolean {
  return (
    html.includes('suspicious-traffic-frontend') ||
    html.includes('gz-account-verification') ||
    html.includes('/gz/account-verification')
  );
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;|&#x27;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' '));
}

function parseBrazilianNumber(fractionRaw: string, centsRaw?: string): number | null {
  const cleanFraction = fractionRaw.replace(/\./g, '').replace(/[^\d]/g, '');
  if (!cleanFraction) return null;
  const cleanCents = centsRaw ? centsRaw.replace(/[^\d]/g, '').padEnd(2, '0').slice(0, 2) : '00';
  const value = Number(`${cleanFraction}.${cleanCents}`);
  return Number.isFinite(value) && value > 0 ? value : null;
}

function normalizeUrl(rawUrl: string): string {
  const decoded = decodeHtmlEntities(rawUrl);
  if (decoded.startsWith('http://') || decoded.startsWith('https://')) return decoded;
  if (decoded.startsWith('//')) return `https:${decoded}`;
  if (decoded.startsWith('/')) return `https://www.mercadolivre.com.br${decoded}`;
  return '';
}

function getAttr(attrs: string, name: string): string | null {
  const match = attrs.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i'));
  return match ? (match[1] ?? match[2] ?? '') : null;
}

function extractFromJsonLd(html: string): ProductListing[] {
  const listings: ProductListing[] = [];
  const scriptRegex = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;

  const pushNode = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    const item = node as Record<string, unknown>;
    if (Array.isArray(item.itemListElement)) {
      for (const el of item.itemListElement) {
        const entry = el && typeof el === 'object' ? ((el as Record<string, unknown>).item ?? el) : null;
        pushNode(entry);
      }
    }
    const offers = item.offers as Record<string, unknown> | undefined;
    const rawPrice = offers?.price ?? offers?.lowPrice;
    const price = typeof rawPrice === 'number' ? rawPrice : Number(rawPrice);
    const title = typeof item.name === 'string' ? item.name.trim() : '';
    const rawUrl = typeof item.url === 'string' ? item.url : typeof offers?.url === 'string' ? offers.url : '';
    const url = normalizeUrl(rawUrl);
    if (title && url && Number.isFinite(price) && price > 0) {
      listings.push({ title, price, url });
    }
  };

  for (const match of html.matchAll(scriptRegex)) {
    try {
      const parsed = JSON.parse(match[1]) as unknown;
      const nodes: unknown[] = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object' && Array.isArray((parsed as { '@graph'?: unknown[] })['@graph'])
          ? (parsed as { '@graph': unknown[] })['@graph']
          : [parsed];
      for (const node of nodes) pushNode(node);
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }

  return listings;
}

function extractFromPreloadedState(html: string): ProductListing[] {
  const listings: ProductListing[] = [];
  const match =
    html.match(/<script[^>]*id=["']__PRELOADED_STATE__["'][^>]*>([\s\S]*?)<\/script>/i) ??
    html.match(/window\.__PRELOADED_STATE__\s*=\s*(\{[\s\S]*?\})\s*;?\s*<\/script>/i);
  if (!match) return listings;

  try {
    const root = JSON.parse(match[1]) as Record<string, unknown>;
    const initial = (root.initialState as Record<string, unknown> | undefined) ?? root;
    const results = initial.results;
    if (!Array.isArray(results)) return listings;

    for (const entry of results) {
      if (!entry || typeof entry !== 'object') continue;
      const item = entry as Record<string, unknown>;

      // Handle polycard-shaped state or classic search result item.
      const polycard = item.polycard as Record<string, unknown> | undefined;
      if (polycard) {
        const meta = polycard.metadata as Record<string, unknown> | undefined;
        const components = Array.isArray(polycard.components) ? (polycard.components as Record<string, unknown>[]) : [];
        const titleComp = components.find((c) => c.type === 'title')?.title as { text?: string } | undefined;
        const priceComp = components.find((c) => c.type === 'price')?.price as
          | { current_price?: { value?: number } }
          | undefined;
        const title = titleComp?.text?.trim() ?? '';
        const price = Number(priceComp?.current_price?.value);
        const url = typeof meta?.url === 'string' ? normalizeUrl(meta.url) : '';
        if (title && url && Number.isFinite(price) && price > 0) {
          listings.push({ title, price, url });
        }
        continue;
      }

      const title = typeof item.title === 'string' ? item.title.trim() : '';
      const price = typeof item.price === 'number' ? item.price : Number(item.price);
      const url = typeof item.permalink === 'string' ? normalizeUrl(item.permalink) : '';
      if (title && url && Number.isFinite(price) && price > 0) {
        listings.push({ title, price, url });
      }
    }
  } catch {
    // Ignore malformed preloaded state JSON
  }

  return listings;
}

function extractCurrentPriceFromCard(cardHtml: string): number | null {
  const cleaned = cardHtml
    .replace(/<s\b[^>]*>[\s\S]*?<\/s>/gi, '')
    .replace(/<span[^>]*class=["'][^"']*poly-price__installments[^"']*["'][^>]*>[\s\S]*?<\/span>/gi, '')
    .replace(/<div[^>]*class=["'][^"']*poly-price__installments[^"']*["'][^>]*>[\s\S]*?<\/div>/gi, '');

  const priceBlock =
    cleaned.match(
      /class=["'][^"']*poly-price__current[^"']*["'][\s\S]*?andes-money-amount__fraction[^>]*>([\d.]+)<\/span>(?:[\s\S]*?andes-money-amount__cents[^>]*>(\d{1,2})<\/span>)?/i
    ) ??
    cleaned.match(
      /andes-money-amount__fraction[^>]*>([\d.]+)<\/span>(?:[\s\S]{0,180}?andes-money-amount__cents[^>]*>(\d{1,2})<\/span>)?/i
    );

  if (priceBlock) {
    return parseBrazilianNumber(priceBlock[1], priceBlock[2]);
  }

  const textPrice = cleaned.match(/R\$\s*([\d.]+)(?:,(\d{2}))?/);
  return textPrice ? parseBrazilianNumber(textPrice[1], textPrice[2]) : null;
}

function extractTitleAndUrlFromCard(cardHtml: string): { title: string; url: string } | null {
  const anchors = [...cardHtml.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)];
  const preferredClasses = ['poly-component__title', 'ui-search-link', 'ui-search-item__group__element'];

  for (const cls of preferredClasses) {
    for (const [, attrs, inner] of anchors) {
      const classAttr = getAttr(attrs, 'class') ?? '';
      if (!classAttr.includes(cls)) continue;
      const url = normalizeUrl(getAttr(attrs, 'href') ?? '');
      const title = stripTags(inner);
      if (title && url) return { title, url };
    }
  }

  for (const [, attrs, inner] of anchors) {
    const url = normalizeUrl(getAttr(attrs, 'href') ?? '');
    const title = stripTags(inner);
    if (title.length >= 6 && url.includes('mercadolivre.com')) {
      return { title, url };
    }
  }

  return null;
}

function extractFromCards(html: string): ProductListing[] {
  const listings: ProductListing[] = [];
  const chunks = html.split(
    /(?=<(?:li|div|article)[^>]*class=["'][^"']*(?:ui-search-layout__item|poly-card|ui-search-result__wrapper)[^"']*["'])/i
  );

  for (const chunk of chunks.slice(1)) {
    const link = extractTitleAndUrlFromCard(chunk);
    if (!link) continue;
    const price = extractCurrentPriceFromCard(chunk);
    if (price === null) continue;

    const freeShipping = /frete\s+gr[aá]tis/i.test(chunk);
    listings.push({
      title: link.title,
      price,
      url: link.url,
      freeShipping: freeShipping ? true : undefined,
    });
  }

  return listings;
}

export function parseMercadoLivreHtml(html: string): ProductListing[] {
  const cardListings = extractFromCards(html);
  if (cardListings.length > 0) return cardListings;

  const stateListings = extractFromPreloadedState(html);
  if (stateListings.length > 0) return stateListings;

  return extractFromJsonLd(html);
}

export function parseMercadoLivreApi(payload: unknown): ProductListing[] {
  if (!payload || typeof payload !== 'object') return [];
  const results = (payload as { results?: unknown }).results;
  if (!Array.isArray(results)) return [];

  const listings: ProductListing[] = [];
  for (const entry of results) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Record<string, unknown>;
    const title = typeof item.title === 'string' ? item.title.trim() : '';
    const price = typeof item.price === 'number' ? item.price : Number(item.price);
    const url = typeof item.permalink === 'string' ? item.permalink.trim() : '';
    const condition = item.condition === 'new' || item.condition === 'used' ? item.condition : undefined;
    const shipping = item.shipping as { free_shipping?: boolean } | undefined;
    const freeShipping = typeof shipping?.free_shipping === 'boolean' ? shipping.free_shipping : undefined;
    if (title && url && Number.isFinite(price) && price > 0) {
      listings.push({ title, price, url, condition, freeShipping });
    }
  }
  return listings;
}

export async function searchMercadoLivre(
  query: string,
  filters?: SearchFilters,
  accessToken?: string
): Promise<SearchOutcome> {
  try {
    if (accessToken) {
      const params = new URLSearchParams({ q: query.trim(), limit: '25' });
      if (filters?.sortBy === 'price_asc') params.set('sort', 'price_asc');
      if (filters?.condition && filters.condition !== 'all') params.set('condition', filters.condition);
      if (filters?.freeShipping) params.set('shipping_cost', 'free');

      const apiUrl = `https://api.mercadolibre.com/sites/MLB/search?${params.toString()}`;
      const res = await fetch(apiUrl, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!res.ok) {
        return {
          ok: false,
          reason: 'http_error',
          message: `API Mercado Livre retornou HTTP ${res.status}. Verifique o token nas configuracoes.`,
        };
      }
      const data = (await res.json()) as unknown;
      return { ok: true, listings: parseMercadoLivreApi(data), source: 'api' };
    }

    const searchUrl = buildMercadoLivreSearchUrl(query, filters);
    const res = await fetch(searchUrl, {
      credentials: 'include',
      headers: { Accept: 'text/html,application/xhtml+xml' },
    });

    if (!res.ok) {
      return {
        ok: false,
        reason: res.status === 403 ? 'blocked' : 'http_error',
        message:
          res.status === 403
            ? 'Mercado Livre bloqueou a consulta automatica. Abra mercadolivre.com.br no navegador ou configure um token.'
            : `Mercado Livre retornou HTTP ${res.status}.`,
      };
    }

    const html = await res.text();
    if (isBlockedChallengeHtml(html)) {
      return {
        ok: false,
        reason: 'blocked',
        message: 'Mercado Livre pediu verificacao. Abra o site no navegador ou configure um token da API.',
      };
    }

    return { ok: true, listings: parseMercadoLivreHtml(html), source: 'web' };
  } catch (err) {
    return {
      ok: false,
      reason: 'network_error',
      message: err instanceof Error ? err.message : 'Erro de rede ao consultar Mercado Livre.',
    };
  }
}
