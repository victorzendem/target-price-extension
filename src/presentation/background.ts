import { checkAlerts } from '../application/alertService';
import { formatBrl, isSafeHttpUrl, type PriceAlert, type RuntimeMessage } from '../domain/alert';
import { getAlerts, getSettings } from '../infrastructure/storage/chromeStorage';

const ALARM_NAME = 'check-prices';
const NOTIFICATION_PREFIX = 'found:';

async function updateBadge(alerts: PriceAlert[]): Promise<void> {
  const foundCount = alerts.filter((a) => a.status === 'found').length;
  await chrome.action.setBadgeText({ text: foundCount > 0 ? String(foundCount) : '' });
  await chrome.action.setBadgeBackgroundColor({ color: '#16a34a' });
}

async function ensureAlarm(): Promise<void> {
  const settings = await getSettings();
  const existing = await chrome.alarms.get(ALARM_NAME);
  if (!existing || existing.periodInMinutes !== settings.checkIntervalMinutes) {
    await chrome.alarms.create(ALARM_NAME, { periodInMinutes: settings.checkIntervalMinutes });
  }
}

function notifyMatch(alert: PriceAlert): void {
  if (!alert.matchedProduct) return;
  chrome.notifications.create(`${NOTIFICATION_PREFIX}${alert.id}`, {
    type: 'basic',
    iconUrl: 'icons/icon128.png',
    title: `Preco alvo atingido: ${formatBrl(alert.matchedProduct.price)}`,
    message: `${alert.matchedProduct.title} (alvo: ${formatBrl(alert.targetPrice)}). Clique para abrir.`,
    priority: 2,
  });
}

async function handleCheck(targetAlertId?: string): Promise<void> {
  const { alerts, newlyFound } = await checkAlerts(targetAlertId);
  for (const match of newlyFound) {
    notifyMatch(match);
  }
  await updateBadge(alerts);
}

chrome.runtime.onInstalled.addListener(() => {
  void ensureAlarm();
  void getAlerts().then(updateBadge);
});

chrome.runtime.onStartup.addListener(() => {
  void ensureAlarm();
  void getAlerts().then(updateBadge);
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) {
    void handleCheck();
  }
});

chrome.notifications.onClicked.addListener((notificationId) => {
  if (!notificationId.startsWith(NOTIFICATION_PREFIX)) return;
  const alertId = notificationId.slice(NOTIFICATION_PREFIX.length);
  void getAlerts().then((alerts) => {
    const found = alerts.find((a) => a.id === alertId);
    const url = found?.matchedProduct?.url;
    if (url && isSafeHttpUrl(url)) {
      void chrome.tabs.create({ url });
    }
  });
});

chrome.runtime.onMessage.addListener((message: RuntimeMessage, _sender, sendResponse) => {
  if (message.type === 'CHECK_ALERT') {
    void handleCheck(message.alertId).then(() => sendResponse({ ok: true }));
    return true;
  }
  if (message.type === 'CHECK_ALL') {
    void handleCheck().then(() => sendResponse({ ok: true }));
    return true;
  }
  if (message.type === 'UPDATE_INTERVAL') {
    void chrome.alarms.create(ALARM_NAME, { periodInMinutes: Math.max(1, message.minutes) }).then(() => {
      sendResponse({ ok: true });
    });
    return true;
  }
  return false;
});
