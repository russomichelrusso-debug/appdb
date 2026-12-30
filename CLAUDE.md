# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## O que é este app e por que ele existe

**Cortag Revolution Tools** é o app de vendas em campo dos representantes comerciais da Cortag
(fabricante de ferramentas para construção civil — acabamento, corte, nivelamento etc.).
O vendedor usa no celular, muitas vezes sem internet estável, dentro da loja do cliente ou no
depósito. A proposta central é substituir tabela de preço impressa + planilha + calculadora
separada por um único app que resolve, na mesma visita:

- **Consultar preço** de qualquer produto já calculado por canal de venda (Varejo/Atacado/
  E-commerce/Moderno/Construtora/Institucional) x estado, com imposto embutido.
- **Montar um orçamento** (carrinho) e gerar PDF/imagem/texto pra mandar no WhatsApp na hora.
- **Fazer levantamento de estoque** na loja do cliente escaneando código de barras, sem perder
  o levantamento em andamento se o app fechar ou a internet cair.
- **Ver histórico e classificatório do cliente** (o que ele já comprou, curva ABC, rotatividade,
  objetivo trimestral) pra saber o que oferecer, sem depender do time interno.
- **Calcular quantidade de Espaçadores Niveladores** (linha própria de produto) e já jogar isso
  pro orçamento.
- **Lembrar o que o cliente parou de comprar** (produtos sem compra há mais de 1 ano, variações
  agrupadas) — o item que acabou na prateleira não aparece no levantamento e sairia do radar.

Cada funcionalidade nova pensada pro app costuma vir de uma dor concreta do vendedor em campo
("hoje eu tenho que abrir Curva ABC, selecionar cliente, clicar em produtos... dava pra ser um
botão só?"), não de uma lista de features abstrata. Ao propor algo novo, vale manter esse critério:
resolve um passo a menos pra quem está na rua vendendo.

Ver `README.md` para a arquitetura técnica completa (stack, hospedagem, variáveis de ambiente,
rotas da API, motor de preço por canal x estado). Este arquivo não repete aquilo — foca no
histórico de decisões e no que ainda falta.

## Arquitetura, em uma frase

Frontend estático (PWA: `index.html` + páginas soltas `curva-abc.html`/`calculadora-materiais.html`/
`ficha-cnpj.html`/`tela-cliente.html`) no GitHub Pages, backend Node/Express (`server.js` + `routes/`) no Render,
Postgres no Supabase, autenticação só via Google Sign-In (sem usuário/senha). `curva-abc.html` e
`calculadora-materiais.html` são páginas separadas de propósito — usadas esporadicamente, não
valia deixar o `index.html` mais pesado por causa delas — e se comunicam com o app principal por
parâmetro de URL (`curva-abc.html?cliente=…`, `ficha-cnpj.html?cliente=…&nome=…&doc=…`) e/ou
`localStorage` compartilhado: `cortagAuthToken_v1` (sessão), `cortagCart_v1` (carrinho, lido pela
Curva ABC) e `cortagCalcHandoff_v1` (itens que a calculadora manda pro orçamento). Entre **dois aparelhos**
(tablet + celular, PR #245) a ponte é o servidor: salas em memória em `routes/segundaTela.js`, pareadas por QR.

## Comandos

```bash
npm install
export DATABASE_URL=postgres://usuario:senha@localhost:5432/cortag   # Supabase: usar o Session pooler
npm start                    # sobe o servidor (roda schema.sql automaticamente)
node test/run_tests.js       # suite de testes (mocka o banco em test/mock-db.js) — rodar antes de qualquer mudança em routes/
node scripts/app-local.js    # app inteiro em http://localhost:8080/__entrar, já logado, banco em memória (sem Postgres/Google)
```

`scripts/app-local.js` serve as páginas e a API no mesmo endereço (o CSP do `index.html` só deixa
chamar `'self'`/https) e semeia 3 clientes com faturamento pra ver card, classificatório e busca.
Consulta que o mock não conhece responde 500 — normal; se a tela testada depender dela, ensinar o
`test/mock-db.js`. O CI (`.github/workflows/testes.yml`) roda os testes e `checar-html.js` em todo
PR contra `main`.

Não há lint nem build configurados — as páginas `.html` (`index.html`, `curva-abc.html`,
`ficha-cnpj.html`, `calculadora-materiais.html`, `tela-cliente.html`) não têm bundler; a checagem de sintaxe dos
blocos `<script>` inline (e do CRLF do `index.html`) é `node scripts/checar-html.js [arquivo]`.

Automação do Claude Code (`.claude/`):
- `settings.json` liga dois hooks: **SessionStart** (`hooks/session-start.sh`, só na nuvem, roda
  `npm install` e instala o **`playwright-cli`** — `@playwright/cli`, versão fixa no script — com a
  skill dele em `~/.claude/skills`, apontado pro Chromium de `/opt/pw-browsers` pelas variáveis
  `PLAYWRIGHT_MCP_*` que o hook grava no `CLAUDE_ENV_FILE`) e **PostToolUse** em Edit/Write (`hooks/pos-edicao.js`: `.html` →
  `checar-html.js`; `.js` → `node --check`; `routes/`, `server.js`, `importadores.js`,
  `schema.sql`, `test/`… → `node test/run_tests.js`). Falha volta como erro pro Claude corrigir.
- Subagente **`revisor-cortag`** (`agents/revisor-cortag.md`): revisa o diff contra as regras
  deste arquivo que já deram erro em produção (data sem hora, `sqlFaturadoDeFato`, compra em
  dobro, `.hidden` × display inline, CRLF, tabelas da política). Rodar antes de abrir PR que
  mexa em `routes/`, `schema.sql`, `importadores.js` ou nas `.html`; regra nova que entrar aqui
  em "Pegadinhas"/"Fontes de dados" vale a pena copiar pra lá.
- Plugin **agent-skills** (`addyosmani/agent-skills`, registrado em `settings.json` por
  `extraKnownMarketplaces` + `enabledPlugins`, instala sozinho em toda sessão do projeto): skills
  genéricas de engenharia (revisão, testes, segurança, desempenho web…), comandos `/spec`, `/plan`,
  `/build`, `/test`, `/review`, `/ship`, `/code-simplify`, `/constraints`, `/webperf` e agentes
  code-reviewer/security-auditor/test-engineer/web-performance-auditor. São regras gerais: o que
  está neste arquivo e no `revisor-cortag` vale por cima delas (ex.: o fluxo de PR daqui).
- Plugin **taste-skill** (`Leonxlnx/taste-skill`, registrado do mesmo jeito, 10/2026): skills de
  design de interface (`taste-skill`, `redesign-skill`, `minimalist-skill`, `soft-skill`,
  `image-to-code-skill`, `brandkit`…), só texto, sem script. Pensadas pra landing page em
  React/Tailwind: aqui as páginas são HTML sem bundler e o "Padrão visual" do README (tokens de cor,
  tema escuro, botões de modal) vale por cima delas — usar como referência de gosto, não pra trocar
  o padrão do app.
- Plugin **effortless** (`HeyCubit/effortless`, registrado do mesmo jeito, 10/2026, pedido do usuário):
  escolhe o esforço de raciocínio de cada mensagem (juiz no Haiku, pelo próprio login do Claude) e mostra
  uma barra acima do prompt com o uso do contexto, o tempo de cache e Handoff/Compact. Não mexe no código
  do app; a 1ª sessão abre uma configuração rápida (`/effortless setup` refaz).
- Plugin **ponytail** (`DietrichGebert/ponytail`, registrado do mesmo jeito, 10/2026, pedido do usuário): "modo dev sênior
  preguiçoso" — hooks em Node (início de sessão, cada mensagem, subagente) que puxam pra solução mais curta que funciona, e as
  skills `ponytail`, `-review`, `-audit`, `-debt`, `-gain`, `-help`. Só grava no aparelho (`~/.claude/.ponytail-active`,
  `~/.config/ponytail/`; o webhook opcional vem vazio). O "mínimo de código" dele não passa por cima deste arquivo: fluxo de PR,
  `/simplify` + `/code-review` antes de PR grande, CRLF do `index.html`, testes e as regras de "Pegadinhas" continuam valendo.
- Skills de projeto em `.claude/skills/` (11/2026, pedido do usuário; instaladas com `npx skills add <fonte> -a claude-code -y`,
  origem e hash em `skills-lock.json`, `npx skills update -p` atualiza; só markdown, sem script): **`supabase-postgres-best-practices`**
  (Supabase: índices, RLS, migração, consulta lenta, pooler — vale pro `schema.sql` e pras rotas com SQL), **`accessibility`**
  (`addyosmani/web-quality-skills`, WCAG 2.2: os `<label>`/`aria-label` que faltam, ver "Caminho a seguir") e
  **`playwright-best-practices`** (currents.dev: testes de tela, offline/service worker, geolocalização, toque). Como as dos
  plugins, são regras gerais: este arquivo e o `revisor-cortag` valem por cima (ex.: RLS sem `FORCE`, o app conecta como dono).
- MCP **Playwright** (`.mcp.json` → `.claude/mcp-playwright.js`): navegador com tela de celular
  (Pixel 7) pra abrir o app e tirar print. Com `scripts/app-local.js` rodando, abrir
  `http://localhost:8080/__entrar`. Na nuvem usa o Chromium de `/opt/pw-browsers` (sem janela,
  sem sandbox). Mudança de tela que dá pra ver vale conferir assim antes do PR.

Pegadinhas de ambiente:
- `index.html` tem fim de linha **CRLF** — editar preservando (ex.: Python com `newline=''`).
- Pra testar SQL num Postgres local: `db.js` liga SSL sempre que `DATABASE_URL` existe, então usar
  `PGHOST`/`PGPORT`/`PGUSER`/`PGDATABASE` sem `DATABASE_URL`.
- `schema.sql` roda inteiro em toda subida: tabela nova vem **antes** da primeira referência a ela
  (até 10/2026 o `CREATE TABLE usuarios` vinha depois de um `REFERENCES usuarios` e um banco novo
  só subia na 2ª execução). **Coluna ou `UNIQUE` novo em tabela que já existe vai num `ALTER TABLE ... ADD
  COLUMN IF NOT EXISTS`/`CREATE UNIQUE INDEX IF NOT EXISTS` à parte** — no `CREATE TABLE IF NOT EXISTS` ele só
  vale em banco novo: em 10/2026 `levantamento_itens.quantidade_pedido` faltava em produção (todo levantamento
  dava "Erro ao gravar levantamento") e o `UNIQUE` de `vendedores.nome` também (pedido/levantamento com nome de
  vendedor novo dava 42P10 no `ON CONFLICT (nome)`). O pool (`db.js`) tem `max` 10 (`PG_POOL_MAX`), espera de conexão de
  20 s, conexão ociosa aberta 10 min por padrão (`PG_CONEXAO_OCIOSA_MS`; era 30 s e quase toda requisição abria conexão nova até São
  Paulo, ~1,6 s até no `GET /api/novidades` - log `[lenta]` de 11/2026; **no Render está em 2 h desde 12/11/2026**, pedido do usuário:
  com 10 min, a abertura do app depois de uma pausa pagava ~1,5 s de conexão nova; com 2 h, só a 1ª abertura do dia e a depois de um
  deploy pagam, e não houve erro de conexão derrubada pelo pooler), keep-alive e `statement_timeout` de 60 s; no SIGTERM do deploy o `server.js` termina as requisições em
  andamento (até 25 s) e fecha o pool.
- **Egress do Supabase** (10/2026, aviso de cota estourada do plano grátis, 5,5 GB/mês): todo dado que sai do banco pro
  Render conta. Leitura de tabela inteira que todo aparelho faz ao abrir (catálogo de preços ~1,25 MB, fichas, códigos,
  nomes dos produtos) passa por `routes/lib/cacheTabela.js` (`lerComCache`), que só relê quando os contadores de
  `pg_stat_user_tables` mudam; importação chama `esquecerTabela` (os contadores chegam com ~1 s de atraso). Leitura
  grande nova repetida a cada abertura do app: usar o mesmo cache. **Do Render pro celular** (lote 2 da auditoria, 11/2026): o
  `GET /api/catalogo-precos` levava a hora do pedido (`generatedAt`) no corpo, o ETag do Express mudava a cada abertura e o celular
  baixava os ~1,25 MB toda vez. Agora o JSON é montado uma vez por versão do cache (`respostaDoCatalogo`, ETag do conteúdo,
  `Cache-Control: private, no-cache`) e o navegador recebe 304 sem corpo (conferido no Chromium: manda `If-None-Match` sozinho, o
  `fetch` do app vê 200 com o corpo do cache dele). Rota de leitura grande nova: corpo sem hora/contador que mude a cada pedido. Desde 11/2026 as respostas de texto saem com **gzip** (`compression` logo depois do `[lenta]` no `server.js`; JSON ~3-8x menor, foto e 304 sem mudança, abaixo de 1 KB vai como está).
- **Catálogo de preços guardado no aparelho** (11/2026, lote 1 da auditoria de performance): até então o catálogo do servidor
  nunca ficava no aparelho (`saveActiveDB` não era chamado). Aberto sem internet o app ficava com **0 produtos** e o `applyDB`
  ainda **apagava o orçamento guardado** (filtra o carrinho pelos produtos do catálogo); o EAN/DUN-14 também só vinha da rede.
  Agora `loadActiveDB` abre pela cópia do IndexedDB `cortag-catalogo` (`lerCopiaCatalogo`, chaves `catalogo` = produtos crus
  da API + `assinatura` + `baixadoEm`, e `codigos`) e já pede a versão do servidor; no fim de `carregarCatalogoEExtras`,
  `atualizarCatalogoGuardado` (logo depois dos promocionais, sem esperar campanhas/previsão) aplica a nova só se a assinatura
  mudou, com os promocionais do Painel e o último mapa de códigos reaplicados na hora (`aplicarCodigosProduto`), toast "Preços
  atualizados…"; `catalogoGeracao` descarta a resposta pedida antes de um recarregar/importação. Sem cópia, é a rede como antes.
  O Painel › recarregar a fonte usa `preferirRede`. Logout apaga a cópia. Enquanto a tela está com a cópia não confirmada pelo
  servidor (`CATALOGO_DA_COPIA_EM`), a gaveta do orçamento mostra "Preços da tabela de DD/MM/AAAA (sem conexão)" e o PDF, a
  imagem e o texto levam o recado "Tabela de preços" (`avisoTabelaDaCopia`, em `avisosDoOrcamento`), pedido do usuário. Tela nova que dependa do catálogo pode receber dois
  `applyDB` na mesma abertura (cópia e depois servidor). **Promocionais do Painel** (P/P1/P2): até 11/2026 entravam depois do
  1º `applyDB` (`mergeProdutosPromocionais`), que já tinha tirado esses itens do orçamento guardado, a cada abertura, com ou sem
  internet. Agora `juntarPromocionaisAoCatalogo` os põe no catálogo antes do `applyDB`, pela cópia da lista (chave `promocionais`,
  gravada como cópia independente); a lista do servidor entra depois por `mergeProdutosPromocionais`, sem segurar a abertura (só a
  1ª abertura sem cópia espera o servidor).
  Campanhas (`loadActivePromoRules`), descontos por classificatório e previsão de estoque são pedidos **junto com o catálogo**,
  no começo de `carregarCatalogoEExtras` (lote 3, 11/2026: eram um atrás do outro depois dele; com 300 ms por chamada, 2,2 s →
  0,76 s; com 1,5 s, 9,3 s → 3,2 s). Busca nova da abertura que não depende do catálogo vai junto, não depois.
- **Requisição lenta no log do Render** (11/2026, lote 5 da auditoria): `middleware/requisicaoLenta.js`, o 1º `app.use` do
  `server.js`, escreve `[lenta] 3412 ms GET /api/clientes/:id/historico 200 u=5 servidor acordou há 8 s` pra toda requisição acima
  de `LOG_REQUISICAO_LENTA_MS` (padrão 1000, 0 desliga). Endereço sem query e com todo trecho com número ou "@" trocado por `:id`
  (log sem CNPJ/código/e-mail); "acordou há N s" = servidor no ar há menos de 60 s (Render grátis acordando); "cancelada pelo
  aparelho" = a conexão caiu antes da resposta. A espera longa da tela do cliente (`GET /api/segunda-tela/salas/:id`) fica fora.
  Pra achar o que demora: Render › Logs, filtrar por `[lenta]`. Desde 11/2026 a linha diz também quanto foi banco
  (`instrumentarBanco`, ligado no `db.js`: AsyncLocalStorage por requisição, mede cada `client.query` e `pool.connect`): "banco 14
  consultas 9800 ms" (somadas: em paralelo passam do total), "espera conexão 820 ms" (≥ 50 ms: fila do pool + abrir conexão) e
  "conexão nova". Rota lenta com muitas consultas = juntar consultas (como o lote 6); com poucas e muita espera = pool/conexão.
  **Log de 06/11/2026 com essa linha:** cada consulta custa **~180 ms** (não ~1 s, como se achava: o resto era espera de
  conexão). Na abertura do app ~20 requisições juntas disputavam as 10 conexões do pool (espera de 1,3 a 5,9 s; o usuário subiu
  `PG_POOL_MAX` pra 15 no Render; **desde 02/12/2026 é 12**: o pooler do Supabase também aceita 15 e as conexões paradas ficam
  abertas 2 h, então o servidor antigo segurava as 15 e, no deploy, o novo caía na largada com `EMAXCONNSESSION` ("max clients reached";
  deploys dos PRs #405 e #407 com `update_failed`, o servidor velho continuou no ar). `PG_POOL_MAX` sempre abaixo do pool do Supabase;
  deploy com `update_failed`: olhar o log do Render antes de achar que a correção está no ar). Toda requisição gastava 1 consulta só pra conferir o login: agora a sessão conferida fica em
  memória por até 60 s (`requireAuth`, `middleware/auth.js`; `SESSAO_CACHE_MS`, 0 desliga). Logout, desativar, excluir e trocar o
  nome limpam na hora (`esquecerSessao`/`esquecerSessoesDoUsuario`); sessão apagada direto por SQL vale até 60 s. Rota nova que
  mude o usuário ou apague sessão chama a limpeza. Na v2 (várias instâncias) a limpeza não chega nas outras.
  **Log de 11/11/2026** (depois dos lotes acima): o Dashboard sumiu do `[lenta]`; o mais frequente passou a ser
  `GET /api/clientes/:id/classificatorio/status` (1–2,3 s, 5–9 consultas em série, toda vez que um cliente é aberto). Agora as
  consultas saem em 3 rodadas com `Promise.all` (cliente; faturamento + trimestres + objetivos + foto do ERP; entrada do objetivo +
  última compra do CNPJ + soma da matriz + conciliação): mesma resposta conferida num Postgres real, 1,4 s → 0,57 s com 200 ms por
  consulta. Cada abertura usa até 4 conexões ao mesmo tempo. Rota nova com várias consultas independentes: juntar assim.
  O `GET /api/pedidos-oficiais/status` (todo aparelho, a cada abertura) varria `pedidos_oficiais_itens` inteira numa consulta de
  1,5–3,3 s: agora sai do `lerComCache`. O `GET /api/clientes/sync` (todo aparelho, a cada 5 min) fazia contas do Salesforce,
  campanha dos cortadores e a carteira (cache) uma depois da outra (1–3,7 s): agora as três saem juntas.
- **Itens do pedido e do levantamento gravados de uma vez** (11/2026, lote 6 da auditoria; log `[lenta]`: levantamento salvo em
  38 s, pedido em 8–14 s): cada consulta custa ~1 s de ida e volta Render (Oregon) ↔ Supabase (São Paulo), e eram ~2 por item
  (achar o produto + INSERT). Agora `acharOuCriarProdutosPorSku` (`routes/lib/produtoPorSku.js`) acha todos os códigos num SELECT
  (o caminho de um por um só pro que falta em `produtos`) e os itens entram num `INSERT ... SELECT $1, * FROM UNNEST(...)` (POST de
  levantamento, POST de pedido e `trocarItensDoPedido`). Rota nova que grave vários itens: o mesmo padrão, nunca um INSERT por item
  num laço. O PR #366 (conexão ociosa de 10 min) **não** baixou o piso de ~1 s das rotas simples: a demora é por consulta, não por
  conexão aberta.
- **Leituras pesadas de pedidos em cache** (11/2026, lote 7 da auditoria; `pg_stat_statements` de 06/11): as consultas que varrem
  `pedidos_oficiais_itens` (52 mil linhas) a cada abertura da aba Clientes levam ~20 ms sozinhas, mas na abertura do app, com ~20
  requisições juntas no banco pequeno do Supabase, a média era 450 ms (`reativacao:ultima-oficial`, até 1,5 s), 330 ms
  (`visitas:fat-12m`) e 280 ms (`reativacao:fat-ultimo-ano`). Agora última compra (ERP e app, `routes/lib/ultimasCompras.js`, a mesma
  pro Para reativar e Visitas), faturado de 12 meses/último ano, placar Recuperados e os pedidos da Recompra saem do `lerComCache`,
  que aceita **várias tabelas** (a do `NOT EXISTS` do `sqlFaturadoDeFato`, `titulos_avista_pendentes`, também conta) e **params**
  (o dia de hoje entra na versão), e confere a versão de todas as tabelas numa consulta só, dividida entre as leituras que chegam
  juntas. Pedido salvo/alterado/excluído, importação do relatório oficial, limpeza da carteira, contas do Salesforce e mesclar/
  excluir cliente chamam `esquecerTabela`. Consulta nova em cache: listar **toda** tabela que ela lê e passar como param o que
  depende do dia; a rota não altera as linhas devolvidas (são compartilhadas).
- **Dashboard, previsão de estoque e produtos da Curva ABC no cache** (11/2026, auditoria): o `GET /api/dashboard/resumo` abria 11
  consultas ao mesmo tempo (mais que as conexões do pool); 8 delas só mudam com importação ou na virada do dia e agora saem do
  `lerComCache` (`serieDoDia`, `routes/relatorios.js`: o `SQL_HOJE_BRASIL` vira `$1::date` com o dia de Brasília calculado no Node,
  que entra na versão do cache). Num Postgres real: 13 → 4 consultas a partir da 2ª abertura, mesma resposta. Ficam ao vivo o
  canal/último pedido por cliente (lê pedido do app) e o objetivo do ano. `GET /api/previsao-estoque` (todo aparelho, a cada
  abertura) e o `SELECT ... FROM produtos` de cada Curva ABC também. Série nova do Dashboard: `serieDoDia` com toda tabela que lê.
- **Busca do Pedido desenhada em partes** (11/2026, lote 4 da auditoria): busca **nova** com mais de 8 resultados desenha os 8
  primeiros cards na hora e o resto de 12 em 12 nos quadros seguintes (`desenharRestoDosResultados`, `geracaoResultados` cancela o
  que sobrou quando outra busca redesenha; os botões dos cards novos são ligados num `div` à parte antes de entrar na lista, pra não
  ligar duas vezes os de cima). A seção "Pela ficha técnica" entra no último pedaço. Redesenho da **mesma** busca (−/+, campanhas
  que chegaram, catálogo trocado) e a tabela do laptop continuam de uma vez: o foco do campo de quantidade tocado tem de voltar pro
  card. Medido com CPU 4x: pior atraso ao digitar 152–328 ms → 96–120 ms. Código novo que procure um card da busca logo depois do
  `renderResults()` de uma busca nova pode não achar os de baixo da 8ª posição.
- `index.html` **não tem regra `.hidden` genérica** (as páginas separadas têm, com `!important`):
  cada componente declara o seu `.X.hidden { display: none }`. Elemento que liga/desliga por
  `.hidden` não pode ter `display` no `style=""` inline — o inline ganha e ele nunca some (foi a
  causa do "Adicionar todos ao orçamento" da busca que aparecia sem resultado e não fazia nada,
  PR #128). O `scripts/checar-html.js` acusa elemento com id que liga/desliga `.hidden` sem regra
  própria (ou com `display` inline) — em 10/2026 eram 11, entre eles o botão "Entrando…" do login,
  o card de classificatório e a lista de clientes (que, escondida de verdade com os alertas
  abertos, faz a busca fechar os alertas).
- Tela que carrega dado de um cliente/aba com `await` (aba Clientes, ficha de CNPJ, busca de
  cliente) guarda o alvo e um contador antes do `await` e descarta resposta velha (`velha()`,
  `novaBuscaCliente`): com o servidor lento, a resposta de A aparecia sob B (10/2026).
- `init()` roda uma vez por carga de página (`appIniciado`); novo login com o app aberto (sessão
  expirada) recarrega a página — init de novo duplicava os listeners e "Finalizar pedido" gravava
  dois pedidos.
- `sw.js`: página do app vai à rede, mas com sinal fraco abre com a cópia guardada depois de
  `PRAZO_REDE_PAGINA_MS` (4 s) e grava a nova em segundo plano; o script (`importadores.js`) segue
  a página (página da cópia = script da cópia), pra nunca misturar versões.
- **Rotação do app instalado** (10/2026, relato do usuário: o tablet com o PWA instalado ficava preso em pé): o
  `manifest.json` tinha `"orientation": "portrait-primary"`. Agora é `"any"`, e o `index.html` trava em pé só no
  celular instalado (`screen.orientation.lock`, lado menor da tela < 600 px). O manifest é servido do cache primeiro
  pelo `sw.js`: mudar o manifest = subir o `CACHE_VERSION`, senão o aparelho continua com o velho. O conteúdo do
  `index.html` segue numa coluna de 560 px no centro, **menos a aba Levantamento**: a partir de 700 px de largura
  (`body.abaLev`, ligada em `activateMainTab`) o app vai até 1280 px e a lista de itens vira grade (tablet em pé = 2
  colunas, deitado = 3) — pedido do usuário pro levantamento no tablet com o celular de leitor.
- **"O app não abre em tela cheia"** (10/2026, reclamação de vendedores no Chrome do Android): o manifest está certo
  (`display: standalone`); a causa é o ícone na tela ser um **atalho** ("Adicionar à tela inicial" › atalho, ou criado
  antes de o Chrome aceitar instalar), que abre como aba do Chrome com a barra de endereço. O `index.html` agora mostra a
  faixa "Aberto no navegador · Instalar" (`#instalarFaixa`, pelo `beforeinstallprompt`, que o Chrome só dispara com o app
  **não** instalado; ✕ esconde 7 dias, `cortagInstalarDispensado_v1`). Quem já tem o app instalado e abre pelo atalho
  antigo não vê a faixa (o Chrome não avisa): orientar a apagar o atalho e usar o ícone do app (ou menu do Chrome › "Abrir
  no app"). Ficha/Histórico abrem em aba nova (`window.open`) de propósito (não perder o orçamento): no app instalado
  aparecem com a barra do Chrome — esperado. **Mas o "‹" delas não pode abrir o app nessa aba** (PR #409, 12/2026, print do
  usuário: o app inteiro aparecia com a barra vermelha do Chrome, ✕ e endereço, depois de voltar da Ficha): `irProApp`
  (Ficha, Curva ABC/Dashboard, Calculadora) fecha a aba quando ela foi aberta pelo app (`window.opener` do mesmo site) e, com
  parâmetros (`?cliente=…&acao=…`, `importarCalculo`), manda o app de baixo pro endereço antes; sem app embaixo, navega como
  antes. Link novo dessas páginas pro `index.html`: `irProApp(url)`, nunca `location.href`. O `<meta name="theme-color">` era `var(--red)` (inválido: CSS não vale em meta).
- Proteção contra iframe: `frame-ancestors` no `<meta>` não vale (só em cabeçalho, e o GitHub Pages
  não manda). Cada página começa escondida (`#antiFrame`) e só aparece fora de frame; página nova
  separada leva o mesmo trecho no `<head>`.
- Biblioteca de CDN (cdnjs/jsdelivr) nova ou com versão trocada nas páginas entra também na lista
  `LIBS` do `sw.js` — é ela que deixa imagem/PDF do orçamento e a câmera do iPhone funcionarem sem
  internet (o teste do `run_tests.js` acusa a que faltar). **Com o hash (SRI, 10/2026)**: o mesmo
  `sha384-…` vai na `LIBS` do `sw.js`, em `INTEGRIDADE_CDN` do `index.html` (carregue com
  `scriptDaCdn(url)`, nunca `createElement('script')` + `src` da CDN), no import map do `<head>` (pdf.js:
  `import()` não aceita `integrity`) e nas tags fixas (`integrity` + `crossorigin="anonymous"`);
  `node scripts/conferir-integridade.js` baixa e confere (o teste só confere que os lugares concordam).
  O SW baixa conferindo o hash e nunca guarda arquivo que não bate; trocar a forma de conferir = subir
  `CACHE_LIBS`. O login do Google (`accounts.google.com/gsi/client`) não tem versão no endereço e fica sem hash. O SW guarda página/script do app pelo
  endereço sem parâmetros (`chaveDaPagina`).
- Fila offline (`drenarFilaSync`, `index.html`): uma aba por vez (Web Locks — o app instalado e uma aba
  do navegador dividem o `localStorage`); **sem prazo no envio** de propósito (abortar não para o servidor,
  que terminava de gravar o levantamento e o reenvio gravava de novo); item que o servidor recusa de verdade
  (403/404/409/422 com a mensagem do app — **400 não**, o servidor também responde 400 a falha passageira do
  banco) sai da fila com aviso e fica guardado em `cortagFilaRecusados_v1`; Painel › "Ver pendências e
  recusados" mostra a fila com o último erro de cada item, baixa tudo em JSON e descarta os recusados; a
  fila é relida no fim pra não perder o que entrou durante o envio. `saveSyncQueueList` devolve se
  gravou; sem espaço, o `apiFetch` lança erro (`semEspacoNaFila`) em vez de dizer "fica salvo" (o pedido
  oferece o CSV na hora). A fila do Drive (`drenarFilaDriveCsv`) segue o mesmo padrão: Web Lock, relê
  a fila no fim, e sem espaço não diz "pendente". Erro permanente das rotas de pedido/levantamento
  (itens inválidos, origem desconhecida, código em formato inválido) responde **422** (`ErroPermanente`,
  `routes/lib/produtoPorSku.js`); produto que está na Lista de Preços ou nos promocionais do Painel e ainda
  não em `produtos` é criado na hora (e a importação da lista já cria os novos); produto que não está em
  lugar nenhum responde 400 (a fila tenta de novo — o catálogo pode chegar depois). O levantamento também leva
  `id_envio` (`idx_levantamentos_id_envio`): o reenvio devolve o já gravado. Rota nova com método novo: conferir o `Access-Control-Allow-Methods` do `server.js` (faltava
  `PUT` e o nome do arquivo do cliente nunca chegava do app publicado; teste no `run_tests.js`). Biblioteca carregada sob demanda que falhou tenta de novo na próxima vez (o pdf.js com
  `?tentativa=N`, que o `sw.js` atende pela cópia sem parâmetro).
- Nome de cliente passa por `limparNomeCliente` (`clientMatcher.js`): "\\" é o "/" escapado de exportação
  ("MATS. P\\/ CONSTR.") e criou 15 clientes duplicados em 09/2026 (apagados em 10/2026). Filiais com o
  mesmo nome (mesma razão social, CNPJs diferentes — COFEBRAL, GRACIOSA, GLASS POINT, PATRICIA TAJIMA em
  10/2026) são clientes diferentes: o código oficial novo do relatório vai pra de mesmo nome ainda sem
  código e nunca troca o de outra.
- "Hoje" no SQL é `SQL_HOJE_BR`/`SQL_HOJE_BRASIL` (dia de Brasília), nunca `CURRENT_DATE` (UTC, vira o
  dia às 21h).
- **Data sem hora nunca passa por `new Date()` pra exibir.** Coluna `DATE` (`data_faturamento`,
  `data_implantacao`) e `date_trunc(...)` chegam no JSON como meia-noite UTC
  (`2026-09-11T00:00:00.000Z`); no fuso do Brasil isso vira o dia (ou o mês/trimestre) anterior.
  Usar `formatDateBr` (`index.html`, formata `AAAA-MM-DD` direto do texto), `partesDoPeriodo`
  (`curva-abc.html`, rótulos dos gráficos) ou `String(d).slice(0, 10)`. Já causou: faturado 11/09
  aparecendo 10/09 (PR #134) e o gráfico mensal inteiro um mês atrás, setembro como "ago/26" (PR #135).
  **No servidor (Node) é diferente:** o projeto não tem `setTypeParser`, então o `pg` entrega coluna `DATE`
  como objeto `Date` (meia-noite local), e `String(d).slice(0, 10)` dá `"Tue Oct 13"`. No Node usar
  `diaDoBanco` (`routes/clientesClassificatorio.js`, lê `Date` e texto) ou `::text` no SQL. O mock devolve
  texto na maioria das consultas e esconde isso: as de faturamento por cliente devolvem `Date` como o pg
  (`comoDateDoPg`, `test/mock-db.js`). Já causou a "Última compra" do card do ERP quebrada (PR #251, corrigido no #254).

## Fluxo de trabalho

Cada mudança vira um PR próprio contra `main`, numa branch criada de `origin/main` atualizado (se a
branch de trabalho já teve um PR mergeado, recriá-la de `origin/main` antes da próxima mudança):

1. `node test/run_tests.js` e a checagem de sintaxe dos `<script>` — só segue se passar.
   **Antes de todo PR grande** (pedido do usuário, 10/2026): rodar `/simplify` e depois `/code-review` no diff e
   aplicar o que fizer sentido — a correção que vier deles entra no mesmo PR, não num PR de limpeza depois do merge.
   Correção pontual de uma ou duas linhas pode pular.
2. Commit, push, abrir PR **draft** contra `main` e `subscribe_pr_activity` pra acompanhar
   CI/comentários.
3. Depois do merge, trazer a branch de trabalho de volta pra `origin/main`.

Correções pontuais de **dado** (ex.: EAN trocado entre dois SKUs) são feitas direto via SQL no
Supabase, sem PR — não é mudança de código.

**Planilha com dado de cliente nunca entra no repositório** (ele é **público**): entra pelo Painel do app
(Importar), ou é passada ao Claude pelo Google Drive. Em 08/11/2026 a planilha do gerente foi enviada pelo
site do GitHub pra `test/` e ficou 4 min no `main`: o histórico foi reescrito (force push pro PR #377) e o
GitHub Support foi acionado pra apagar o commit da memória. O `.gitignore` recusa `*.xlsx`/`*.xls`/`*.csv`
no `git add`, mas **o upload pelo site do GitHub passa por cima dele**.

## O que já foi feito

- **Revisão de segurança completa** (`docs/PLANO-REVISAO-SEGURANCA.md`, 13 achados de segurança +
  11 bugs), executada em 4 PRs sequenciais por ordem de risco — todos já mergeados em `main`:
  troca da lib `xlsx` vulnerável, XSS armazenado no código do produto, queda do servidor por
  erro assíncrono não tratado, rastro de importação, pedido não pode ser sobrescrito por outro
  usuário, dados sujos na importação, vazamento de erro do banco pro cliente, timeout em chamadas
  externas, hash de token de sessão, login Google mais rígido, CORS restrito, e outras corridas
  menores. Checklist do arquivo atualizado em 09/2026 (cada item aponta o PR que corrigiu): **os
  24 itens estão feitos** — o último, B2 (cotação duplicada checada fora da transação), veio
  depois, em PR próprio: a busca da cotação em `POST /api/pedidos` roda dentro da transação com
  `SELECT ... FOR UPDATE`.
- **Segunda revisão de segurança** (10/2026, achados do `/review` do agent-skills):
  - **Vendedor que saiu é desativado, não excluído** (decisão do usuário): `usuarios.ativo`; inativo não
    passa no `requireAuth` nem no `/auth/me` (401) e o login Google recusa ("acesso desativado").
    `PATCH /api/auth/usuarios/:id {ativo}` (só admin, bolinha na lista de usuários do Painel) apaga as
    sessões e o push dele; não desativa a si mesmo nem o último admin ativo. Excluir quem tem pedido ou
    importação responde 409 (as FKs de `pedidos`/`import_log` não têm ON DELETE de propósito: o
    histórico continua com o nome dele).
  - **RLS ligado em toda tabela do `schema.sql`** (bloco no fim; tabela nova entra lá, o teste confere).
    Nunca `FORCE ROW LEVEL SECURITY`: o app conecta como dono. As tabelas de backup avulsas do banco
    também tiveram o RLS ligado direto no Supabase em 05/10/2026 (o verificador acusava 9 tabelas
    abertas pra leitura/escrita anônima).
  - **Rotas de payload grande** (`ROTAS_PAYLOAD_GRANDE`, 25 MB) conferem o login antes de ler o corpo.
  - **SheetJS do navegador é o `@e965/xlsx@0.20.3` do jsdelivr** (o 0.18.5 do cdnjs tinha
    CVE-2023-30533/CVE-2024-22363). Trocar a versão = trocar no `index.html` e na `LIBS` do `sw.js`.
  - **Link vindo de dado** (planilha, configuração, cadastro) passa por `urlHttpsOuVazio` (`index.html`),
    na importação e na exibição: `escapeHtml` não barra `href="javascript:..."`.
  - **Push só pros hosts exatos dos serviços de push** (`HOSTS_PUSH` em `routes/lib/novidades.js`).
  - **Limite de requisições nas leituras pesadas** (`middleware/limiteRotasPesadas.js`, depois do `requireAuth`
    em todo `app.use` de dados do `server.js`): por usuário, só GET, 40/min nas que varrem a carteira (Dashboard,
    Curva ABC geral, alertas, `/sync`, Recompra, Visitas, Para reativar, Inadimplência, exportar…) e 150/min nos
    relatórios de um cliente; 429 com "espera um minuto". Medido no app: abrir o app = 4, aba Clientes = 6,
    Dashboard = 4, abrir um cliente = 3. Rota de leitura pesada nova entra numa das listas (`ROTAS_CARTEIRA`/
    `ROTAS_CLIENTE`); `LIMITE_ROTAS_CARTEIRA_POR_MIN`/`LIMITE_ROTAS_CLIENTE_POR_MIN` no Render ajustam sem deploy.
  - **Conferência de sessão não ocupa o pool** (11/2026, auditoria): token fora da memória custava 1 consulta por requisição, sem
    limite — token qualquer em laço ocupava as conexões, e a abertura do app fazia ~20 consultas iguais. Agora requisições com o
    mesmo token dividem uma consulta (`consultarSessao`, `middleware/auth.js`, também o `/auth/me`) e no máximo 4 rodam ao mesmo
    tempo (`SESSAO_CONSULTAS_MAX`); fila de 200, cheia = 503 sem ir ao banco. **Limite por IP foi descartado**: atrás do proxy do
    Render o `req.ip` pode ser o mesmo pra todo mundo (não conferido) e 120 tokens inválidos bloqueariam a equipe inteira.
- **Auditoria de perímetro OWASP Top 10:2025** (12/2026, pedido do usuário; itens 1, 2 e 4 corrigidos):
  - **Importação que troca dado de todos os aparelhos é só de admin** (antes qualquer usuário logado): Lista de Preços
    (`/api/catalogo-precos/importar`), previsão de estoque, relatório oficial (`/api/pedidos-oficiais/importar`), clientes em lote
    (`/api/clientes/import`) e `/api/produtos/sync` respondem 403 pra vendedor. Um token roubado ou um arquivo errado publicava preço
    pra equipe inteira. A importação por e-mail chama as funções direto e não muda. **Foto do produto:** vendedor continua pondo e
    trocando qualquer foto, mas só **tira** a que ele mesmo pôs (`produto_fotos.atualizado_por`); admin tira qualquer uma. Limite conhecido: quem troca a foto vira o autor
    dela, então trocar e depois tirar ainda some com a foto de outro - a regra segura o apagar por engano, não um vendedor mal-intencionado.
  - **CSP** também na Curva ABC/Dashboard, Ficha cadastral e Calculadora (só `index.html` e `tela-cliente.html` tinham), com o mesmo
    molde: script só da página e do login do Google, `object-src 'none'`, `base-uri 'self'`. O teste confere toda página. Página
    nova separada leva a CSP no `<head>`, antes do 1º `<script>`.
  - API sem `X-Powered-By`, com `Strict-Transport-Security` e `Referrer-Policy: no-referrer` (`server.js`).
  - **Sessão vence por falta de uso** (item 3, pedido seguinte do usuário): era fixa em 90 dias; agora vence depois de **30 dias sem
    uso** (`SESSAO_INATIVIDADE_DIAS`, `middleware/auth.js`) e cada uso empurra o prazo (`renovarSessao`, no `requireAuth` e no
    `/auth/me`, sem segurar a resposta, no máximo 1 gravação por dia por sessão; a de 90 dias criada antes encurta no 1º uso).
    Painel › Conta › **"Sair de todos os aparelhos"** (`POST /api/auth/logout-todos`): apaga todas as sessões e os avisos no celular
    de quem pediu e limpa este aparelho como o "Sair"; sem internet não faz nada (avisa). O token continua no `localStorage`: cookie
    `HttpOnly` não serve (app no GitHub Pages, API no Render: cookie de outro site, que o celular bloqueia).
  - **Registro de quem mudou o quê** (item 5): tabela `registro_alteracoes` (quem, ação, alvo, detalhe, quando; e-mail guardado junto,
    13 meses), gravada por `middleware/registroAlteracoes.js` (ligado antes das rotas no `server.js`) depois de toda resposta 2xx
    que bata na lista `REGRAS` (método + caminho): importações do Painel, configurações (campanhas, promoções, objetivos…), fotos,
    usuários, documento/grupo/mesclar/excluir cliente, excluir pedido, limpezas. A rota não faz nada; a importação por e-mail (sem
    login) registra por `res.locals.registro`. **Rota nova que altere dado de todos = uma linha a mais em `REGRAS`.** Painel ›
    "Registro de alterações" (só admin, `GET /api/auth/registro`). O mesmo middleware escreve `[negado] 403 POST /api/... u=5` no log
    do Render pra 403, 429 e 401 com token (caminho sem id, como o `[lenta]`), e o login recusado (não cadastrado/desativado) também
    vai pro log. O `import_log` continua (o aviso de cancelamento de saldo depende dele).
  - **Item 6:** a importação da Lista de Preços só mostra a mensagem escrita por nós (`ErroPlanilha`: aba ou estado faltando); erro de
    dentro do leitor de planilha vira "não pôde ser lido como planilha .xlsx" e o detalhe fica no log. A inscrição de avisos no
    celular (`push/inscrever`) com um endereço que já é de outro usuário só troca de dono com as **mesmas chaves** (o mesmo aparelho,
    outro login); senão 409 - antes, quem soubesse o endereço de um aparelho tomava os avisos dele. Já em ordem na auditoria: SQL com parâmetros, login Google com `aud`/e-mail verificado, CORS restrito em
    produção (`ALLOWED_ORIGINS` está definida no Render), `npm audit` sem vulnerabilidade, SRI nas CDNs, SSRF só pra hosts fixos.
- Atalhos de produtividade pro vendedor: botão "Produtos comprados" (pula direto pra Curva ABC já
  filtrada no cliente), botão de adicionar direto ao orçamento a partir da Curva ABC, correção da
  lista de campanhas que sumia no Painel Administrativo (race condition de render antes do dado
  assíncrono carregar), acesso rápido ao Salesforce da empresa.
- **Painel Administrativo simplificado** (área única de importação que reconhece o arquivo,
  promoções numa lista só, Produtos foco recolhido dentro de Promoções) e **padronização visual**:
  tokens de cor de status, correção do tema escuro (textos que sumiam, fundos claros fixos, telas
  de login das páginas separadas), botões de modal com um padrão só, `alert()`/`prompt()` nativos
  trocados por toast de erro/`askText`. O padrão está documentado em "Padrão visual" no README.
- **Sugestões de recompra** (PR #118): botão "💡 N sugestões" na barra do cliente (Pedido e
  Levantamento), que só aparece quando há sugestão e abre um `.minimodal` com a lista.
  Decisões do usuário: **nunca abre sozinho** (só pelo botão), é **só lembrete** (tocar no item
  não faz nada) e o histórico é **faturado oficial + pedidos do app**. Backend em
  `GET /api/clientes/:id/sugestoes-recompra` (`routes/relatorios.js`): grupo entra só se
  nenhuma variação foi comprada nos últimos 365 dias, ordena por nº de pedidos, limite de 15,
  SKUs promocionais reconciliados com `codigoBase`. O agrupamento por nome fica em
  `routes/lib/agrupamentoProduto.js` (`grupoDoProduto`: corta em " - " e na primeira palavra
  com número/"Ø"; ~1.700 produtos → ~500 grupos; tipos diferentes de broca continuam separados)
  — reaproveitar sempre que precisar tratar "o produto" em vez de cada SKU. Não confundir com a
  rota antiga `/clientes/:id/recuperar` (cruza com levantamento, por SKU, sem agrupar), que
  continua existindo — ver "Fontes de dados" abaixo.
- **Localização do cliente gravada ao salvar o Levantamento**: ao tocar em salvar, o app pega o
  GPS do celular (até ~6 s, sem aviso se negar ou falhar) e manda junto no `POST
  /api/levantamentos` — inclusive pela fila offline, com a leitura feita dentro da loja. Escolhido
  esse momento porque é quando há certeza de que o vendedor está na loja. A leitura crua fica em
  `levantamentos` (`latitude`/`longitude`/`localizacao_precisao_m`) e, se a precisão for de até
  100 m, vira a posição do cliente (`clientes.latitude`/`longitude`/`localizacao_precisao_m`/
  `localizacao_atualizada_em`), que só é trocada por leitura igual ou mais precisa, ou quando a
  atual tem mais de 180 dias (regra no `WHERE` do `UPDATE`, em `routes/levantamentos.js`). O
  toast de sucesso mostra "📍 localização da loja registrada". Por enquanto só grava — nada no
  app ainda usa essa posição (ver "Localização do cliente" em "Caminho a seguir").

- **BrasilAPI como reserva da ficha de CNPJ**: `buscarFichaNaOrigem` (`routes/radarCnpj.js`) tenta o
  radar-cnpj.com e, se ele recusar/atingir limite/cair/não achar o CNPJ, consulta a BrasilAPI
  (grátis, sem chave). A resposta dela é convertida pro formato exato do radar-cnpj
  (`routes/lib/cnpjBrasilApi.js`, conferido contra o `dados_brutos` real do banco), então cache,
  `mapearFicha` e telas não mudaram — o vendedor não percebe qual respondeu. O limite gratuito do
  radar-cnpj não está confirmado; a reserva existe justamente pra não depender dele.

- **Fichas de CNPJ completadas sozinhas + atalho direto**: o servidor completa de madrugada as
  fichas que faltam (`routes/lib/preenchimentoCnpj.js`, ligado em `server.js`) — decisão do
  usuário: **automático, sem botão**, com folga pras consultas manuais: só 01h–06h de Brasília,
  máx. 40/noite, 1 a cada 15 s, primeiro quem não tem ficha nenhuma (desde 10/2026 o
  saldo da noite também atualiza fichas antigas, ver "devedor contumaz" abaixo); 404 tenta até 3 noites e desiste; origem fora do ar/no limite pausa a
  noite. Em 24/09 eram 291 clientes com CNPJ, 122 com ficha. Progresso na linha "Fichas de CNPJ"
  do card de status do Painel Administrativo; `PREENCHIMENTO_CNPJ_DESLIGADO=1` no Render desliga.
  Pedido junto do usuário: com cliente selecionado que já tem ficha, o botão **"Ficha cadastral"**
  na barra do cliente (e o ícone de ficha do topo) abre `ficha-cnpj.html?cliente=…` direto nele,
  em aba nova, sem buscar de novo — a checagem `/ficha-cnpj/existe` só lê o banco.

- **Card do cliente selecionado redesenhado** (Pedido e Levantamento, mesmo componente
  `.clienteCard` em `index.html`) — escolhido pelo usuário a partir de mockups: nome numa linha
  (corta com "…"), selo de classificatório + CNPJ embaixo, botão ⇄ pra trocar; objetivo do
  trimestre como "faltam R$ 47,5 mil" + barrinha (sem objetivo, a mesma linha mostra a próxima
  faixa/meta/risco de queda); ações em botões de toque numa linha só (desde 10/2026, opção "B"
  escolhida pelo usuário a partir de mockups: **ícone de traço com o nome embaixo**, colunas
  iguais — Sugestões · Ficha · Pedidos · Histórico no Pedido, sem Pedidos no Levantamento; o
  número de sugestões/pedidos salvos vai numa bolinha no ícone, laranja nas sugestões; antes eram
  pílulas com emoji e os 4 nomes saíam cortados com "…". "Comprados" virou **"Histórico"** pra não
  confundir com Pedidos; continua abrindo a Curva ABC do cliente). Decisões: **sem avatar de iniciais** (ocupava espaço), **código do cliente no
  ERP não aparece depois de selecionado** (continua no seletor), **"Limpar" saiu do card e foi
  pra dentro do seletor** ("Limpar seleção", só aparece com cliente escolhido; no Levantamento
  também desliga o levantamento aberto, como o antigo botão fazia). Sem cliente, o card vira um
  botão tracejado "+ Selecionar cliente" (sai o rótulo "Cliente (opcional)").

- **Faixa pelo ano fiscal jan–dez** (10/2026, regra explicada pelo usuário, troca a régua dos 12 meses móveis do PR #126
  abaixo): em 01/01 a faixa **só desce**, pelo ano fechado; **subir é pedido ao gerente** quando o acumulado do ano já bateu
  a próxima faixa (a nova vale até junho do ano seguinte). `calcularStatusClassificatorio` compara o **acumulado do ano**
  (grupo) com a faixa: abaixo do mínimo = "faltam R$ X até 31/12 pra não cair em 01/01" (risco de queda só atrás do ritmo,
  `fracaoDoAno` = dia do ano de Brasília, e nunca no 1º trimestre), e ainda quanto falta no ano pra próxima; bateu = "dá pra
  pedir a subida ao gerente". A resposta leva `regraFaixa: 'ano_fiscal'` (o app escolhe o texto por ele: app e servidor podem
  estar em versões diferentes).
  O "Faltam R$ X" da coluna Diferenca do ERP (12 meses da apuração) saiu do card; o tile que decide é o Acumulado. Caso que
  levou à troca: REAL DEPOSITO em 19/10/2026, 12 meses R$ 38 mil (card: "faltam 12 mil pro Master"), mas só R$ 26,5 mil em
  2026 — faltavam R$ 3,5 mil pra **manter** Premium e R$ 23,5 mil pro Master. Matriz com empresas fora do app (1 cliente em
  10/2026) fica **sem veredito de faixa** na ficha, no card compacto e nos alertas (a Diferenca do ERP é de 12 meses); vale o
  tile "Acumulado · matriz" do ERP. Também corrigido: os alertas liam `trimestre_atual_idx` das linhas de trimestre (NaN), e
  nenhum PIC entrava como "atrasado".
  **Topo do card = régua da faixa** (opção "A" com o valor por mês da "C", escolhida pelo usuário a partir de mockups, canvas
  "Cortag · Faixa do classificatório no card"; `renderReguaFaixa`, `index.html`): "Faturado em 2026" grande, a régua com as
  faixas do canal (`degraus` da API, `degrausDaFaixa`; a última com 28% da largura) e um marcador, e dois cartões "↓ Pra não
  cair R$ X até 31/12" (laranja; vermelho em risco) e "↑ Pra Master R$ Y no ano", cada um com "≈ R$ Z/mês" até 31/12 (no
  último mês, "em N dias"). Sem texto de "peça ao gerente". "Oficial do ERP" e "Detalhes do faturamento" (ao vivo, conciliação)
  ficam recolhidos embaixo (`.clsDobra`). Rede, PIC, matriz com empresas fora do app e servidor antigo continuam no card antigo.
- **Política Comercial rev. 06** (PVEN, 04/2026), em 2 PRs:
  - **No pedido** (PR #125): classificatório por canal, canal automático pelo classificatório do
    cliente, desconto por prazo, prazos por canal e pedido mínimo CIF por região (detalhes em
    "Motor de preço" no README). Decisões do usuário: desconto de prazo **automático e somado** ao
    classificatório (não multiplicado como o "Desc. adicional"); Marmoraria/Consumidor final =
    **+30% sobre a tabela Institucional** (percentual negativo = acréscimo); Rede 18% continua no
    Varejo; o percentual vale **pela política, pelo nome** — o ERP ainda manda "Varejo Exclusive
    (12)"/"Premium (15)" da política antiga, então a importação grava pelo nome
    (`descontoPelaPolitica`), e os 131 clientes antigos foram corrigidos direto no banco em 09/2026.
  - **No card/ficha do cliente** (PR #126): faixas de **todos os canais** e faixa medida pelos
    **últimos 12 meses móveis** (régua da política) no lugar do ano fechado — risco de queda = 12
    meses abaixo do mínimo da faixa; PIC continua pelo acumulado do ano. A API de status devolve
    `faturamento12m`, `faturamentoFaixa` (o valor comparado com a faixa — a barra do card usa ele)
    e `revisao` ("Apuração mensal · ajuste pra baixo em 01/01 e 01/07"); `proximaRevisao` saiu.
  - Tabelas que precisam andar juntas: `CLASSI_POR_CANAL` (`index.html`) ↔
    `routes/lib/politicaComercial.js` (percentuais) e `FAIXAS` em `routes/clientesClassificatorio.js`
    (valores das faixas; buscar sempre via `faixaDoTipo`, que ignora acento/maiúscula).
  - **Campanhas por canal** (10/2026, pedido do usuário: "as promoções são diferentes por canal"): cada
    regra de campanha do Painel (Promoções › quantidade/valor/cesta, chave `promocoes`) tem `canais`; as
    criadas antes, sem o campo, valem **só no Varejo** (`canaisDaRegra`) — antes toda regra valia em todos.
  - **Campanhas do Trade News** (10/2026): a regra ganhou campos **opcionais** ("Mais condições" no
    formulário; sem eles vale exatamente como antes, o teste confere): `classificatorios` (o do botão do
    orçamento, `classiTiposDoOrcamento`, sem acento/maiúscula — limite diferente por grupo = uma regra
    por grupo), `ufs`/`ufsExcluidas` (estado do orçamento), `validoAte` (texto `AAAA-MM-DD` × dia de
    Brasília, `hojeBrasiliaISO`), `maxPctDoPedido` (protetor de piso: alvo até X% do pedido e com outro
    produto; senão aviso "Campanha … não aplicada" no orçamento), alvo **"Pedido todo"** + `selfMetric:
    "skus"` (itens diferentes — "Mais Cortag + Desconto"), `excluirCodigos`/`excluirFamilias`/
    `excluirOutraCampanha` (contam na quantidade, não ganham o desconto) e `exigeItens` (% mínimo dos
    itens em lançamentos/família foco). **O catálogo não dizia o que é lançamento 2026/família foco** (o
    "Produtos foco" do Painel é só do gráfico do Dashboard): a lista é digitada na própria regra (desde 11/2026 existe
    `configuracoes.lancamentos`, do relatório do gerente, ainda não ligada às regras). Motor
    puro entre `<motor-campanhas>` no `index.html` (`avaliarCampanhas`), rodado isolado pelo teste; o
    servidor grava `promocoes` sem validar campo. Preço Fixo continua sem bônus (`bonusDaCampanhaNoItem`).
    **Black Friday 10/2026, cortadores "15% de desconto no preço fixo, não acumulativo"** (decisão do usuário:
    o desconto sai **do preço fixo**, não está embutido nele): regra com `soNoPrecoFixo: true` — vale só em item
    de Preço Fixo no canal, sobre o preço fixo (sem classificatório nem desconto do item), e nunca em item não
    fixo; as demais regras seguem sem bônus em item fixo. As ventosas/máquinas MAC ("20% + classificatório, já
    no preço") são regra comum. Caixas e bolsas (preço em reais) são da Lista de Preços, não de campanha.
  - **Prazos de pagamento** (`PRAZOS_POR_CANAL`, `index.html`): da política, por canal, mais o que a lista do
    Salesforce tem pra todo canal (10/2026: 28/42/56/70/84 e 28/42/56/70/84/98/112 dias faltavam no Varejo/Atacado).
    Prazo com N parcelas só aparece com o orçamento ≥ N × R$ 600 sem impostos (`VALOR_MINIMO_POR_PARCELA`).
  - **Preço fixo é por canal**: o item "PREÇO FIXO" da Lista de Preços só é fixo em Varejo/Atacado/
    E-commerce (`canaisFx`); tudo que trava desconto (campo por item, `setItemDiscount`, campanha) usa
    `isPrecoFixoParaCanal`, nunca o `p.fx` puro (que diz "fixo em algum canal").
  - **Lápis "Editar preço base"** guarda o valor **sem imposto** e o `listPrice` põe o imposto do produto
    por cima (`fatorImposto`: preço com ÷ sem imposto da Lista de Preços, ou IPI×ST no formato antigo).
  - O orçamento guardado no aparelho leva o contexto junto (`cortagCartContexto_v1`, mesmo formato do
    `contexto` do pedido) e volta na abertura; o `cortagCart_v1` continua só a lista de itens (a Curva
    ABC lê). As parcelas disponíveis contam o total **sem** o desconto do próprio prazo.
  - **Desconto por classificatório** (Painel, chave `descontos_por_classificatorio_categoria`: Niveladores, Passa fio,
    Desempenadeiras, Juntas…; `autoFillClassificatorioDiscount`) segue o **botão de classificatório do orçamento**, e o do
    cadastro só sem botão de faixa marcado (10/2026, relato do usuário: cliente sem classificatório nunca ganhava o desconto,
    qualquer botão que escolhesse). Trocar o botão ou o canal refaz o desconto dos itens do orçamento.
  - Fora de propósito: Home Center Master e Trading ("a consultar"/lista específica — o vendedor
    usa o "Desc. adicional"); Institucional, Construtora e Atacarejo não têm faixa.

- **Comprados e não contados no Levantamento** (PR #129): produto que acabou na loja não tem o que escanear
  e saía do pedido (caso real: 3 rebolos na última compra, prateleira vazia). Com cliente
  selecionado, o Levantamento mostra o que ele comprou nos **últimos 12 meses** e não está na
  contagem (`GET /api/clientes/:id/comprados-recentes`, `routes/relatorios.js`: faturado + app, por
  SKU, promocional unido ao base; pedido do app já faturado conta uma vez só — ver "Fontes de dados").
  Decisões do usuário: **lista no Levantamento + aviso ao salvar** ("Incluir e salvar" / "Salvar
  assim"); incluir = **estoque 0 e pedido com a quantidade da última compra**, e o item segue o
  fluxo normal ("Adicionar todos ao orçamento"). Cópia por cliente em `localStorage`
  (`cortagCompradosRecentes_v1`) pra funcionar na loja sem internet. Complementa as 💡 sugestões,
  que cobrem o que ele não compra há mais de 1 ano. `askConfirm` ganhou `opcoes.cancelarLabel`.

- **Fontes de dados conciliadas com o sistema oficial** (PRs #132–#136, 09/2026) — o usuário
  comparou o Dashboard com o painel do Salesforce e os números não batiam; a revisão achou mais
  telas lendo a fonte errada. Regras que valem pra qualquer tela nova:
  - **Duas fontes de "compra"**: `pedidos_oficiais_itens` (relatório do ERP, Carteira +
    Faturamento — a verdade, ~3.700 pedidos) e `pedidos`/`pedido_itens` (o que o vendedor fecha
    no app, só desde 05/2026, ~260 pedidos). Tela que responde "o que o cliente comprou" usa as
    duas: `comprasDoCliente` (`routes/relatorios.js`) junta faturado + app por SKU e dia, código
    promocional (P/P1/P2) unido ao base. Usada por Histórico, Rotatividade, Recuperar e consumo
    estimado; "Já compraram" (aba Produtos), `comprados-recentes` e sugestões seguem a mesma regra.
    Antes, 118 dos 293 clientes que compraram no ERP em 12 meses apareciam sem histórico nenhum.
  - **Pedido do app não conta em dobro** (`routes/lib/comprasApp.js`, 09/2026): o vendedor fecha
    no app (ou importa o PDF) e o ERP fatura dias depois — a regra antiga ("mesmo dia") contava duas
    compras e a Rotatividade encurtava ("repõe a cada ~5 dias"). Pedido do app/PDF só conta se não
    houver faturado oficial do mesmo cliente + produto entre 7 dias antes e 45 depois; pedido com
    `origem = 'faturamento'` (cópias de uma importação antiga de faturamento, já removida — 3.067
    itens) nunca conta. Pedido do app ainda não faturado continua contando (decisão das sugestões).
    Toda tela nova que some as duas fontes usa `SQL_PEDIDO_APP_VALIDO` + `pedidoAppJaFaturado`.
  - **Dia do pedido do app = `sqlDiaDoPedido`** (`routes/lib/comprasApp.js`, 10/2026): `data_pedido` é
    TIMESTAMPTZ e o banco roda em UTC, então `data_pedido::date` punha o pedido fechado depois das 21h
    no dia seguinte. Mas o importado de PDF e as cópias de `origem = 'faturamento'` guardam **só a
    data**, à meia-noite UTC — converter pro fuso os jogaria pro dia anterior. A expressão trata hora
    exatamente 00:00:00 UTC como "só a data" e converte o resto pro fuso de Brasília (em 05/10/2026
    mudou 1 pedido de 267). O "meia-noite UTC" é lido com `AT TIME ZONE 'UTC'` (não depende do fuso da
    sessão). Nunca usar `data_pedido::date`/`DATE(data_pedido)` direto; a tela recebe o dia pronto (`dia`)
    em vez de cortar o `data_pedido` (que vem em UTC). Pedido do app fechado (ou alterado) sem internet grava
    a hora do toque, não a hora em que a fila enviou: o app manda a hora do toque (`data_pedido`/
    `alterado_em`) e o `apiFetch` carimba `enviado_em` em cada envio; o servidor desconta essa espera do
    relógio dele (`horaDoPedidoDoApp`) — relógio errado do celular não entra. O pedido novo leva um `id_envio`
    gerado no toque: com sinal fraco o servidor gravava, a resposta se perdia e o reenvio da fila criava outro
    pedido — agora o reenvio com o mesmo id devolve o já gravado (`idx_pedidos_id_envio`, único).
  - **Entrada de Pedidos ≠ Faturamento**. O painel oficial conta a entrada pela **data de
    implantação** (`Implantação`/`Dt.Implant` → `data_implantacao`), **carteira + faturado**, e
    **sem a série de pedidos de 7 dígitos** (10xxxxx–13xxxxx: itens avulsos de valor baixo, fora
    do catálogo; a série principal tem 6 dígitos, hoje na casa dos 676000). Com essa regra o
    gráfico "Qtde. Clientes Mês" bateu cliente a cliente com o oficial de jan a ago/2026. Está em
    `SQL_ENTRADA_PEDIDOS_MENSAL`/`SQL_ENTRADA_PEDIDOS_DO_MES` (`GET /api/dashboard/resumo`).
    Faturamento (classificatório, Curva ABC, top clientes, vendas semanal/trimestral) continua
    por `data_faturamento` (`Dt.Emissão`), só `status = 'faturado'`.
  - **Dashboard** (`curva-abc.html`, aba Dashboard): "Valor Entrada de Pedidos Mês", "Qtde.
    Pedidos Mês", "Qtde. Clientes Mês" e ticket médio usam a regra de entrada; tocar no cartão de
    Entrada de Pedidos abre a lista dos pedidos do mês (cliente, dia, valor; a soma bate com o
    cartão) — mesmo mecanismo `kpiExpandData`/`toggleKpiExpand` dos cartões de contas sem compra,
    que ganhou `unidade`/`vazio` por cartão.
  - Decisão do usuário: em "Já compraram" a data mostrada é a do **faturamento** (a NF ao lado é
    dela), não a do pedido.
  - **"Sem comprar há N dias" conta pelo último PEDIDO** (PR #254, 10/2026, pedido do usuário: "o cliente fica
    constando sem pedido há muito tempo e na verdade já vendeu depois"): `ultimo_pedido` em
    `sqlFaturamentoClassificatorioPorCliente` = o mais novo entre a nota faturada de fato, a implantação no ERP
    (carteira inclusive, sem a série de 7 dígitos) e o pedido do app (`SQL_PEDIDO_APP_VALIDO` +
    `sqlDiaDoPedido`), agrupado por `matriz_grupo` como o faturamento. Usado no alerta "Sem comprar há 60+ dias"
    do classificatório, nos cartões "Contas sem comprar"/"ativos por canal" do Dashboard e na linha da ficha
    (`status.ultimoPedido`). Só pela nota, em 14/10/2026 o alerta listava 5 clientes que já tinham pedido de novo
    (NANUNCIO & CALCA, Master, "há 209 dias" com pedido implantado em 13/10). Faturamento e faixa continuam por
    `sqlFaturadoDeFato`. "Para reativar", "Visitas × compras" e "Recompra" já contavam carteira + app. Tela nova
    de "há quanto tempo não compra" usa a mesma régua.
  - **Produto que saiu da tabela de preços** aparece com o nome da coluna "Descrição" do relatório
    (`pedidos_oficiais_itens.descricao`, gravada na importação desde 09/2026), não só com o código.
    Eram 94 códigos fora de `produtos` (615 linhas, 411 pedidos, 72 sem venda há mais de 1 ano —
    descontinuados, não arquivo corrompido). Linhas importadas antes ficam sem descrição até alguém
    reimportar um relatório que tenha o item (7 foram preenchidos a partir dos relatórios de
    01/11 e 30/11/2025; os outros 87 ainda mostram o código). Nome vem de `produtos` primeiro;
    `descricao` só entra quando o código não está no catálogo.

- **Preço final com o ICMS-ST em guia no PR** (12/2026, mockups "Cortag · Preço final com ST em guia (PR)"; troca o recado de
  09/2026, que dizia que a nota sairia menor e que o ICMS ia no DAS — errado). O Protocolo ICMS 111/2026 revogou o 29/2013 (PR-SP):
  ~1.146 códigos vêm na nota da Cortag **sem ST retido** e, pelo RICMS/PR (Anexo IX, art. 11; art. 74 VII "a"), o **comprador
  recolhe o ICMS-ST em guia (GR-PR) na entrada**. A Cortag não muda nada (sem regime especial). Decisões do usuário: **só PR**,
  **preço final em destaque** (nota + ST em guia), recado **sem frete FOB** nem DAS e sem prazo. O % vem da **Lista de Preços**:
  coluna "% ST INFORMATIVO" da aba "Referência Estados" (achada pelo título; a do PR aponta pra coluna da TRIBUTAÇÃO, % sobre o
  preço com IPI, conferido com a fórmula da MVA ajustada: disco 62796 = 32,28%, riscador 60003 = 23,77%). A importação grava
  `catalogo_precos.st_guia` = `{"PR": 0.3228}` **só no item sem ST retido no PR** (as duas colunas nunca vêm juntas; 80 itens ainda
  têm ST retido) e o `GET /api/catalogo-precos` manda; planilha sem a coluna importa e devolve `aviso` no Painel. No app,
  `pctStGuia(p)` (promocional P/P1/P2 cai no base) e `cartTotals` devolvem `stGuia`/`totalFinal` e, por linha, `cpFinal`/
  `lineTotalFinal`/`stGuiaTotal`: **`total`/`cp` continuam sendo a nota** — pedido, CSV do ERP, pedido mínimo, classificatório e
  campanhas não mudam. Preço final (com "(\*)" e "nota R$ X + ST em guia R$ Y") no card da busca, tabela do laptop, gaveta (Total da
  nota menor, "+ ICMS-ST em guia (estimado)" e **Custo final para o cliente**; recado no fim da lista de itens), barra do orçamento,
  PDF (coluna ST com "(guia)", Total da nota, Custo final), imagem, texto do WhatsApp, Apresentação, card de oferta/Catálogo
  (`ofertaDoProduto`) e tela do cliente no tablet. Recado: `avisoStGuiaPr` (em `avisosDoOrcamento`). A lista fixa `ST_PR_2026`
  (1.131 códigos, desatualizada) saiu. Tabela de preço nova = o % novo entra sozinho na importação.

- **IPI programado por data** (10/2026, comunicado da Adm. de Vendas de 22/10/2026: Bloco de Espuma 60950 com IPI de 3,25%
  em pedidos implantados e faturados a partir de 01/11/2026; no catálogo estava com IPI 0). `IPI_PROGRAMADO` (`index.html`):
  a partir de `desde` (dia de Brasília) `listPrice`/`fatorImposto`/`separarImpostosDaLinha` usam o IPI novo (`ipiDoProduto`,
  preço do catálogo × (1+novo)/(1+atual)); promocional P/P1/P2 segue o base; quando a Lista de Preços vier com o IPI certo, nada
  muda. Antes da data o PDF, a imagem e o texto do orçamento marcam o item com (\*\*) e avisam que a nota faturada depois sai com
  o IPI (`avisoIpiProgramado`, junto do recado de ST em `avisosDoOrcamento`); depois, até `avisoAte`, dizem que já está incluído.
  Comunicado novo de IPI = uma linha a mais no `IPI_PROGRAMADO`.

- **Pagamento à vista pendente** (09/2026, PRs #145 e seguinte): o relatório oficial tem **duas abas**
  (formato conferido com o relatório real de 30/09/2026), reconhecidas pelo nome em `index.html`:
  - **"Aguardando Pagamento"** (`ehAbaAguardandoPagamento`): **pedidos** não liberados, mesmo layout
    da Carteira, Sit.Financeira "Aguardando Aprovacao" — **não** aparecem na aba Carteira. Vão pra
    `pedidos_pendentes_pagamento` (um por pedido, valor somado).
  - **"Pendentes à Vista"** (`ehAbaTitulosAvista`): **títulos** em aberto de pedido já faturado —
    Vencimento, Título, Parcela, Valor, **sem Nr.Pedido**. O Título é o **número da nota fiscal**
    (liga em `pedidos_oficiais_itens.nota_fiscal`). Vão pra `titulos_avista_pendentes`.
  - Cada aba é a **foto do último relatório que a trouxe**: a importação troca a lista inteira
    (sumiu da aba = pago); relatório sem a aba não mexe. A 1ª versão (PR #145) tratava as duas como
    uma aba de pedidos e **recusava o relatório real inteiro** ("Pendentes à Vista" não tem Nr.Pedido).
  - Decisão do usuário: aparece **só no histórico do cliente** (aba Pedidos oficiais): selo "À vista ·
    aguardando pagamento" no pedido não liberado; "À vista · pagamento pendente · vence/venceu DD/MM ·
    R$ X" no pedido da NF (vermelho se vencido). Pedido/título que não está nos pedidos importados
    do cliente ganha um card só com o que a aba traz.
  - A NF do título **já aparece na aba Faturamento**, mas o pedido **não foi faturado de fato** (o
    usuário corrigiu: "aparece como faturado, mas não foi"). No card, pedido com pendência à vista
    mostra "Situação: Aguardando pagamento" + Total + "NF emitida" (nº e dia da emissão, pedido do usuário
    em 10/2026: a NF da DEPEL estava na aba Faturamento e o card escondia), sem "Faturado", selo T/P,
    transportadora nem "Rastrear entrega". Decisão do usuário: **não conta no faturamento enquanto pendente** —
    `sqlFaturadoDeFato` (`routes/lib/faturadoDeFato.js`) no lugar de `status = 'faturado'` no
    classificatório (12 meses, ano, grupo, última compra), Curva ABC, faturamento semanal/trimestral
    e top clientes do Dashboard e acumulado da ficha; volta a contar quando o título some da aba.
    Continua contando em Entrada de Pedidos (entrou de fato) e no que o cliente comprou (Histórico,
    Rotatividade, sugestões, comprados-recentes). Toda soma nova de faturamento usa `sqlFaturadoDeFato`.

- **Números oficiais da planilha Classificatório no card do cliente** (aba Clientes, 10/2026) — pedido
  do usuário pra não precisar abrir a planilha. A importação (Painel → planilha "Classificatório")
  grava uma foto por cliente em `cliente_classificatorio_erp` (relatório mais novo vence; data pelo
  nome do arquivo `DD.MM.AAAA_...`, apuração = maior Ult.Compra da planilha). O card ganhou a seção
  **"Oficial do ERP"** (12 meses da matriz × do cliente, ano anterior, acumulado, "Diferenca" lida
  como falta pra manter/subir, última compra, situação, cidade, cliente desde, gestor) acima de
  **"Ao vivo no app"** (o cálculo antigo). Conferido contra o relatório real de 02/10/2026:
  - O ERP **fecha a apuração por mês** (relatório de 02/10 = até 31/08): por isso o "ao vivo" do app
    (12 meses móveis até hoje) costuma passar do oficial. Com a janela 01/09/2025–31/08/2026 o
    "Fat.Cliente" bateu com o banco em 235 de 254 clientes não-Rede.
  - **Ano anterior, acumulado e "Faturamento" são da MATRIZ inteira no ERP**, inclusive filiais de
    outros representantes (que não estão no app); só "Fat.Cliente" é do cliente. Quando a matriz do
    ERP é maior que a soma das empresas dela no app (`fat12mOutrasEmpresas`), o veredito de faixa ao
    vivo sairia errado ("vai cair" quando falta pouco pra subir) — o card esconde barra/meta
    trimestral automática e o card compacto do Pedido/Levantamento usa a leitura oficial
    (`statusComFaixaOficialErp`); os alertas de classificatório também (`aplicarLeituraErp`, item com
    "oficial do ERP"). Em 10/2026 era 1 cliente só. Fora isso, alerta ao vivo × ERP divergiam em 6
    de 130 Premium/Master só pela janela (o app já tirou set/2025 e somou set/2026; o ERP fecha 31/08)
    — esperado, não é erro.
  - **"Por que é diferente do ERP?"** (recolhível, em "Ao vivo no app"): concilia linha a linha —
    app − vendas depois da apuração + vendas que o ERP ainda conta e o app já tirou da janela ±
    "outras diferenças" = ERP (12 meses e acumulado; `erp.conciliacao` na rota de status). Caso real
    da PEOCA (3663) em 02/10/2026: 141.058,35 − 16.955,40 (set/26) + 13.123,26 (set/25) − 351,54 =
    136.874,67. As "outras diferenças" (sempre ERP abaixo, sem nota/item que as explique) são
    provavelmente devolução/abatimento no ERP — o relatório de faturamento traz o valor bruto.
  - A importação da planilha agora **troca** a faixa gravada quando o relatório é tão ou mais novo
    (antes só preenchia quem não tinha — 22 clientes estavam com faixa de 2023–2025, corrigidos via
    SQL em 02/10/2026; backup em `backup_clientes_classif_20261002`).
  - Matriz, PIC e valor de acordo só mudam com planilha tão ou mais nova que a última foto do cliente
    (`cliente_classificatorio_erp.data_relatorio`).
  - Série de 7 dígitos: o ERP **conta** no classificatório na maioria dos casos (8 clientes), mas não
    em 2 (5569, 21650) — não aplicar o filtro `length(nr_pedido) <= 6` no classificatório.
  - **"Última compra" do Oficial do ERP** (PR #251, 10/2026, relato do usuário: "20/08" no card e NF de 16/09 e
    13/10 no histórico): a "Ult.Compra" da planilha para na apuração (relatório de 02/10 = até 31/08). A rota
    manda `erp.ultimaCompraApp` (último faturado de fato **deste CNPJ** no app, sem somar o grupo) e o card
    mostra a mais nova: "13/10/2026 (no ERP até 31/08: 20/08)". Em 14/10/2026, 5 dos 6 clientes de Goioerê
    tinham a do ERP atrasada.
  - **"Faltam R$ X pra manter/subir" do ERP** é da apuração (coluna "Diferenca"): embaixo do aviso o card mostra
    quanto faturou depois dela (`erp.conciliacao.doze.depoisApuracao`) e, quando isso já cobre o que faltava,
    "pode já ter resolvido; confira Ao vivo no app" (6 de 202 clientes com diferença em 14/10/2026).
  - Outros dados de foto do ERP conferidos em 14/10/2026 e já tratados: Para reativar (recontado pela compra
    mais nova), previsão de estoque (data passada não aparece), Inadimplência ("posição de DD/MM" + aviso após
    15 dias), pedido bloqueado (some quando fatura), Recompra ("pedidos do ERP até DD/MM"). "Situação" da
    planilha: todos "Ativo".
  - **Objetivo trimestral de período encerrado** (PR #251): os objetivos do Painel valem pro período importado
    (`configuracoes.objetivos_trimestrais`, `periodoInicio`/`periodoFim`). Em 14/10/2026 ainda era o de jul–set
    e o card dizia "Faltam R$ 5.448 pra bater o objetivo do trimestre" com a entrada de jul–set. Passado o
    `periodoFim` (dia de Brasília), a rota não manda `faltaPObjetivo`/`objetivoTrimestral` e devolve
    `objetivoEncerrado` ({período, objetivo, entrada, falta}): a ficha mostra só o resultado, em cinza, com
    "os objetivos do trimestre atual ainda não foram importados", e o card do Pedido/Levantamento volta pra
    meta automática da faixa. Objetivos não chegam por e-mail: alguém tem de importar a cada trimestre.

- **Card do cliente recolhível** (11/2026, opção "A" dos mockups "Cortag · Card do cliente recolhível"): botão de seta entre o
  nome e o ⇄ no card do Pedido e do Levantamento (`initRecolherCliente`, `index.html`). Recolhido (`.clienteCard.recolhido`, só CSS)
  fica o nome, o selo e o CNPJ; somem régua/acumulado, cortadores, sem comprar, última visita, Contatos e as ações. Decisões do
  usuário: **os avisos que não podem passar continuam à vista** (devedor contumaz, bloqueado, saldo a cancelar, inadimplência) e a
  escolha **vale pro aparelho**, nos dois cards juntos (`cortagClienteRecolhido_v1`). Faixa nova no card: decidir se recolhe.

- **Trocar de cliente limpa o que era do anterior** (10/2026, relato do usuário: trocar o cliente deixava o
  levantamento e o carrinho do anterior na tela — a contagem ia pro cliente novo e "Finalizar" gravava um pedido
  dele com os produtos do outro). Só no ⇄ de A → B (`deixarClienteAnterior`, `index.html`); os outros caminhos
  de `setLevCliente` (abrir levantamento/pedido salvo, Montar proposta, 1ª escolha com o orçamento montado)
  trazem os itens certos de propósito e não mudam. Levantamento igual à cópia salva sai sem perguntar; com
  contagem não salva, "Descartar e trocar"/"Voltar" (Voltar desiste da troca). Orçamento que é exatamente o
  pedido salvo de A (itens **e** contexto, `pedidoSalvoDoOrcamento`) sai sem perguntar; senão, decisão do
  usuário: **pergunta** "Começar vazio"/"Manter itens" (manter = mesmo orçamento pra outra loja, pedido novo);
  alteração não gravada de pedido salvo pergunta com "Descartar".

- **Pedido faturado em parte** (10/2026, PRs #154 e seguinte): o card do pedido oficial com selo "P"
  lista à parte "Não faturado · em carteira" (com valor) e "Faturado" — antes ficava tudo misturado.
  A chave de `pedidos_oficiais_itens` passou a ser `nr_pedido` + `codigo_sku` + `nota_chave` (nota
  fiscal na linha faturada, `''` no saldo em carteira; migração no `schema.sql`, roda uma vez): antes o
  saldo do produto faturado em parte era sobrescrito pelo faturado e, de um produto entregue em duas
  notas, ficava só a última (1.288 de 3.683 pedidos tinham mais de uma nota). A importação
  (`planejarCarteira`, `routes/pedidosOficiais.js`) apaga o saldo quando o produto sai da Carteira e
  aparece no Faturamento, e todo o saldo do pedido que o relatório dá como "Atendido Total" (item
  cancelado no ERP ficava "em carteira" pra sempre — 47 de 156 linhas de carteira em 02/10/2026).
  Dado antigo só se completa reimportando os relatórios. Telas de "o que o cliente comprou" somam as
  notas do mesmo pedido como uma compra (`juntarNotasDoPedido`, `routes/relatorios.js`).
- **Saldo em carteira abaixo do mínimo** (10/2026): política de cancelamento da Cortag (e-mails
  "Cancelamento saldo em carteira DD.MM.AAAA" da assistente comercial — o **aviso final antes do corte**,
  ver "Aviso de cancelamento do saldo" abaixo): o saldo
  do pedido abaixo de **R$ 300** (**R$ 600 no Norte/Nordeste**) é cancelado, além de item sem
  previsão/obsoleto, acima de 90 dias e à vista sem pagamento. Regra do usuário pra salvar o saldo:
  o cliente aumenta a quantidade — **com 1 código no saldo, só ele; com 2 ou mais, qualquer um
  deles**. O card do pedido parcial mostra "⚠ Saldo abaixo do mínimo · faltam R$ X" com quanto de
  cada item completa (`renderAvisoSaldoMinimo`, `index.html`; quantidade no **múltiplo da embalagem**,
  `packStep`, desde o PR #251: antes saía "+11 un." de cola vendida em caixa de 6), cruzado com a planilha de itens em
  falta (Previsão de estoque, `PREVISAO_MAP`): item sem previsão de chegada fica fora da sugestão
  (aumentar não evita o corte) e cada item do saldo leva o selo "chega DD/MM"/"sem previsão". O
  mínimo vem da API pela UF da ficha de CNPJ (`routes/lib/saldoMinimo.js`; sem ficha = R$ 300).
  **Prazo: 90 dias** (usuário) — o saldo é cancelado quando o pedido passa de 90 dias, contados da
  implantação (`prazoSaldoCarteira`): o cabeçalho "Não faturado" mostra "até DD/MM" (com os dias
  quando faltam 15 ou menos) e, passado o prazo, avisa que já deve ter sido cancelado no lugar da
  sugestão. Saldo abaixo do mínimo pode ser cortado antes: no e-mail de 29/09/2026 havia pedido de
  18/09 cancelado por "Abaixo R$300,00".

- **Aviso de cancelamento do saldo pelo e-mail** (10/2026): o "Cancelamento saldo em carteira DD.MM.AAAA"
  vem das assistentes comerciais (thamiris.sabino@, paloma.mantovani@, atendimento01@, bianca.pereira@cortag.com — desde
  26/10/2026 vale **qualquer endereço @cortag.com** (`'@cortag.com'` em `REMETENTE_DO_TIPO.cancelamento`, `routes/lib/emailCortag.js`,
  e em `CONFIG.mensagens` do script): o aviso da bianca, assistente nova fora da lista, não entrou no app),
  com uma **tabela HTML** no corpo (Cod. Cliente, Nr. Pedido, Item, Descrição, O.C., Motivo, Qt./Vl. Pendente;
  o texto puro do Gmail junta as células, por isso o script manda o HTML, enxuto antes do corte de 300 mil
  letras). Correção do usuário: **é o aviso final antes do corte, uma chance de vender mais** — o vendedor
  responde "alterar para N unidades" (copiando o atendimento01, que reabre o pedido). Decisões: **selo no
  pedido + faixa no card do cliente + push**. Tabela `avisos_cancelamento_saldo` (um por item; aviso mais
  velho não passa por cima); vale **15 dias** ou até o item sair faturado **depois** do dia do aviso
  (`sqlAvisoCancelamentoAtivo`, `routes/lib/cancelamentoSaldo.js`). Também sai quando um relatório oficial
  importado **depois** do aviso (`import_log`, rota `pedidos-oficiais/importar`) não traz mais o item em carteira:
  o saldo já foi cortado (10/2026: 6 dos 7 avisos de 13/10 já tinham sumido da carteira no relatório de 14/10 e
  seguiam em "Saldo a cancelar" com "Pedir aumento" por 15 dias). Selo (`renderSeloCancelamento`,
  `index.html`): com motivo "Abaixo R$ X" (o mínimo vem do próprio motivo), quanto falta e a quantidade que
  completa, no múltiplo da embalagem (1 código: só ele; 2+: qualquer um; sem previsão de chegada fica fora),
  e **"✉ Pedir aumento por e-mail"** (mailto pra assistente, cc atendimento01, assunto "Re: Cancelamento…",
  a sugestão de menor acréscimo no formato que o vendedor já usava). Outros motivos ("Sem previsão", 90 dias,
  à vista): só lista, "aumentar não evita". Faixa laranja no Pedido/Levantamento pelo `/sync` (`cancelamentos`),
  tocar abre os pedidos do cliente. Um push por e-mail ("Saldo de N pedidos vai ser cancelado"); o mesmo
  aviso reenviado (já veio 3 vezes em 1 min) não avisa de novo; respostas (RES:/Re:/Fwd:) ficam de fora.
  Desde 11/2026 (auditoria) o aviso é gravado em lote (`receberCancelamentoSaldo`: 1 SELECT + 1 `INSERT ... FROM UNNEST` + 1 consulta
  dos nomes; eram 2 por item + 1 por cliente, e uma queda no meio gravava pela metade); item repetido no e-mail = vale a última linha.
  **O script do Gmail precisa ser colado de novo** no Apps Script. O 1º aviso real (13/10/2026) chegou 30 s depois do
  merge, o servidor ainda velho respondeu "E-mail não reconhecido" (422) e o script marcou "Falhou" pra sempre (gravado
  via SQL a partir do e-mail): agora e-mail não reconhecido em `/mensagem` responde **503** e o script tenta de novo por ~1 h.
  - **Bloco "⚠ Saldo a cancelar"** no topo de "Pra cuidar" da aba Clientes (`renderCancelamentos`, `index.html`):
    todos os avisos ainda valendo, um por pedido, montados da cópia local do `/sync` (sem rota própria, funciona
    sem internet). Decisões do usuário: primeiro "Dá pra salvar aumentando" (quem falta menos primeiro), depois,
    apagados, "Aumentar não resolve" (também aparecem); botões Abrir cliente (pedidos dele), ✉ Pedir aumento
    (o mesmo e-mail do selo) e **WhatsApp** (só com WhatsApp do comprador; texto com o saldo e as opções de
    aumento). Tocar no WhatsApp **marca** o pedido; o ✉ só marca depois de o vendedor responder "Enviei" à pergunta que
    aparece ao voltar pro app (decisão do usuário: o mailto não diz se o e-mail saiu, `perguntarSeEnviouEmail`) ("✉ aumento pedido em DD/MM · 💬 cliente avisado em
    DD/MM", também no selo) e ele vai pro fim da seção, sem sair da lista; a marca fica no aparelho
    (`cortagCancelamentoMarcas_v1`, por pedido + data do aviso). Quem está no bloco sai de "Visitas × compras".

- **Abrir ocorrência no Pós-Vendas** (10/2026, a partir do e-mail "ABERTURA DE OCORRÊNCIAS - PADRÃO ENVIO DE E-MAILS" do
  Pós-Vendas, vendas@cortag.com, 19/10/2026; mockups "Cortag · Abrir ocorrência", opção "A"). Botão **"Abrir ocorrência"** só no card
  do pedido oficial **com NF** (aba Clientes › Pedidos oficiais). Assistente em 4 passos + revisão (`abrirOcorrencia`/`renderOcorrencia`,
  `index.html`): dados da compra já preenchidos (NF, cliente, contato do comprador, e-mail comercial, CNPJ, transportadora; NF de
  devolução opcional), tipo (os 7 do e-mail; defeito vai pra Assistência Técnica), itens da NF com quantidade afetada (só nos tipos
  por item; "Faltando volumes" pede volumes NF × recebidos e carta de correção, "Atraso" a previsão), descrição com frases prontas,
  data, fotos/documentos por espaço (NF sempre; produto, caixa, caixa master e etiqueta obrigatórios nos tipos com produto; CTe
  opcional) e ressarcimento em botões (opção da tela "B"). Decisões do usuário: **e-mail pelo compartilhar do celular** com as fotos
  **no tamanho original** (padrão do Gmail; o mailto não leva anexo; "Só o texto" abre o e-mail sem fotos); **destinatário em campo
  livre** (depende da assistente; lembra o último, `cortagOcorrenciaPara_v1`, e é copiado ao tocar em Enviar pra colar no "Para";
  sem último usado vem o Pós-Vendas do quadro de atendimento, `OC_POSVENDAS_EMAIL` = posvendas03@cortag.com, que fica de atalho);
  **checklist incompleto só avisa**; texto do e-mail **sem os títulos "Etapa 1, 2…"**; **rascunho com as fotos no aparelho**
  (IndexedDB `cortag-ocorrencias`, chaves em `cortagOcorrenciaRascunhos_v1`, botão vira "Continuar ocorrência"; apagado no logout);
  o selo **"⚠ Ocorrência aberta"** (tabela `ocorrencias_pos_venda`, `routes/ocorrencias.js`, vem em `GET /api/pedidos-oficiais/:id`
  como `ocorrencias`) **todos os vendedores veem** e só é gravado quando o vendedor responde **"Enviei"** ao voltar pro app (mesmo
  jeito do "Pedir aumento"); pela fila offline com `id_envio` (enviada sem internet fica em `cortagOcorrenciasLocais_v1` até o
  servidor devolver). **"Marcar resolvida"** guarda só a data ("resolvida em DD/MM", some depois de 120 dias; "reabrir" desfaz).
  - **"Enviei" sem o e-mail ter saído** (PR #403, 11/2026, caso real: o vendedor respondeu "Enviei", o Gmail não enviou e o app
    já tinha apagado o rascunho com as fotos): o rascunho **fica no aparelho** depois do "Enviei" (`cortagOcorrenciaEnviadas_v1`), o
    botão vira **"Reenviar ocorrência"** e a revisão avisa "marcada como enviada em DD/MM". Todo envio do mesmo rascunho usa o mesmo
    `id_envio` (`oc.idEnvio`; o servidor faz `ON CONFLICT DO NOTHING`, sem 2º selo) e rascunho novo adota o `id_envio` da ocorrência
    ainda aberta da mesma NF (`adotarOcorrenciaAberta`, refeito ao trocar a NF). A cópia sai ao marcar resolvida (aqui ou, vista no
    servidor, por outro vendedor), em "Apagar do aparelho" ou no logout. No compartilhar a pergunta "Enviou?" só vem depois de escolher
    o app (`semTempo`: o tempo fixo de 3 s a punha por baixo da folha de compartilhar) e pede pra conferir em "Enviados".
  - **No computador** (PR #404, `ocNoComputador` = `hover: hover` e `pointer: fine`): o compartilhar do Windows não oferece o Gmail da
    web e o e-mail não saía. A revisão troca o compartilhar por **"Abrir no Gmail"** (`mail.google.com/mail/?view=cm` numa aba nova,
    com destinatário, assunto e texto), **"Baixar os anexos"** (`NF<nº>-<espaço>.ext`, um por vez, pra arrastar pro e-mail) e "Outro
    app de e-mail" (mailto). A pergunta vem ao voltar pra aba do app; aba que não abriu = aviso de pop-up bloqueado. Celular sem mudança.

- **Reabrir pedido salvo pra alterar** (10/2026): o cliente pedia pra mudar quantidade ou incluir
  produto num pedido já fechado e o vendedor fechava outro (vários pedidos do mesmo cliente, mais um
  CSV). Agora o pedido reabre no orçamento e "Finalizar pedido" vira **"Atualizar pedido"**, que troca
  os itens do **mesmo** pedido (`PATCH /api/pedidos/:id`, `routes/pedidos.js`; mantém id, cliente e
  `data_pedido`, marca `atualizado_em`; só autor/admin, só `origem = 'app'`). Três portas: botão
  **🧾 Pedidos** no card do cliente (aba Pedido), link "Abrir pedido salvo ou arquivo CSV" no
  orçamento e **abrir o arquivo CSV** do pedido — o app acha de qual pedido ele é pelos mesmos
  produtos/quantidades, pelo nome do arquivo (`Pedido-NomeDDMMAA-HHMMSS.csv` da cópia do Drive, ±10
  min; `NomeDDMMAA.csv` do Compartilhar, único do dia) ou, se ele foi mexido fora do app, pergunta
  quando metade ou mais dos produtos bate; sem pedido correspondente, os itens entram como pedido
  novo. Pedido **recém-finalizado já fica aberto** pra edição (finalizar de novo não duplica) — **também o
  feito sem internet** (10/2026, relato do usuário: duplicava): ainda sem número, ele fica aberto pelo
  `id_envio` e "Atualizar pedido" manda o mesmo `id_envio` com os itens novos (o servidor troca os itens do
  mesmo pedido); a versão anterior ainda na fila sai dela (vale também pro PATCH); quando a fila envia, o
  pedido aberto ganha o número. O pedido ainda na fila aparece na lista 🧾 Pedidos ("ainda não enviado") e é
  reconhecido ao abrir o CSV dele (`pedidosPendentesDaFila`), mesmo depois de "Pedido novo"; a alteração
  de pedido já numerado ainda na fila aparece por cima dele ("alteração ainda não enviada",
  `todosPedidosSalvos`), e o que a fila envia entra na lista do aparelho na hora
  (`registrarEnvioNaListaDePedidos`); alteração descartada por ser mais velha avisa na fila. A versão
  anterior só sai da fila depois que a nova é aceita ou entra nela. `pedidos.versao_app` (hora do toque já
  no relógio do servidor, `horaDoPedidoDoApp` — não o relógio do aparelho) impede que uma versão mais velha
  chegando atrasada (outro aparelho, envio em andamento) apague a mais nova; o app avisa quando a alteração
  não foi aplicada por isso (`versao_antiga`). Os **itens são comparados antes da versão**
  (`compararComGravado`): a versão carrega a demora daquele envio, e o reenvio da mesma versão que chegava
  mais rápido que o 1º voltava como "versão antiga" (aviso falso, lista do aparelho com os itens de antes);
  mesmos itens e mesmo contexto = sucesso sem regravar (só o prazo/canal mudou = grava), e a versão gravada
  só sobe. Versão com hora mandada mas não confiável (relógio do aparelho mudou no meio, mais de 30 dias na
  fila) não passa por cima de uma gravada; app antigo, sem hora nenhuma, aplica como antes. O pedido gravado cuja
  resposta se perdeu (POST ainda na fila) aparece na lista junto do pedido do servidor pelo `id_envio`
  (`GET /salvos` devolve), com a versão da fila por cima, e alterar ele tira esse POST da fila. Envios com o mesmo `id_envio` passam um de cada vez
  (`pg_advisory_xact_lock`);
  limpar o orçamento, trocar/limpar o cliente ou "Pedido novo" desligam. O pedido grava o
  `contexto` do orçamento (estado, canal, classificatório, prazo, descontos e preço editado por
  item) pra reabrir com os mesmos preços — os gravados antes disso reabrem pela tabela atual. Lista
  (`GET /api/pedidos/salvos`, 120 dias, só os do vendedor) guardada no aparelho
  (`cortagPedidosSalvos_v1`) e alteração pela fila offline: funciona sem internet na loja. Estado
  da edição em `cortagPedidoEditando_v1`. A cópia CSV no Drive da alteração sai com `-alterado`
  no nome.

- **Nome do arquivo CSV escolhido por cliente** (10/2026): o CSV usava só a 1ª palavra do cliente e
  "DEPOSITO", "COMERCIAL", "CASA"… são comuns no ramo — vários clientes viravam `Deposito260926.csv`.
  A janela "Salvar orçamento em CSV" agora edita o **nome do arquivo** (texto livre vira
  `DepositoSaoJose`, só letras e números, com prévia do nome final), com sugestões tiradas do nome do
  cliente (`sugestoesNomeArquivo`: 1ª palavra, até a 2ª palavra de verdade, nome inteiro, 1ª + última,
  1ª + código do ERP) e **"Usar sempre esse nome pra este cliente"** (marcado). O nome fica **no
  servidor** (`clientes.nome_arquivo`/`nome_arquivo_em`, `PUT /api/clientes/:id/nome-arquivo`, qualquer
  usuário logado; vazio = 1ª palavra) e vem no `/api/clientes/sync`, então vale em todos os aparelhos e
  sem internet. Troca feita offline vai pela fila e fica pendente no aparelho
  (`cortagNomeArquivoCliente_v1`, `{nome, em}`) até o servidor confirmar; vale a mais nova entre ela e
  a do servidor. O nome vale também pra cópia do pedido no Drive e é reconhecido ao abrir o CSV de
  volta (`pedidoPeloNomeDoArquivo`).

- **WhatsApp do comprador** (10/2026, 1º passo das ideias de WhatsApp — cards de promoção e combos ficaram
  pra depois): linha no card do cliente (Pedido e Levantamento) "＋ WhatsApp do comprador" abre uma janela pra
  digitar/colar o número ou **escolher dos contatos do celular** (Contact Picker, `navigator.contacts.select` —
  só Chrome do Android; no iPhone o navegador não tem, a janela explica copiar/colar). Contatos do Google pela
  API People foram descartados: escopo sensível (verificação do Google, tela de "app não verificado") e no
  Android os contatos do Google já aparecem no seletor. O telefone da ficha de CNPJ entra só como sugestão
  (costuma ser fixo/contador). Grava em `clientes.whatsapp_comprador` (55+DDD+número)/`_nome`/`_em`
  (`PUT /api/clientes/:id/whatsapp`, qualquer usuário logado), vem no `/sync` junto com `telefone_ficha` e
  segue o padrão do nome do arquivo (pendência em `cortagWhatsComprador_v1`, fila offline, vale a mais nova).
  Com número, **"Texto" do compartilhar do orçamento abre direto a conversa** (`wa.me/<num>?text=`), com
  "mandar pra outro contato" na folha; sem internet (`navigator.onLine`) cai no compartilhar normal (o wa.me no
  iPhone abre uma página antes do app). **Imagem/PDF/CSV não dá pra mandar direto**: o navegador só compartilha
  arquivo pelo compartilhar do celular, que sempre pede o contato — o wa.me só leva texto.

- **CSV vai direto pro WhatsApp** (10/2026): relato de vendedor — o CSV "só salvava no aparelho" e depois
  ele tinha que procurar o arquivo pra mandar. Causas: com Google Drive conectado o CSV ia só pro Drive, sem
  oferecer o compartilhar; se o Drive falhava (loja sem internet), o compartilhar saía tarde demais (o
  navegador só deixa compartilhar logo depois de um toque) e o arquivo baixava sem aviso; fechar a janela
  de compartilhar também baixava. Agora todo CSV (orçamento, levantamento, pedidos do período) abre a
  janela `abrirEnvioCsv` (`index.html`): **"Enviar no WhatsApp / Compartilhar"** (principal, o `share` sai
  direto do toque no botão) ou **"Salvar no aparelho"** (escolhe a pasta onde o navegador deixa); a cópia
  do Drive vai em segundo plano e o resultado aparece na própria janela. Fechar o compartilhar volta pra
  janela, sem baixar. Navegador sem compartilhar de arquivo: só "Salvar", com a dica de anexar pelo
  WhatsApp (📎 › Documento). Pedido do usuário junto: **"Finalizar/Atualizar pedido" abre a mesma janela**
  ("Enviar o CSV do pedido agora?", "Agora não" fecha) no lugar do toast, com o mesmo arquivo/nome da
  cópia do Drive (`Pedido-NomeDDMMAA-HHMMSS.csv`, reconhecido ao abrir o CSV de volta).

- **Recompra da semana** (10/2026): o cliente tem um ritmo de compra e o vendedor quer oferecer na
  hora certa. Bloco recolhível no **topo da aba Clientes** com quem está **atrasado** (passou da data
  prevista; "fora do ritmo" quando o atraso passa de 1,5x o ritmo) ou com compra prevista nos
  **próximos 7 dias** (`GET /api/recompra`, `routes/recompra.js`; cálculo puro em
  `routes/lib/ritmoCompra.js`). Decisões do usuário (entrevista): ritmo do **cliente** (data) **e** de
  cada **produto** (o que entra na proposta); **12 meses**, mínimo **3 compras** (menos que isso fica fora);
  ritmo = **mediana** dos intervalos; **por CNPJ** (filiais não se somam); **"Montar proposta"** troca o
  orçamento pelos produtos que vencem até a compra prevista (+7 dias), na **mediana das 3 últimas
  compras** (arredondada pra cima no múltiplo da embalagem) — sem nenhum, os que vieram em 2 das 3
  últimas compras; sai da lista quando **compra** ou com **"Já falei"** (7 dias, no servidor em
  `recompra_adiamentos`, pela fila offline sem internet). Escolhas técnicas: compra = **entrada do
  pedido** (implantação, carteira + faturado, sem série de 7 dígitos) + app sem contar em dobro;
  pedido a menos de 7 dias do anterior entra na mesma compra, que dura no máximo 14 dias (sem o teto, quem compra toda semana virava uma compra no ano; contando só do 1º pedido, o complemento 8 dias depois partia a compra do cliente mensal — achados do `revisor-cortag`); a previsão conta do 1º pedido da última compra (mesma régua do ritmo), no mínimo 8 dias depois do último pedido (quem acabou de pedir sai da lista, mesmo com o pedido emendado na compra anterior; contar do último pedido empurrava a previsão de todo cliente com complemento), e a "última compra" mostrada é o último pedido dela; a quantidade proposta é a mediana do que veio em cada compra do cliente (a compra do produto, juntada à parte, pode atravessar duas dele). Lista guardada no aparelho (`cortagRecompra_v1`) e
  refeita pela data de hoje sem internet. Em 04/10/2026: 163 clientes com ritmo, ~54 na lista. A
  lista depende de importar o relatório em dia (pedido ainda não importado parece atraso) — por isso
  o bloco mostra "pedidos do ERP até DD/MM". É a primeira peça do painel de "oportunidades do dia".

- **Avisos de importação no celular** (10/2026): quando um relatório ou tabela é importado, todos os
  usuários ficam sabendo. Decisões do usuário (entrevista): **push no celular + aviso no app**; avisam
  **relatório oficial, catálogo de preços, previsão de estoque, Classificatório e objetivos
  trimestrais** (não a sincronização automática de produtos); mensagem **curta, só o que foi
  importado** ("Relatório oficial atualizado · Pedidos até 03/10"); **todos recebem, inclusive quem
  importou**; tocar no push abre a **lista de novidades**; reimportação do mesmo tipo em **até 30 min
  substitui** o aviso (mesma linha em `novidades`, mesma `tag` no celular, sem tocar de novo); push só
  em **dias úteis, 7h–20h** de Brasília (fora disso, sai no próximo dia útil às 7h; feriado não conta);
  no app, **faixa abaixo das abas** "🔔 N novidades · Relatório, Preços" só quando há não lidas
  (vistas por usuário, `usuarios.novidades_vistas_ate`, valem em todos os aparelhos). Equipe usa
  Android e iPhone: no iPhone o push só funciona com o app na Tela de Início (iOS 16.4+) — o app mostra
  o passo a passo no lugar do botão. "Ativar avisos no celular" fica na lista e no Painel (⚙), com
  "Enviar teste"; sair do app cancela o push do aparelho. Código: `routes/lib/novidades.js` (janela de
  horário, envio, `avisarImportacao` chamado no fim de cada importação — nunca derruba a importação),
  `routes/novidades.js`, handlers `push`/`notificationclick` no `sw.js`, tabelas `novidades` e
  `push_inscricoes`. O servidor só faz POST pra endpoints dos serviços de push dos navegadores
  (`HOSTS_PUSH`). Chave VAPID cadastrada no Render em 04/10/2026 (`VAPID_*`, assunto =
  URL do Render); trocar a chave obriga todo mundo a ativar de novo. Plano free do Render dorme: o push
  agendado pras 7h sai quando o servidor acordar.

- **Importação automática dos relatórios pelo Gmail** (10/2026): os relatórios chegam por e-mail no
  **russo2055@gmail.com** e eram baixados e importados à mão no Painel. Agora um **script do Google
  (Apps Script) na própria conta** (`scripts/gmail-importacao/Codigo.gs`, instalação em
  `docs/IMPORTACAO-EMAIL.md`) olha o e-mail **a cada 15 min** e manda só os anexos conhecidos pro
  servidor (`POST /api/importacao-email/arquivo`, chave `IMPORTACAO_EMAIL_CHAVE` no cabeçalho, conferida
  antes de ler o corpo) — o servidor nunca recebe acesso à caixa. Descartados: webhook do Gmail via
  Pub/Sub (autorização de leitura de e-mail expira em 7 dias numa conta @gmail.com sem auditoria paga
  do Google), IMAP com senha de app (caixa inteira no Render) e serviço de e-mail de entrada (relatório
  passando por terceiro). **Só e-mail autenticado** (10/2026, achado do `revisor-cortag`: o "De:"
  se falsificava pelo nome de exibição e o repositório é público): o script compara o endereço
  exato e exige `dmarc=pass`/`dkim=pass` do domínio no `Authentication-Results` do Gmail (senão
  marca "Cortag/Nao autenticado"); o servidor confere o remetente de cada tipo
  (`REMETENTE_DO_TIPO`, `routes/lib/emailCortag.js`). Anexos (conferidos no Gmail em 04/10/2026): de **noreply@cortag.com.br**,
  Carteira/Faturamento `Repres-*.xlsx` **todo dia ~3h** (inclusive fim de semana), Classificatório
  `DD.MM.AAAA_..._Classificatorio.xlsx` e itens em falta `ESCE007-*.xlsx` (= previsão de estoque); de
  **vendas@cortag.com**, `... LISTA PADRÃO ... SUL SUDESTE ... .xlsx` (outras planilhas da vendas@ —
  Black Friday, Trade News — ficam de fora). Objetivos trimestrais não chegam por e-mail (continuam no
  Painel). Decisões do usuário: **publica direto**, inclusive preços; arquivo recusado **só ganha o
  marcador "Cortag/Falhou"** no Gmail (sem aviso no app); o relatório diário gera **push todo dia útil
  às 7h** (os do fim de semana não se acumulam: novidade nova do mesmo tipo tira da fila o push
  pendente). O script importa **do mais antigo pro mais novo** (errata da Lista de Preços não é
  sobrescrita pela anterior) e guarda os IDs de mensagem já tratados; o servidor ignora arquivo
  repetido pelo hash (`importacoes_email`, que também alimenta a linha "Importação por e-mail" do
  status do Painel). Pra isso a **leitura das planilhas saiu do `index.html` pro `importadores.js`**
  (raiz, carregado por `<script src>` e por `require`) e as rotas de importação viraram funções
  reaproveitáveis (`importarRelatorioOficial`, `importarCatalogoPrecos`, `importarPrevisaoEstoque`,
  `importarClassificatorioErp`, que devolvem `{ status, json }`) — **mudança na leitura de planilha é
  feita só no `importadores.js`**, vale pros dois caminhos. Chave cadastrada no Render em 04/10/2026. Na 1ª execução
  (04/10/2026, 7 dias de atraso) cada relatório levou ~1 min e o Classificatório ~2,5 min no servidor
  (as importações fazem uma consulta por cliente, e o Render fica em Oregon e o Supabase em São Paulo)
  e o Google cortou a execução nos 6 min — por isso o script salva o progresso a cada e-mail e não
  começa arquivo novo depois de 3 min. **Importações em lote (10/2026):** o relatório oficial (863 → 16
  consultas pra 250 clientes), a planilha Classificatório (734 → 11), objetivos trimestrais e a Curva ABC
  carregam os clientes/matrizes numa consulta (nome normalizado no próprio Postgres, mesma expressão do
  `clientMatcher`), refazem as decisões em memória na ordem do arquivo e gravam com `UNNEST` — uma rodada
  por vez que o mesmo cliente aparece. Conferido contra o código antigo num Postgres local: estado
  idêntico (só o desempate entre clientes com o mesmo nome, antes ao acaso do `LIMIT 1`, agora é o de
  menor id). **Lista de Preços pelo e-mail** que tiraria mais de 5% dos códigos do catálogo é recusada
  ("Cortag/Falhou"); pelo Painel continua sem trava. **Relatório oficial mais antigo que o já importado**
  (`configuracoes.relatorio_oficial_mais_novo` = maior implantação/faturamento das linhas de pedido, até
  hoje; os pendentes à vista não contam) grava só as linhas faturadas e as descrições e apaga o saldo do
  que aparece faturado: não grava carteira nem troca as listas à vista e não gera novidade; a resposta
  traz `relatorioAntigo`/`aviso`. Planilha só com as abas de pagamento nunca é "antiga".

- **Pedido bloqueado e à vista pelo e-mail** (10/2026): dois e-mails da noreply@cortag.com.br **sem
  planilha** — o script do Gmail manda assunto + texto (`POST /api/importacao-email/mensagem`, mesma
  chave; leitura em `routes/lib/emailCortag.js`, conferida nos e-mails reais de 09/2026). Decisões do
  usuário (entrevista):
  - **Pedido Bloqueado** ("Pedido 00677375 foi bloqueado… Cliente: 22236 … Motivo: 02-Rejeitado/Limite
    Crédito"): **push no horário comercial + selo**. Selo "⛔ Bloqueado · Limite Crédito · desde DD/MM"
    no pedido do histórico do cliente (card próprio se o pedido ainda não veio no relatório) e faixa
    vermelha no card do cliente no Pedido e no Levantamento (vem no `/api/clientes/sync`, funciona
    offline). **Some quando o pedido aparece faturado** no relatório; sem isso, em 30 dias
    (`sqlBloqueioAtivo`, `routes/lib/pedidosBloqueados.js`). Tabela `pedidos_bloqueados`.
  - **Pedido de Venda à Vista** ("Boa tarde, CLIENTE, segue anexo pedido de venda No.00677304 Valor R$
    2.410,03, aguardando O pagamento…"): **selo + push**. Entra em `pedidos_pendentes_pagamento` (o
    mesmo selo "À vista · aguardando pagamento" da aba do relatório) no mesmo dia; o relatório da
    madrugada continua sendo a foto oficial (sumiu da aba = pago), e e-mail mais velho que o último
    relatório importado é ignorado. Cliente pelo pedido no relatório ou pelo nome (`acharClientePorNome`).
  - Cada pedido é um aviso próprio (`porPedido` em `routes/lib/novidades.js`: não junta nem substitui o
    anterior do mesmo tipo). E-mail com mais de 2 dias grava o selo sem push (1ª rodada do script).

- **Botão "Waze" no card do cliente** (10/2026, pedido do usuário): no Pedido e no Levantamento, entre
  Ficha e Pedidos, abre a rota até a loja (`abrirWazeCliente`, `index.html`; link `waze.com/ul`, que no
  celular abre o app). Destino: a posição gravada ao salvar o levantamento (`clientes.latitude`/
  `longitude`, exata) ou, sem ela, o endereço da ficha de CNPJ. Os dois vêm no `/api/clientes/sync`, então
  o botão funciona sem internet (o Waze é que precisa de rede pra rota). Sem ficha e sem posição, o botão
  não aparece. **A coluna `logradouro` da ficha vem sem o tipo** ("COLOMBO"); o tipo ("AVENIDA") só está
  em `dados_brutos->'endereco'->>'tipoLogradouro'` (radar-cnpj e BrasilAPI), e sem ele o Waze não acha a
  rua — o endereço montado é "AVENIDA COLOMBO, 7266, MARINGA - PR" (número "S/N"/"0" fica fora). A tela
  da Ficha cadastral ganhou "Abrir no Waze" pelo endereço. Em 10/2026: 291 clientes com ficha, 6 com GPS.

- **Clientes perto de mim + rota no Google Maps** (10/2026, itens 1 e 2 da conversa sobre "camada no
  Google Maps com os clientes"): só 6 clientes tinham GPS, então primeiro a **posição aproximada pelo
  endereço da ficha de CNPJ** — o servidor consulta sozinho o **Nominatim/OpenStreetMap** de madrugada
  (`routes/lib/geocodificacao.js`, mesmo molde do preenchimento de fichas: 01h–06h, máx. 150/noite, 1 a
  cada 2 s, User-Agent do app; `GEOCODIFICACAO_DESLIGADA=1` desliga). Escolhido no lugar do geocodificador
  do Google porque deixa guardar o resultado e usar fora de mapa do Google, sem chave nem cartão. Só
  clientes **sem GPS** com rua e município na ficha; resultado em `cliente_geocodificacao`, que guarda o
  endereço consultado (`sqlChaveEndereco`): ficha com endereço novo consulta de novo e a posição velha
  some do `/sync`. Aceita só rua ou prédio (`place_rank` ≥ 26) do mesmo município, dentro do Brasil. Cada cliente tenta até 4 buscas, parando na primeira que acha (1,1 s entre elas): como está na ficha, abreviações por extenso (`expandirAbreviacoes`: PRES, GOV., DR, PION…), sem o número e busca livre "rua, cidade, UF" — na 1ª passada (10–11/10/2026) só a 1ª existia e 64 de 296 não foram achados, quase todos por abreviação ou número. **No
  Brasil o OSM quase nunca tem o número**: a posição costuma ser um ponto da rua (`nivel = 'rua'`), que em
  avenida longa fica a quilômetros da loja — por isso aparece "aprox." e serve pra "quem está perto", não
  pra navegar. O GPS do levantamento sempre vale mais. **Posição pelo número** (10/2026, PR
  #234): quando o Nominatim só acha a rua, o servidor pede ao **Overpass** (mesma base do OSM) os outros
  endereços com número e o traçado da rua com o mesmo nome (`address.road` do Nominatim), num raio de 6 km do
  ponto da rua, e calcula onde fica o número da loja (`routes/lib/posicaoPeloNumero.js`): entre dois números
  (pelo traçado; em reta se o traçado não liga os dois) ou de um lado só (dois números a 100+ de distância dão
  a direção e os metros por número - no norte do PR quase sempre ~1 m). `nivel` **'interpolado'** (erro
  mediano ~20-30 m; o app trata como 'numero') ou **'estimado'** (mais longe dos números conhecidos, ~50-90 m;
  aproximado no app, "estimada pelo número da ficha"). Medido deixando de fora cada endereço do OSM das 103
  cidades da carteira; caso real da DEPEL (Av. Brasil, Maringá): ponto da rua a 3,6 km, calculado a 8 m. Em
  10/2026 cobria só ~27 das 234 lojas "só pela rua" (no interior a rua quase nunca tem número no OSM) - cresce
  conforme o OSM ganha endereços: 'rua'/'estimado' tentam de novo a cada 60 dias (`numero_tentado_em`);
  Overpass fora do ar não para a noite: na 1ª falha ele não é mais chamado até o dia seguinte, as lojas ficam
  com a rua e voltam; 3 noites seguidas falhando pra mesma loja = espera os 60 dias. Nova tentativa nunca troca
  a posição por nível pior (rua < estimado < interpolado < numero). Endereço com `addr:city` de outro município
  (conurbação Maringá/Sarandi/Paiçandu) fica de fora; o nome da rua vai cru (`namedetails`). Descartados antes: GeoNames (no Brasil
  só CEP por município, sem rua), BrasilAPI CEP V2 (devolveu o centro da cidade pros dois CEPs testados),
  IBGE CNAE (é tabela de atividades, sem endereço). Linha "Posição das lojas" no card de status do
  Painel (com "N pelo número"). A rota no Google Maps manda coordenada só pra loja com GPS; o resto vai pelo
  endereço por extenso. Na tela: bloco recolhível **"📍 Clientes perto de mim"** na aba Clientes, abaixo da Recompra da
  semana — distância em linha reta da posição do celular (500 m / 2 km / 10 km), cidade, "aprox.",
  última compra e selo de recompra (da lista da Recompra guardada no aparelho), Abrir cliente e Waze;
  funciona sem internet (tudo vem no `/sync`). Marcar lojas (até 10) e **"Montar rota no Google Maps"**:
  link `google.com/maps/dir/?api=1` sem `origin` (sai da posição atual), paradas na ordem do vizinho mais
  próximo + 2-opt, cada uma pelo GPS ou, sem ele, pelo **endereço por extenso** (o Google acha o número;
  a posição aproximada não). O Waze não aceita várias paradas por link. No navegador do celular sem o
  app Google Maps o link pode aceitar menos paradas.

- **"💤 Para reativar" pelo Relatório de Clientes Sem Compra** (10/2026, pedido do usuário: "tenho um arquivo de
  clientes inativos, quero buscar vendas"). O ERP manda **todo dia 2** (noreply@cortag.com.br, assunto "Relatório de
  Clientes Sem Compra"; uma vez em 07/2026 veio como "Base de Clientes x Compra", mesmo layout + 2 colunas) uma planilha
  (aba "Clientes", 3 linhas de título com "Data:"/"Periodo Analisado:", cabeçalho, linhas de total no fim — conferida
  nos arquivos reais de 02/10 e 08/07/2026) com **todo cliente do representante que comprou nos 12 meses**: código,
  CNPJ, "Meses sem Compra", "Mes Ultima Compra" (data do dia 1º, "Sep-26"), faturamento 12 meses, cidade, telefone.
  **Quem não compra há mais de 12 meses não vem**. O anexo chega com **nome cortado e sem extensão** — o script do
  Gmail reconhece pelo **assunto** (`CONFIG.porAssunto`) e manda como `ClientesSemCompra_AAAA-MM-DD.xlsx`. Leitura em
  `lerClientesSemCompra` (`importadores.js`, Painel e e-mail); gravação/lista em `routes/reativacao.js` (foto do
  último relatório em `clientes_sem_compra`; relatório mais antigo que o importado é ignorado). Em 02/10/2026: 296
  clientes, todos já no app pelo código (achado pelo CNPJ ganha o código; **não cria cliente** — sem casar por nome
  criaria duplicado, achado do `revisor-cortag`; importar pelo Painel é só admin), 88 de 3–5 meses e 53
  de 6–12 (bate com o rodapé do relatório); ~105 clientes com código fora dele = mais de 12 meses. Faixas pelas
  **cores do ERP**: 🟡 3–5, 🔴 6–12, 💤 mais de 12 (com código, fora do relatório, última compra conhecida antes do
  período — valor = o que faturou no último ano em que comprou). Meses **recontados pelo mês de hoje** (mesma conta do
  ERP: relatório de 02/10, compra em setembro = 1) e pela **compra mais nova que o app conhece** (entrada pela
  implantação sem a série de 7 dígitos + pedido do app): quem pede sai da lista na hora. Tela: bloco recolhível **"💤 Para reativar"** na aba
  Clientes, abaixo de "Perto de mim" (quem comprava mais primeiro, filtro de cidade, Abrir cliente / Ligar / **Já
  falei** 30 dias / **Não reativar** até comprar de novo — `reativacao_adiamentos`, fila offline); **faixa** "🟡 Sem
  comprar há N meses · última compra · valor" no card do cliente (Pedido/Levantamento, `clienteReativar`) e selo em
  "Perto de mim" ("💤 N sem comprar há 3+ meses" no resumo). Lista guardada no aparelho (`cortagReativar_v1`). Aviso:
  uma novidade/push por relatório ("N para reativar"), nenhum por cliente. **O script do Gmail precisa ser colado de
  novo no Apps Script** pra pegar esse e-mail.

- **"💰 Inadimplência" pelo Relatório de Inadimplência** (10/2026, pedido do usuário logo depois do "Para
  reativar"). E-mail da noreply@cortag.com.br "Previa Relatório de Inadimplência Período DD/MM/AAAA a DD/MM/AAAA",
  **sem dia fixo** (2–4 vezes por mês, às vezes repetido em minutos; o início do período varia — 01/01/2024, 2025,
  2026, até 1900), anexo **sempre `20.xlsx`** (código do representante) — o script do Gmail reconhece pelo **assunto**
  (`CONFIG.porAssunto`) e manda como `Inadimplencia_AAAA-MM-DD.xlsx`. Planilha (aba "Resumo", conferida no relatório
  real de 31/08/2026: 42 títulos, 16 clientes, R$ 58.071,79 = linha "Total:"): "Periodo:" no topo, cabeçalho na
  10ª linha (Título, Parc, Cliente = "22691 NOME", UF, Cidade, Dt Emissão, Vencimento, **Saldo Título** = o que falta
  pagar, Vl Líquido, comissão + 2 colunas sem título: uma data interna e **"COBR.TERCZ"** = em cobrança
  terceirizada). Leitura em `lerInadimplencia` (`importadores.js`); gravação/lista em `routes/inadimplencia.js`:
  **foto do último relatório** em `titulos_inadimplentes` (sumiu = pago), período mais antigo que o importado é
  ignorado, relatório sem títulos = ninguém em atraso; cliente só pelo código do ERP (não traz CNPJ; fora do app
  aparece pelo nome). Importar pelo Painel é só admin. Decisões (propostas ao usuário, sem objeção): **só alerta,
  não trava pedido** (quem bloqueia é o financeiro); faixa vermelha no card do cliente (Pedido/Levantamento,
  `clienteInadimplente`) "💰 R$ X em atraso · venceu DD/MM (N dias) · cobrança terceirizada"; bloco recolhível
  **"💰 Inadimplência"** na aba Clientes (acima de "Para reativar"), maior valor primeiro, com os títulos; um push por
  relatório ("N clientes · R$ X em atraso"). A tela **sempre mostra "posição de DD/MM"** (fim do período) e, depois
  de 15 dias, "pode já ter sido pago" — o relatório não chega em dia fixo. Lista guardada no aparelho
  (`cortagInadimplencia_v1`).

- **Contas do Salesforce: inativos de outros vendedores "pro jogo"** (10/2026, pedido do usuário a partir do relatório
  "Todas Contas - Representante" do Salesforce: nome, código do ERP, CNPJ, situação Ativo/Inativo, **"Primeiro nome do
  proprietário"** = vendedor dono da conta e data da última compra **com qualquer vendedor**). No relatório de 18/10/2026: 542
  contas (373 Sergio Luiz, 159 Rodrigo, 9 Marina/vendas internas, 1 Vilmar), 290 ativas e 252 inativas; "Ativo" = comprou nos
  últimos ~6 meses (corte entre 195 e 200 dias, com 21 exceções no próprio Salesforce). **Política da Cortag** (explicada pelo
  usuário): cliente inativo fica aberto pra qualquer vendedor - o da Russo's que para de comprar vai pra **base** do Rodrigo (outro
  representante da região) e, passado mais tempo, pra base do **telemarketing** (vendas internas da Cortag, região "VENDAS
  INTERNAS" no relatório; Marina); quem vender pede pra **ativar e transferir a conta pra sua base**. Por isso o tempo sem compra
  importa. Decisões do usuário: **os ativos de outra base não contam na carteira; os inativos (de qualquer base) estão pro jogo**; ativo de outro
  vendedor **sai das oportunidades e continua na busca**; **todos os inativos fora do app viram cliente**; os inativos aparecem
  no 💤 Para reativar, na Rota/mapa e num **placar "Recuperados"**. Importação pelo Painel (planilha ou CSV, só admin;
  `lerContasSalesforce` em `importadores.js`, `routes/contasSalesforce.js`, `POST /api/reativacao/contas-salesforce`), foto
  trocada inteira em `contas_salesforce`:
  - **Principal** = proprietário com mais contas ativas no arquivo (quem exportou). Conta **Ativa** de outro proprietário =
    `de_outro_vendedor` (`clientesDeOutroVendedor`, `routes/lib/contasSalesforce.js`): sai do Para reativar, Recompra, alertas de
    classificatório e Dashboard (contas sem comprar/ativos por canal) no servidor; `/api/visitas` manda `outro_vendedor` e o app
    tira só das listas de Visitas × compras (a linha "Sua última visita" do card continua); no app vem no `/sync` como
    `outro_vendedor` e sai de Perto de mim, Rota por cidade e mapa (`clientesDaCarteira`, `index.html`; o "Onde" da ficha do
    produto usa todos os clientes); na busca aparece "base Rodrigo · ativa". As
    vendas antigas continuam no faturamento (foram do representante). Marina (vendas internas) e Vilmar caem na mesma regra.
    Em 18/10/2026 eram 14 clientes do app marcados (10 do Rodrigo - SOLER, R$ 288 mil de histórico, ficaria no topo do Para
    reativar - e 3 da Marina). A conta com classificatório "Representante" é a da própria representação (a RUSSO'S,
    Sergio e Michel Russo, que compram amostras sob a supervisão do gestor - por isso a conta é do Vilmar): nunca é "de outro
    vendedor" nem ganha selo de base, e **sai das listas de oportunidade** como as de outra base (não é cliente pra quem se
    vende; pedido do usuário) - `clientesDeOutroVendedor` devolve 'Representação' e a busca mostra "conta da representação". Conta da **gerência** também não (Vilmar,
    gerente de vendas - o nome dele aparece sempre, como gerente regional/supervisor): o proprietário cujo primeiro nome é o do
    "Gestor" da planilha Classificatório do ERP (`cliente_classificatorio_erp.gestor`, "VILMAR HEDLER JUNIOR" em 10/2026). Vale até a próxima importação: quem voltar pra carteira precisa de um
    relatório novo.
  - **Inativa** fora do app vira cliente (código, CNPJ, nome; classificatório pela política, `classificatorioDaConta`;
    "Sem Classificatório" fica sem; `classificatorio_atualizado_em` NULL pra qualquer relatório do ERP ter prioridade; fora dos
    alertas de classificatório enquanto não comprar, `clientesInativosNoSalesforce`) - 133 em 18/10/2026, quase todos do Rodrigo parados há 3+ anos. Liga pelo código, depois
    CNPJ (o cliente ganha o código), depois nome só de cliente sem código e sem CNPJ e só se for um (filiais). Cliente sem CNPJ
    ganha o do Salesforce (CNPJ que veio como número volta com o zero da frente, `documentoNormalizado`). Situação que
    não é "Ativo"/"Inativo" (vazia, "Prospect") fica sem situação: não cria cliente nem entra no placar. A ficha de CNPJ (40/noite) e a posição pelo endereço se completam sozinhas de madrugada. Ativa de
    outro vendedor fora do app **não** vira cliente.
  - **Para reativar** usa a última compra do Salesforce junto com a do ERP/app (a mais nova): o relatório Sem Compra do ERP só
    tem os pedidos do representante (código 20). Conta Inativa no Salesforce entra mesmo com compra dentro do período do
    relatório do ERP (foi com outro vendedor). Selo **"Base Rodrigo"/"Base Telemarketing"** (`base`: `baseDaConta`, telemarketing
    pela região; correção do usuário: "não era do Rodrigo, está na base dele") + linha "vendendo, peça pra ativar e transferir pra
    sua base", junto do selo "N meses sem compra", telefone do Salesforce (`primeiroTelefone`: o 1º
    número com DDD do texto livre) com **WhatsApp** quando é celular; sem valor conhecido, quem parou há menos tempo primeiro.
  - **Placar "Recuperados"** (topo do Para reativar e "🏆 N recuperados" no cabeçalho): `reativacao_alvos` = conta Inativa no
    Salesforce desde o dia da 1ª importação em que apareceu (reimportar não muda); recuperado = pedido a partir desse dia
    (implantação no ERP sem a série de 7 dígitos, ou pedido do app); valor = entrada no ERP a partir do dia. Mês = o de hoje.
  - Sem data no arquivo: a foto vale pelo dia da importação. Em aberto: as 8 inativas que nunca compraram não entram no Para
    reativar (sem data); as 21 "Ativo" sem compra há mais de 6 meses são erro de cadastro do Salesforce.

- **Aba Clientes redesenhada** (10/2026, opção "A" escolhida pelo usuário a partir de mockups): **busca no topo**;
  abaixo dela "Recentes" (últimos 8 clientes abertos neste aparelho, `cortagClientesRecentes_v1`) e "Oportunidades de
  hoje" (`#clientesPainel`, some com cliente aberto ou texto na busca — o resultado fica logo abaixo dela). Os blocos
  Recompra, Inadimplência, Para reativar, **Classificatório** (era o link vermelho "Ver alertas de classificatório";
  agora mostra o número sem abrir, cópia em `cortagClassifAlertas_v1`) e Perto de mim usam o mesmo cabeçalho
  (`cabecalhoBloco`: ícone de traço, número em destaque, seta) com a cor de gravidade na borda (`data-cor`) e
  **um aberto por vez** (`alternarBlocoCliente`). Inadimplência com relatório de mais de 15 dias fica cinza e vai pro
  fim. Perto de mim sem localização mostra "Permitir"/"Tentar de novo" e o passo a passo Android/iPhone.

- **"Abrir levantamento" em qualquer aparelho** (10/2026, pedido do usuário: o levantamento ia pro banco mas só
  abria no celular que salvou). A janela junta a cópia do aparelho com os levantamentos da **equipe inteira dos
  últimos 30 dias** (decisões do usuário; `GET /api/levantamentos/recentes`, `routes/levantamentos.js`), com busca
  por cliente ou vendedor (sem acento, palavras em qualquer ordem) e "N de M". Tocar num que só está no servidor
  baixa os itens e guarda a cópia no aparelho; a lista fica em `cortagLevantamentosEquipe_v1` pra aparecer sem
  internet (abrir um do servidor precisa de rede). Salvar de novo grava outro levantamento (o POST nunca atualiza):
  a rota devolve só o último do mesmo cliente + vendedor + dia de Brasília. Sem repetir na janela: pelo `serverId`
  da cópia ou pelo `id_envio` (salvo sem internet). O POST passou a gravar a **quantidade de pedido** do item
  (`levantamento_itens.quantidade_pedido`; estava só no `CREATE TABLE` e o banco de produção ficou sem a
  coluna — todo levantamento salvo dava "Erro ao gravar levantamento" até 14/10/2026, quando entrou o `ALTER`): os salvos antes disso abrem em outro aparelho
  com o pedido zerado.

- **Foto do produto e card de oferta** (10/2026, 1ª parte do pedido "cards do produto com foto e preço
  promocional pra compartilhar"; mockups escolhidos pelo usuário). Decisões: foto **pelo Painel e pelo
  vendedor**, **qualquer vendedor** cadastra, card com **de/por**, **logo e contato** do vendedor; card
  **escuro quando a campanha tem "BLACK FRIDAY" no nome**, claro nas outras; telefone que cada vendedor
  preenche uma vez (fica no aparelho, `cortagVendedorTelefone_v1`). Fotos em `produto_fotos` (JPEG reduzido
  no celular, até 600 KB; `routes/produtoFotos.js`): a imagem só sai com login, o app guarda no Cache Storage
  (`cortag-fotos-v1`, que o `sw.js` não apaga) e baixa em segundo plano as dos produtos em campanha — ficha e
  card funcionam sem internet; salvar foto precisa de internet. "Usar nas variações" (mesmo `grupoDoProduto`)
  copia só pra quem ainda não tem foto (o catálogo antigo de fotos saiu por foto trocada entre produtos).
  Na ficha do produto (aba Produtos): foto, preço de/por no contexto da aba Pedido, "Enviar card",
  "+ Orçamento". O de/por vem de `ofertaDoProduto` (mesmo motor do orçamento: `clientPrice` + `avaliarCampanhas`
  + `bonusDaCampanhaNoItem`, na menor quantidade que já ganha desconto); campanha de cesta/"pedido todo" fica de
  fora e teto do pedido/% de lançamentos viram condição escrita. Preço Fixo segue `isPrecoFixoParaCanal` (só
  regra `soNoPrecoFixo` vale nele). Imagem 1080×1080 por html2canvas, pronta antes do "Enviar" (o compartilhar
  só aceita arquivo logo depois do toque).
  - **Início da aba Produtos** (PR 2): com a busca vazia, as **campanhas ativas** no canal/estado/data do contexto
    (`campanhasDaAba`; o classificatório não filtra a lista, cada produto mostra o preço do contexto; cesta e
    "pedido todo" ficam fora) e os **produtos recentes** (`cortagProdutosRecentes_v1`). Tocar abre a campanha:
    grade com foto e de/por; marcar até 6 → **card** (1) ou **encarte** (2–6, título "BLACK FRIDAY" escuro ou
    "OFERTAS", mesmo rodapé de contato).
  - **Campanhas agrupadas** (10/2026, opção "C" escolhida pelo usuário a partir de mockups): o início da aba junta
    as campanhas em cards — **Trade do mês** (a campanha mensal; agrupa pelo mês do `validoAte`, sem ele o mês de
    hoje) e um card por **campanha especial** (esporádica: Black Friday ou outra). Decisão do usuário: o Trade é
    automático; só a especial ganha o campo opcional **"Campanha especial"** na regra do Painel (`campanhaEspecial`,
    com sugestão dos nomes já usados) — pelo nome não dá pra separar ("VIDRO 62796 - Master" × "BLACK FRIDAY -
    Cortadores"). Regra antiga com "BLACK FRIDAY" no nome entra no grupo Black Friday sem o campo
    (`campanhaEspecialDaRegra`). Tocar no card abre a grade 2 colunas das campanhas (foto, % e o nome sem o
    prefixo do grupo), um grupo aberto por vez (um grupo só já vem aberto); tocar na campanha abre a grade de
    produtos de antes. Card escuro só no grupo com "Black Friday" no nome (e o card/encarte de oferta também).
  - **"Já compraram" com WhatsApp**: comprador com WhatsApp do comprador cadastrado ganha "mandar oferta", que
    abre a conversa (`wa.me`) com o texto da oferta no **preço DELE** (`comContextoDoCliente`: canal/
    classificatório pela política, ou o padrão do canal sem classificatório, e UF da ficha de CNPJ; sem prazo,
    desconto ou preço editado do orçamento aberto). O `/api/clientes/sync` passou a mandar `classificatorio_tipo`
    pra isso funcionar sem internet. Imagem não vai direto pra um contato (limite do navegador): pra mandar o
    card, "Enviar card" e escolher o contato no compartilhar.
  - **Card da Black Friday e status do WhatsApp** (10/2026, opções "B" e "E" escolhidas pelo usuário entre 5
    mockups): produto com oferta de campanha **Black Friday** sai no modelo **"Etiqueta de preço"** (`htmlDoCardBlackFriday`:
    fundo vermelho, foto num círculo branco, etiqueta preta inclinada com % e de/por); as outras ofertas continuam no
    card claro de antes. A janela do card ganhou **"Conversa | Status"** (só com 1 produto com oferta): Status gera
    **1080×1920** no modelo **"Vermelho cheio"** (`htmlDoStatusOferta`: "-N% OFF" gigante, foto em círculo, de/por),
    sem nada importante nos ~70 px de cima nem nos ~80 de baixo (o WhatsApp cobre com o nome e a caixa de resposta).
    Limites do html2canvas: **não aplica `filter`** (o logo branco sai de um canvas, `logoBrancoUrl`) nem gradiente
    listrado (fundo liso); a fonte é a do sistema em peso 900 (a Archivo Black do mockup não está no app). Nome com
    mais de 50 letras é cortado com "…" (`nomeCurtoDoCard`). O rodapé usa o nome do usuário logado, que agora se troca
    no Painel › Gerenciar usuários (lápis; `PUT /api/auth/usuarios/:id/nome`, `routes/auth.js`: admin troca o de
    qualquer um, quem não é admin só o próprio; 2 a 60 letras). O próprio nome vale na hora (`state.currentUser`/
    `state.seller`: card, PDF do orçamento e vendedor do próximo pedido/levantamento).

- **"Você está na LOJA X?" — cliente sugerido pela proximidade** (10/2026, item 1 da localização): com o
  card do cliente vazio no Pedido/Levantamento, o app pega o GPS e sugere a loja onde o vendedor está
  (`buscarClienteProximo`, `index.html`): "Selecionar" ou "Não" (esconde aquela loja por 4 h,
  `cortagProximoDispensado_v1`), e até 2 outras lojas vizinhas como alternativa. **Só pergunta, nunca
  seleciona sozinho.** Posição da loja = `posicaoDoCliente` (a mesma de "Perto de mim"): GPS do levantamento
  (raio 100 m) ou a aproximada pelo endereço (raio 250 m, "pelo endereço da ficha" — em 10/2026 eram 10 lojas
  com GPS/número e 236 só com a rua), mais a precisão da leitura até 100 m; leitura com precisão pior que
  200 m não sugere. **Só usa o GPS se a permissão já foi dada** (Permissions API) — abrir a aba nunca faz o
  celular pedir. Busca ao abrir o app, ao entrar na aba, ao limpar o cliente e ao voltar pro app (chegou na
  loja com ele em segundo plano); leitura vale 2 min e some depois de 10. Sem internet funciona (cópia do `/sync`).
  **De onde vem a posição, na tela** (PRs #233 e #234, relato do usuário: a DEPEL aparecia "a 260 m" estando
  longe — a posição dela era um ponto da Av. Brasil, que atravessa Maringá): `posicaoDoCliente` devolve `fonte`
  — 'gps' ("pela visita anterior"), 'numero' (nível 'numero' ou 'interpolado', "pelo endereço da ficha", raio de
  GPS), 'estimado' ("~" na distância, "estimada pelo número da ficha, pode errar umas quadras") ou 'rua' ("~" e
  "só pela rua da ficha, a loja pode ficar longe daqui"; nas outras lojas, numa 2ª linha laranja junto da
  distância, que não some em nome longo). Antes, loja achada com o número saía como "pela visita anterior".
  A posição da DEPEL (as duas, mesmo endereço) foi gravada à mão como GPS em 13/10/2026, com a coordenada que o
  usuário passou — correção de dado, sem PR.

- **Registro de visita: "Sua última visita" e "Visitas × compras"** (10/2026, item 3 da localização). Decisões
  do usuário (entrevista): **visita = levantamento salvo** (pedido e botão manual ficaram de fora), **cada
  vendedor vê só as dele**, janela de **60 dias**. Uma visita por cliente por dia de Brasília. O levantamento
  passou a gravar o **usuário logado** (`levantamentos.usuario_id`; `vendedor_id` é o nome digitado no app,
  "RUSSO"/"Russo"/"Admin", sem ligação com o login): os antigos foram ligados no `schema.sql` pelo nome do
  vendedor = nome de um único usuário (em 10/2026: 63 → RUSSO/russo2055, 3 → Admin). `GET /api/visitas`
  (`routes/visitas.js`) manda, por cliente visitado por ele ou que comprou em 12 meses, a última visita, a
  última compra (entrada do pedido pela implantação, sem a série de 7 dígitos, ou pedido do app — régua da
  Recompra) e o faturado de fato em 12 meses; as listas saem no app (`cruzarVisitasCompras`, `index.html`)
  pela data de hoje: **"Visitados e não compraram"** (visita nos últimos 60 dias e nenhuma compra no dia dela
  ou depois, a mais antiga primeiro) e **"Compram e você não visita há 60+ dias"** (quem fatura mais
  primeiro). Bloco recolhível na aba Clientes (abaixo de "Perto de mim") e linha "🚶 Sua última visita: há N
  dias" no card do cliente (Pedido/Levantamento; laranja passados 60 dias). Funciona sem internet
  (`cortagVisitas_v1`); o levantamento salvo agora, até o da fila offline, já conta
  (`cortagVisitasLocais_v1`, até o servidor devolver a mesma visita). As duas cópias saem no logout.
  Pedido do usuário (PR #231): o bloco só lista quem **não** está em Recompra, Inadimplência ou Para reativar
  (`idsNosOutrosBlocosClientes`: o que cada bloco mostra — `recompraVisiveis`, `inadDados.clientes`,
  `reativarVisiveis`, já sem "Já falei"/"Não reativar"; o filtro de cidade do Para reativar não conta) e diz
  quantos ficaram de fora ("N já nos outros blocos"); é refeito quando essas listas carregam ou mudam. A Rota
  por cidade (`cruzarVisitasCompras` inteira) e a linha "Sua última visita" do card não são filtradas.

- **"🗺 Rota por cidade"** (10/2026, item 4 da localização). Decisões do usuário: **bloco próprio** na aba Clientes
  (abaixo de "Perto de mim"), lojas **prioritárias já marcadas**, **só monta e abre** (nada guardado por dia da
  semana). Escolhe a cidade (município + UF da ficha de CNPJ, que vem no `/sync` — funciona sem internet; cliente
  sem ficha fica de fora; em 10/2026 Maringá tinha 23, Umuarama 19) e vêm marcadas até 10 prioritárias (pontos:
  recompra atrasada 3 / da semana 2, comprou no ano e sem sua visita há 60+ dias 2, para reativar 1; empate por
  faturado em 12 meses). A marcação automática vale até o vendedor mexer (as listas chegam do servidor depois da 1ª
  tela); trocar de cidade volta pra automática. "Montar rota no Google Maps" reaproveita o de "Perto de mim"
  (`ordenarParadas`, `destinoDaParada`, sai da posição atual): ordem pela posição da loja (GPS ou aproximada),
  loja sem posição no fim, cada parada pelo endereço por extenso quando não há GPS (`montarRotaCidade`, `index.html`).
  **Várias cidades na mesma rota** (10/2026, pedido do usuário): "+ Adicionar cidade à rota" junta outra cidade (chips com ✕,
  `cortagRotaCidades_v1`, lista; a antiga `cortagRotaCidade_v1` vira a 1ª), lojas agrupadas por cidade; o que já está marcado
  continua ao adicionar, tirar a cidade desmarca as lojas dela. Sem o vendedor mexer, as prioritárias são as 10 melhores de todas.

- **Contatos comerciais do cliente pro Salesforce** (10/2026, opção "C" escolhida pelo usuário a partir de mockups):
  telefone comercial, e-mail comercial, e-mail NF/XML, nome completo e telefone do comprador. **Edita no card do
  cliente** (Pedido/Levantamento): a linha "WhatsApp do comprador" virou **"Contatos"** ("Contatos · Marcos · (44)
  99812-4471 · 4 de 5") e abre a mesma janela, agora com a seção Empresa (`#whatsCompradorModal`, `index.html`).
  **A Ficha cadastral só mostra e copia** (card "Contatos comerciais" no topo de `ficha-cnpj.html`, botão de copiar
  por campo e "Copiar tudo pro Salesforce" = texto com rótulos + CNPJ). O comprador **reaproveita**
  `whatsapp_comprador(_nome)` (o nome passou de 60 pra 100 letras); os outros três são `clientes.telefone_comercial`
  (55+DDD+número, fixo vale), `email_comercial` (um), `email_nfe` (até 3, "; ") e `contatos_em`
  (`PUT /api/clientes/:id/contatos`, `routes/lib/contatosCliente.js`; qualquer usuário logado; vazio apaga). Vêm no
  `/sync` (com `email_ficha` da Receita) e seguem o padrão do WhatsApp: pendência em `cortagContatosCliente_v1`, fila
  offline, vale a mais nova. Telefone/e-mail da Receita só como pílula "Receita: …" (costumam ser do contador).
  O botão "Remover" saiu: apagar o campo e salvar.

- **Revisão de UX pelas 7 leis** (10/2026, opções escolhidas pelo usuário a partir de mockups feitos com
  prints do próprio app): **abas no rodapé** com ícone e nome (`.tabbar` fixa embaixo, altura em `--navH`;
  a barra do orçamento fica acima; barras presas no topo agora em `top: 58px`); **Estado/Canal/
  Classificatório recolhidos** numa linha "PR · Varejo · Premium 17% · alterar" quando há cliente escolhido
  (`atualizarResumoContexto`, chamada no `renderCart`; abrir vale até trocar de cliente; sem cliente os
  campos ficam abertos); **cabeçalho com Dashboard, Ficha, "⋯ Atalhos" e ⚙** (Calculadora, Portal do Cliente
  e Salesforce num menu com nome, `initAtalhosCabecalho`); **levantamento não salvo à vista** fora da aba
  dele (número de itens na aba e faixa "Levantamento não salvo · Abrir", `atualizarLembreteLev`, mesma
  regra do `hasUnsavedLevantamento`); **"quanto falta" na barra do orçamento** (linha verde + "Faltam R$ X
  pro mínimo FOB/pro frete CIF", mesma régua do aviso da gaveta, e a próxima faixa de campanha
  "+2 itens diferentes = 5% em …" por `proximaFaixaCampanha` no `<motor-campanhas>`: só regra de degraus,
  com item do alvo no orçamento, faltando até metade da faixa; cesta fica de fora); **alvos de toque de
  44 px** (−/+, ✕, lápis, leitor, ícones do topo; `::after` invisível quando o desenho é menor) e **botão
  flutuante de leitura** no Levantamento (aciona o `scanBtnLev`; espaço de 84 px no fim da lista pra não
  cobrir o último item); **"Compartilhar orçamento" com contorno** (Finalizar é o único botão cheio da
  gaveta); **aba Clientes em três grupos** — Pra vender hoje (Recompra, Para reativar, Classificatório),
  Pra cuidar (Inadimplência, Visitas × compras), Pra rodar (Perto de mim, Rota por cidade); grupo sem
  bloco visível some (`:has`). Padrões novos em "Padrão visual" no README.

- **Card de status do Painel agrupado** (10/2026, opção "B" escolhida pelo usuário a partir de mockups):
  grupos Este aparelho / Servidor / Relatórios por e-mail / Clientes / Conta (mesmos ids de antes), data
  curta (`quandoCurto`: "hoje 10:55", "ontem 06:05"), cor só no que pede ação (`marcarStatus`, `data-tipo`
  ok/cinza/warn/err), "Tentar enviar agora" só com algo na fila, resumo "✓ Tudo em dia" ou "⚠ N itens pedem
  atenção". Relatórios por e-mail um por linha com o dia do último recebido; **atrasado só a Carteira e
  Faturamento, mais de 2 dias** (decisão do usuário; os outros não têm dia certo), recusado em vermelho.
  **Catálogo "1.800 × 1.793"**: o Painel comparava o cadastro `produtos` (que guarda de propósito o que saiu
  da Lista de Preços e os promocionais com pedido — em 13/10/2026: 4 colheres KAEF, P60863, P61699 e uma
  linha "Retirado") com o catálogo do aparelho, achava "desatualizado" e reenviava tudo a cada abertura.
  Agora `GET /api/produtos/contagem` devolve também `catalogo` e `fora_do_cadastro`: o card compara catálogo
  com catálogo (`produtosDoCatalogo`: sem os promocionais do Painel, marcados `_promocional` no
  `mergeProdutosPromocionais`) e o cadastro só é sincronizado quando falta nele algum código do catálogo e o
  catálogo do aparelho é igual ao do servidor (o sync manda o do aparelho). Servidor sem `catalogo` (app
  publicado antes do Render) não acusa nada.

- **"Descontinuado" na frente do produto que saiu de linha** (10/2026, pedido do usuário): a LISTA PADRÃO só
  traz produto ativo (usuário: descontinuado é avisado por e-mail, ou o código é trocado). Produto cujo código
  (ou o código base, no promocional P/P1/P2) não está mais em `catalogo_precos` sai como "Descontinuado · NOME"
  e com `descontinuado: true` onde a tela é registro do que o cliente comprou: Histórico, Rotatividade, Curva
  ABC (geral e do cliente; no rótulo curto das barras vira "† ") e card dos pedidos oficiais
  (`marcarDescontinuados`, `routes/lib/descontinuado.js`, na saída da rota, depois de agrupar). Onde a tela é
  "o que oferecer" ele **sai da lista**: Recuperar (ocupava as 30 vagas: é o de compra mais antiga), Comprados e
  não contados, itens da Recompra e a sugestão "aumente o item" do saldo abaixo do mínimo. As 💡 sugestões são
  por grupo: o grupo sai só quando **nenhum** produto do mesmo `grupoDoProduto` está na Lista de Preços (código
  trocado por um novo continua). Catálogo vazio não marca nem tira nada; catálogo em cache 5 min, limpo na
  importação da Lista de Preços (`esquecerCatalogo`, com geração pra consulta em andamento não regravar o
  velho). Rota nova que mostre produto do histórico passa pelo mesmo helper.

- **"Onde" na ficha do produto** (10/2026, pedido do usuário: "selecionar uma cidade e um raio pra saber qual cliente
  tem tal produto"): Já compraram e Levantamento ganharam dois seletores — cidade (município da ficha de CNPJ, com quantos
  da lista em cada uma) ou "📍 Perto de mim", e raio ("Só a cidade"/10/30/50/100 km; perto de mim 2–100 km). Tudo no app,
  pela cópia do `/sync` (funciona sem internet): centro da cidade = mediana das posições das lojas dela na carteira
  (`centroDaCidade`, não há coordenada de município); loja da cidade entra sempre, de outra cidade só com posição dentro do
  raio (`aplicarProdLocal`, `index.html`); lista por distância, "N de M" nas abas, escolha guardada em `cortagProdLocal_v1`.
- **Ficha técnica na ficha do produto** (10/2026, opção "A" recolhida + "E" dos mockups, canvas "Cortag · Ficha técnica na
  ficha do produto"; antes a ficha técnica só aparecia no balão ⓘ da busca): abaixo de "Enviar card"/"+ Orçamento", um botão
  "Ficha técnica" **recolhido** com o resumo (2 primeiros campos, "30 kg · Simples"); aberto mostra descrição, campos, EAN e
  Vídeo/Reels/Site Cortag (`htmlFichaTecnicaDoProduto`, `index.html`; cada produto abre recolhido). Com a ficha **aberta**, o
  "Enviar card" já vem com a **legenda na foto** (até 3 campos curtos, `legendaDoCard`; 2 no card da Black Friday) e a janela do
  card ganhou "Com ficha | Sem ficha" (só 1 produto; o Status não leva). Campos e rótulos em `ROTULOS_FICHA` (ordem = prioridade),
  lidos por `specsDaFicha` - também no balão ⓘ: a lista antiga não tinha `capacidadeCarga`, `comprimento`, `material`,
  `qtdeEmbalagem`… (em 10/2026: 1.812 fichas, 60 campos diferentes) e várias fichas apareciam "Sem especificações".
  - **Busca pela ficha técnica** (10/2026, pedido do usuário: "pesquisar mármore ou pedras naturais e achar qual disco ou
    broca corta"): pra que o produto serve está na descrição da ficha ("corte de mármore, granito e pedras decorativas"), não
    no nome. A busca do Pedido e da aba Produtos ganhou, abaixo dos resultados pelo nome, a seção **"Pela ficha técnica ·
    'termo'"** agrupada por família (`searchProductsPelaFicha` no `<motor-busca>`, testado): cada palavra de 3+ letras no nome
    ou na ficha (nome, descrição, aplicação, tipo, material…) e ao menos uma só na ficha ("disco mármore" = disco no nome +
    mármore na ficha); medida só no nome; plural = singular (`radicalBusca`). "Adicionar todos" continua só com os do nome.
    As fichas ficam no aparelho (`cortagFichasTecnicas_v1`, ~270 KB): busca, balão ⓘ e ficha do produto valem sem internet.
- **Campanha no card do item** (10/2026, opção "D" escolhida pelo usuário entre 4 mockups — selo, de/por com barrinha, faixas tocáveis, fita): no Pedido (busca e Lista de preços, `renderCard`) e no Levantamento (`renderLevList`), produto que faz parte de uma campanha ganha borda e uma **fita no topo** com o nome e o maior desconto ("até -10%", "-15% no fixo", "+1" com mais de uma); preta com amarelo na Black Friday (`ehCampanhaBlackFriday`, mesma régua do card de oferta). Tocar abre `#campanhaItemModal` (`abrirCampanhaDoItem`): faixas, se conta a família/lista inteira, se soma com os outros descontos, teto do pedido, lançamentos, classificatório, validade e, com o item no orçamento, "✓ -N% aplicado" ou o motivo de não ter valido. Quais campanhas = `campanhasDoItem` (no `<motor-campanhas>`, testado): vale no contexto do orçamento (canal, estado, classificatório, data), alvo + exclusões, Preço Fixo só com `soNoPrecoFixo`; **sem olhar a quantidade** (a fita diz "faz parte", o desconto continua saindo do `cartTotals`); "pedido todo" fica de fora (marcaria todo card). O preço do card não muda.

- **Modo Catálogo na aba Produtos** (10/2026, combinação A + B + D escolhida pelo usuário a partir de mockups, depois
  que quase todo produto ganhou foto): chave **"Lista | Catálogo"** abaixo da busca (`cortagProdModo_v1`; Lista = o
  início de antes, com as campanhas). Catálogo = as famílias da Lista de Preços (`productFamilia`, ordem pela numeração
  "01 - …", nome sem o número) em cards com 4 fotos, nº de produtos e selo da maior campanha (A); tocar abre a grade de
  fotos da família com os **chips das famílias presos no topo**, preço do contexto do orçamento (de/por pelo
  `ofertaDoProduto`), "+" que põe no orçamento e 40 produtos, mais 80 a cada "Ver mais" (B); o selo do card da família usa a régua da
  fita (`campanhasDoCard`: classificatório e Preço Fixo do orçamento), não a lista de campanhas. Promocionais do Painel (`_promocional`)
  ficam fora; descontinuado já não está na Lista de Preços. Fotos só quando chegam perto da tela (`preencherFotosAoVer`,
  IntersectionObserver), em **miniatura**: o servidor gera (lado maior 300 px, ~15 KB; `routes/lib/miniaturaFoto.js`,
  `jpeg-js` em JavaScript puro numa `worker_thread`, sem binário nativo pro Render) na 1ª vez que alguém pede e guarda em
  `produto_fotos.miniatura` (trocar a foto zera). O app baixa **todas** em segundo plano depois das fotos de campanha
  (`baixarMiniaturas`: `POST /api/produto-fotos/miniaturas`, 100 códigos por pedido, o servidor gera até 15 por pedido e
  responde `faltam`; ~30 MB pro catálogo inteiro; sozinho só fora da rede móvel — no 4G/"economia de dados" (Android
  diz o tipo; iPhone não diz e baixa) o topo do catálogo oferece "baixar agora (~N MB)", e depois de tocar uma vez vale
  sempre, `cortagMiniaturas4g_v1`) e guarda no `cortag-fotos-v1` em
  `…/COD/mini?v=` — o catálogo e a vitrine abrem **sem internet**; o topo do catálogo diz "Fotos pra usar sem internet: N de
  M". Grade, miniaturas e resultados da busca usam a miniatura (`data-foto-mini`); ficha, card e vitrine usam a foto cheia
  e, sem internet, caem na miniatura (que não fica no memo da cheia: com internet, baixa a cheia). Foto que o `jpeg-js` não
  lê grava miniatura vazia (0 bytes, não decodifica de novo); a geração tem prazo de 15 s (reinicia a thread) e dois
  pedidos da mesma foto esperam a mesma geração. A limpeza do cache de fotos só roda com a lista vinda do servidor. **"Mostrar ao cliente"** (D) abre a vitrine (`#vitrine`, `abrirVitrine`):
  tela cheia, um produto por vez, passar com o dedo/setas, miniaturas, **sem preço nenhum** e selo de campanha **sem o
  nome da regra** (costuma trazer o classificatório, mesma regra da tela do cliente); **sair só segurando o ✕** 0,8 s
  (o celular fica na mão do cliente); "Separar pra proposta" junta produtos e, ao sair, pergunta se vão pro orçamento.
  Arrastar na vitrine não rola a página nem puxa pra atualizar (`html.vitrineAberta`). **Voltar do Android/gesto do
  iPhone não sai**: a vitrine põe uma entrada no histórico ao abrir (`history.pushState`, no toque); voltar cai na de
  baixo e o app anda pra frente de novo (`history.forward()`, não outra entrada: o Chrome marca pra pular a entrada
  posta sem toque na tela e o 2º voltar fecharia o app) e avisa "Segure o ✕"; o ✕ segurado volta uma entrada ao fechar.
  Entrada da vitrine que sobrou de um recarregar vira normal (`replaceState`) ao carregar. Único uso de
  `history`/`popstate` no app — tela nova que também precise segurar o voltar tem de conviver com esse listener.
  Voltar da ficha do produto devolve a grade na mesma altura (`catalogoScroll`).
  - **Vários produtos num card pelo Catálogo** (10/2026, mockups escolhidos pelo usuário): "Selecionar" no cabeçalho da família liga o modo seleção (tocar no produto marca em vez de abrir,
    o "+" some); a seleção (`catalogoSelecionados`, até 24 = `CARD_MAX_PRODUTOS`) continua ao trocar de família (chips com
    o número marcado) e a barra de baixo (`#catBarra`) tem Limpar, "+ Orçamento" (todos de uma vez) e Enviar. A janela do
    card (`abrirCardProduto`, também a da campanha e da ficha) ganhou **"Com preço | Sem preço"** (sem preço = só foto,
    nome e código, "Peça seu orçamento"), a linha de **qual preço vai** (cliente do orçamento + `rotuloContextoPreco`) e,
    com 2+ produtos, o **título do encarte** editável com sugestões (`sugestoesTituloDoCard`: "OFERTAS" só quando todos
    têm desconto ou o encarte saiu de uma campanha, senão o nome da família ou "SELEÇÃO PRA VOCÊ"; Black Friday continua
    pelo visual escuro). Mais de 6 = várias imagens divididas por igual (`paginasDoCard`: 7 = 4 + 3), "1/2" no subtítulo,
    enviadas num compartilhar só (o WhatsApp recebe como álbum; sem compartilhar de arquivo, baixa uma por uma).
    **Saída da vitrine com separados** (2º PR): no lugar do "Pôr no orçamento?" abre `#vitrineSeparadosModal` com a lista
    e "Enviar card/encarte pro cliente" (a mesma janela, até 24), "Pôr no orçamento", "Os dois" ou "Descartar seleção".
- **Subfamílias de marketing no Catálogo** (10/2026, a partir da planilha "CORREÇÃO SUBFAMÍLIAS COLHERES DE PEDREIRO" da
  Cortag, DE × PARA da "Sub-Fam MKT"; decisão do usuário: **sem tela no Painel**). A Lista de Preços só traz a família
  ("16 - COLHERES DE PEDREIRO"); a subfamília fica à mão em `routes/lib/subfamilias.js` (código do produto → S265 cabo
  emborrachado, S42 cabo plástico, S171 cabo de madeira, S266 forjadas, S173 azulejista, S188 inglesas; promocional P/P1/P2
  cai no base), vai junto de cada produto no `GET /api/catalogo-precos` (`subfamilia`, por cima da linha do cache) e o modo
  Catálogo mostra, dentro da família com 2+ subfamílias, chips "Todas · N / Cabo plástico · 8…" (`subfamiliasDaFamilia`,
  `catalogoSubfamilia`; sem subfamília = "Outros"); a vitrine abre só a subfamília escolhida. Nova planilha DE × PARA =
  editar a lista no arquivo. Em 10/2026, das 54 colheres da planilha, 31 estavam na Lista de Preços (as "- EXP" e as
  forjadas não). **Curva ABC** (pedido seguinte do usuário): `produtos-abc-geral` e `clientes/:id/produtos-abc` mandam a mesma
  `subfamilia` (`comSubfamilia`); em `curva-abc.html`, com uma categoria escolhida que tem subfamílias, aparece o filtro "Todas as
  subfamílias" ao lado do de categoria e, no cartão "Por categoria", uma barra por subfamília embaixo dela (tocar filtra a lista;
  `subfamiliasDaCategoria`). **Campanhas** (pedido seguinte): alvo novo **"Subfamília"** na regra do Painel (`targetType:
  'subfamilia'`, `targetValue` = código, ex. "S265"; select com as subfamílias do catálogo carregado): `scopeMatchesProduct`
  compara `p.subfamilia.codigo`, a chave do bônus é `subfamilia|S265` (`bestBonusForProduct`), conta as colheres da
  subfamília juntas e vale na fita do card, na campanha aberta da aba Produtos e no texto de condições. O promocional
  P/P1/P2 do Painel herda a subfamília do base (`mergeProdutosPromocionais`). **Desconto por classificatório** (pedido
  seguinte): o mesmo alvo "Subfamília" no formulário (`classiTargetSub`; o `autoFillClassificatorioDiscount` já passa por
  `scopeMatchesProduct`); os dois formulários enchem o select por `preencherSelectSubfamilias`. **Cesta** (pedido seguinte):
  item da cesta do tipo "Subfamília" (`data-basket-sub`, rótulo curto "Cabo plástico" pra caber na linha; `scopeTotals` já
  soma pela subfamília; o texto da campanha usa `nomeDaSubfamilia`).
- **Dois aparelhos** (PR #245, 10/2026): o usuário pediu ideias de integração tablet + celular / tablet + laptop
  ("uma segunda tela? um acompanhamento?"); das sugestões, escolheu as duas abaixo a partir de mockups e pediu as duas
  num PR só. Ficaram de fora, como ideias pra depois: laptop como "mesa de planejamento" que manda rota/orçamentos
  pro celular ("continuar no outro aparelho"), **aprovação de desconto pelo gerente** ao vivo (casa com a v2 de
  gerentes regionais), cliente acompanhando o orçamento no celular dele por um QR (página só de leitura, link de
  vida curta) e tablet como catálogo/vitrine das campanhas que manda item pro orçamento do celular.
- **Tablet como tela do cliente** (10/2026, 1ª das ideias de "dois aparelhos"; mockups escolhidos pelo usuário:
  **lista completa com vitrine temporária**). O tablet abre `tela-cliente.html` (⋯ Atalhos › "Tela do cliente
  (neste tablet)"), que cria uma sala (`routes/segundaTela.js`) e mostra um QR + código de 4 dígitos; o celular entra
  por ⋯ Atalhos › "Conectar tablet" (lê o QR com o leitor do app ou digita o código; o QR é o endereço
  `index.html?parear=NNNN`, então a câmera comum também conecta). **Mesma conta Google nos dois** - o código só é
  procurado entre as salas do próprio usuário. Daí o celular manda a **foto inteira** do orçamento a cada mudança
  (`estadoParaTelaCliente`, gancho em `renderCartBar` e `setLevCliente`) e o tablet espera a próxima versão por
  long-poll (até 25 s). Vai só o que o cliente pode ver: nome, quantidade, preço com imposto, campanha (de/por),
  total, economia, "faltam R$ X pro frete CIF/pedido mínimo" e a próxima faixa de campanha - **nunca classificatório,
  canal, ficha nem histórico**. A campanha vai como "Campanha -10%", **sem o nome da regra** (ele costuma trazer o
  classificatório: "VIDRO 62796 - Master" - achado do `revisor-cortag`). O tablet fica logado na conta do vendedor e na
  mão do cliente: o menu "⋯" (que leva de volta ao app) só abre **segurando** o botão, e o "Voltar ao app" some depois
  do 1º pareamento. Toda chamada da tela tem prazo (`prazoSegundaTela`/`prazo`): com sinal fraco a conexão ficava
  pendurada e o tablet congelava com o orçamento velho. Item novo aparece ~7 s em destaque (vitrine) e volta pra lista. Faixa verde no celular
  em todas as abas com **Esconder** (o tablet mostra "Seu orçamento volta já") e **Desconectar**. Salas **só na
  memória** do servidor (deploy/reinício desconecta - o tablet mostra QR novo; com várias instâncias, na v2, teria
  de ir pro banco); nada passa pela fila offline (é só tela: sem internet o tablet fica com a última versão e o
  celular reenvia quando volta). Conexão do celular em `cortagSegundaTela_v1` (sobrevive a reabrir o app); sair do
  app desconecta. Fora desta 1ª versão (decisão do usuário): escolher o que o tablet mostra (preço unitário e
  campanha sempre aparecem, código não).
- **Catálogo na tela do cliente** (11/2026, PR #346, mockups "Cortag · Catálogo na tela do cliente": A + B ao tocar + C, escolha
  do usuário: "só aparecia o orçamento"): com a tela do cliente conectada, a família aberta em Produtos › Catálogo ganha **"Mostrar no
  tablet"** e o celular vira o controle remoto (`#catRemoto`, `telaCatalogo`, `index.html`): Todos / Um produto / Comparar (2 a 4),
  ‹ ›, "+ N no orçamento", chaves **"Mostrar o orçamento no tablet"** (lateral, pílula e faixa) e **"Mostrar preço"** (desligada; campanha
  com quantidade mínima vai como preço de 1 un + a condição, pra não brigar com a lateral). O catálogo vai junto do estado do orçamento
  (`catalogoParaTelaCliente`, até 100 produtos, campanha pelo `seloDaVitrine` - sem o nome da regra); `catalogoQueCabe` corta textos,
  ficha e produtos do fim pra caber nos 200 KB da sala (413 vira "grande demais", não "sem internet"). No tablet (`tela-cliente.html`):
  grade com o orçamento na lateral, produto em tela cheia (o cliente também toca e passa; mexer no celular faz a tela voltar a seguir
  ele, `catLocal`) e comparação em tabela. Sem canal de volta: o "+ no orçamento" do celular é o do destaque do celular, não o que o
  cliente abriu no tablet. Só no Catálogo (campanhas e Mais vendidos ainda não).
  **Item em falta no controle** (11/2026, relato do usuário: "ao apresentar não sei que está em falta nem quando chega"): o
  produto em destaque mostra o selo da planilha de itens em falta (`renderEstoqueDaFicha`: "chega DD/MM"/"sem previsão" +
  disponível/em compra) e cada miniatura ganha uma faixa "📦 DD/MM"/"⚠ falta" (`previsaoCurta`); a grade do Catálogo também mostra
  o selo. **Só no celular do vendedor: o tablet não recebe** (decisão nossa, dá pra virar chave como o preço).
- **Tipos automáticos e seleção pro tablet no Catálogo** (11/2026, mockups "Cortag · Escolher produtos pro tablet": 2A + 2B
  com a 1A; relato do usuário: "o motor de subfamília não funciona, nas brocas não tem como"). Família com 60+ produtos e sem
  subfamília de marketing abre pelos **tipos tirados do nome** (`<motor-tipos>` no `index.html`, testado: `tiposDaFamilia` = o nome
  até a 1ª palavra com número, "PARA" = "P/", jogos/kits juntos, tipo pequeno que só continua outro entra nele, menos de 3 = "Outras",
  o começo comum - "BROCA", "SERRA COPO" - sai do rótulo; cache `TIPOS_CACHE` pela referência do `DB.products`). Brocas: 270 produtos
  em 13 tipos (aço rápido 121, concreto 37, SDS Plus 29…). Dentro do tipo, **chips de medida** (`faixasDeMedida`: até 8 medidas uma
  por chip, mais = até 6 faixas; o diâmetro antes do "x"; polegada num chip só) e "Marcar todos" (só quando a lista cabe na
  seleção). A seleção do Catálogo vai até **100** (`CATALOGO_SEL_MAX`; o card continua com 24) e a barra ganha **"Tablet (N)"**
  (`mostrarSelecaoNoTablet`): o laptop mostra "Seleção pra você" em seções por tipo/família (`grupo` de cada produto). Colheres
  continuam com as subfamílias da planilha. Ficou de fora: o cliente escolher o tipo na tela grande.
- **Celular como leitor do levantamento no tablet** (10/2026, 2ª ideia, opção **"cada leitura soma 1"** escolhida nos
  mockups). No tablet/laptop, aba Levantamento › "Usar o celular como leitor" (botão só em tela de 700 px ou mais)
  cria uma sala no modo `'leitor'` e mostra o QR; o celular conecta pelo mesmo "Conectar tablet" e abre a tela de
  leitura contínua (`#modoLeitor`): câmera sempre ligada, "+1 no estoque | +1 no pedido", "Desfazer última" e
  "Digitar quantidade" (troca o total do item no tablet). O mesmo código parado na frente da câmera **não** soma de
  novo: só depois de sair do quadro (um quadro sem ele) e com 400 ms da última aceita - a próxima unidade igual na
  prateleira soma. A leitura pausa com pergunta aberta (Digitar quantidade/Sair) e em aba escondida. Cada leitura é um **evento com id gerado no celular** (`POST /api/segunda-tela/salas/:id/eventos`),
  guardado em `cortagLeitorFila_v1` até o servidor confirmar: **sem internet a leitura espera e entra no tablet
  quando o sinal volta**, e o servidor ignora id repetido (resposta perdida + reenvio não soma duas vezes). O
  celular resolve o código pelo catálogo dele (DUN-14 = caixa fechada, soma a embalagem; código desconhecido nem é
  enviado) e manda o SKU; o tablet soma no levantamento aberto (`aplicarEventoLeitor`) - salvar, comprados e não
  contados etc. continuam no tablet. O tablet pede os eventos depois do último `seq` aplicado e guarda a conexão
  (`cortagLeitorTablet_v1`, com o `seq`), então recarregar não perde nem repete leitura; o "Desfazer" leva o código/campo/quantidade da
  leitura, então funciona mesmo com o tablet recarregado. Só uma aba do tablet aplica as leituras (Web Lock
  `cortag-leitor-tablet`; a outra assume se a 1ª fechar, relendo a contagem do aparelho). A câmera do celular tem
  contador de geração (`leitorCameraGeracao`): sair do modo leitor no meio da abertura não deixa a câmera acesa.
  Logout no tablet ou no celular desconecta o leitor. Conectar o celular em outra sala avisa quantas leituras da
  conexão anterior não chegaram. O servidor guarda as últimas 500 leituras por sala. Achados do `revisor-cortag`
  (8 no leitor, 8 na tela do cliente) corrigidos no próprio PR #245.
- **Tablet: rotação e largura** (PRs #247 e #248, 10/2026, relatos do usuário depois de instalar o app no tablet):
  o app instalado ficava preso em pé (`manifest.json` com `portrait-primary` → `"any"`; o celular continua em pé
  por `screen.orientation.lock`), e o levantamento ocupava só a coluna de celular — agora, só na aba Levantamento e
  a partir de 700 px, vai até 1280 px em grade (2 colunas em pé, 3 deitado). Detalhes em "Pegadinhas de ambiente"
  › "Rotação do app instalado".

- **Busca de cliente pelo nome fantasia** (10/2026, pedido do usuário: "busca de nome fantasia em todo lugar"): o motor
  (`routes/lib/buscaCliente.js` = trecho `<motor-busca-cliente>` do `index.html`, servidor e sem internet) já procurava no
  fantasia da ficha de CNPJ, mas com +1 por palavra e sem o "igual"/"começa com" da razão social. Agora o fantasia vale
  igual à razão social e palavras vizinhas juntas contam ("wa materiais" acha "W. A. MATS.", "jr" acha "J. R."; com 2
  letras só a sigla inteira). Na carteira real (15/10/2026: 243 de 418 clientes com fantasia), digitar o fantasia inteiro
  pôs a loja no topo em 243 de 243 (antes 212), razão social sem mudança (411 de 418). O fantasia aparece em negrito nos
  resultados (`metaClienteBusca`/`fantasiaDoCliente`), na lista do Painel, no card do cliente selecionado (depois do CNPJ)
  e na busca da Ficha cadastral. Valem as buscas que usam o motor: seletor de cliente, aba Clientes, Painel, Abrir
  levantamento, Curva ABC e Ficha cadastral. Cliente sem ficha de CNPJ não tem fantasia (o ERP não manda).
  Pedido seguinte do usuário: o fantasia também aparece em negrito no começo da linha de detalhes dos blocos da aba
  Clientes (Recompra, Classificatório, Saldo a cancelar, Inadimplência, Para reativar, Visitas, Perto de mim, Rota por
  cidade; `fantasiaNaMeta`, pela cópia de clientes do aparelho - funciona sem internet).

- **Laptop e tablet: menu lateral, orçamento preso e colunas** (10/2026, pedido "tela pra telefone, tablet e laptop com
  visualização diferente"; mockups no canvas "Cortag · telas por aparelho"; o usuário pediu laptop primeiro, todas as abas,
  depois tablet - os dois no PR #276). Só CSS no fim do `<style>` + pouco JS; **abaixo de 700 px (celular) nada muda**.
  - **A partir de 900 px** (laptop e tablet deitado): abas viram **menu à esquerda** (`--ladoW`); nas abas **Pedido e
    Produtos o orçamento fica preso à direita** (`body.orcDocado`, `atualizarOrcamentoDocado`, pela aba em
    `body[data-aba]` + `MQ_TELA_LARGA`): a mesma `#drawer`, sempre visível, sem fundo escurecido nem ✕. Como ela só era
    redesenhada ao abrir, `renderCartBar` agenda um `renderCart` no próximo quadro enquanto está preso
    (`agendarRenderCartDocado`, que pula se o `renderCart` já rodou no mesmo toque ou antes do quadro; `renderCart` virou
    casca de `renderCartCorpo`). **Só liga depois do `initTabs`** (`orcamentoDocadoPronto`): girar o tablet na tela de
    login desenhava o carrinho vazio e o `saveCartLocal` apagava o orçamento guardado (achado do `revisor-cortag`). Nas
    outras abas a barra do orçamento fica embaixo do conteúdo e a gaveta abre como painel à direita.
  - **Colunas**: Pedido = cliente/contexto (`.pedidoLado`, preso ao rolar) + busca e produtos (`.pedidoMeio`); ficha do
    cliente na aba Clientes = resumo/classificatório (`.cliDetLado`) + pedidos/histórico (`.cliDetMeio`); "Oportunidades de
    hoje" com os 3 grupos lado a lado; resultados e grades de campanha/catálogo em `auto-fill`. Levantamento: coluna do
    lado (`.levLado`/`.levMeio`) só a partir de 1350 px; **até 1349 px o cliente vira faixa em cima** e a lista usa a
    largura (tablet 1280 deitado = 3 colunas, pedido do PR #247). Divs de coluna só agrupam (nada no JS depende da
    ordem dos filhos).
  - **Faixas**: 900-1599 px menu em trilho (ícone com o nome embaixo) e orçamento mais estreito (o menu largo só a
    partir de 1600 px: em 1440 sobravam ~480 px pra tabela de produtos); 900-1099 (ex.: 1024×768)
    coluna do lado de 290 px. **Tablet em pé (700-899 px)**: abas embaixo e gaveta como no celular, mas na largura toda -
    card do cliente ao lado do contexto, produtos e blocos da aba Clientes em 2 colunas.
  - Com mouse (`hover: hover` e `pointer: fine`): realce no menu e sem o botão flutuante de leitura; **em tela de toque o
    botão flutuante continua**. Tecla **"/"** vai pra busca da aba aberta.
  - Tela nova com `position: fixed` centrada na coluna de 560 px: conferir no laptop/tablet (`--ladoW`/`--orcW`).
  - **Tabela de produtos no Pedido** (laptop com mouse, 1250 px ou mais; `MQ_TABELA_PRODUTOS`): a busca vira tabela densa
    (código + embalagem, produto com selo de campanha/preço fixo/previsão, preço, desconto, quantidade digitada, "+"),
    `renderLinhaTabela`/`wireTabelaProdutos`. Mesmos `data-*` do card (`wireProductCardButtons`), então preço,
    campanha e edição saem das mesmas funções - campo novo no card entra também na linha. Teclado: ↓ da busca entra na
    tabela, ↑↓ troca de linha, Enter põe no orçamento, Esc volta pra busca; quantidade digitada vai pro múltiplo da
    embalagem pra cima (com aviso). Até 1349 px a coluna Desc. some (o desconto fica no orçamento). Tablet (toque) e
    laptop mais estreito continuam com os cards.
  - **Ajustes de 10/2026** (prints do usuário no laptop 1920 px): as abas começam logo depois do menu (centradas, o card do
    cliente pulava ~200 px ao trocar Pedido/Levantamento) e o Levantamento não tem mais o teto de 1280 px (sem orçamento preso,
    usa a largura toda; a grade ganha colunas). Embaixo do card no Levantamento sai só "Não salvo"/"Levantamento aberto" (o nome do cliente
    aparecia duas vezes; sem cliente, o nome do levantamento aberto continua). **Pedido com a busca vazia, a partir de 900 px**
    (`renderInicioPedido`): "Comprados pelo cliente nos últimos 12 meses" (a lista do `comprados-recentes`, `COMPRADOS_CACHE`,
    vale sem internet), da compra mais recente pra mais antiga, até 30, nos mesmos cards/tabela da busca; sem cliente ou sem
    compra, "Produtos vistos por último" (`cortagProdutosRecentes_v1`). No celular continua só a dica.
  - **Mapa da carteira na aba Clientes** (10/2026, opção "C" escolhida pelo usuário a partir de mockups, mistura de "mapa
    preso à direita" com "Pra rodar vira o mapa"; **só a partir de 1250 px**): o grupo "Pra rodar" sai e Rota por cidade /
    Perto de mim viram abas de um mapa ao lado dos outros dois grupos (`renderMapaClientes`, `#clientesMapa`; a aba Clientes
    vai até 1680 px). A seleção é a **mesma dos blocos** (`rotaSelecionados`/`pertoSelecionados`, "Montar rota" chama
    `montarRotaCidade`/`montarRotaPerto`); alfinete com a cor do bloco (recompra, inadimplência, reativar), numerado na ordem
    da rota (`ordenarParadas`), tracejado = posição aproximada; botões de filtro e passar o mouse em Recompra/Para reativar/
    Inadimplência mostram só as lojas dele; tocar abre o cartão (Abrir cliente, Waze, Incluir/Tirar da rota); lista das
    paradas embaixo. **Leaflet 1.9.4** da cdnjs com hash (`LEAFLET_URL`, `INTEGRIDADE_CDN`, `LIBS` do `sw.js`) e o estilo
    dele **copiado num `<style id="estiloLeaflet">`** (o CSP não carrega folha de estilo de CDN); fundo do OpenStreetMap
    (`tile.openstreetmap.org`, atribuição obrigatória no canto). Sem internet o fundo fica cinza e os alfinetes continuam
    (cópia do `/sync`); sem o Leaflet (1ª vez sem internet) o grupo "Pra rodar" volta (`body.mapaClientesOk` só liga com o
    mapa carregado). Os blocos continuam renderizando escondidos: são eles que mantêm a marcação das prioritárias.
  - **Atalhos do topo expostos** (10/2026, pedido do usuário): a partir de 900 px o "⋯ Atalhos" some e os itens dele
    (Calculadora, Portal do Cliente, Salesforce, Conectar tablet, Tela do cliente) ficam como ícones redondos no topo, iguais
    a Dashboard e Ficha (nome no `title`/hover). Só CSS (`.atalhosMenu` estático); no celular continua o menu.

- **Dashboard (`curva-abc.html`) pra laptop e tablet** (10/2026, opção "A" escolhida pelo usuário a partir de mockups, com o
  anel do objetivo da opção "B"; canvas "Cortag · Dashboard laptop e tablet"): a página ocupa até 1680 px na aba Dashboard
  (`body.abaDash`) e vira grade — celular empilhado, 700 px+ colunas, 900 px+ cartão do mês ao lado dos indicadores e "Pede
  atenção" em 4 blocos (tablet), 1200 px com mouse = grade de 12 colunas (laptop). Cartão vermelho do mês: entrada, % do
  objetivo (anel: branco = feito, claro = o que o ritmo ainda traz), "no ritmo atual fecha em" (`diasUteisDoMes`: seg–sex sem
  feriados, dias passados até ontem, só com 3+), quanto falta e por dia útil; tocar abre a lista de pedidos do mês (mesmo
  `kpiExpandPanel`). Indicadores com a tendência de 12 meses (`sparkline`); "Pede atenção" (risco/subir/3–5/6–8 meses) abre o
  mesmo painel. Mensal, pedidos e clientes por mês viraram **um gráfico com abas** (`renderMensal`), barras em HTML
  (`renderBarras`, altura fixa no CSS — o SVG antigo esticava com a largura), com objetivo e média dos meses fechados.
  Famílias em barras deitadas com ★ nas de foco (o 2º gráfico "Produtos foco" saiu). As séries semanal/trimestral do
  servidor **não têm `generate_series`** (só períodos com faturamento): semana/trimestre atual e a comparação do trimestre
  saem pela data, nunca pela posição na lista.
  **Cartões na régua do painel do Salesforce** (10/2026, prints do usuário app × Salesforce em 22/10: ativos 300 × 290, 3–5
  meses 57 × 61, 6–8 meses 20 × 24, entrada R$ 198 mil × 229,7 mil): "Clientes Ativos por Canal" = contas com situação "Ativo"
  no relatório Todas Contas (`contas_salesforce`, inclusive de outra base - "N de outras bases" no cartão) ou com pedido depois
  da foto; conta fora do relatório = pedido em 6 meses (antes: 12 meses). Meses sem compra **por conta** (sem somar
  `matriz_grupo`), em meses de calendário com buraco entre as faixas como no Salesforce ([hoje−5m, hoje−3m] e [hoje−8m,
  hoje−6m]), pela última compra mais nova entre app/ERP e a do Salesforce (o "Última compra" de lá é a implantação); ativas de
  outra base e a representação fora das listas. A entrada não é erro de conta: o relatório do ERP chega de madrugada sem os
  pedidos da véspera e o Salesforce é ao vivo - o cartão mostra "pedidos do ERP até DD/MM" (`entradaAte`).

- **Cliente clicável nas listas do Dashboard** (10/2026, passos 1 e 2 da sequência "Dashboard → cliente → proposta" em
  "Caminho a seguir"): em Pede atenção (painel que abre), Em risco/Perto de subir/Sem comprar, Top 5 e Entrada de Pedidos do
  mês, o **nome** abre o cliente no app (`index.html?cliente=ID&acao=ver`, ficha na aba Clientes) e cada linha ganha
  **"Montar proposta"** (`&acao=proposta`: orçamento com o que ele comprou nos últimos 12 meses — `comprados-recentes`, quantidade
  da última compra, a mais recente primeiro — pelo mesmo `montarPropostaRecompra` da Recompra, que pergunta antes de trocar o
  orçamento; sem compra em 12 meses abre a ficha, sem selecionar o cliente por cima do orçamento de outro) e **"Histórico"** (Curva ABC dele na própria página, `abrirHistoricoCliente`). Mesma aba, como o "← App". O app lê e
  apaga os parâmetros em `abrirPeloLinkDoDashboard` (`index.html`, fim do `init`). A lista de Entrada de Pedidos ganhou
  `cliente_id` (`SQL_ENTRADA_PEDIDOS_DO_MES`). Em tela de 900 px+ a lista do painel do "Pede atenção" vira colunas.

- **Gaveta do cliente no Dashboard** (10/2026, passo 3 da sequência; opção "A" com as listas com "+" da "B" e "D" no celular,
  canvas "Cortag · Gaveta do cliente no Dashboard"): o **nome** do cliente nas listas do Dashboard agora abre uma gaveta à direita
  (520 px; tela cheia com seta de voltar abaixo de 700 px) em vez de ir pro app. Mostra selos (faixa, em risco), nome fantasia,
  a régua da faixa (mesma conta do `renderReguaFaixa` do app: "Pra não cair"/"Pra Master" com o ritmo por mês), o faturado mês a
  mês (`GET /api/clientes/:id/mensal`, nova: faturado de fato por CNPJ, este mês + 11, mês sem nota = 0), **Compra sempre** (os 8
  de `comprados-recentes` com mais pedidos) e **Parou de comprar** (as 💡 sugestões, que agora trazem `codigo_sku` = a última
  medida comprada ainda na Lista de Preços), cada um com **"+"** que marca o produto (na quantidade da última compra; o que parou,
  1 embalagem), e última compra (`ultimoPedido` do status), sua última visita, atraso e saldo a cancelar. Visita, inadimplência,
  saldo a cancelar, fantasia/cidade e WhatsApp vêm da cópia que o app guarda no aparelho (`cortagClientesLocais_v1`,
  `cortagInadimplencia_v1`, `cortagVisitas_v1`/`cortagVisitasLocais_v1`; aparelho sem o app aberto antes = essas linhas somem).
  Rodapé: **"Montar proposta"** (sem marcados = tudo o que comprou em 12 meses; com marcados = `&itens=cod:qtd,…`, que o
  `abrirPeloLinkDoDashboard` valida e passa pro `montarPropostaRecompra`), Histórico (Curva ABC dele), WhatsApp (só com o do
  comprador cadastrado) e Abrir no app. O "+" **não grava no orçamento** do aparelho: só o app mexe nele, perguntando antes de trocar.
  Régua, `NOME_CURTO_FAIXA` e as travas (PIC, Rede, matriz com empresas fora do app = sem régua) são cópia do card do app
  (`renderReguaFaixa`): mudou lá, muda em `htmlReguaGaveta`. Saldo a cancelar só com aviso de até 15 dias; inadimplência com a
  "posição de DD/MM". Limites conhecidos: "Compra sempre" escolhe entre os 60 SKUs de compra mais recente (`comprados-recentes`),
  então numa loja com mais de 60 SKUs no ano pode faltar um produto frequente comprado há meses; grupo de "Parou de comprar" cujas
  medidas compradas saíram todas da Lista de Preços fica sem "+" (o código novo do grupo não é procurado).

- **Curva ABC (`curva-abc.html`) pra laptop e tablet** (10/2026, opção "A" escolhida pelo usuário a partir de mockups, página
  "Curva ABC" do mesmo canvas): página larga também nesta aba (`body.abaAbc`); filtros numa barra com o total à direita
  (`#abcResumo`); cartão escuro "N produtos fazem 80% do faturamento" com a fatia de cada classe no catálogo e no valor
  (`#abcDivisao`) e blocos A/B/C que filtram a lista ao tocar (`filtrarClasse`, mesmo filtro do `#classeSeg`; o `#kpiRow`
  agora são esses blocos). Pareto em barras HTML de altura fixa (`renderChart`: uma barra por produto até 120, acima disso
  produtos vizinhos somados), com os cortes de 80%/95% e o nº do produto onde cada classe acaba; categorias com a barra
  dividida por classe. Laptop (1200 px com mouse): gráfico e categorias à esquerda, lista presa à direita com rolagem própria;
  tablet e celular empilham. Na lista: código, % do total e barrinha do acumulado; "+" com 44 px no toque.

- **Ficha cadastral (`ficha-cnpj.html`) em cartões por assunto** (10/2026, opção "A" escolhida pelo usuário a partir de
  mockups, página "Ficha cadastral" do mesmo canvas): o formato de "comprovante da Receita" (caixas na ordem do documento)
  saiu. Cartão do cliente no topo (`#fichaTopo`, `renderTopo`): selos de situação, matriz/filial, regime (`regimeDaFicha`,
  de `dados_brutos.simples/mei`) e classificatório, nome fantasia grande, razão social, CNPJ, código do ERP, cidade e "empresa
  há N anos" (`anosDesde`, lendo o texto da data), com Copiar tudo pro Salesforce, Waze e Atualizar. Junta a ficha
  (`/ficha-cnpj`) com o cadastro (`GET /api/clientes/:id`, que já carregava os Contatos): redesenha quando cada um chega.
  Embaixo, Endereço (por extenso, com o tipo do logradouro dos dados brutos), Empresa (+ telefone/e-mail da Receita), Atividade
  (secundárias como etiquetas) e Quadro societário. Celular: Contatos antes da ficha, como antes, e o "Copiar tudo" fica no
  cartão dos Contatos. 900 px+: página até 1440 px, Contatos presos à direita e o "Copiar tudo" no cartão do topo. O mapa do
  mockup ficou de fora (precisaria do Leaflet e das coordenadas nesta página): o endereço tem o botão do Waze.

- **Ficha cadastral: sócios com nome completo, telefone e devedor contumaz** (10/2026, opção "C" dos mockups com o detalhe
  recolhido, canvas "Cortag · Ficha: sócios e devedor contumaz"). **Ficha "mascarada":** desde 25/09/2026 o radar-cnpj manda
  `dados_brutos.mascarado: true`: sócio "FRANCISCO A. M.", telefone "(44) 3•••••03", e-mail com "•" (186 de 302 fichas em
  18/10/2026). O servidor completa pela **BrasilAPI** (traz tudo inteiro): o sócio pelo nome que bate (mesmo 1º nome e iniciais
  dos outros, sem DE/DA/DOS; `routes/lib/nomesSocios.js`; dois candidatos = fica abreviado; 64 de 64 nomes reais casaram) e o
  telefone pelo número que bate (DDD, dígitos visíveis e tamanho; `routes/lib/telefoneMascarado.js`; o que não bate fica
  escondido). A ficha gravada antes só entra se a BrasilAPI falhar, e com a data de entrada batendo quando as duas têm (senão um
  ex-sócio com as mesmas iniciais voltava; achado do `revisor-cortag`). Ficha já gravada mascarada se completa ao ser aberta (uma
  consulta; de novo só 30 dias depois, `cliente_cnpj_ficha.mascarado_completado_em`; BrasilAPI fora do ar = espera 6 h, em
  memória); os `dados_brutos` ficam como vieram. O e-mail mascarado **não** é completado (a BrasilAPI quase nunca tem; o usuário
  pediu só o telefone). Os sócios guardam `dataEntrada`/`faixaEtaria` (código da Receita): "desde DD/MM/AAAA · 31 a 40 anos";
  nome que nenhuma fonte completou leva o selo "abreviado na fonte".
  **Até 12/2026 nenhuma ficha foi completada** (533 de 533 com `mascarado_completado_em` vazio): a BrasilAPI responde 403 ao
  User-Agent padrão do `fetch` do Node ("node"); agora `buscarNaBrasilApi` manda `CortagRevolutionTools/1.0`. Chamada nova a
  serviço externo: mandar User-Agent próprio.
  **Devedor contumaz** (`dados_brutos.devedorContumaz`: `consta`, `conferidoEm`, `lista`; Receita, LC nº 225/2026, só nas fichas
  consultadas no radar-cnpj a partir de 10/2026): na ficha, consta = cartão do topo com borda vermelha, selo e faixa "⚠ Devedor
  contumaz" que abre o detalhe (lista, dia, link oficial); não consta = "✓ Não consta… conferido em" no cartão; sem o campo =
  "não conferido nesta ficha · toque em Atualizar" (`devedorContumazDaFicha`, `ficha-cnpj.html`). No card do cliente
  (Pedido/Levantamento) **só quando consta** (decisão do usuário): faixa vermelha "⚠ Devedor contumaz na Receita · conferido em
  DD/MM · ver ficha" (`atualizarContumazClienteBar`, `index.html`; `devedor_contumaz` no `/sync`, sem internet). Ficha atualizada
  pela BrasilAPI (reserva, sem a lista) mantém a última conferência do radar. **De madrugada** (decisão do usuário), com o saldo
  das 40 consultas que sobra depois de quem não tem ficha, `routes/lib/preenchimentoCnpj.js` atualiza à força as fichas sem a
  conferência (gravadas há mais de 3 dias) e as com mais de 30 dias, a mais velha primeiro; origem falhando numa delas pausa a
  noite e CNPJ que nenhuma origem acha conta falha como na ficha nova (`obterFichaDaRodada`; achado do `revisor-cortag`); o card
  de status do Painel mostra "N sem conferência de devedor contumaz".

- **Calculadora (`calculadora-materiais.html`) pra laptop e tablet** (10/2026, opção "A" escolhida pelo usuário a partir de
  mockups, página "Calculadora" do mesmo canvas): dados em 3 passos, com atalhos dos tamanhos de peça e das áreas mais comuns
  (`PECAS_COMUNS`/`AREAS_COMUNS`, só preenchem os campos) e modelo/junta em botões (`renderBotoesEspacador`; os `<select>`
  escondidos continuam guardando o valor e só mostram as juntas que existem pro modelo). Resultado num cartão escuro: o número
  grande, o desenho da peça na proporção com os encaixes de cada lado e a conta explicada (peças no ambiente × encaixes por
  peça = total), produto sugerido e "Adicionar N ao orçamento". A fórmula não mudou. 900 px+ dados e resultado lado a lado.

- **Mix inicial / Mais vendidos** (10/2026, pedido do usuário: "cliente novo pede um orçamento dos produtos que mais vendem
  pra avaliar"; decisões em entrevista). `GET /api/mix-inicial` (`routes/relatorios.js`, cálculo puro em
  `routes/lib/mixInicial.js`, guardado 30 min no servidor): produtos comprados pelo **maior número de lojas** nos últimos 12
  meses (faturado oficial pelo código do ERP + pedido do app; a loja conta uma vez, então não precisa da regra de "pedido do
  app já faturado"), **por canal** (classificatório da política, sem = Varejo; canal com menos de 5 lojas usa a carteira toda,
  `TODOS`), agrupado por `grupoDoProduto` com as medidas na ordem de lojas; promocional = base; fora da Lista de Preços não
  entra; conta da representação não é loja. No app (`montarMixInicial`/`rankingMixInicial`, `index.html`; cópia em
  `cortagMixInicial_v1`, vale sem internet, busca de novo depois de 12 h): cada produto entra na **medida mais vendida que pode
  entrar** - fora o Preço Fixo no canal e o item sem previsão de chegada - e, com cliente escolhido, **sai o que ele já compra**
  (comprados dos 12 meses, `COMPRADOS_CACHE`). Duas portas: **"✨ Montar mix inicial"** com o orçamento vazio (abaixo da busca do
  Pedido e na gaveta vazia): pergunta o valor (vem o pedido mínimo CIF da região) e põe **1 embalagem de cada** até ele, sem
  impostos (preço com classificatório, sem campanha; embalagem que passaria mais de 10% do valor é pulada); e o card **"Mais vendidos"** no início da aba Produtos, que abre a grade
  (mesmo visual da campanha aberta, `campanhaAberta = MAIS_VENDIDOS`) com seleção, "+ Orçamento" e card/encarte (até 24).

- **Cortadores manuais 5% na 1ª compra** (10/2026, e-mail da Adm. de Vendas "Campanha Cortadores Manuais" com a planilha
  `Campanha_Cortadores_Manuais...xlsx`; decisões do usuário: desconto **aplicado no orçamento** + **bloco na aba Clientes**; o
  placar da comissão extra do representante ficou de fora). De 01/09 a 30/11/2026, Canal Varejo: cliente sem cortador manual
  em 2026 ganha **5% sobre o preço fixo** dos cortadores manuais (família "01 - CORTADORES MANUAIS") **só no mês da 1ª compra**;
  no ERP o vendedor lança no campo **Desconto Adicional**. Lista de 243 códigos da aba "Clientes - Desconto Extra 5%" fixa em
  `routes/lib/campanhaCortadores.js` (`CODIGOS`; lista nova = trocar ali). O `/api/clientes/sync` manda `desconto_cortadores`
  ({ate, primeira, valor12m}): sem compra desde 01/09 = até 30/11; com compra = até o fim do mês da 1ª (implantação no ERP,
  carteira inclusive, ou pedido do app; implantado antes de 01/09 conta pelo faturamento - a planilha é por faturamento).
  No app vira uma regra de campanha a mais no orçamento do cliente (`regraCortadoresDoCliente`/`regrasDoOrcamento`, `index.html`,
  `soNoPrecoFixo`): com a Black Friday dos cortadores (15% no fixo, "não acumulativo") **vale a maior** (decisão do usuário).
  Faixa verde no card do cliente (Pedido/Levantamento) e bloco "Cortadores 5% · 1ª compra" em Pra vender hoje (quem ainda não
  comprou primeiro, por faturado em 12 meses). Em 22/10/2026: 228 sem compra, 5 com 1ª compra em outubro, 10 já vencidos (setembro).
  A planilha também traz a comissão extra (média jul–dez/2025 83, gatilho 109/mês); o app conta 46 cortadores faturados em
  outubro, igual à planilha - dá pra virar um placar no Dashboard se o usuário pedir.

- **Lista do cliente: texto, foto ou PDF → conferência → orçamento** (10/2026, item 3 de "Voz e lista de itens" com foto e PDF
  junto, pedido do usuário: "há clientes que mandam PDF, foto de orçamento também"; opção "C" dos mockups "Cortag · Lista colada do
  WhatsApp"). Botão **"📋 Colar lista do cliente"** abaixo do mix inicial no Pedido (e na gaveta vazia): Colar texto / Foto ou print
  / PDF. **Texto e PDF com texto são lidos no aparelho, sem internet e sem IA** (`<motor-lista>` no `index.html`, testado):
  `linhasDaListaCliente` tira saudação/"obrigado"/cabeçalho, marcador e numeração "1. 2. 3." em sequência; `interpretarLinhaLista`
  acha a quantidade (número com unidade "2 cx"/"500 pç", "x 12", "qtd 12", número no fim, número no começo) e deixa a medida no
  produto ("75 cm", 8" vira "8 pol" e o "pol" sai da busca); no PDF os valores em reais saem e o nº do item ("001") também.
  `produtoDaLinhaLista` usa a busca do app (`buscarComPontos`, a mesma `searchProducts` com a chave de ordem): código/EAN na linha
  acha direto; um só no topo (ou o único dos empatados que o cliente já compra, `comprados-recentes`) = pronto; empatados ou palavra
  faltando = escolher (até 6, rótulo sem o começo comum, `rotulosDistintosLista`); nada = não achei. `quantidadeDaLinhaLista`: caixa
  × embalagem, "500 pç" de produto "C/ 50 UN" = 10 pacotes, sobe pro múltiplo da embalagem; "disco 110" sem outro número = 110 é a
  medida se o catálogo tiver (1 embalagem, avisado). Junto: `normalizarBusca` passou a tratar "08" = "8" e "8,0" = "8" (o catálogo
  tem COLHER ... 08" e BROCA 8,0 mm) - vale pra toda busca do app.
  - **Conferência em grupos** (`renderListaCliente`): Pra escolher (botões com as opções + "Buscar outro produto") · Não achei (busca
    no catálogo) · Quantidade ajustada (com o porquê) · Prontos (recolhido), −/+ na embalagem, "Deixar de fora"/"Tirar". Decisão do
    usuário: **linha em dúvida que não foi escolhida fica de fora**; "Pôr N itens no orçamento" soma (`addToCart`, não troca o
    orçamento) e o aviso diz o que ficou de fora. **A quantidade se digita** (11/2026, pedido do usuário: com o −/+ era
    difícil sair de um 7617 lido errado): o número entre −/+ é um campo; tocar seleciona tudo, ao sair (ou Enter) vale no
    múltiplo da embalagem pra cima ("digitou 5 → 6"). Número de 3-4 dígitos depois de "Cód."/"Código" (4 depois de "Ref.") é o
    código do cliente (etiqueta de preço da loja; "ref 12"/"ref 115"/"ref 20 kg" não, "ref" também é "reforçado") e número colado numa letra ("M14",
    "G120", marcado pelo `palavrasDaLinhaLista`) é especificação: nenhum vira quantidade. As regras de "esse número é código" ficam
    em `codigosDaLinhaLista`; quantidade da IA igual a um código da linha (menos os 4 dígitos do começo, que podem ser a
    quantidade) vale a do texto ou fica sem. O campo atualiza valor e total na hora e a tela só é redesenhada depois do toque
    (redesenhar no `change` trocava o botão entre o apertar e o soltar e o toque seguinte se perdia); botão tocado com o campo
    ainda em foco aplica o campo antes. Total sem impostos com o classificatório, sem campanha (mesma conta do mix inicial).
    No PDF, linha sem produto e sem unidade é cabeçalho/total e é ignorada ("N sem produto ignoradas").
  - **Foto (e PDF escaneado, até 3 páginas)**: o celular reduz pra JPEG de 1600 px e manda pra `POST /api/assistente/itens-da-imagem`
    (`routes/assistente.js`; até 3 imagens, 20 por 10 min por usuário, confere o login antes de ler o corpo - `ROTAS_PAYLOAD_GRANDE`):
    o **Gemini só lê** e a rota devolve só `{texto, quantidade, unidade}` limpos (`itensDaRespostaGemini`); o produto sai da mesma
    conferência (`linhaDaImagemLista`: com a quantidade da IA, o texto inteiro é o produto). Modelo padrão passou a `gemini-2.5-flash`
    (`GEMINI_MODEL` troca). **Sem internet a foto fica guardada** (decisão do usuário; IndexedDB `cortag-listas`, a foto sai do aparelho
    depois de lida) e é lida sozinha quando o sinal volta (`lerListasGuardadas`: `online`, voltar pro app, 3 s depois de abrir); faixa
    no Pedido "📋 N listas esperando internet · Ver" / "lida · Conferir". Logout apaga (`apagarListasDoAparelho`). **LGPD**: a foto pode
    ter nome/CNPJ/telefone do cliente e o plano grátis do Gemini pode usar o que recebe pra treino - decisão do usuário (10/2026):
    **fica no plano grátis**, ciente disso.
  - Também corrigido: o "Montar mix inicial" do Pedido só ganhava o clique com reconhecimento de voz no navegador (`initVoiceSearch`).
  - **Compartilhar do WhatsApp** (10/2026, opção "B" dos mockups, segunda fila do canvas): no Android com o app instalado, segurar
    a mensagem/foto/PDF › Compartilhar › **Cortag**. `share_target` no `manifest.json` (POST multipart pra `./compartilhar`, campo
    `arquivos`, até 3) → o `sw.js` guarda no IndexedDB `cortag-compartilhado` (`receberCompartilhado`) e abre `index.html?compartilhado=1`
    → `abrirCompartilhado` lê, apaga (compartilhamento de mais de 30 min é descartado) e cai **direto na conferência** pro cliente do
    orçamento aberto; o topo da conferência mostra "Pra CLIENTE · trocar" (`#lcParaBtn`, o mesmo ⇄ do card, `selectLevClient`). Só
    funciona com o SW ativo (o GitHub Pages não aceita POST); iPhone não tem (o Safari não suporta), a janela de colar mostra a dica
    de copiar/salvar (`dicaCompartilharLista`). Mudou o manifest → `CACHE_VERSION` v6 (o teste confere que manifest e SW combinam).
  - **Tabela de PDF de pedido do cliente** (10/2026, PDF real da CONSTRUBASSO: "Qtde Código Ref. Produto Marca"): o cabeçalho diz a
    coluna da quantidade e onde começa a descrição (`colunasDoCabecalhoLista`/`linhaDaTabelaLista`); as colunas numéricas antes da
    descrição são o **código do cliente** (não é quantidade nem código Cortag) e a marca do fim sai. Antes o "12,00" sumia como valor
    em reais e o "3893" do cliente virava "3.894 colheres" (orçamento de R$ 2,4 milhões). Sem cabeçalho, "12,00" no começo da linha
    do PDF é a quantidade.
  - **Ponto de milhar** (10/2026, foto real de tabela de preço da Cortag: "60.200 RODEL Ø7 X 80 mm", 50 de 51 linhas em "Não achei"):
    `semPontoDeMilharLista` tira o ponto antes de achar código e quantidade ("60.200" = código 60200, "1.000 un" = mil); valor com
    vírgula ("1.234,56") não muda. Junto, `normalizarBusca` separa a letra do número depois dela ("7x80" = "7 x 80", "M14" = "M 14",
    dos dois lados): o termo da lista virava "7x80" e o "RODEL Ø7 X 80 mm" não era achado nem pelo nome. Conferido no catálogo: os
    1.719 produtos continuam em 1º buscando o próprio nome.
  - **Cliente sugerido pela lista** (10/2026, pergunta do usuário: "o app não consegue ver o WhatsApp de origem?" - não: o compartilhar
    do Android só manda o conteúdo, sem o número). O app procura pistas no que chegou (`clienteDaListaCliente`, `<motor-lista>`): **CNPJ**
    no texto/PDF (`cnpjsDaListaCliente`, sem o da Cortag) ou lido na foto pelo Gemini (`cnpj` na resposta de `/itens-da-imagem`, guardado
    junto da foto que espera internet) que bate com um cliente só; senão o **nome de quem mandou** no texto copiado de várias mensagens
    ("[10:30, 28/10/2026] Marcos Silva: …", `remetenteDaListaWhatsapp`; o prefixo sai das linhas) contra o nome do WhatsApp do comprador
    cadastrado (todas as palavras do cadastro no nome do contato; o mais específico vence, empate = nada). **Só o CNPJ escolhe sozinho** (sem cliente no
    orçamento e sem outro cliente guardado com a foto); pelo nome, ou com outro cliente aberto, a conferência mostra "A lista parece ser de X · Usar" (`#lcUsarSugeridoBtn`, que
    troca pelo `deixarClienteAnterior`); quando bate, o "Pra" mostra "✓ pelo CNPJ da lista"/"pelo WhatsApp de quem mandou".
  - **Foto com código do cliente e "CORTAG"** (10/2026, foto real: 7 de 19 linhas em "Não achei", "17205 CORTAG DISCO FLAP AZUL G60
    4.1/2", "8883 CORTAG DESEMPENADEIRA ESTRIADA"): a marca "cortag" sai da busca da lista (`ENFEITES_LISTA`; quase nenhum nome do
    catálogo tem); número de 4 dígitos no começo da linha com quantidade conhecida é o código do cliente e sai; a busca aceita a
    abreviação do catálogo (palavra digitada que começa com a do nome, 4+ letras: "desempenadeira" acha "DESEMP.", vale pra toda
    busca); sem nenhum resultado, tenta sem cada número (o 4" do "REBOLO COPO CONICO 4 M14 G120 100MM", o "100PC" da cunha) e vai
    pra "Pra escolher", nunca pronto. Na ordem da busca, faltar palavra de 3+ letras pesa mais que faltar unidade ("mm"). Conferido
    no catálogo real: o próprio nome em 1º continua 1.792 de 1.793. Também com resultado, se o melhor achado tem palavra faltando,
    tenta sem cada número e põe na frente quem tem todas (foto real: "NIVELADOR 1,5MM ECO 50PCS" só oferecia o SUPRA "C/ 50 UN"
    - o "50" é o pacote e o ECO do catálogo vem em C/500). A busca "Buscar outro produto" da linha "Pra escolher" ficava
    espremida na linha dos botões; agora vai em cima deles, na largura toda.
  - **KAEF sempre por último** (10/2026, pedido do usuário: "menor peso, prioridade só quando buscados"; 44 produtos com "KAEF" no
    nome): `kaefPorUltimo` (`<motor-busca>`, `p._kaef` no `prepararProdutoParaBusca`) põe os KAEF no fim da busca (Pedido, aba
    Produtos, lista do cliente, "Pela ficha técnica") e da grade de cada família do Catálogo. Na frente só com "kaef" digitado
    (`buscaPedeKaef`, "kae" já vale) ou o código/nome exato dele. Na lista do cliente KAEF não empata com outra marca (não vira
    "Pra escolher" por causa dele).

- **"📷 Pela etiqueta"** (11/2026, a partir de um teste com fotos reais de expositor e blisters de discos/lâminas; pedido do
  usuário depois de ver o resultado): botão no Pedido (abaixo de "Colar lista do cliente", some com a busca digitada) e no
  Levantamento (ao lado de "Contar por voz"). Abre a câmera no mesmo toque (`#lcEtiquetaInput`, `capture="environment"`), a foto vai
  pra `/api/assistente/itens-da-imagem` com `modo: 'etiqueta'` (`PROMPT_ETIQUETA`, `routes/assistente.js`: lê tipo, linha, medida,
  dentes e o código de 5 dígitos impressos; sem CNPJ na resposta) e os itens passam pela **mesma conferência da lista do cliente**
  (`lc.modo = 'etiqueta'`, `abrirEtiqueta`, `index.html`): no Pedido, 1 embalagem no orçamento; no Levantamento (`lc.destino = 'lev'`),
  +1 no estoque, sem mexer nas falas pendentes da voz. Sem internet, a foto do "Tirar foto" antigo não é guardada; a da câmera dentro do app
  (ver "Câmera dentro do app" abaixo) é guardada e lida quando o sinal volta. O teste que levou a isso: comparação por imagem (CLIP, inclusive o MobileCLIP que caberia no celular) acerta o **tipo**
  (lâmina × disco) mas não a medida/linha, e no expositor inteiro errou todos os discos diamantados; a etiqueta diz tudo e a busca do
  app já acha o produto. Junto, desempate no `produtoDaLinhaLista` (`<motor-lista>`, vale pra lista do cliente também): no empate sem
  palavra faltando, o **único** nome sem palavra além das escritas vai pronto ("... porcelanato turbo 110 mm" = 60863, não o
  "PORCELANATO PLUS"). O desempate vale **só na etiqueta** (`ctx.etiqueta`), depois da regra do histórico do cliente, e sigla de 2
  letras/número do nome que não foi lido impede ("cortador 750" não vira o "HD-750 G2") — achado do `revisor-cortag`: na lista do
  cliente e na voz mudava 281 de 2.802 termos curtos. Limite próprio da etiqueta (60 fotos/10 min; a lista do cliente é 20).
  - **Mais rápido entre uma foto e outra** (11/2026, PR 1 de 2 da conversa "como dar mais agilidade entre uma leitura e
    outra"; decisões do usuário: entra direto também no orçamento, não só no Levantamento). (A) **Código de barras da foto
    primeiro**: `codigosDeBarrasDaFoto` (BarcodeDetector na foto inteira; sem ele, ZXing na foto já reduzida; até 2,5 s) e, com
    produto do catálogo, sem Gemini (`etiquetaPorCodigoDeBarras`) - funciona sem internet; DUN no Levantamento soma a caixa,
    unidade + caixa do mesmo produto na foto vão pra conferência. (B) **Entra direto** (`etiquetaDireto`, fase `'adicionado'`)
    só com **um produto na foto** e "pronto" **seguro** (`seguro` no `produtoDaLinhaLista`: código/EAN, nome sem palavra
    faltando ou o desempate da etiqueta; o pronto pelo histórico do cliente continua na conferência): tela "✓ No levantamento/
    orçamento" com Desfazer (volta pra conferência com a linha fora), "+1 de novo", "Tirar outra foto" e, pelo código de barras
    e com sinal, "Ler a foto inteira" (o do código entra junto da leitura da IA, `lc.barrasItens`, e volta se ela falhar). A
    foto só ensina o índice ("da loja") ao sair dessa tela sem desfazer. (E) Abrir a etiqueta acorda o servidor (`/health`, 1×
    a cada 5 min), foto da etiqueta em 1280 px, reconhecedor já carregado espera 3 s com internet (sem ela, os 20 s de antes).
    Testado no app local (Chromium, EAN-13 desenhado, Gemini simulado); **não testado em celular** (o BarcodeDetector do Android
    com foto real de blister).
    **1º teste real (Android, 11/2026)**: foto de longe com 4 embalagens (joelheira, fresa, disco strip, limpador) devolveu só 2 da
    IA; de perto, 2 de 2 (a fresa "Ø 5 mm a 35 mm" fica em "Pra escolher" com a 60215 "35 x 76mm": o catálogo não escreve o 5).
    Corrigido: foto da etiqueta **de volta a 1600 px** (a 1280 do PR #338 perdia texto), a frase dos parecidos no prompt fala de
    **várias embalagens** (antes "o produto deve ser um destes" puxava a IA a ficar só no que estava na lista) e, opção **"A"** do
    usuário, o produto do código de barras entra na hora e a IA lê a mesma foto **em segundo plano** (`procurarOutrosNaFoto`, sem
    parecidos): o que houver a mais aparece em "Também na foto: N · Conferir"; o do código (ou leitura em dúvida com ele entre as
    opções) não volta. No máximo 20 dessas leituras a cada 10 min por aparelho (`OUTROS_NA_FOTO_MAX`; a rota aceita 60 e a etiqueta
    sem código de barras não pode ficar sem); passou disso ou falhou, fica o "Ler a foto inteira" à mão.
    **2º teste real (gancheira de discos e lâminas, 11/2026)**: a IA leu 'LÂMINA DE SERRA CIRCULAR 110 mm - 4.3/8" Furo - 20 mm -
    13/16" 36 dentes' e dava "Não achei" sem opção (o catálogo não escreve furo nem polegada; o plano B tira só um número). Agora,
    sem nenhum achado, `semFuroNemPolegadaLista` (`<motor-lista>`) busca de novo sem "furo N mm" (só quando sobra outra medida em
    mm: em serra copo/broca o furo é o tamanho) e sem a fração logo depois de "N mm"; o achado assim nunca é `seguro` (não entra
    direto). Vale pra lista do cliente, etiqueta e voz.
    **3º teste real (11/2026)**: etiqueta lida como "disco de corte diamantado porcelanato vidro diamond force 110 mm 62118" dava
    "Não achei" ("Diamond Force" é o nome da linha na caixa; o 62118 não existe - o produto é o 62796, confirmado pelo usuário).
    Ainda sem achado, `semPalavrasForaDoCatalogoLista` tira as palavras de 4+ letras que nenhum nome do catálogo tem (nem
    abreviada: "titanium" fica pelo "TITAN"; vocabulário em `palavrasDoCatalogoLista`, "porcelanato/vidro" = duas) e o achado
    vai **sempre pra escolher** (tirar a palavra pode tirar o atributo pedido), ordenado por `pelaPalavraRaraLista` (KAEF por
    último, menos palavras faltando, palavra mais rara na frente: o "vidro" do 62796 antes dos turbo porcelanato).
  - **Reconhecimento por foto no aparelho** (11/2026, 2º PR): antes do Gemini, o celular calcula o vetor da foto com o **DINOv2-small
    int8** (Meta, **Apache 2.0**, 24 MB) no **onnxruntime-web 1.31.1** (15 MB de WebAssembly) e manda junto os **30 produtos de foto
    mais parecida** (`candidatos`, até 40, na rota da etiqueta): o Gemini escolhe dentro da lista e o servidor só devolve `codigo` que
    esteja nela (vai pronto na conferência pelo `codigos` da linha). **Sem internet** (ou com a leitura falhando), a conferência mostra
    os 5 mais parecidos pra escolher (`opcoesFoto`). Foto de etiqueta com **um produto só, confirmado**, vira referência "da loja" do
    código (`POST /api/produto-vetores/loja`, pela fila offline, até 8 por código). **O MobileCLIP ficou de fora: a licença da Apple
    só permite pesquisa não comercial.** Escolha do modelo pelo teste com fotos reais (13 fotos, 70 referências do site): DINOv2 pôs o
    certo entre os 6 primeiros em 8 de 9 recortes da gancheira (pior 21º), melhor que o MobileCLIP S2 (pior 45º). Cuidado medido:
    foto de celular tem EXIF de rotação (o navegador gira; o Python dos testes não girava). Vetor = CLS normalizado, 384 int8 (escala
    por vetor), pré-processamento do modelo (lado menor 256, recorte central 224, média/desvio do ImageNet, redução pela metade até o
    tamanho); conferido JS × Python: cosseno 0,993.
    - Índice: `produto_vetores` (`routes/produtoVetores.js`, `routes/lib/vetoresFoto.js`, `MODELO_VETOR` igual no `index.html` — o
      teste confere); 'catalogo' = foto do produto, **gerado pelo admin no Painel** (grupo "Reconhecimento por foto", "Gerar índice das
      fotos": calcula no próprio aparelho a partir das miniaturas, só as fotos novas/trocadas; 70 fotos em 31 s no laptop) — o Render
      free não roda o modelo. Aparelho baixa `GET /versao` (barato) e o índice inteiro (~1 MB) só quando muda; cópia no IndexedDB
      `cortag-vetores`. Status na linha "Reconhecimento por foto" do card do Painel.
    - Arquivos do reconhecedor na `LIBS` do `sw.js` (conferidos pelo hash, guardados na 1ª vez), `INTEGRIDADE_CDN` e o `.mjs` no import
      map; o modelo fica no **Hugging Face, endereço preso à revisão** (o teste de SRI aceita só esse host fora das CDNs). CSP ganhou
      `'wasm-unsafe-eval'`. Baixa sozinho (`prepararReconhecedor`) só com o índice não vazio, com o service worker ativo e fora da rede
      móvel (mesma regra/"baixar agora" das miniaturas); sem ele no aparelho, a etiqueta funciona como antes (só o Gemini).
    - **O modelo roda num worker** (`reconhecedor-worker.js`, 11/2026, relato do usuário: "uns 5 segundos do clique até a foto
      ser capturada"): com 1 thread o onnxruntime roda a foto inteira de uma vez e, na página, travava a tela ~3 s por foto (CPU 6x:
      2,6-2,9 s; a 1ª foto ainda carregava o modelo, 6,8 s) - o toque seguinte no botão da câmera esperava. A página baixa e confere
      os 4 arquivos (`fetchConferido`) e manda o conteúdo pro worker (`reconhecedorNoWorker`; o worker não baixa da CDN, `importScripts`
      não confere SRI); worker que não abre = roda na página como antes (`reconhecedorNaPagina`). O worker está em `PAGINAS_OFFLINE` do
      `sw.js` (v9). Junto, o flash e a ficha saem logo depois de copiar o quadro e o JPEG é feito depois. Medido (CPU 6x, câmera falsa):
      do dedo ao flash 2,1-3,7 s → ~0,2 s a partir da 2ª foto.
    - **Gemini sobrecarregado** (11/2026, log `[lenta]` de 05/11: de 43 fotos, 24 em até 3,5 s, 5 entre 20 e 40 s e 3 falhas -
      2 nos 45 s de prazo e 1 "high demand" 503): a etiqueta espera o modelo principal até 12 s (`GEMINI_ETIQUETA_PRAZO_MS`) e, passou
      disso ou veio 429/5xx, tenta uma vez o de reserva (`GEMINI_MODEL_RESERVA`, padrão `gemini-3.5-flash`, prazo 20 s; em 06/11/2026 o `gemini-2.5-flash-lite` respondia 404 "no longer available to new users" e as fotos que caíam nele voltavam "não li": reserva com erro de configuração fica desligada 6 h e a foto volta com a falha do principal, 502, que o app guarda e tenta de novo; em produção o `GEMINI_MODEL` é `gemini-3.5-flash-lite`; desde 11/2026 o principal com 404 também tenta a reserva, e os Gemini 3+ flash vão com `thinkingLevel: 'minimal'` (`configDeRaciocinio`; o 2.5 flash segue com `thinkingBudget: 0`; o raciocínio padrão deixava cada foto em 6–10 s) - modelo que recusar o parâmetro (400 falando de "thinking") é chamado de novo sem ele na hora e fica marcado até reiniciar;
      `lerImagemNoGemini`, `routes/assistente.js`). A foto da lista do cliente continua com 45 s e sem reserva. As fotos confirmadas
      no "Pronto" vão pro índice "da loja" num envio só, de 40 em 40 (`ensinarFotosDaEtiqueta`; `POST /api/produto-vetores/loja` com
      `fotos`, um INSERT com `UNNEST` - antes 30 requisições ao mesmo tempo); `{ c, v }` sozinho ainda vale (fila offline antiga).
    - Testado no app local (Chromium, Gemini simulado): etiquetas reais com o certo em 1º, 4º, 1º e 1º dos 30, ~0,7 s por foto;
      sem internet, o certo entre os 5. **Não testado num celular de verdade** (tempo e memória do modelo no Android/iPhone).
    - Achados do `revisor-cortag` já tratados: o código/EAN lido no texto vale mais que o palpite da IA entre os parecidos; o
      reconhecedor só baixa sozinho com Wi-Fi/cabo dito pelo navegador ou em computador (iPhone não diz: só pelo "baixar agora"
      da tela da etiqueta) e nunca sem WebAssembly SIMD (iPhone antes do iOS 16.4); foto da loja recusada pelo servidor sai da
      fila calada (`tipo: 'vetor-foto'`); só ensina o índice o produto que veio da leitura ou das sugestões (não o de "Buscar
      outro produto"); linha "Não achei" da etiqueta ganha as sugestões pela foto. **Pendente:** o admin não tem como apagar
      fotos "da loja" de um código (confirmação errada puxa o código pra cima em fotos parecidas) — se acontecer, SQL no Supabase
      (`DELETE FROM produto_vetores WHERE origem = 'loja' AND codigo_sku = '...'`) ou um botão no Painel.
  - **Câmera dentro do app e fila em segundo plano** (11/2026, "Etiqueta, PR 2"; opções "A" dos mockups "Cortag · Etiqueta com
    câmera ao vivo": toque pra fotografar + a pronta entra na hora): "📷 Pela etiqueta" abre `#etqCam` (`abrirCameraEtiqueta`,
    `index.html`; câmera pelo `getUserMedia`, como o `#modoLeitor`) e cada toque no disparo é uma foto (quadro do vídeo em JPEG).
    A leitura roda atrás, uma foto por vez (`processarFilaEtiqueta`/`processarFotoEtiqueta`: código de barras, parecidos pela
    foto e a IA, o mesmo caminho do PR 1) e cada foto vira uma ficha embaixo: lendo · **pronta** (um produto só e "pronto"
    `seguro`, a régua do entra direto: soma na hora, aviso verde de 2 s, `somarEtiquetaNoDestino`) · pra conferir · não li · sem
    internet. Tocar na ficha abre uma folha com a foto (escolher entre as opções, Desfazer, Tirar da fila); "Desfazer" desfaz a
    última pronta. **"Pronto"** (ou o ✕) espera o que está lendo, ensina o índice com as prontas confirmadas que tinham o vetor
    (`ensinarFotoDaEtiqueta`), guarda no aparelho a foto que esperava internet (mesmo IndexedDB da lista do cliente, com `modo:
    'etiqueta'`/`destino`; a faixa 📋 agora aparece também no Levantamento, `listaGuardadaFaixaLev`, e a leitura usa o modo da
    foto) e abre a conferência de hoje só com o que ficou em dúvida (`lc.varias`: sem o "entra direto"; opções pela foto de cada
    foto em `item.opcoesFoto`; "Tirar mais fotos" volta pra câmera), com o resumo "N no levantamento · M pra escolher · K não
    li". Sinal que volta com a câmera aberta põe as que esperavam de novo na fila; app em segundo plano solta a câmera; logout
    fecha. Sem câmera no app (sem permissão, navegador sem `getUserMedia`): o "Tirar foto" do PR 1, com aviso. Testado no app
    **Trocar câmera** (11/2026, relato do usuário: a grande angular não foca de perto): botão ao lado do ✕ (`trocarCameraEtiqueta`),
    só com 2+ câmeras traseiras (a frontal fica fora); a escolhida fica em `cortagEtqCamera_v1` e abre na próxima vez. **Zoom 1x/2x**
    acima do disparo (`aplicarZoomEtiqueta`): o da câmera (`applyConstraints` zoom) quando o celular deixa, senão digital (vídeo
    ampliado, foto recortada no meio: 2560 → 1280 px), pra fotografar de mais longe, onde foca; fica em `cortagEtqZoom_v1`. Testado no app
    local (Chromium com câmera falsa, IA simulada): certa/dúvida/ilegível, escolher na folha, Desfazer, sem internet e o Pedido;
    Leitura com prazo de 60 s; 429/5xx ou falha de rede deixam a foto esperando (não "não li"); ✕ durante o "Pronto" fecha
    já e guarda as que estavam lendo. **não testado num celular de verdade** (foco e nitidez do quadro do vídeo × a foto da câmera do celular).

- **Trocar câmera e zoom iguais em toda câmera do app** (11/2026, relato do usuário: o leitor de código de barras sofria com a
  grande angular como a etiqueta; pedido junto: "padroniza esses botões em todos os lugares onde se usa a câmera"): o leitor de
  código de barras (`#scannerModal`), o celular como leitor do tablet (`#modoLeitor`) e a etiqueta (`#etqCam`) têm o mesmo botão
  redondo de trocar câmera (`.camTrocar`, só traseiras, some com uma só) e o mesmo 1x/2x (`.camZoom`), com a câmera e o zoom
  guardados no aparelho e valendo nas três (`cortagEtqCamera_v1`/`cortagEtqZoom_v1`, nomes da 1ª versão de propósito). Funções em
  comum: `abrirCameraTraseira`, `listarCamerasTraseiras`, `proximaCameraTraseira`, `aplicarZoomCamera` (1x nunca abaixo de 1: o
  `zoom.min` 0,5 é a grande angular), `focoContinuo`, `ligarControlesCamera`; tela nova com câmera usa as mesmas. Zoom sem suporte
  da câmera = digital: o leitor nativo lê o meio do quadro (`quadroDoLeitor`), a etiqueta recorta a foto; no ZXing só amplia a
  tela (a dica do leitor não sugere o 2x nesse caso). **Bug corrigido junto:** o `@zxing/library` 0.21 não devolve "controles"
  (isso é do `@zxing/browser`) e o leitor chamava `controls.stop()` na 1ª leitura: no iPhone (sem BarcodeDetector) o leitor de
  código parava sem entregar o código e, no `#modoLeitor`, a câmera não desligava. Agora o app abre o stream e usa
  `decodeFromStream` + `reset()`. Testado no app local com vídeo falso de EAN-13 (antes não lia em 15 s; agora 26 ms) e fechar no
  meio da abertura sem câmera ligada; **não testado num celular de verdade** (troca entre lentes, zoom da câmera).

- **Telefone do vendedor no cadastro do usuário** (11/2026, pedido do usuário: "fica pras fichas, fotos e orçamentos sem
  preencher toda vez"): `usuarios.telefone` (NULL = nunca preenchido, '' = apagado), `PUT /api/auth/usuarios/:id/telefone`
  (mesmas regras do nome: admin troca o de qualquer um, vendedor só o próprio; 10 a 13 dígitos), e `/auth/me` e o login
  passaram a devolver `id` e `telefone`. Cadastro: Painel › Conta ("Seu telefone" + "Cadastrar/Trocar meu telefone"), o ícone
  de telefone na lista de usuários (admin) e o próprio campo do card de oferta (ao sair dele, grava). Vale no card/encarte/status,
  na apresentação, no tablet, no PDF do orçamento ("Represent."), na imagem ("Atendimento"), no fim do texto do WhatsApp e no
  PDF do levantamento (`telefoneDoVendedor`, `index.html`). Cópia no aparelho `cortagVendedorTelefone_v2` ({email, tel,
  pendente}): sem internet a troca vale no aparelho e vai na próxima abertura (`sincronizarTelefoneVendedor`); o número antigo
  digitado no card (`cortagVendedorTelefone_v1`, só deste aparelho) sobe pro cadastro uma vez, se ele ainda não tem telefone.

- **Quantidade digitável em todo −/+** (11/2026, relato do usuário: com embalagem de 1, pôr 80 era apertar o + 80 vezes):
  o número entre −/+ do card do produto (Pedido/Produtos), do item do orçamento e do Estoque/Pedido do Levantamento é um
  campo (`ligarCampoQtd`, `index.html`): tocar seleciona tudo, Enter ou sair aplica; orçamento e pedido do levantamento sobem
  pro múltiplo da embalagem (com aviso, `qtdDigitadaComAviso`), estoque vale 1 a 1, 0 vale no levantamento. **No celular o
  `change` chega no mousedown, depois do pointerup e antes do click**: o redesenho espera o click (`redesenharDepoisDoToqueQtd`,
  700 ms se foi rolagem) e o foco volta pro campo tocado (`QTD_CAMPOS`) - redesenhar na hora perdia o toque no +.

- **Tela acesa com o app aberto** (10/2026, pedido do usuário: no levantamento a tela apagava pelo tempo do celular): Wake Lock
  do navegador (`pedirTelaAcesa`/`initTelaAcesa`, `index.html`), ligado por padrão, pedido de novo ao voltar pro app e no 1º
  toque; o celular solta sozinho ao trocar de app/bloquear e pode recusar com economia de bateria. ⚙ › "Deixar a tela apagar
  sozinha" desliga (`cortagTelaAcesa_v1` = '0'). Navegador sem o recurso (iPhone antes do iOS 16.4) só vê o aviso. A
  `tela-cliente.html` já fazia o mesmo.

- **Relatório do gerente: objetivo do ano e do trimestre por cliente** (11/2026, PR 1 do plano "Fechamento 2026"). O gerente de
  vendas (Vilmar, vilmar.junior@cortag.com) mandou em 06/11/2026 a planilha "Análise de Resultados e Oportunidades" (10 abas:
  objetivo por canal e mês, faturamento × 2025, sem compras, meses sem compra, inativos do Salesforce, Meta Q4 por matriz e por
  cliente, Faturamento × Objetivo 2026, lançamentos, família). Painel › Importar reconhece pelas abas ("META Q4 Clientes" +
  "Faturamento - Objetivo 2026"; `lerRelatorioGerente`, `importadores.js`; colunas pelo título) → `POST
  /api/clientes/classificatorio/relatorio-gerente/importar` (só admin; contas em `routes/lib/objetivosGerente.js`). Grava, trocando
  por inteiro: **`objetivos_trimestrais`** (mesmo formato do importador antigo) e **`objetivos_anuais`** `{ano, objetivos, mensal}`.
  Chave (`chaveDoGrupo`): `matriz_grupo` pra quem tem grupo e não é Rede (soma as lojas do grupo); **`#<id>` pra Rede e pra cliente
  sem grupo** - filiais de mesmo nome sem grupo (as duas GRACIOSA) ficavam com os objetivos somados contra o faturado de uma loja só
  (achado do `revisor-cortag`); loja Rede dentro de grupo com lojas não-Rede entra também no grupo. O status procura `#<id>`,
  depois o grupo e por fim o `matriz_grupo || nome` do importador antigo (`chavesDoStatus`). O importador antigo pulava as redes.
  A aba anual **não tem código**: o cliente é achado pelo código cruzando nome cortado em 30 letras + cidade com as abas "Meses sem
  compras"/"META Q4 Clientes", e senão pelo nome inteiro desempatado pela cidade; nome repetido que a cidade não desempata vai pra
  "sem cliente", não chuta (na planilha de 06/11: 270 de 270 pelo código; 272 de 272 do Q4). **Importado em produção em 09/11/2026**
  direto no banco (a cópia da planilha que o usuário passou; o objetivo de jul-set ficou em `objetivos_trimestrais_backup_2026q3`;
  enquanto o PR não sobe, as lojas sem grupo também têm a chave pelo nome, que o servidor antigo lê). Decisões do usuário: objetivo do ano **por grupo** (matriz), **todos os vendedores veem**, só pelo **Painel** por
  enquanto (não pelo e-mail). O status do cliente devolve `objetivoAnual` {ano, objetivo, faturado, falta} contra o
  `faturamentoAnoCorrente` (faturado de fato no ano, grupo; Rede = a loja) - **ao vivo**, não o faturado da planilha. Card do
  Pedido/Levantamento: linha "Objetivo 2026 · 3% · faltam R$ 157,7 mil" (`linhaObjetivoAnual`); ficha: quadro "Objetivo 2026".
  O objetivo mensal da região é guardado pro Dashboard (PR 3).
  **Bloco "🎯 Objetivo 2026"** (PR 2, 11/2026): primeiro de "Pra vender hoje" na aba Clientes (`renderObjetivoAno`/
  `carregarObjetivoAno`, cópia `cortagObjetivoAno_v1`, vale sem internet; `GET /api/clientes/classificatorio/objetivos-ano`, com
  `lerComCache` e no limite da carteira). Por grupo, a mesma régua do status (grupo = lojas do `matriz_grupo`, Rede inclusive;
  `#<id>` = a loja): faturado de fato no ano, entrada no trimestre do objetivo importado e o maior pedido dos 12 meses (implantação,
  sem a série de 7 dígitos). Quem falta mais primeiro, "os N primeiros fazem metade do que falta", a loja que mais faturou abre o
  grupo. **"Montar proposta"** = `montarPropostaFaixa` com o valor **limitado ao maior pedido do cliente** (sem pedido em 12 meses,
  R$ 5 mil; `alvoPropostaObjetivo`): "faltam R$ 196 mil" não vira orçamento de R$ 196 mil. Em 09/11/2026: 189 de 242 grupos abaixo,
  faltando R$ 2,30 mi; o app soma R$ 4,80 mi faturados no ano × R$ 5,03 mi da planilha (o app tira à vista pendente e o relatório
  oficial importado vai até a véspera).
  **Recuperação** (PR 3, 11/2026): o bloco "Cortadores 5% · 1ª compra" põe primeiro quem **comprou cortador manual no ano passado e
  parou** (`cortadoresAnoAnterior` no `desconto_cortadores` do `/sync`, faturado de fato da família no ano anterior,
  `routes/lib/campanhaCortadores.js`; em 09/11/2026: 59 clientes da lista, R$ 196 mil em 2025), com "comprou R$ X de cortador em
  2025"; o **Para reativar** mostra "objetivo 2026: faltam R$ X" do grupo do cliente (`objetivoAnoDoCliente`, pelos `ids` de cada
  grupo na rota do objetivo do ano; a linha de Rede já somada no grupo fica de lado) e, em cada faixa, quem tem mais objetivo em jogo
  vem primeiro.
  **Lançamentos** (PR 4, 11/2026): a importação do relatório do gerente lê também a aba "Lançamentos 2025 - 2026" (código, ano,
  "Qtd PDVs" = lojas da região que já venderam) e grava `configuracoes.lancamentos` `{ano, itens: [{codigo, ano, pdvs,
  faturamento}]}` (249 em 09/11/2026, gravado direto no banco). **O catálogo agora sabe o que é lançamento**: selo "Lançamento 2026"
  no card da busca, na tabela do laptop e na grade do Catálogo (`htmlSeloLancamento`, `LANCAMENTOS_MAP` com cópia
  `cortagLancamentos_v1`, promocional = base); na ficha do cliente (aba Clientes), cartão **"Lançamentos que ele ainda não compra"**
  (`GET /api/clientes/:id/lancamentos`, `routes/relatorios.js`: a lista menos o que ele comprou em qualquer época, ERP em qualquer
  status ou pedido do app, sem os que saíram da Lista de Preços; em mais lojas primeiro), com "já vende em N lojas" e "+" que põe 1
  embalagem no orçamento (última lista de cada cliente em `cortagLancCliente_v1`, vale sem internet). Ainda não usado pelas campanhas (`exigeItens` continua digitado na regra) nem pela proposta.
  **Fechamento no Dashboard** (PR 5, 11/2026): cartão "Fechamento 2026" logo abaixo do cartão vermelho (`renderFechamento`,
  `curva-abc.html`; `fechamento` no `GET /api/dashboard/resumo` = `montarFechamento`, `routes/relatorios.js`: objetivo de cada mês
  do relatório do gerente × **faturado de fato** do mês). O objetivo do gerente é de **faturamento**; o cartão vermelho de cima
  continua sendo a **entrada de pedidos** com o objetivo digitado à mão (`meta_mensal_faturamento`). Três blocos: o mês atual
  (faltam, por dia útil até o fim do mês), do mês atual a dezembro (faltam, por dia útil até 31/12) e o ano inteiro só como
  informação. Dias úteis = segunda a sexta sem os feriados nacionais de data fixa (`diasUteisEntre`), contando de hoje. Conferido
  em 09/11/2026: o faturado do app bate com a tabela mensal do gerente a menos de ~R$ 10 mil por mês.
  **Famílias que ele comprava e parou** (PR 6, 11/2026): cartão na ficha do cliente (aba Clientes), abaixo dos Lançamentos
  (`loadClienteFamiliasParadas`, `index.html`; `GET /api/clientes/:id/familias-paradas`, `routes/relatorios.js`): famílias da Lista
  de Preços (`catalogo_precos.familia`) com **faturado de fato no ano passado** (ERP; o app só existe desde 05/2026) e **nenhum pedido
  neste ano** (ERP em qualquer status, carteira inclusive, sem a série de 7 dígitos, ou pedido do app válido, por `sqlDiaDoPedido`),
  promocional P/P1/P2 = base; a cópia guardada só vale no mesmo ano.
  Por CNPJ (código do ERP do cliente; sem código = vazio). Quem comprava mais primeiro, com a última compra e até 3 produtos de cada
  (o que mais faturou) com "+" que põe 1 embalagem no orçamento; produto fora da Lista de Preços não entra (família vem do catálogo).
  Última lista de cada cliente em `cortagFamParadasCliente_v1` (vale sem internet). Em 09/11/2026: 241 clientes, 889 famílias, R$ 1,02 mi
  em 2025 (Nivelamento pacote 231 mil, Cortadores 178 mil, Corte diamantado 120 mil).
  **Mix inicial com as referências do cliente** (PR 7, 11/2026, pedido do usuário: "quando selecionado o cliente, o mix usa a
  referência do cliente como na recuperação"): com cliente no orçamento, o "✨ Montar mix inicial" (`montarMixInicial`,
  `referenciasDoClienteParaMix`, `index.html`) põe primeiro o que é dele, nesta ordem: o que vence na Recompra (na quantidade dele),
  as famílias que comprava e parou (o produto que mais faturava de cada; a de cortadores manuais primeiro enquanto vale o 5% da 1ª
  compra), as 💡 sugestões (parou há mais de 1 ano) e até 8 lançamentos que ele não compra; só depois os mais vendidos do canal (sem
  o que ele já compra). Fora a Recompra, 1 embalagem de cada; item sem previsão de chegada fica de fora; para no valor digitado (até
  10% acima). Preço Fixo fica fora nas sugestões e lançamentos (como nos mais vendidos), não na Recompra nem na família parada
  (os cortadores entram pelo 5% no fixo); da família entra o 1º dos 3 produtos que couber. Trocar de cliente durante a espera
  cancela; toque duplo não monta dois. O aviso diz quantos vieram de cada lista. Sem cliente, igual a antes. Sem internet vale a última cópia de cada lista
  (as famílias e os lançamentos saíram da ficha pra `carregarFamiliasParadasDoCliente`/`carregarLancamentosDoCliente`).
  **Lançamentos nas campanhas** (PR 8, 11/2026): a exigência "% mínimo dos itens em lançamentos/família foco" da regra do Painel
  ganhou a caixinha **"Lançamentos do relatório do gerente"** com o ano (todos ou um só; `exigeItens.lancamentos` = `true` ou o
  ano). A regra gravada guarda só isso: os códigos saem de `configuracoes.lancamentos` na hora (`regrasComLancamentos` no
  `<motor-campanhas>`, testado; aplicado em `regrasDoOrcamento`, guardado enquanto regras e lista forem as mesmas), então lista nova do
  gerente vale sem editar a campanha. Os códigos digitados continuam somando. Sem a lista importada a caixinha fica desligada.
  **Lançamentos na proposta** (PR 9, 11/2026, último passo do plano): a "Proposta pra não cair"/"Montar proposta" do Objetivo 2026
  (`montarPropostaFaixa`) põe, depois do que ele parou de comprar e antes dos mais vendidos, até 8 lançamentos que ele ainda não
  compra (`carregarLancamentosDoCliente`, em mais lojas primeiro, 1 embalagem, sem Preço Fixo nem promocional); o aviso conta
  quantos lançamentos entraram.

- **Mesclar clientes não perde mais o que era do duplicado** (11/2026, achado de auditoria): `POST /api/clientes/mesclar` só passava
  pedidos e levantamentos, e o `ON DELETE CASCADE` apagava a ocorrência aberta no Pós-Vendas, o "Já falei" da Recompra/Para reativar e
  o alvo do placar Recuperados do removido. Agora eles passam pro mantido (nas tabelas de uma linha por cliente, a do mantido vale) e
  WhatsApp do comprador, contatos comerciais, nome do arquivo e posição da loja seguem a regra do "completa só o que está vazio" (as
  datas `_em` sobem pra agora). Tabela nova com `cliente_id ... ON DELETE CASCADE` que guarde decisão do vendedor entra na mescla.

- **Página 404 personalizada** (11/2026, opção "C" escolhida pelo usuário a partir de mockups, canvas "Cortag · Página 404"):
  `404.html` na raiz, que o GitHub Pages mostra sozinho pra qualquer endereço que não existe. Tela vermelha "Essa página saiu do
  nível" (404 torto e um nível de bolha com a bolha fora do centro), o endereço tentado, "Voltar pro app" e "Página anterior" (só
  quando veio de outra página; aberto de um link do WhatsApp não tem pra onde voltar). Tema escuro pelo `cortagTheme_v1`, mesmo
  `#antiFrame` das outras páginas. **O Pages serve esse arquivo em qualquer pasta** (`/appdb/x/y`): por isso um `<base>` montado
  no `<head>` aponta pra raiz do app (1ª pasta do caminho no github.io, `/` fora dele) — endereço relativo novo nela funciona.
  Não entra no `sw.js` (sem internet a navegação cai na cópia da página pedida, não aqui).

- **Acordo PACB 2026 (expositores perfurados)** (11/2026, mockups "Cortag · Acordo PACB no app"; formulário da Cortag "PACB 2026 -
  Expositores Perfurados": R$ 7.500 por expositor 62522/62521, até 2 por CNPJ, compromisso de faturamento líquido em 6 meses).
  Botão **"PACB"** nas ações do card do cliente (Pedido e Levantamento) abre `#pacbModal` (`abrirAcordoPacb`, `index.html`): 1) dados
  já preenchidos (razão social, código do ERP, classificatório, data, responsável = comprador dos Contatos, Regional = `gestor` da
  planilha Classificatório que agora vem no `/sync`, ou a última digitada) e o vendedor só escolhe os expositores; 2) o cliente assina
  com o dedo + "Li e concordo"; 3) o representante assina (guardada no aparelho, `cortagAssinaturaRep_v1`, sai no logout); 4) o
  **PDF oficial** (`modelos/pacb-2026-expositores.pdf`, no `STATIC_ASSETS` do `sw.js` v10) é preenchido no aparelho com o
  **pdf-lib 1.17.1** (SRI, `LIBS_PRECACHE`) por coordenada (`preencherPdfPacb`, posições medidas no arquivo: formulário novo = medir de
  novo) e sai pelo compartilhar. Decisões do usuário: **tudo preenchido, só a assinatura da Regional em branco** (o gerente assina no
  PDF e manda pra empresa, fora do app); **sem lembrete de "falta o gerente"** no card. O acordo vai pra `acordos_pacb`
  (`POST /api/acordos-pacb`, `routes/acordosPacb.js`, fila offline com `id_envio`; entra na mescla de clientes) e o `/sync` manda
  `acordo_pacb` = o último, com o **faturado de fato do código do cliente** entre a data e +6 meses (mesmo `valor` do relatório oficial
  que o classificatório usa: não conferido se vem sem IPI/ST). Faixa `.clientePacb` no card (`atualizarPacbClienteBar`): valor,
  assinado em / vale até, barra, "Faltam R$ X pro acordo" ou "✓ PACB completo", "Atrás do ritmo" pelo ritmo **linear desde a data do
  acordo** (`ritmoDoAcordoPacb`); some 30 dias depois do prazo. Acordo feito sem internet aparece na hora (`cortagAcordosPacbLocais_v1`).
  Fora desta versão: assinar com o celular deitado (o app trava em pé no celular) e a foto do expositor instalado. Testado no app local
  (Chromium, tela de celular); o compartilhar do arquivo **não foi testado num celular de verdade**.
  Classificatório no PDF: o do cadastro e, vazio, o do Salesforce (`classificatorio_salesforce` no `/sync`; RUSSO'S = "Representante").
  - **Acordo por telefone** (11/2026, pedido do usuário; decisões: foto **endireitada pelos 4 cantos**, **nada no card**, data = a do
    envio): no passo 1, "Mandar o PDF pro cliente assinar" gera o formulário preenchido sem assinatura nem data de assinatura
    (`gerarPdfPraClientePacb`) e guarda no aparelho o que espera (`cortagPacbAguardando_v1`, mesmo `id_envio`; abrir o PACB do cliente
    de novo vem preenchido). "Importar o assinado pelo cliente" aceita o **PDF** (a assinatura do representante vai por cima, posições
    na proporção da página: `escritorPacb`) ou a **foto do papel**: o vendedor arrasta os 4 cantos da folha (lupa no alto), o app
    endireita por homografia (`homografiaPacb`/`endireitarFolhaPacb`, A4 ~150 dpi) e a foto vira a página, com a assinatura no lugar
    certo do formulário. O registro embaixo é trocado ("devolvido assinado em foto do papel/PDF", código de verificação com o hash do
    que voltou). O acordo só é gravado (acompanhamento no card) depois que o representante assina. Testado no app local com foto
    simulada (folha girada/inclinada) e PDF; **não testado com foto real de celular** (papel curvo, impressão com margem reduzida).

- **Ao abrir o app: continuar ou começar novo + Consultar pedido** (12/2026, opções A + A2 + A3 e D + D2 + E dos mockups "Cortag ·
  Abrir o app: continuar ou começar + consultar pedido", recomendação aceita pelo usuário). **Pop-up "Você tinha trabalho aberto"**
  (`#retomarModal`, `initRetomar`/`tentarRetomar`/`comecarNovo`, `index.html`): só quando há levantamento ou orçamento aberto e o app
  ficou fechado ou em segundo plano mais de **30 min** (`RETOMAR_APOS_MS`, último uso em `cortagUltimoUso_v1`); aberto por link
  (Dashboard, Compartilhar, QR do tablet, #novidades) ou com outra janela/câmera aberta não pergunta. "Continuar" vai pra aba; "Começar
  novo" pergunta só pelo que não está salvo (levantamento: Salvar e fechar | Descartar; orçamento: **Guardar rascunho** | Descartar) e
  se o novo é Pedido ou Levantamento, limpa e abre o seletor de cliente. Rascunho do orçamento: `cortagRascunhosOrcamento_v1`, **7 dias**,
  aparece em 🧾 Pedidos (Abrir/✕) com itens e contexto, sai no logout. **Consultar pedido** (⋯ Atalhos e o "Só vou consultar um pedido"
  do pop-up; `#consultaPedidosModal`): `GET /api/pedidos-oficiais/consulta` (`routes/lib/consultaPedidos.js`, limite da carteira,
  `lerComCache` com o dia de Brasília nos params) = **todos os pedidos do ERP dos últimos 60 dias** + os pedidos do app **do vendedor logado**, ligados ao do ERP pelo código
  do cliente, implantação de 7 dias antes a 45 depois e produto em comum (promocional = base; mais produtos em comum vence, depois a
  data mais perto; a série de 7 dígitos aparece mas nunca é ligada). Rascunho de uma **alteração** de pedido salvo guarda o
  `pedidoEditando` e volta como "Atualizar pedido" (achado do `revisor-cortag`: voltava como pedido novo e duplicava). Situação: bloqueado > à vista aguardando > faturado/em parte/em carteira; app ainda não no ERP mostra "relatório
  até DD/MM". Busca por cliente/fantasia/nº/NF, filtros, detalhe com NF, transportadora, o que falta, Rastrear, Abrir no cliente e
  "Mandar a situação no WhatsApp" (comprador cadastrado; senão compartilhar/copiar). Cópia `cortagConsultaPedidos_v1` (abre sem
  internet). A lista 🧾 Pedidos mostra o selo de faturamento do pedido do app ligado ("Nº 676003 · ✓ Faturado…").

- **Trava da Lista de Preços pra tabela de 01/2027** (12/2026, conversa sobre a reforma tributária): o `converterPlanilha` lê IPI, família,
  preços e %ST **por posição**, e uma coluna nova no meio (a da CBS) deslocaria tudo; a lista que chega por e-mail é publicada sozinha. Agora
  `conferirColunas` (`routes/catalogoPrecos.js`) confere o título de cada coluna usada (canal + região na PRECIFICAÇÃO; NCM, IPI, família e o
  bloco "%ST" por UF na TRIBUTAÇÃO) e recusa a planilha dizendo qual mudou, **no Painel e no e-mail**. Só no e-mail também são recusadas
  a lista que fala de **CBS/IBS** no alto de qualquer aba (o app ainda não soma), a com **"Vigênte a partir de" no futuro** (o preço vale
  na hora em todos os aparelhos), a que muda em mais de 30% o preço sem imposto de mais de 10% dos produtos (Varejo SP/PR/BA) e a em
  que o ST retido some de mais da metade dos produtos de um estado; IPI/ST fora da faixa (5,2 em vez de 0,052) é recusado nos dois; o Painel importa e avisa (mesma regra dos 5% de códigos removidos). Conferido com a lista real de 18/11/2026: 1.817
  produtos, preços iguais aos de produção.
  **Contexto (12/2026, ainda por fazer):** o STF homologou em 21/12/2026 o adiamento da cobrança pra **01/03/2027** (era 01/01; até 28/02 vale o
  regime de 2026, IPI inclusive). De 01/03/2027 em diante a nota ganha CBS 10,4% + IBS 0,1% por fora e o IPI zera em quase tudo
  (pela lista **preliminar** da Receita, dos 1.351 produtos com IPI só 9 mantêm: fitas 62757-62760 e 62745-62747, carregadores 62958 e
  63202). A Cortag vai mandar a tabela nova; quando chegar: ler a CBS/IBS, mostrar separado no orçamento, PDF e Apresentação e tirar a
  recusa do e-mail. O código da Receita no GitHub (`ReceitaFederal/calculadora-rtc-*`, Java) serve só de referência. 
- **CNPJ com letras** (12/2026; emitido desde 07/2026, `12.ABC.345/01DE-35`: 12 posições com letra ou número + 2 verificadores
  numéricos): o app tirava tudo que não é dígito e estragava o documento. Agora CNPJ/CPF passa **sempre** por `limparDocumento`
  (no `<motor-busca-cliente>`, igual no `index.html` e em `routes/lib/buscaCliente.js`), `formatarDocumento` e, no SQL,
  `sqlDocumentoLimpo(coluna)` (`routes/lib/documento.js`), nunca `replace(/\D/g, '')`. Vale no cadastro, busca, importações, mesclar,
  ficha, lista do cliente, PDF de cotação e rastreio. O dígito verificador não é conferido (como já era). Não confirmado: se o
  radar-cnpj e a BrasilAPI respondem pra CNPJ com letras (se não, o cliente fica sem ficha).
- **"Consultar pedido": lista à vista velha e ordem trocada** (12/2026): a importação do relatório e o e-mail à vista não chamavam
  `esquecerTabela('pedidos_pendentes_pagamento')`; e pedido com a mesma data de implantação saía em ordem ao acaso no histórico do
  cliente e na Entrada de Pedidos do Dashboard. `ORDER BY` por data leva sempre um desempate (`nr_pedido DESC`).

## O que já tentamos e não deu certo

- **Simplificar o PDF do orçamento removendo o detalhe de IPI/ST** (colunas e linhas de imposto
  separado) pareceu uma boa limpeza visual, mas o usuário pediu pra reverter depois de ver o
  resultado real — "ficou pior sem esse detalhe" (commit `497bbca`). Hoje o PDF não só mantém
  IPI/ST detalhados como dá destaque visual ao preço final com imposto. Vale lembrar disso antes
  de propor de novo simplificar esse PDF.
- Existem arquivos avulsos na raiz do repo que já foram tentativas/preparos que não viraram fluxo
  permanente do app — hoje só `produtos_sem_ean13.csv` (lista de SKUs sem EAN cadastrado, usada
  manualmente em algum momento pra backfill; o `mudancas.patch` foi apagado em 11/2026). Não tratar
  como documentação viva; se forem retomados, vale integrar como rotina real (ex.: relatório no
  Admin) em vez de arquivo solto.

## Caminho a seguir

- **Escala para 200+ usuários com gerentes regionais (v2)** — plano completo em
  `docs/PLANO-ESCALA-V2.md` (limitações, escolha de plataforma, fases). Decisão do usuário: a v2 é
  construída num **repositório separado** (`appdbV2`, privado, cópia deste com histórico), para não
  arriscar a versão em uso. Regras que valem daqui: correção de bug de produção é feita **aqui
  primeiro** e depois levada pra v2 (merge deste `main` lá); nada da v2 volta pra cá antes da troca;
  a v2 **nunca** usa o `DATABASE_URL` da produção (o `db.js` roda o `schema.sql` na subida).

- Padronização visual que ficou pra depois (levantada na análise de UI): **acessibilidade** (área de
  toque de 44 px em 10/2026; em 11/2026, opções recomendadas dos mockups "Cortag · Acessibilidade": nome
  nas 7 buscas e nos campos das regras do Painel, −/+ com o produto e o passo no nome, resultado falado
  depois do toque por `#avisoLeitor`/`anunciarLeitor` com o foco devolvido ao botão (`focoDoBotaoQtd`), e
  contraste da fita de campanha e do % do classificatório; depois as páginas separadas e o tema escuro: `--red-texto`
  claro no escuro em todas as páginas (opção "A" dos mockups), abas/azul/verde/laranja da Curva ABC, cartão do mês do
  Dashboard sem botão dentro de botão ("Ver pedidos do mês"), campos com nome — axe sem violação nas 6 páginas, nos
  dois temas; falta o teste com TalkBack/VoiceOver num celular de verdade) e
  **unificar o visual das páginas separadas** — feito em 11/2026 (opção "B" dos mockups "Cortag · Visual das páginas
  separadas"): Dashboard/Curva ABC, Ficha e Calculadora abrem com a barra escura presa no topo (`.subBar`: voltar redondo,
  nome da página, uma linha que muda — "pedidos do ERP até DD/MM", "toda a carteira · últimos 90 dias · por valor", o
  cliente da ficha — e a ação da página: Atualizar, Trocar cliente) no lugar de logo + "← App" + título + descrição; cards
  como os do app (raio 16, borda fina, sem sombra, título 16, dica 13), campos de 44 px, abas maiores e o botão secundário
  da Ficha igual ao `.fileBtn`. A faixa escura pinta a largura toda por `box-shadow` + `clip-path` sem mexer no `.wrap`.
  A Tela do cliente fica de fora (tablet na mão do cliente, sem voltar de propósito).

- **Dois aparelhos — pendências** (PR #245): o leitor contínuo do celular (`#modoLeitor`) só foi testado com câmera
  falsa (leituras simuladas) — conferir num aparelho de verdade, principalmente no iPhone (sem BarcodeDetector, usa o
  ZXing). Na v2 (várias instâncias), as salas de `routes/segundaTela.js` têm de sair da memória (banco ou Redis). O
  cartão "próxima faixa de campanha" da tela do cliente não foi visto com campanha real.
- **Dashboard → cliente → proposta — sequência combinada com o usuário (10/2026)**. Feitos: **1** (nome do cliente abre ele no
  app) e **2** (botões "Montar proposta"/"Histórico" na linha) — ver "Cliente clicável nas listas do Dashboard" acima. Próximos,
  nesta ordem, se o uso pegar (o nome do cliente, que no passo 1 abria o app, agora abre a gaveta do passo 3):
  3. Feito em 10/2026: **gaveta do cliente** no Dashboard (ver "Gaveta do cliente no Dashboard" acima). Ficou de fora o botão
     "Mix pra completar a faixa" (entra com o passo 4).
  4. Feito em 10/2026: **"Proposta pra manter a faixa"** (`montarPropostaFaixa`, `index.html`): monta o orçamento até cobrir o
     "Faltam R$ X" da régua (pra não cair; sem isso, pra próxima faixa), **sem impostos** (mesma conta do mix inicial: preço com o
     classificatório, sem campanha), nesta ordem: itens que vencem na Recompra do cliente (cópia `cortagRecompra_v1`), o que ele
     compra sempre (`comprados-recentes`, mais pedidos primeiro, quantidade da última compra), o que parou de comprar (sugestões,
     `codigo_sku`, 1 embalagem), os lançamentos que ele não compra (até 8, desde 11/2026) e os mais vendidos do canal que ele não
     compra (`rankingMixInicial`); para ao passar do valor (pode
     passar um pouco), pula item sem previsão de chegada, pergunta antes de trocar o orçamento e diz no aviso quanto chegou e de
     onde veio cada parte. Duas portas: botão **"Montar proposta pra não cair · R$ X"** embaixo da régua na ficha do cliente (aba
     Clientes) e o botão principal da gaveta do Dashboard ("Proposta pra não cair · R$ X", `index.html?cliente=ID&acao=faixa&alvo=…`;
     o "Montar proposta" vai pra linha de baixo). Só onde a régua aparece (sem PIC, Rede ou matriz com empresas fora do app).
- **Ficha técnica pelo site oficial + apresentação da proposta** (10/2026, pedido do
  usuário: "apresentação de proposta de compra pro cliente com as imagens e a ficha técnica; melhorar a ficha com scraping do site
  oficial"). Em 2 PRs, nesta ordem:
  1. Feito em 10/2026 (PR #318): **raspagem do cortag.com → ficha técnica**. `scripts/raspar-site-cortag.js` (rodar à mão, fora
     do Render: `NODE_USE_ENV_PROXY=1 node scripts/raspar-site-cortag.js --saida <pasta> [--catalogo catalogo.json]`) lê os
     sitemaps (o `produto-sitemap16.xml` responde 404 e é pulado), as 398 páginas `/pt-br/produto/` (1 a cada 1,2 s, HTML em
     cache na pasta) e gera `relatorio.md` (casamento com o catálogo) e `fichas-site.json`. **Casa só pelo SKU impresso na
     página** (o "catálogo técnico" antigo trocava foto/dado entre produtos por mapeamento; ver comentário do `SITE_LINK_MAP`).
     Em 27/10/2026: 1.599 dos 1.793 códigos casaram, 1.563 com tabela da medida, 567 com "Indicado para"/"Indicação", 119 com
     benefícios em tópicos; 194 do catálogo sem página (abrasivos, furação diamantada, carrinhos, rebites, KAEF); **24 EAN do
     site diferentes do catálogo, vários com erro de digitação do site** (12/14 dígitos, DUN no lugar) - o EAN do site não é usado.
     Decisões do usuário: **o texto do site fica à parte** (não substitui a descrição da ficha) e **a foto do site é só sugestão**.
     Painel › Importar reconhece o `fichas-site.json` ("Conteúdo do site Cortag", só admin) → `POST /api/fichas-tecnicas/site`
     troca a foto inteira da tabela `fichas_site` (uma linha por página, `skus` = tabela/indicação/foto de cada SKU; limpeza em
     `routes/lib/fichasSite.js`: só página `cortag.com/pt-br/produto/` e foto `cortag.com/wp-content/uploads`); não mexe em
     `fichas_tecnicas`. `GET /api/fichas-tecnicas/site` (cache `lerComCache`) e cópia no aparelho `cortagFichasSite_v1` (~700 KB):
     a ficha técnica do produto (`htmlSiteDoProduto`, `siteDoProduto` - promocional cai no base) ganhou "Pra que serve",
     "Benefícios", "Acompanha", "Medidas" (só o que a ficha não mostra), "Sobre o produto" e o link "Site Cortag"; a busca pela
     ficha lê esse texto (`SITE_BUSCA`, 4º parâmetro de `searchProductsPelaFicha`). Produto **sem foto** mostra a do site com
     "Usar esta foto" (`usarFotoDoSite` → `POST /api/produto-fotos/:sku/do-site`: o servidor pega o endereço na `fichas_site`,
     nunca do app, baixa só JPEG até 600 KB e não troca foto que já existe - 409). Pra atualizar: rodar o script de novo (apagar a
     pasta `html/` pra baixar o site atual) e importar o `fichas-site.json`. Ainda vale o "pode?" ao marketing antes de pôr foto
     ou texto do site no PDF da apresentação. **Importado em produção em 27/10/2026** (pelo Painel, conferido no banco): 396
     páginas, 1.622 SKUs, 1.599 códigos do catálogo com conteúdo do site, 357 páginas com foto pra sugerir.
  2. Feito em 10/2026 (PR #318, **página inteira por produto**, escolhida pelo usuário nos mockups "Cortag · Apresentação da
     proposta"): **"Apresentação"** e **"Catálogo"** (a mesma sem preço) no "Como você quer enviar?" do orçamento
     (`generateProposalPDF`, `index.html`; o PDF de hoje, `generateQuotePDF`, continua igual). jsPDF desenhado direto (sem
     html2canvas), funciona sem internet. **Capa** vermelha: logo branco, "Proposta para <fantasia ou razão social>", cidade, data,
     válida até (`APRES_VALIDADE_DIAS` = 10; o catálogo não tem), nº de itens, as linhas de produto e o vendedor (nome do usuário
     logado + telefone do card, `vendedorDoCard`). **Uma página por produto**: foto do app (`blobDaFoto` - **não** `fetch` da URL
     `blob:`, o CSP `connect-src` barra), selo "Campanha -N%" (sem o nome da regra), nome, código/EAN, texto do site
     (`textoCurtoDoSite`, ~600 letras, corta com "…"; sem site, a descrição da ficha), "Pra que serve", até 6 benefícios, ficha
     técnica (`specsDaFicha` + medidas do site + acompanha, só as linhas que cabem acima da caixa) e embaixo a caixa "Nesta
     proposta" (quantidade, de/por quando a campanha baixa o preço, total do item) ou "Peça seu orçamento" no catálogo. **Resumo**:
     tabela do orçamento com **IPI/ST separados** e destaque no com-imposto (como o PDF de hoje), subtotal/IPI/ST/economia com
     campanhas, total em vermelho, cartões de pagamento, frete (`metaPedidoMinimo`) e validade, avisos fiscais (`avisosDoOrcamento`)
     e o contato; no catálogo, só código/produto/embalagem. Arquivo `Proposta-<cliente>-DDMMAA.pdf` / `Selecao-…`. Produto sem
     foto sai sem o quadro da foto (texto na largura toda).
- **Code Mode (Cloudflare) — ideia registrada, não fazer agora** (10/2026, pesquisa a pedido do usuário; ele decidiu **não
  implementar** e guardar como caminho futuro). Code Mode = o modelo escreve código contra uma API tipada (gerada das ferramentas MCP)
  que roda numa sandbox isolada (Dynamic Workers, sem internet, chaves fora do código); vale com muitas ferramentas/passos encadeados
  (com poucas ferramentas pode gastar mais tokens). Exige Workers Paid (US$ 5/mês, 1.000 Dynamic Workers/mês incluídos) = 4ª
  plataforma além de Render/Supabase/GitHub Pages. Possibilidades, em ordem:
  1. **Servidor MCP do app pra usar no Claude** (a mais aproveitável, piloto): só leitura, só admin, sobre ~10 rotas que já existem
     (Curva ABC, classificatório, recompra, para reativar, inadimplência, visitas, mensal do cliente, mix inicial…) - perguntas
     cruzadas ("clientes de Maringá que compravam rebolo, pararam há 90+ dias e estão perto de cair de faixa"). A IA só orquestra; o
     número sai das rotas (regras de `sqlFaturadoDeFato`, compra em dobro etc. continuam valendo). Token próprio fora da sandbox e
     passar pelo `limiteRotasPesadas` (laço no código gera dezenas de chamadas e gasta o egress do Supabase). Casa com a v2 de gerentes.
  2. **"Pergunte ao app"** no próprio app (reaproveitaria `/api/assistente/interpretar`, sem uso): precisa de internet, o Render free
     dorme (30–50 s na 1ª), LGPD do Gemini grátis - só depois do piloto 1 mostrar perguntas repetidas (que costumam virar botão).
  3. Mesmo padrão sem Cloudflare (`isolated-vm` no Render; o `vm` do Node não isola): não recomendado, código de terceiro no
     processo de produção.
  Não serve pra voz/lista do cliente/lista falada (uma chamada só, "leia e devolva itens").
- **Voz e lista de itens — a fazer depois, nesta ordem de ideia** (10/2026, a partir de um script Python + Playwright + Gemini
  que o usuário trouxe; analisado e **não adotado**: abre site e copia a página, e no PWA os dados já estão no aparelho). O que
  já existe: 🎤 na busca do Pedido e do Levantamento (`startVoiceRecognition`/`VOICE_COMMANDS`, `index.html`, Web Speech API
  pt-BR; **código falado** desde 10/2026: "meia" = 6 no meio do código e "sessenta oito meia três" = 60863 -
  `codigosDaFala` no `<motor-busca>`, regra do usuário: o código tem **sempre 5 números**, só vale a leitura que fecha 5 e
  existe no catálogo; pede 5 leituras ao reconhecimento e fica com a 1ª que vira código; "meia cana"/"meia polegada" não
  viram número) e a rota `POST /api/assistente/interpretar` (`routes/assistente.js`: Gemini no servidor, só classifica a pergunta e
  devolve o termo, nunca o dado) — **o app não chama essa rota em lugar nenhum** (a foto da lista do cliente usa
  `/itens-da-imagem`, na mesma rota; modelo padrão `gemini-2.5-flash` desde 10/2026, `GEMINI_MODEL` troca). Regra pros três itens: **a IA só entende o texto; produto, preço e desconto saem do motor do app**
  (`searchProducts`, `clientPrice`…), e nada entra no orçamento/levantamento **sem a tela de conferência** (termo ambíguo =
  vendedor escolhe; caixa = múltiplo da embalagem).
  1. Feito em 10/2026 (opção "A" com o botão da "B", canvas "Cortag · Levantamento por voz contínuo"): botão **"Contar por voz"**
     no Levantamento abre a tela cheia `#vozLev` (`abrirVozLev`, `index.html`): **escuta contínua** que religa sozinha quando o
     celular para no silêncio (`rec.onend`) + **"Segure pra falar"** (ouve só com o dedo no botão, pra loja barulhenta; com a
     escuta ligada o botão fica desligado), "+ no estoque | + no pedido", **Desfazer** a última e as últimas 5 contadas. Cada
     fala final = um item (`itemDaFalaLevantamento` no `<motor-lista>`, testado): código falado (5 números, "meia" = 6) ou nome,
     número por extenso vira dígito (`numerosFaladosParaDigitos`: "cento e dez", "um e meio" = 1,5, "meia dúzia"), "pedido"/
     "estoque" na fala escolhe o campo, "com N" = quantidade; até 5 leituras do reconhecimento, vale a 1ª que acha o produto.
     **Entra sozinho só com um produto e a quantidade dita** (`produtoDaLinhaLista` pronto, sem "o número pode ser a medida");
     estoque soma o contado (caixa = embalagem, sem arredondar), pedido sobe pro múltiplo da embalagem (`quantidadeDaFalaLev`).
     O resto vai pra **"Pra conferir"** (`cortagVozPendentes_v1`, sobrevive a fechar o app) e passa pela **mesma conferência
     da lista do cliente** com `lc.destino = 'lev'` ("Conferir falas", `porFalasNoLevantamento`; a que não foi escolhida fica de
     fora). Comandos falados: "desfazer", "pausar", "estoque"/"pedido". Precisa de internet (o Chrome do Android reconhece no
     Google; sem sinal avisa e para). Testado só com reconhecimento simulado: **conferir num Android e num iPhone de verdade**
     (o Android dá um bipe a cada religada; no depósito o barulho troca medidas; no iPhone instalado o `webkitSpeechRecognition`
     é instável). Gravar e converter depois (opção "D" do canvas) ficou de fora.
     **1º teste num Android (vídeo do usuário, 30/10/2026)**: o Chrome entregava cada pedaço da frase como fala final
     ("desempenadeira", "… 18", "… 18 x", "… 18 por 30": 4 falas pra conferir pra 1 item). Agora a fala espera 1,3 s
     (`receberFinalVoz`) e a que começa com a anterior fica no lugar dela (também a que já tinha ido pra conferir, até
     8 s depois). "18 por 30"/"vezes" entre números = medida 18x30 (o 30 virava a quantidade).
     **2º vídeo (30/10/2026)**: o Chrome gruda a quantidade no código ("60923, 7 unidades" vira "609237 unidades"; 6 de 22
     falas foram pra "Não achei"/"Pra escolher" assim). Número escrito com mais dígitos do que falta pro código: os 5 primeiros
     são o código e o resto é a quantidade (`leiturasDeCodigoDaFala`; só vale se o código existe no catálogo).
     **"Pra conferir" enchia de lixo** (relato do usuário, 30/10/2026; opções "B + A" dos mockups "Cortag · Pra conferir da
     voz"): fala que não acha produto nenhum (conversa, barulho) **não entra mais na lista** - fica na tela da voz como "Não virou
     produto · ignorada" até a próxima fala, com "Guardar pra conferir". Na conferência das falas: "Descartar todas as N falas"
     no topo, "Descartar" em cada uma, rodapé "Pôr N no levantamento e descartar M" (sem nada escolhido, "Descartar N falas" -
     antes o botão ficava desligado e a lista não saía mais) e "Deixar pra depois" (fecha e guarda).
     **3º vídeo (30/10/2026)**: a mesma fala chegava escrita de dois jeitos, "61 421" e "61421", e cada código ia duas vezes
     pra conferir. A comparação de fala repetida/continuação (`mesmaFalaOuContinua`) olha também sem o espaço entre números, e
     a mesma fala em até 2 s (era 0,7 s) conta uma vez só.
     Pergunta seguinte do usuário: "se entendeu e pôs no levantamento, por que vai pra conferir?" - o pedaço sem quantidade
     ("61 421") chegava antes ou depois da fala inteira ("61421 3"), que entrava, e o pedaço ficava em "Pra conferir". Agora,
     até 8 s (`FALA_PEDACO_MS`), o pedaço sem quantidade do mesmo código (ou que é o começo da fala que entrou) sai da lista
     quando o item entra, e não entra nela se chegar depois. Produto diferente sem quantidade continua indo pra conferir.
  2. Feito em 11/2026 (opções recomendadas dos mockups "Cortag · Lista de itens falada": A + C + A): **"🎤 Falar a lista"**, 4ª
     opção do "Colar lista do cliente" (só com reconhecimento de voz no navegador). Escuta contínua que religa sozinha
     (`abrirFalaLista`/`falaListaIniciar`, `index.html`), cada pausa = uma linha, pedaço da mesma frase fica no lugar do anterior
     (`receberFalaLista`, 8 s), "Apagar a última", "Pausar", e "Pronto · conferir" (a frase ainda sem final entra como está). Cada
     fala vira itens no aparelho (`itensDaFalaLista` no `<motor-lista>`, testado): inteira primeiro; sem produto certo, cortada antes
     de cada número que puxa um nome ou "N caixas de" (`pedacosDaFalaLista`; "8 pol", "36 dentes", "3 pontas" e depois de "x"/"qtd"
     não cortam), e o corte só vale se todo pedaço acha algum produto. A fala que não separou vai marcada `emendada` e, com sinal,
     só ela (até 10) vai pra **`POST /api/assistente/itens-da-fala`** (`routes/assistente.js`, limite das perguntas: 30/5 min; até
     400 letras por fala): a IA só separa em `{texto, quantidade, unidade, fala}`; falhou ou sem sinal, fica como estava. As outras
     leituras do reconhecimento só valem pelo código do catálogo (como no "Contar por voz"). Conferência = a mesma da lista do cliente
     (`origem: 'fala'`), com **"Ouvi: …"** (ou "Pela IA: …") em cada linha, "Não virou produto" no lugar de "Não achei" e um
     **microfone por linha** que ouve de novo só ela e troca a linha (`refalarLinhaLista`; pode virar mais de um item). Testado com
     reconhecimento simulado: **conferir num Android e num iPhone de verdade**.
  3. Feito em 10/2026, com foto e PDF (ver "Lista do cliente: texto, foto ou PDF" acima). O texto é lido no aparelho, sem a IA;
     a lista falada (item 2) usa a mesma conferência.
  Implicações: o Gemini precisa de sinal (sem internet, só a busca local; a lista poderia esperar na fila offline); o Render free
  dorme e a 1ª chamada do dia leva 30–50 s (mostrar "acordando o servidor…"); o plano grátis do Gemini pode usar os dados pra
  treino — mandar só o texto dos produtos ou usar conta paga (LGPD); rota em `routes/` = teste no `run_tests.js` com a chamada
  ao Gemini simulada. Antes de construir: perguntar aos vendedores se usam o 🎤 de hoje. Fazer mockups da tela de conferência.
- Ideia em aberto, ainda não implementada: um painel de "oportunidades do dia" na tela inicial
  (ex.: clientes sumidos há N dias, objetivo trimestral em risco, produtos parados na Lista de
  preços) — surgiu de "o que podemos implementar pra ajudar nas vendas" e faz sentido como
  próximo passo de produto, não só bug fix. A rota de sugestões de recompra e o `grupoDoProduto`
  já dão a base pro sinal de "produtos parados" por cliente; `comprados-recentes` (PR #129) dá o
  que ele compra com frequência, pra cruzar com o último levantamento.
- **Localização do cliente — próximos passos** (plano combinado com o usuário; a base é a
  posição gravada ao salvar o levantamento, que precisa de algumas semanas de uso pra cobrir a
  carteira). Em ordem de prioridade:
  0. Feito em 10/2026: posição aproximada pelo endereço da ficha e "Clientes perto de mim" com rota no
     Google Maps (ver acima) — cobre o item 2 abaixo, menos dias sem visita e objetivo em risco.
  1. Feito em 10/2026: **cliente sugerido pela proximidade** (ver "Você está na LOJA X?" acima).
  2. **"Clientes perto de mim"**: lista por distância (500 m / 2 km / 10 km) com dias sem visita,
     dias sem compra, 💡 sugestões de recompra e objetivo trimestral em risco — pra encaixar uma
     visita no tempo vago. Casa com o painel de "oportunidades do dia" acima.
  3. Feito em 10/2026: **registro de visita** (ver "Visitas × compras" acima).
  4. Feito em 10/2026: **rota por cidade** (ver "🗺 Rota por cidade" acima).
  5. Feito em 10/2026: **estado do preço pela UF do cliente** — selecionar o cliente põe o estado da
     ficha de CNPJ (`ufDoCliente` em `setLevCliente`, `index.html`, pela cópia do `/sync`), junto com o
     canal do classificatório, num toast só. Continua editável; sem ficha não muda; pedido salvo reaberto
     volta com o estado gravado (`aplicarContextoDoPedido` roda depois). O "usar GPS" continua. Em 10/2026:
     300 fichas no PR, 1 em SP, 1 em RO.
  - Descartado por agora: prospecção de lojas que ainda não são clientes — depende de base
    externa de empresas por região, normalmente paga ou limitada.
- **Vendedor cadastrado vê só os clientes dele — etapa futura, sem data** (pedido do usuário, 10/2026).
  Hoje todo vendedor logado vê a carteira inteira; a base de clientes compartilhada é decisão assumida.
  Um passo já dado (10/2026): o relatório "Todas Contas" do Salesforce traz o proprietário de cada conta
  (`contas_salesforce.proprietario`) e esconde das oportunidades a conta ativa de outro vendedor - dá pra partir dele.
  A ideia é o app reconhecer o vendedor e mostrar só os clientes dele. As planilhas oficiais trazem o
  vendedor como "Nome (código)" — ex.: "Sergio Luiz Russo (20)", sendo 20 o código dele no ERP — e esse
  código é o elo previsto entre `usuarios` e a carteira. Hoje o importador do relatório oficial **não lê**
  esse campo (só a planilha Classificatório lê "Gestor", que aparece no card do cliente). Em aberto, a
  decidir quando a etapa for puxada: onde guardar o código (coluna em `usuarios`), como o admin/gerente vê
  tudo, cliente sem vendedor e cliente atendido por mais de um. Ligação com a revisão de segurança de
  10/2026: até 12/2026 qualquer vendedor logado importava o relatório oficial, inclusive o classificatório do
  cliente; desde a auditoria OWASP de 12/2026 é só admin (e o e-mail). Junto com a etapa, entram:
  `classificacoes[].data_referencia` não pode ser futura e o tipo/desconto de classificatório tem de
  seguir a tabela de `routes/lib/politicaComercial.js` — ou o import do classificatório volta a ser só
  de admin/e-mail; e as rotas de leitura sem filtro por vendedor (`routes/relatorios.js`, `levantamentos`
  que não têm dono) precisam ganhar o filtro.
- Continuar tratando pedido de UI ("botão colado na margem", "ícone fora de centro") como sinal
  de um padrão visual quebrado, não só o pixel específico apontado — vale checar se o mesmo
  padrão (`.clientClearBtn`, `.gearBtn`, paddings de 16px) se repete em outro lugar da mesma tela
  antes de fechar o PR.
- `produtos_sem_ean13.csv` indica um backfill de EAN pendente; se o usuário pedir mais correções
  de código de barras, vale perguntar se essa lista ainda reflete o estado atual do catálogo antes
  de usá-la como referência.
- **Pendências de dado** (não é código — o usuário importa pelo Painel Administrativo):
  - **Novembro/2025 — resolvido em 27/09/2026** (era R$ 1 mil faturado; ficou R$ 434 mil). Não
    faltava: o relatório de 30/11/2025 tinha sido **aberto e salvo num Excel em inglês** e importado
    assim — data com dia ≤ 12 virou data numérica com dia/mês trocados (05/11 → 11/05, espalhando
    novembro por mai/jun/jul/out/dez), dia > 12 virou texto "13/11/25" (gravado sem data), valor com
    vírgula virou texto (gravado vazio) ou número 1.000–10.000× maior, e a aba Carteira trouxe
    `Nr.Pedido` com zeros à esquerda ("00605401", 25 linhas fantasma em carteira). Corrigido via SQL
    a partir do próprio arquivo: datas de 1.380 linhas, 344 valores em texto, 25 fantasmas apagadas e
    639 valores ×10 (os que ficavam exatamente 10× abaixo do preço mediano do produto — todos caíam a
    ±20% do normal depois do ×10). Backup das 1.790 linhas antes da correção na tabela
    `backup_pedidos_oficiais_nov2025_20260927` (pode ser apagada quando ninguém mais precisar).
    A importação agora conserta data de planilha assim e **recusa** a que tem valor corrompido
    (ver `paraDataISO`/`lerAbaRelatorioOficial` em `index.html`).
  - Pedido de carteira cancelado no ERP ficava como "carteira" até a limpeza de carteira antiga
    (Painel → Avançado). Desde 10/2026 a importação apaga o saldo do pedido que vem como "Atendido
    Total", mas as 47 linhas que já estavam assim em 02/10/2026 (pedidos que não voltam mais no
    relatório) só saem por SQL ou pela limpeza. Provável causa de a Entrada de Pedidos de set/2026
    ter ficado R$ 8,2 mil / 2 clientes acima do oficial — conferir de novo depois da limpeza.
- **Outros e-mails automáticos da Cortag** (entrevista de 10/2026): **Pedido Bloqueado** e **Pedido à
  Vista** já entram (ver "Pedido bloqueado e à vista pelo e-mail" acima). **Cancelamento saldo em carteira**
  também (ver "Aviso de cancelamento do saldo" acima). **Clientes Sem Compra** já entra
  (ver "💤 Para reativar" acima). **Inadimplência** também
  (ver "💰 Inadimplência" acima). **Comissões** (PDF): fora do app, decisão
  do usuário.
- Em aberto, perguntar antes de mudar: a série de 7 dígitos ficou fora só do Dashboard; ainda soma
  no faturamento do classificatório, na Curva ABC e no top clientes (valores pequenos). Se o painel
  oficial também a exclui dali, dá pra reaproveitar o mesmo filtro (`length(nr_pedido) <= 6`).
