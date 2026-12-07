# Target Price — Monitor de Preços (Mercado Livre)

Extensão de navegador (Manifest V3) escrita em **TypeScript** para monitorar o preço de produtos no **Mercado Livre**. Você informa o nome do produto e o preço máximo que deseja pagar; a extensão verifica imediatamente na criação e continua checando em segundo plano. Assim que encontrar um anúncio dentro do valor definido (ou se o produto já estiver no preço), ela avisa com notificação e entrega o link direto para compra.

---

## O que o projeto faz

- **Busca personalizável:** além do **preço alvo** e **preço mínimo opcional**, permite filtrar por **condição** (Todos/Novo/Usado), **ordenação** (Menor preço/Mais relevantes), **somente frete grátis**, **palavras obrigatórias** e **palavras excluídas** (evita acessórios como capas, películas ou peças).
- **Interface moderna (shadcn/ui + Tailwind CSS):** popup construído com React, Lucide Icons e componentes no padrão shadcn/ui, com abas (`Todos`, `Encontrados`, `Vigiando`) e botão direto para abrir a busca personalizada no Mercado Livre.
- **Verificação imediata:** ao adicionar um alerta, a busca roda na hora.
- **Monitoramento em segundo plano:** usa `chrome.alarms` (intervalo configurável de 15, 30 ou 60 minutos) enquanto o navegador estiver aberto.
- **Notificação clicável + Badge:** mostra a quantidade de ofertas encontradas no ícone da extensão e abre o anúncio ao clicar na notificação ou no botão **Abrir produto**.
- **Dois modos de consulta no Mercado Livre:**
  1. **Consulta Web (padrão, zero configuração):** acessa a busca do Mercado Livre usando a sessão do próprio navegador (`credentials: 'include'`), extraindo título, preço atual e link dos cards (`poly-card` / `ui-search-result` e fallback `JSON-LD`). Se o Mercado Livre exibir página de verificação anti-bot, o alerta sinaliza o status `Verificacao` sem tentar burlar o bloqueio.
  2. **API Oficial com Token OAuth (opcional):** caso você configure um token `APP_USR-...` nas configurações (`⚙`), a extensão consulta diretamente `https://api.mercadolibre.com/sites/MLB/search`.

---

## Fluxo da Aplicação

```mermaid
flowchart TD
    U["Usuario abre o Popup"] --> F["Preenche produto, preco alvo e minimo opcional"]
    F --> S["alertService salva alerta em chrome.storage.local"]
    S --> M["Envia CHECK_ALERT para background.js"]

    A["chrome.alarms dispara a cada 15/30/60 min"] --> M2["checkAlerts verifica alertas pendentes"]
    M --> ML{"Token OAuth configurado?"}
    M2 --> ML

    ML -- "Nao" --> WEB["GET lista.mercadolivre.com.br"]
    ML -- "Sim" --> API["GET api.mercadolibre.com/sites/MLB/search"]

    WEB --> BLK{"Pagina pediu verificacao?"}
    BLK -- "Sim" --> ST_BLK["Status: blocked (exibe aviso no popup)"]
    BLK -- "Nao" --> PARSE["parseMercadoLivreHtml extrai anuncios"]
    API --> PARSE_API["parseMercadoLivreApi extrai anuncios"]

    PARSE --> EVAL["evaluateListings compara com preco alvo e minimo"]
    PARSE_API --> EVAL

    EVAL --> FOUND{"Encontrou preco <= alvo?"}
    FOUND -- "Nao" --> WATCH["Status: watching + registra menor preco visto"]
    FOUND -- "Sim" --> HIT["Status: found + salva titulo, preco e URL"]

    HIT --> NOTIF["Atualiza badge + dispara notificacao clicavel"]
    NOTIF --> OPEN["Usuario clica na notificacao ou em Abrir produto"]
```

---

## Arquitetura em Camadas

O código em `src/` segue separação em quatro camadas para isolar regras de negócio da API do navegador:

```mermaid
flowchart LR
    subgraph Presentation["Presentation (src/presentation/)"]
        POPUP["popup.tsx + components/ui (React + shadcn/ui)"]
        BG["background.ts (Service Worker, alarms, notifications)"]
    end

    subgraph Application["Application (src/application/)"]
        SVC["alertService.ts (casos de uso e orquestracao)"]
    end

    subgraph Domain["Domain (src/domain/)"]
        DOM["alert.ts (entidades, evaluateListings, formatBrl)"]
    end

    subgraph Infrastructure["Infrastructure (src/infrastructure/)"]
        STORE["chromeStorage.ts (chrome.storage.local)"]
        MLCLIENT["mercadoLivreClient.ts (fetch e parsers ML)"]
    end

    POPUP --> SVC
    POPUP --> STORE
    POPUP --> DOM
    BG --> SVC
    BG --> STORE
    BG --> DOM
    SVC --> DOM
    SVC --> STORE
    SVC --> MLCLIENT
    STORE --> DOM
    MLCLIENT --> DOM
```

### Estrutura de pastas

```text
target-price-extension/
├── manifest.json                 # Configuracao Manifest V3 e permissoes
├── popup.html / popup.css        # Interface do popup da extensao
├── scripts/
│   └── build.mjs                 # Empacota TypeScript com esbuild e gera icones PNG
├── src/
│   ├── domain/
│   │   └── alert.ts              # Tipos e regras puras de avaliacao de preco
│   ├── application/
│   │   └── alertService.ts       # Orquestracao de criacao, remocao e checagem
│   ├── infrastructure/
│   │   ├── providers/
│   │   │   └── mercadoLivreClient.ts # Consulta web/API e extracao de anuncios
│   │   └── storage/
│   │       └── chromeStorage.ts  # Leitura e gravacao no chrome.storage.local
│   └── presentation/
│       ├── components/ui/        # Componentes shadcn/ui (Button, Input, Card, Badge, Switch)
│       ├── background.ts         # Service Worker (alarms, badge e notificacoes)
│       ├── popup.tsx             # Interface React do popup
│       └── styles.css            # Tema Tailwind CSS / shadcn/ui
└── tests/
    └── mercadolivre.test.ts      # Testes unitarios de parsing e regras de preco
```

---

## Pré-requisitos

Para compilar e executar a extensão localmente você precisa de:

- **Node.js** `v20+` (testado no Node `v22.22.1`) e **npm**
- Navegador baseado em Chromium com suporte a Manifest V3 (**Google Chrome**, **Brave**, **Microsoft Edge** ou **Opera**)
- *(Opcional)* **Token OAuth do Mercado Livre** se quiser consultar via API oficial em vez da página de busca web

---

## Como executar

### 1. Instalar dependências e gerar o build

```bash
npm install
npm run build
```

Esse comando valida/compila os arquivos TypeScript para a pasta `dist/` e gera os ícones necessários (`dist/icons/icon48.png` e `dist/icons/icon128.png`).

### 2. Carregar a extensão no navegador

1. Abra `chrome://extensions` no Chrome (ou `edge://extensions` / `brave://extensions`).
2. Ative o **Modo do desenvolvedor** (canto superior direito).
3. Clique em **Carregar sem compactação** (*Load unpacked*).
4. Selecione a pasta **`dist/`** dentro deste projeto.

### 3. Como usar

1. Clique no ícone **Target Price** na barra do navegador.
2. Digite o **nome do produto**, o **preço alvo (R$)** e, se desejar, um **preço mínimo (R$)**.
3. Clique em **Adicionar e verificar agora**.
4. Se algum anúncio já estiver dentro do preço, o card ficará verde com o botão **Abrir produto**. Caso contrário, ele permanecerá em **Vigiando** mostrando o menor preço encontrado até o momento.
5. Para ajustar o intervalo de checagem (15, 30 ou 60 min) ou informar um token OAuth da API do Mercado Livre, clique no ícone `⚙`.

---

## Scripts disponíveis

| Comando | Descrição |
| --- | --- |
| `npm run build` | Gera os bundles finais da extensão em `dist/` |
| `npm run typecheck` | Executa verificação estrita de tipos com `tsc --noEmit` |
| `npm test` | Roda os testes unitários em `tests/mercadolivre.test.ts` |

---

## Limitações conhecidas

- **Navegador aberto:** por rodar 100% no navegador (sem servidor externo), o monitoramento automático acontece enquanto o navegador estiver em execução.
- **Verificação anti-bot do Mercado Livre:** na consulta web sem token, se o Mercado Livre exibir página de verificação de tráfego, a extensão interrompe a tentativa e sinaliza no card para que você abra o site normalmente ou configure um token OAuth.
- **Mudanças de layout:** se o Mercado Livre alterar as classes HTML dos cards de busca, pode ser necessário atualizar os seletores em `src/infrastructure/providers/mercadoLivreClient.ts`.
