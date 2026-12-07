import * as React from 'react';
import { createRoot } from 'react-dom/client';
import {
  BellRing,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Plus,
  RefreshCw,
  Search,
  Settings,
  SlidersHorizontal,
  Target,
  Trash2,
} from 'lucide-react';
import { addAlert, removeAlert, resetAlertForWatching } from '../application/alertService';
import {
  DEFAULT_SEARCH_FILTERS,
  formatBrl,
  isSafeHttpUrl,
  parseKeywordList,
  type AlertStatus,
  type PriceAlert,
  type ProductCondition,
  type RuntimeMessage,
  type SearchFilters,
  type SearchSort,
} from '../domain/alert';
import { buildMercadoLivreSearchUrl } from '../infrastructure/providers/mercadoLivreClient';
import { getAlerts, getSettings, saveSettings } from '../infrastructure/storage/chromeStorage';
import { Button } from './components/ui/button';
import { Input, Label, Select } from './components/ui/input';
import { Badge, Card, Switch } from './components/ui/primitives';
import { cn } from './lib/utils';

type TabFilter = 'all' | 'found' | 'watching';

const STATUS_META: Record<
  AlertStatus,
  { label: string; variant: 'success' | 'info' | 'warning' | 'destructive' }
> = {
  found: { label: 'Encontrado!', variant: 'success' },
  watching: { label: 'Vigiando', variant: 'info' },
  blocked: { label: 'Verificacao', variant: 'warning' },
  error: { label: 'Erro', variant: 'destructive' },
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

function renderFilterChips(filters?: SearchFilters): string[] {
  if (!filters) return [];
  const chips: string[] = [];
  if (filters.condition === 'new') chips.push('Novo');
  if (filters.condition === 'used') chips.push('Usado');
  if (filters.freeShipping) chips.push('Frete gratis');
  if (filters.sortBy === 'price_asc') chips.push('Menor preco');
  for (const w of filters.includeWords) chips.push(`+${w}`);
  for (const w of filters.excludeWords) chips.push(`-${w}`);
  return chips;
}

function App() {
  const [alerts, setAlerts] = React.useState<PriceAlert[]>([]);
  const [tab, setTab] = React.useState<TabFilter>('all');
  const [showSettings, setShowSettings] = React.useState(false);
  const [showFilters, setShowFilters] = React.useState(false);

  // Settings state
  const [intervalMinutes, setIntervalMinutes] = React.useState(15);
  const [mlAccessToken, setMlAccessToken] = React.useState('');
  const [settingsSaved, setSettingsSaved] = React.useState(false);

  // Form state
  const [query, setQuery] = React.useState('');
  const [targetPriceRaw, setTargetPriceRaw] = React.useState('');
  const [minPriceRaw, setMinPriceRaw] = React.useState('');
  const [condition, setCondition] = React.useState<ProductCondition>('all');
  const [sortBy, setSortBy] = React.useState<SearchSort>('price_asc');
  const [freeShipping, setFreeShipping] = React.useState(false);
  const [includeRaw, setIncludeRaw] = React.useState('');
  const [excludeRaw, setExcludeRaw] = React.useState('');
  const [formError, setFormError] = React.useState<string | null>(null);

  // Busy flags
  const [submitting, setSubmitting] = React.useState(false);
  const [checkingAll, setCheckingAll] = React.useState(false);
  const [checkingId, setCheckingId] = React.useState<string | null>(null);

  const refreshAlerts = React.useCallback(async () => {
    setAlerts(await getAlerts());
  }, []);

  React.useEffect(() => {
    void (async () => {
      const [loadedAlerts, settings] = await Promise.all([getAlerts(), getSettings()]);
      setAlerts(loadedAlerts);
      setIntervalMinutes(settings.checkIntervalMinutes);
      setMlAccessToken(settings.mlAccessToken ?? '');
    })();
  }, []);

  const handleSaveSettings = async () => {
    await saveSettings({
      checkIntervalMinutes: intervalMinutes,
      mlAccessToken: mlAccessToken.trim() || undefined,
    });
    await sendBgMessage({ type: 'UPDATE_INTERVAL', minutes: intervalMinutes });
    setSettingsSaved(true);
    setTimeout(() => {
      setSettingsSaved(false);
      setShowSettings(false);
    }, 900);
  };

  const handleCheckAll = async () => {
    setCheckingAll(true);
    await sendBgMessage({ type: 'CHECK_ALL' });
    await refreshAlerts();
    setCheckingAll(false);
  };

  const handleCreateAlert = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const trimmedQuery = query.trim();
    const targetPrice = Number(targetPriceRaw);
    const minPrice = minPriceRaw.trim() ? Number(minPriceRaw) : undefined;

    if (!trimmedQuery) {
      setFormError('Informe o nome do produto.');
      return;
    }
    if (!Number.isFinite(targetPrice) || targetPrice <= 0) {
      setFormError('Informe um preco alvo valido.');
      return;
    }
    if (minPrice !== undefined && (!Number.isFinite(minPrice) || minPrice < 0 || minPrice > targetPrice)) {
      setFormError('O preco minimo deve ser menor ou igual ao preco alvo.');
      return;
    }

    const filters: SearchFilters = {
      condition,
      sortBy,
      freeShipping,
      includeWords: parseKeywordList(includeRaw),
      excludeWords: parseKeywordList(excludeRaw),
    };

    setSubmitting(true);
    const created = await addAlert({ query: trimmedQuery, targetPrice, minPrice, filters });
    await refreshAlerts();

    await sendBgMessage({ type: 'CHECK_ALERT', alertId: created.id });
    await refreshAlerts();

    setQuery('');
    setTargetPriceRaw('');
    setMinPriceRaw('');
    setIncludeRaw('');
    setExcludeRaw('');
    setCondition('all');
    setSortBy(DEFAULT_SEARCH_FILTERS.sortBy);
    setFreeShipping(false);
    setSubmitting(false);
  };

  const handleCheckOne = async (alertId: string) => {
    setCheckingId(alertId);
    await sendBgMessage({ type: 'CHECK_ALERT', alertId });
    await refreshAlerts();
    setCheckingId(null);
  };

  const handleReset = async (alertId: string) => {
    setCheckingId(alertId);
    const next = await resetAlertForWatching(alertId);
    await updateBadgeCount(next);
    await sendBgMessage({ type: 'CHECK_ALERT', alertId });
    await refreshAlerts();
    setCheckingId(null);
  };

  const handleRemove = async (alertId: string) => {
    const next = await removeAlert(alertId);
    await updateBadgeCount(next);
    setAlerts(next);
  };

  const foundCount = alerts.filter((a) => a.status === 'found').length;
  const watchingCount = alerts.filter((a) => a.status !== 'found').length;

  const visibleAlerts = alerts.filter((a) => {
    if (tab === 'found') return a.status === 'found';
    if (tab === 'watching') return a.status !== 'found';
    return true;
  });

  const activeFilterCount =
    (condition !== 'all' ? 1 : 0) +
    (freeShipping ? 1 : 0) +
    (includeRaw.trim() ? 1 : 0) +
    (excludeRaw.trim() ? 1 : 0) +
    (sortBy !== 'price_asc' ? 1 : 0);

  return (
    <div className="flex flex-col gap-3 p-3">
      {/* Header */}
      <header className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-xs">
            <Target className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <h1 className="text-sm font-semibold tracking-tight">Target Price</h1>
              <Badge variant="secondary" className="text-[9px]">
                Mercado Livre
              </Badge>
            </div>
            <p className="text-[11px] text-muted-foreground">Monitor inteligente de ofertas</p>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            variant="outline"
            size="sm"
            onClick={handleCheckAll}
            disabled={checkingAll || alerts.length === 0}
          >
            <RefreshCw className={cn('h-3 w-3', checkingAll && 'animate-spin')} />
            {checkingAll ? 'Checando' : 'Verificar'}
          </Button>
          <Button
            variant={showSettings ? 'secondary' : 'outline'}
            size="icon"
            onClick={() => setShowSettings((v) => !v)}
            title="Configuracoes"
          >
            <Settings className="h-3.5 w-3.5" />
          </Button>
        </div>
      </header>

      {/* Settings Drawer */}
      {showSettings && (
        <Card className="p-3 space-y-2.5 bg-zinc-50/70">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold">Configuracoes</span>
            {settingsSaved && (
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600">
                <CheckCircle2 className="h-3 w-3" /> Salvo
              </span>
            )}
          </div>
          <div className="space-y-1">
            <Label htmlFor="interval-select">Intervalo de verificacao</Label>
            <Select
              id="interval-select"
              value={intervalMinutes}
              onChange={(e) => setIntervalMinutes(Number(e.target.value))}
            >
              <option value={15}>A cada 15 minutos</option>
              <option value={30}>A cada 30 minutos</option>
              <option value={60}>A cada 60 minutos</option>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="token-input">Token API Mercado Livre (opcional)</Label>
            <Input
              id="token-input"
              type="password"
              value={mlAccessToken}
              onChange={(e) => setMlAccessToken(e.target.value)}
              placeholder="APP_USR-... (para usar API oficial)"
            />
          </div>
          <Button size="sm" className="w-full" onClick={handleSaveSettings}>
            Salvar configuracoes
          </Button>
        </Card>
      )}

      {/* Create Alert Form */}
      <Card className="p-3">
        <form onSubmit={handleCreateAlert} className="space-y-2.5">
          <div className="space-y-1">
            <Label htmlFor="query-input">Produto que voce procura</Label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                id="query-input"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Ex: Acer Nitro V15 Ryzen 7 ou Samsung A17"
                className="pl-8"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label htmlFor="target-input">Preco alvo (R$)</Label>
              <Input
                id="target-input"
                type="number"
                step="0.01"
                min="0.01"
                value={targetPriceRaw}
                onChange={(e) => setTargetPriceRaw(e.target.value)}
                placeholder="1500,00"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="min-input">Minimo (opcional)</Label>
              <Input
                id="min-input"
                type="number"
                step="0.01"
                min="0"
                value={minPriceRaw}
                onChange={(e) => setMinPriceRaw(e.target.value)}
                placeholder="900,00"
              />
            </div>
          </div>

          {/* Search Customization Accordion */}
          <div className="rounded-md border bg-zinc-50/70">
            <button
              type="button"
              onClick={() => setShowFilters((v) => !v)}
              className="flex w-full items-center justify-between px-2.5 py-1.5 text-[11px] font-medium text-foreground/80 hover:text-foreground cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5">
                <SlidersHorizontal className="h-3 w-3" />
                Personalizar busca
                {activeFilterCount > 0 && (
                  <Badge variant="default" className="px-1.5 py-0 text-[9px]">
                    {activeFilterCount}
                  </Badge>
                )}
              </span>
              {showFilters ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>

            {showFilters && (
              <div className="space-y-2 border-t px-2.5 py-2.5">
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label htmlFor="condition-select">Condicao</Label>
                    <Select
                      id="condition-select"
                      value={condition}
                      onChange={(e) => setCondition(e.target.value as ProductCondition)}
                    >
                      <option value="all">Todas</option>
                      <option value="new">Somente novos</option>
                      <option value="used">Somente usados</option>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="sort-select">Ordenacao</Label>
                    <Select
                      id="sort-select"
                      value={sortBy}
                      onChange={(e) => setSortBy(e.target.value as SearchSort)}
                    >
                      <option value="price_asc">Menor preco</option>
                      <option value="relevance">Mais relevantes</option>
                    </Select>
                  </div>
                </div>

                <div className="flex items-center justify-between py-0.5">
                  <Label htmlFor="shipping-switch">Somente frete gratis</Label>
                  <Switch
                    id="shipping-switch"
                    checked={freeShipping}
                    onCheckedChange={setFreeShipping}
                  />
                </div>

                <div className="space-y-1">
                  <Label htmlFor="include-input">Exigir palavras no titulo (virgula)</Label>
                  <Input
                    id="include-input"
                    value={includeRaw}
                    onChange={(e) => setIncludeRaw(e.target.value)}
                    placeholder="Ex: 16gb, ssd, 512gb"
                  />
                </div>

                <div className="space-y-1">
                  <Label htmlFor="exclude-input">Excluir palavras (evita acessorios)</Label>
                  <Input
                    id="exclude-input"
                    value={excludeRaw}
                    onChange={(e) => setExcludeRaw(e.target.value)}
                    placeholder="Ex: capa, pelicula, fonte, bateria"
                  />
                </div>
              </div>
            )}
          </div>

          {formError && <p className="text-[11px] font-medium text-destructive">{formError}</p>}

          <Button type="submit" className="w-full" disabled={submitting}>
            {submitting ? (
              <>
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                Consultando Mercado Livre...
              </>
            ) : (
              <>
                <Plus className="h-3.5 w-3.5" />
                Adicionar e verificar agora
              </>
            )}
          </Button>
        </form>
      </Card>

      {/* Tabs */}
      {alerts.length > 0 && (
        <div className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1">
          {(
            [
              { id: 'all', label: `Todos (${alerts.length})` },
              { id: 'found', label: `Encontrados (${foundCount})` },
              { id: 'watching', label: `Vigiando (${watchingCount})` },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={cn(
                'rounded-md py-1 text-[11px] font-medium transition-all cursor-pointer',
                tab === item.id
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}

      {/* Alerts List */}
      {visibleAlerts.length === 0 ? (
        <Card className="flex flex-col items-center justify-center gap-1.5 p-6 text-center">
          <BellRing className="h-5 w-5 text-muted-foreground" />
          <p className="text-xs font-medium text-foreground">
            {alerts.length === 0 ? 'Nenhum alerta criado' : 'Nenhum alerta nesta aba'}
          </p>
          <p className="text-[11px] text-muted-foreground">
            {alerts.length === 0
              ? 'Digite o produto e o preco desejado acima para comecar.'
              : 'Altere o filtro acima para visualizar outros alertas.'}
          </p>
        </Card>
      ) : (
        <ul className="flex flex-col gap-2">
          {visibleAlerts.map((alert) => {
            const meta = STATUS_META[alert.status];
            const chips = renderFilterChips(alert.filters);
            const searchUrl = buildMercadoLivreSearchUrl(alert.query, alert.filters);
            const isBusy = checkingId === alert.id;

            return (
              <li key={alert.id}>
                <Card
                  className={cn(
                    'p-3 space-y-2',
                    alert.status === 'found' && 'border-emerald-300 bg-emerald-50/40'
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="truncate text-xs font-semibold text-foreground">
                        {alert.query}
                      </h3>
                      <p className="text-[11px] text-muted-foreground">
                        Alvo: <span className="font-medium text-foreground">{formatBrl(alert.targetPrice)}</span>
                        {alert.minPrice !== undefined && ` · Min: ${formatBrl(alert.minPrice)}`}
                      </p>
                    </div>
                    <Badge variant={meta.variant}>{meta.label}</Badge>
                  </div>

                  {chips.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {chips.map((chip) => (
                        <Badge key={chip} variant="secondary" className="px-1.5 py-0 text-[9px] font-normal">
                          {chip}
                        </Badge>
                      ))}
                    </div>
                  )}

                  {alert.status === 'found' && alert.matchedProduct && (
                    <div className="rounded-md border border-emerald-200 bg-white p-2 space-y-0.5">
                      <p className="line-clamp-2 text-[11px] font-medium text-foreground">
                        {alert.matchedProduct.title}
                      </p>
                      <p className="text-sm font-bold text-emerald-700">
                        {formatBrl(alert.matchedProduct.price)}
                      </p>
                    </div>
                  )}

                  {alert.status !== 'found' && alert.lowestSeen && (
                    <div className="flex items-center justify-between rounded-md bg-muted/60 px-2 py-1 text-[11px]">
                      <span className="text-muted-foreground">
                        Menor visto: <strong className="text-foreground">{formatBrl(alert.lowestSeen.price)}</strong>
                      </span>
                      {isSafeHttpUrl(alert.lowestSeen.url) && (
                        <a
                          href={alert.lowestSeen.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-0.5 font-medium text-primary hover:underline"
                        >
                          Ver anuncio <ExternalLink className="h-2.5 w-2.5" />
                        </a>
                      )}
                    </div>
                  )}

                  {alert.errorMessage && (
                    <p className="text-[11px] text-destructive">{alert.errorMessage}</p>
                  )}

                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    {alert.status === 'found' &&
                    alert.matchedProduct &&
                    isSafeHttpUrl(alert.matchedProduct.url) ? (
                      <>
                        <a
                          href={alert.matchedProduct.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex h-7 items-center gap-1 rounded-md bg-emerald-600 px-2.5 text-[11px] font-medium text-white hover:bg-emerald-700"
                        >
                          Abrir produto <ExternalLink className="h-3 w-3" />
                        </a>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => void handleReset(alert.id)}
                        >
                          <RefreshCw className={cn('h-3 w-3', isBusy && 'animate-spin')} />
                          Vigiar de novo
                        </Button>
                      </>
                    ) : (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={isBusy}
                        onClick={() => void handleCheckOne(alert.id)}
                      >
                        <RefreshCw className={cn('h-3 w-3', isBusy && 'animate-spin')} />
                        Verificar
                      </Button>
                    )}

                    <a
                      href={searchUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-7 items-center gap-1 rounded-md border border-input bg-background px-2 text-[11px] font-medium text-foreground hover:bg-accent"
                      title="Abrir busca no Mercado Livre"
                    >
                      Busca <ExternalLink className="h-2.5 w-2.5" />
                    </a>

                    <Button
                      variant="ghost"
                      size="sm"
                      className="ml-auto text-muted-foreground hover:text-destructive"
                      onClick={() => void handleRemove(alert.id)}
                      title="Remover alerta"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(<App />);
}
