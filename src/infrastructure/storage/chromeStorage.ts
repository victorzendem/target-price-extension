import type { ExtensionSettings, PriceAlert } from '../../domain/alert';

const ALERTS_KEY = 'priceAlerts';
const SETTINGS_KEY = 'extensionSettings';

const DEFAULT_SETTINGS: ExtensionSettings = {
  checkIntervalMinutes: 15,
};

export async function getAlerts(): Promise<PriceAlert[]> {
  const data = await chrome.storage.local.get(ALERTS_KEY);
  return Array.isArray(data[ALERTS_KEY]) ? (data[ALERTS_KEY] as PriceAlert[]) : [];
}

export async function saveAlerts(alerts: PriceAlert[]): Promise<void> {
  await chrome.storage.local.set({ [ALERTS_KEY]: alerts });
}

export async function getSettings(): Promise<ExtensionSettings> {
  const data = await chrome.storage.local.get(SETTINGS_KEY);
  const raw = data[SETTINGS_KEY] as Partial<ExtensionSettings> | undefined;
  return {
    checkIntervalMinutes:
      typeof raw?.checkIntervalMinutes === 'number' && raw.checkIntervalMinutes >= 1
        ? raw.checkIntervalMinutes
        : DEFAULT_SETTINGS.checkIntervalMinutes,
    mlAccessToken: typeof raw?.mlAccessToken === 'string' ? raw.mlAccessToken.trim() || undefined : undefined,
  };
}

export async function saveSettings(settings: ExtensionSettings): Promise<void> {
  await chrome.storage.local.set({ [SETTINGS_KEY]: settings });
}
