import { addAlert, removeAlert, resetAlertForWatching } from '../application/alertService';
import {
  formatBrl,
  isSafeHttpUrl,
  type AlertStatus,
  type PriceAlert,
  type RuntimeMessage,
} from '../domain/alert';
import { getAlerts, getSettings, saveSettings } from '../infrastructure/storage/chromeStorage';

const STATUS_LABELS: Record<AlertStatus, string> = {
  found: 'Encontrado!',
  watching: 'Vigiando',
  blocked: 'Verificacao',
  error: 'Erro',
};

function sendBgMessage(message: RuntimeMessage): Promise<void> {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(message, () => {
      resolve();
    });
  });
}

async function updateBadgeCount(alerts: PriceAlert[]): Promise<void> {
  const foundCount = alerts.filter((a) => a.status === 'found').length;
  await chrome.action.setBadgeText({ text: foundCount > 0 ? String(foundCount) : '' });
}

function createActionButton(label: string, onClick: () => void): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn-small';
  btn.textContent = label;
  btn.addEventListener('click', onClick);
  return btn;
}

function renderAlerts(alerts: PriceAlert[]): void {
  const list = document.getElementById('alerts-list') as HTMLUListElement;
  const empty = document.getElementById('empty-state') as HTMLDivElement;
  list.replaceChildren();

  if (alerts.length === 0) {
    empty.classList.remove('hidden');
    return;
  }
  empty.classList.add('hidden');

  for (const alert of alerts) {
    const li = document.createElement('li');
    li.className = `alert-card ${alert.status}`;

    const top = document.createElement('div');
    top.className = 'alert-top';

    const title = document.createElement('span');
    title.className = 'alert-title';
    title.textContent = alert.query;

    const badge = document.createElement('span');
    badge.className = `badge ${alert.status}`;
    badge.textContent = STATUS_LABELS[alert.status];

    top.append(title, badge);
    li.appendChild(top);

    const meta = document.createElement('div');
    meta.className = 'meta';
    const minPart = alert.minPrice !== undefined ? ` · Min: ${formatBrl(alert.minPrice)}` : '';
    meta.textContent = `Alvo: ${formatBrl(alert.targetPrice)}${minPart}`;
    li.appendChild(meta);

    if (alert.status === 'found' && alert.matchedProduct) {
      const box = document.createElement('div');
      box.className = 'match-box';

      const productName = document.createElement('div');
      productName.textContent = alert.matchedProduct.title;

      const price = document.createElement('div');
      price.className = 'match-price';
      price.textContent = formatBrl(alert.matchedProduct.price);

      box.append(productName, price);
      li.appendChild(box);
    } else if (alert.lowestSeen) {
      const seen = document.createElement('div');
      seen.className = 'meta';
      seen.textContent = `Menor visto: ${formatBrl(alert.lowestSeen.price)} `;
      if (isSafeHttpUrl(alert.lowestSeen.url)) {
        const link = document.createElement('a');
        link.href = alert.lowestSeen.url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.className = 'link-subtle';
        link.textContent = '(ver anuncio)';
        seen.appendChild(link);
      }
      li.appendChild(seen);
    }

    if (alert.errorMessage) {
      const err = document.createElement('div');
      err.className = 'error-text';
      err.textContent = alert.errorMessage;
      li.appendChild(err);
    }

    const actions = document.createElement('div');
    actions.className = 'card-actions';

    if (alert.status === 'found' && alert.matchedProduct && isSafeHttpUrl(alert.matchedProduct.url)) {
      const openLink = document.createElement('a');
      openLink.href = alert.matchedProduct.url;
      openLink.target = '_blank';
      openLink.rel = 'noopener noreferrer';
      openLink.className = 'link-btn';
      openLink.textContent = 'Abrir produto';
      actions.appendChild(openLink);

      actions.appendChild(
        createActionButton('Vigiar de novo', async () => {
          const next = await resetAlertForWatching(alert.id);
          await updateBadgeCount(next);
          await sendBgMessage({ type: 'CHECK_ALERT', alertId: alert.id });
          renderAlerts(await getAlerts());
        })
      );
    } else {
      actions.appendChild(
        createActionButton('Verificar', async () => {
          await sendBgMessage({ type: 'CHECK_ALERT', alertId: alert.id });
          renderAlerts(await getAlerts());
        })
      );
    }

    actions.appendChild(
      createActionButton('Remover', async () => {
        const next = await removeAlert(alert.id);
        await updateBadgeCount(next);
        renderAlerts(next);
      })
    );

    li.appendChild(actions);
    list.appendChild(li);
  }
}

async function init(): Promise<void> {
  const form = document.getElementById('alert-form') as HTMLFormElement;
  const queryInput = document.getElementById('query-input') as HTMLInputElement;
  const targetInput = document.getElementById('target-input') as HTMLInputElement;
  const minInput = document.getElementById('min-input') as HTMLInputElement;
  const addBtn = document.getElementById('add-btn') as HTMLButtonElement;
  const checkAllBtn = document.getElementById('check-all-btn') as HTMLButtonElement;
  const toggleSettingsBtn = document.getElementById('toggle-settings-btn') as HTMLButtonElement;
  const settingsPanel = document.getElementById('settings-panel') as HTMLElement;
  const intervalSelect = document.getElementById('interval-select') as HTMLSelectElement;
  const tokenInput = document.getElementById('token-input') as HTMLInputElement;
  const saveSettingsBtn = document.getElementById('save-settings-btn') as HTMLButtonElement;

  const settings = await getSettings();
  intervalSelect.value = String(settings.checkIntervalMinutes);
  tokenInput.value = settings.mlAccessToken ?? '';

  renderAlerts(await getAlerts());

  toggleSettingsBtn.addEventListener('click', () => {
    settingsPanel.classList.toggle('hidden');
  });

  saveSettingsBtn.addEventListener('click', async () => {
    const minutes = Number(intervalSelect.value) || 15;
    const mlAccessToken = tokenInput.value.trim() || undefined;
    await saveSettings({ checkIntervalMinutes: minutes, mlAccessToken });
    await sendBgMessage({ type: 'UPDATE_INTERVAL', minutes });
    settingsPanel.classList.add('hidden');
  });

  checkAllBtn.addEventListener('click', async () => {
    checkAllBtn.disabled = true;
    checkAllBtn.textContent = 'Verificando...';
    await sendBgMessage({ type: 'CHECK_ALL' });
    renderAlerts(await getAlerts());
    checkAllBtn.disabled = false;
    checkAllBtn.textContent = 'Verificar';
  });

  minInput.addEventListener('input', () => {
    minInput.setCustomValidity('');
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const query = queryInput.value.trim();
    const targetPrice = Number(targetInput.value);
    const minRaw = minInput.value.trim();
    const minPrice = minRaw ? Number(minRaw) : undefined;

    if (!query || !Number.isFinite(targetPrice) || targetPrice <= 0) return;
    if (minPrice !== undefined && (!Number.isFinite(minPrice) || minPrice < 0 || minPrice > targetPrice)) {
      minInput.setCustomValidity('O preco minimo deve ser menor ou igual ao preco alvo.');
      minInput.reportValidity();
      return;
    }

    addBtn.disabled = true;
    addBtn.textContent = 'Consultando Mercado Livre...';

    const newAlert = await addAlert(query, targetPrice, minPrice);
    renderAlerts(await getAlerts());

    await sendBgMessage({ type: 'CHECK_ALERT', alertId: newAlert.id });
    renderAlerts(await getAlerts());

    form.reset();
    addBtn.disabled = false;
    addBtn.textContent = 'Adicionar e verificar agora';
  });
}

void init();
