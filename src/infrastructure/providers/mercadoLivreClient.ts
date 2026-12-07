import type { ProductListing } from '../../domain/alert';

export type SearchOutcome =
  | { ok: true; listings: ProductListing[]; source: 'api' | 'web' }
  | { ok: false; reason: 'blocked' | 'http_error' | 'network_error'; message: string };

export function buildMercadoLivreSearchUrl(query: string): string {
  const slug = query
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  return `https://lista.mercadolivre.com.br/${encodeURIComponent(slug || query.trim())}`;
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
    .replace(/&#39;|&apos;/g, "'")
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

function extractFromJsonLd(html: string): ProductListing[] {
  const listings: ProductListing[] = [];
  const scriptRegex = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;

  for (const match of html.matchAll(scriptRegex)) {
    try {
      const parsed = JSON.parse(match[1]) as unknown;
      const nodes: unknown[] = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object' && Array.isArray((parsed as { '@graph'?: unknown[] })['@graph'])
          ? (parsed as { '@graph': unknown[] })['@graph']
          : [parsed];

      for (const node of nodes) {
        if (!node || typeof node !== 'object') continue;
        const item = node as Record<string, unknown>;
        const offers = item.offers as Record<string, unknown> | undefined;
        const rawPrice = offers?.price;
        const price = typeof rawPrice === 'number' ? rawPrice : Number(rawPrice);
        const title = typeof item.name === 'string' ? item.name.trim() : '';
        const url =
          typeof item.url === 'string' ? item.url.trim() : typeof offers?.url === 'string' ? offers.url.trim() : '';
        if (title && url && Number.isFinite(price) && price > 0) {
          listings.push({ title, price, url });
        }
      }
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }

  return listings;
}

function extractCurrentPriceFromCard(cardHtml: string): number | null {
  // Remove strikethrough previous prices and installment blocks before reading the main price.
  const cleaned = cardHtml
    .replace(/<s\b[^>]*>[\s\S]*?<\/s>/gi, '')
    .replace(/<span[^>]*class=["'][^"']*poly-price__installments[^"']*["'][^>]*>[\s\S]*?<\/span>/gi, '');

  const priceBlock =
    cleaned.match(
      /class=["'][^"']*poly-price__current[^"']*["'][\s\S]*?andes-money-amount__fraction[^>]*>([\d.]+)<\/span>(?:[\s\S]*?andes-money-amount__cents[^>]*>(\d{1,2})<\/span>)?/i
    ) ??
    cleaned.match(
      /andes-money-amount__fraction[^>]*>([\d.]+)<\/span>(?:[\s\S]{0,180}?andes-money-amount__cents[^>]*>(\d{1,2})<\/span>)?/i
    );

  if (!priceBlock) return null;
  return parseBrazilianNumber(priceBlock[1], priceBlock[2]);
}

function extractFromCards(html: string): ProductListing[] {
  const listings: ProductListing[] = [];
  const chunks = html.split(/(?=<div[^>]*class=["'][^"']*(?:poly-card|ui-search-result__wrapper)[^"']*["'])/i);

  for (const chunk of chunks.slice(1)) {
    const linkMatch =
      chunk.match(/<a[^>]*class=["'][^"']*poly-component__title[^"']*["'][^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i) ??
      chunk.match(/<a[^>]*class=["'][^"']*ui-search-link[^"']*["'][^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i) ??
      chunk.match(/<a[^>]*href=["'](https:\/\/[^"']*mercadolivre\.com\.br\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);

    if (!linkMatch) continue;

    const url = decodeHtmlEntities(linkMatch[1]);
    const title = stripTags(linkMatch[2]);
    const price = extractCurrentPriceFromCard(chunk);

    if (title && url.startsWith('http') && price !== null) {
      listings.push({ title, price, url });
    }
  }

  return listings;
}

export function parseMercadoLivreHtml(html: string): ProductListing[] {
  const cardListings = extractFromCards(html);
  if (cardListings.length > 0) return cardListings;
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
    if (title && url && Number.isFinite(price) && price > 0) {
      listings.push({ title, price, url });
    }
  }
  return listings;
}

export async function searchMercadoLivre(query: string, accessToken?: string): Promise<SearchOutcome> {
  try {
    if (accessToken) {
      const apiUrl = `https://api.mercadolibre.com/sites/MLB/search?q=${encodeURIComponent(query.trim())}&limit=20`;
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

    const searchUrl = buildMercadoLivreSearchUrl(query);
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
