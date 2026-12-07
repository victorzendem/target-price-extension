import {
  DEFAULT_SEARCH_FILTERS,
  evaluateListings,
  type PriceAlert,
  type SearchFilters,
} from '../domain/alert';
import { searchMercadoLivre, type SearchOutcome } from '../infrastructure/providers/mercadoLivreClient';
import { getAlerts, getSettings, saveAlerts } from '../infrastructure/storage/chromeStorage';

export function applySearchOutcome(
  alert: PriceAlert,
  outcome: SearchOutcome,
  now = Date.now()
): { updated: PriceAlert; newlyMatched: boolean } {
  if (!outcome.ok) {
    return {
      newlyMatched: false,
      updated: {
        ...alert,
        status: outcome.reason === 'blocked' ? 'blocked' : 'error',
        errorMessage: outcome.message,
        lastCheckedAt: now,
      },
    };
  }

  if (outcome.listings.length === 0) {
    return {
      newlyMatched: false,
      updated: {
        ...alert,
        status: 'watching',
        lowestSeen: undefined,
        errorMessage: 'Nenhum anuncio encontrado para essa busca.',
        lastCheckedAt: now,
      },
    };
  }

  const { match, lowestSeen } = evaluateListings(
    outcome.listings,
    alert.targetPrice,
    alert.minPrice,
    alert.filters
  );

  if (match) {
    return {
      newlyMatched: true,
      updated: {
        ...alert,
        status: 'found',
        lowestSeen: lowestSeen ?? undefined,
        matchedProduct: match,
        errorMessage: undefined,
        lastCheckedAt: now,
      },
    };
  }

  return {
    newlyMatched: false,
    updated: {
      ...alert,
      status: 'watching',
      lowestSeen: lowestSeen ?? undefined,
      matchedProduct: undefined,
      errorMessage: lowestSeen
        ? undefined
        : 'Anuncios encontrados foram filtrados pelo preco minimo ou palavras-chave.',
      lastCheckedAt: now,
    },
  };
}

export async function checkAlerts(targetAlertId?: string): Promise<{
  alerts: PriceAlert[];
  newlyFound: PriceAlert[];
}> {
  const [alerts, settings] = await Promise.all([getAlerts(), getSettings()]);
  const updatedAlerts: PriceAlert[] = [];
  const newlyFound: PriceAlert[] = [];
  let changed = false;

  for (const alert of alerts) {
    const shouldCheck = targetAlertId ? alert.id === targetAlertId : alert.status !== 'found';
    if (!shouldCheck) {
      updatedAlerts.push(alert);
      continue;
    }
    const outcome = await searchMercadoLivre(alert.query, alert.filters, settings.mlAccessToken);
    const { updated, newlyMatched } = applySearchOutcome(alert, outcome);
    updatedAlerts.push(updated);
    if (newlyMatched) newlyFound.push(updated);
    changed = true;
  }

  if (changed) {
    await saveAlerts(updatedAlerts);
  }

  return { alerts: updatedAlerts, newlyFound };
}

export async function addAlert(input: {
  query: string;
  targetPrice: number;
  minPrice?: number;
  filters?: SearchFilters;
}): Promise<PriceAlert> {
  const newAlert: PriceAlert = {
    id: crypto.randomUUID(),
    query: input.query,
    targetPrice: input.targetPrice,
    minPrice: input.minPrice,
    filters: input.filters ?? DEFAULT_SEARCH_FILTERS,
    status: 'watching',
    createdAt: Date.now(),
  };
  const alerts = await getAlerts();
  await saveAlerts([newAlert, ...alerts]);
  return newAlert;
}

export async function resetAlertForWatching(alertId: string): Promise<PriceAlert[]> {
  const alerts = await getAlerts();
  const next = alerts.map((a) =>
    a.id === alertId ? { ...a, status: 'watching' as const, matchedProduct: undefined } : a
  );
  await saveAlerts(next);
  return next;
}

export async function removeAlert(alertId: string): Promise<PriceAlert[]> {
  const alerts = await getAlerts();
  const next = alerts.filter((a) => a.id !== alertId);
  await saveAlerts(next);
  return next;
}
