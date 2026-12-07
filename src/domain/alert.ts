export type AlertStatus = 'watching' | 'found' | 'blocked' | 'error';

export interface ProductListing {
  title: string;
  price: number;
  url: string;
}

export interface PriceAlert {
  id: string;
  query: string;
  targetPrice: number;
  minPrice?: number;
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

export function evaluateListings(
  listings: ProductListing[],
  targetPrice: number,
  minPrice?: number
): { match: ProductListing | null; lowestSeen: ProductListing | null } {
  const valid = listings
    .filter((item) => item.price > 0 && (minPrice === undefined || item.price >= minPrice))
    .sort((a, b) => a.price - b.price);

  const lowestSeen = valid[0] ?? null;
  const match = lowestSeen && lowestSeen.price <= targetPrice ? lowestSeen : null;
  return { match, lowestSeen };
}

export function formatBrl(value: number): string {
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export function isSafeHttpUrl(url: string): boolean {
  return url.startsWith('https://') || url.startsWith('http://');
}
