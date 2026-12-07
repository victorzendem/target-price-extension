export type AlertStatus = 'watching' | 'found' | 'blocked' | 'error';

export type ProductCondition = 'all' | 'new' | 'used';
export type SearchSort = 'relevance' | 'price_asc';

export interface SearchFilters {
  condition: ProductCondition;
  sortBy: SearchSort;
  freeShipping: boolean;
  includeWords: string[];
  excludeWords: string[];
}

export const DEFAULT_SEARCH_FILTERS: SearchFilters = {
  condition: 'all',
  sortBy: 'price_asc',
  freeShipping: false,
  includeWords: [],
  excludeWords: [],
};

export interface ProductListing {
  title: string;
  price: number;
  url: string;
  condition?: 'new' | 'used';
  freeShipping?: boolean;
}

export interface PriceAlert {
  id: string;
  query: string;
  targetPrice: number;
  minPrice?: number;
  filters?: SearchFilters;
  status: AlertStatus;
  createdAt: number;
  lastCheckedAt?: number;
  lowestSeen?: ProductListing;
  matchedProduct?: ProductListing;
  errorMessage?: string;
}

export interface ExtensionSettings {
  checkIntervalMinutes: number;
  mlAccessToken?: string;
}

export type RuntimeMessage =
  | { type: 'CHECK_ALERT'; alertId: string }
  | { type: 'CHECK_ALL' }
  | { type: 'UPDATE_INTERVAL'; minutes: number };

export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export function parseKeywordList(raw: string): string[] {
  return raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
}

export function matchesSearchFilters(listing: ProductListing, filters?: SearchFilters): boolean {
  if (!filters) return true;
  const normalizedTitle = normalizeText(listing.title);

  if (filters.condition !== 'all' && listing.condition && listing.condition !== filters.condition) {
    return false;
  }

  if (filters.freeShipping && listing.freeShipping === false) {
    return false;
  }

  for (const word of filters.includeWords) {
    const token = normalizeText(word);
    if (token && !normalizedTitle.includes(token)) return false;
  }

  for (const word of filters.excludeWords) {
    const token = normalizeText(word);
    if (token && normalizedTitle.includes(token)) return false;
  }

  return true;
}

export function evaluateListings(
  listings: ProductListing[],
  targetPrice: number,
  minPrice?: number,
  filters?: SearchFilters
): { match: ProductListing | null; lowestSeen: ProductListing | null; totalScanned: number } {
  const valid = listings
    .filter(
      (item) =>
        item.price > 0 &&
        (minPrice === undefined || item.price >= minPrice) &&
        matchesSearchFilters(item, filters)
    )
    .sort((a, b) => a.price - b.price);

  const lowestSeen = valid[0] ?? null;
  const match = lowestSeen && lowestSeen.price <= targetPrice ? lowestSeen : null;
  return { match, lowestSeen, totalScanned: listings.length };
}

export function formatBrl(value: number): string {
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export function isSafeHttpUrl(url: string): boolean {
  return url.startsWith('https://') || url.startsWith('http://');
}
