const express = require('express');
// Faz o Express 4 encaminhar rejeições de promise de handlers async pro
// middleware de erro abaixo, em vez de virar unhandledRejection e derrubar
// o processo Node inteiro (precisa ser importado antes das rotas).
require('express-async-errors');
const rateLimit = require('express-rate-limit');
const { pool, runMigrations } = require('./db');
const { requireAuth } = require('./middleware/auth');
const { limiteRotasPesadas } = require('./middleware/limiteRotasPesadas');
const { registrarRequisicoesLentas } = require('./middleware/requisicaoLenta');
const { registrarAlteracoes } = require('./middleware/registroAlteracoes');
const compression = require('compression');

const authRoutes = require('./routes/auth');
const clientesRoutes = require('./routes/clientes');
const produtosRoutes = require('./routes/produtos');
const pedidosRoutes = require('./routes/pedidos');
const levantamentosRoutes = require('./routes/levantamentos');
const relatoriosRoutes = require('./routes/relatorios');
const previsaoEstoqueRoutes = require('./routes/previsaoEstoque');
const configuracoesRoutes = require('./routes/configuracoes');
const fichasTecnicasRoutes = require('./routes/fichasTecnicas');
const codigosProdutoRoutes = require('./routes/codigosProduto');
const pedidosOficiaisRoutes = require('./routes/pedidosOficiais');
const assistenteRoutes = require('./routes/assistente');
const catalogoPrecosRoutes = require('./routes/catalogoPrecos');
const radarCnpjRoutes = require('./routes/radarCnpj');
const clientesClassificatorioRoutes = require('./routes/clientesClassificatorio');
const produtosPromocionaisRoutes = require('./routes/produtosPromocionais');
const recompraRoutes = require('./routes/recompra');
const ocorrenciasRoutes = require('./routes/ocorrencias');
const acordosPacbRoutes = require('./routes/acordosPacb');
const reativacaoRoutes = require('./routes/reativacao');
const visitasRoutes = require('./routes/visitas');
const inadimplenciaRoutes = require('./routes/inadimplencia');
const produtoFotosRoutes = require('./routes/produtoFotos');
const produtoVetoresRoutes = require('./routes/produtoVetores');
const novidadesRoutes = require('./routes/novidades');
const importacaoEmailRoutes = require('./routes/importacaoEmail');
const segundaTelaRoutes = require('./routes/segundaTela');
const { iniciarPreenchimentoAutomatico } = require('./routes/lib/preenchimentoCnpj');
const { iniciarGeocodificacaoAutomatica } = require('./routes/lib/geocodificacao');
const { iniciarEnvioAgendado } = require('./routes/lib/novidades');

const app = express();
app.set('trust proxy', 1);  
// não anuncia "X-Powered-By: Express" (auditoria de segurança 12/2026)
app.disable('x-powered-by');
// Primeiro de tudo: mede a requisição inteira, inclusive CORS, login e leitura do corpo
// (uma linha no log pra cada uma que passa de 1 s - middleware/requisicaoLenta.js).
app.use(registrarRequisicoesLentas());

// gzip nas respostas de texto (11/2026): o catálogo de preços (~1,25 MB), as fichas técnicas, o conteúdo do site e o
// /sync iam sem compressão do Render pro celular. JSON comprime ~8x; o 304 (catálogo igual) continua sem corpo, foto
// (image/jpeg) não é comprimida (o filtro padrão só pega tipo compressível) e resposta abaixo de 1 KB vai como está.
app.use(compression());

// CORS simples, sem depender de pacote externo - o app é um PWA hospedado em
// outro domínio (GitHub Pages), então precisa liberar chamadas cross-origin.
// ALLOWED_ORIGINS (lista separada por vírgula, ex: "https://usuario.github.io")
// restringe quem pode chamar a API com um token roubado - sem essa variável
// definida no Render, mantém o comportamento de sempre (qualquer origem),
// pra não quebrar nada em produção sem alguém definir a lista primeiro.
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '').split(',').map(o => o.trim()).filter(Boolean);
app.use((req, res, next) => {
  const origin = req.header('Origin');
  if (ALLOWED_ORIGINS.length === 0) {
    res.header('Access-Control-Allow-Origin', '*');
  } else if (origin && ALLOWED_ORIGINS.includes(origin)) {
    res.header('Access-Control-Allow-Origin', origin);
    res.header('Vary', 'Origin');
  }
  // a API só responde JSON e a foto JPEG: o navegador não tenta adivinhar
  // outro tipo (ex.: tratar uma resposta como HTML/script)
  res.header('X-Content-Type-Options', 'nosniff');
  // HTTPS sempre (o Render só serve https) e nada do endereço da API vaza em Referer
  // pra quem a resposta apontar (auditoria de segurança 12/2026)
  res.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.header('Referrer-Policy', 'no-referrer');
  res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  // PUT: nome do arquivo do cliente (PUT /api/clientes/:id/nome-arquivo) - sem ele o
  // navegador barrava a chamada do app publicado (outro domínio) antes de chegar aqui
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
// Quem mudou o quê (registro_alteracoes) e "[negado]" no log pra 401 com token, 403 e 429
// (middleware/registroAlteracoes.js) - antes das rotas, grava depois da resposta.
app.use(registrarAlteracoes());
// A maioria das rotas manda JSON pequeno (já processado no cliente) - 1mb é
// mais que suficiente e limita o corpo aceito por rotas públicas (login) antes
// mesmo de autenticar. Só duas rotas mandam payload grande de verdade: a
// planilha "LISTA PADRÃO" de preços em base64 (routes/catalogoPrecos.js - o
// .xlsx cresce ~33% ao virar base64) e fotos de fichas técnicas em base64
// (routes/fichasTecnicas.js) - essas duas usam um parser à parte, com limite
// maior, escolhido dinamicamente pelo caminho da rota (um único parser roda
// por requisição - não dá pra encadear dois express.json, o segundo não teria
// mais nada pra ler do corpo já consumido pelo primeiro).
const jsonPadrao = express.json({ limit: '1mb' });
const jsonGrande = express.json({ limit: '25mb' });
// e a foto da lista/orçamento que o cliente mandou (routes/assistente.js, até 3 imagens em base64)
// e o relatório oficial importado pelo Painel (o app manda todas as linhas num POST só:
// relatório de período longo passa de 1 MB; pelo e-mail o mesmo arquivo já entrava)
const ROTAS_PAYLOAD_GRANDE = ['/api/catalogo-precos', '/api/fichas-tecnicas', '/api/assistente/itens-da-imagem', '/api/pedidos-oficiais/importar'];
// Importação por e-mail (routes/importacaoEmail.js): arquivo grande, mas sem
// login - só aceita quem manda a chave certa, conferida ANTES de ler o corpo.
const ROTA_IMPORTACAO_EMAIL = '/api/importacao-email/arquivo';
app.use((req, res, next) => {
  if (req.path === ROTA_IMPORTACAO_EMAIL) {
    if (!importacaoEmailRoutes.chaveImportacaoValida(req)) return res.status(401).json({ erro: 'Chave de importação inválida.' });
    return jsonGrande(req, res, next);
  }
  // Rota de payload grande: confere o login ANTES de ler o corpo - senão qualquer
  // um sem token mandava 25 MB e o servidor fazia o parse inteiro antes do 401.
  // (o requireAuth do app.use da rota, mais abaixo, vê req.usuario e não consulta de novo)
  if (ROTAS_PAYLOAD_GRANDE.some(p => req.path.startsWith(p))) {
    return requireAuth(req, res, (err) => (err ? next(err) : jsonGrande(req, res, next)));
  }
  jsonPadrao(req, res, next);
});

app.get('/', (req, res) => res.json({ status: 'ok', servico: 'Cortag - histórico e relatórios' }));
app.get('/health', (req, res) => res.json({ status: 'ok' }));
// Servidor no ar E banco respondendo - usado pelo script do Gmail antes de
// mandar arquivo: com o banco fora, a rodada acaba sem contar tentativa (senão
// o script desistia de e-mails bons numa queda longa do banco). O /health
// continua sem tocar no banco (keep-alive, e o Render pode usá-lo pra decidir
// se reinicia o serviço).
// Rota pública: a resposta fica guardada por 15 s e requisições ao mesmo tempo
// esperam a mesma consulta - quem chamar em loop não ocupa conexões do banco
// (no máximo 1 consulta a cada 15 s, qualquer que seja o volume).
const HEALTH_BANCO_CACHE_MS = Number(process.env.HEALTH_BANCO_CACHE_MS) || 15000;
const healthBanco = { ok: false, em: 0, emAndamento: null };
function conferirBanco() {
  if (Date.now() - healthBanco.em < HEALTH_BANCO_CACHE_MS) return Promise.resolve(healthBanco.ok);
  if (!healthBanco.emAndamento) {
    const consulta = (async () => {
      let timer;
      try {
        await Promise.race([
          pool.query('/* health:banco */ SELECT 1'),
          new Promise((_, rejeitar) => { timer = setTimeout(() => rejeitar(new Error('tempo esgotado')), 5000); }),
        ]);
        healthBanco.ok = true;
      } catch (e) {
        console.error('Health do banco:', e.message);
        healthBanco.ok = false;
      } finally {
        clearTimeout(timer);
        healthBanco.em = Date.now();
      }
      return healthBanco.ok;
    })();
    // limpa por fora: se a consulta terminasse antes desta atribuição (erro
    // síncrono), um "= null" lá dentro seria sobrescrito e nada consultaria mais
    healthBanco.emAndamento = consulta;
    consulta.finally(() => { if (healthBanco.emAndamento === consulta) healthBanco.emAndamento = null; });
  }
  return healthBanco.emAndamento;
}
app.get('/health/banco', async (req, res) => {
  if (await conferirBanco()) return res.json({ status: 'ok', banco: 'ok' });
  res.status(503).json({ status: 'erro', banco: 'fora do ar' });
});

// Limite de tentativas na rota de login com Google - protege o endpoint que
// chama a API do Google pra validar o id_token contra abuso/flood (mesmo sem
// senha pra "adivinhar", vale limitar chamadas repetidas de um mesmo IP).
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { erro: 'Muitas tentativas de login em pouco tempo — espera alguns minutos e tenta de novo.' },
});

// login/logout ficam públicos (senão ninguém consegue nem entrar);
// cadastrar novo usuário exige já estar logado (checado dentro de routes/auth.js).
app.use('/api/auth/google', authLimiter);
app.use('/api/auth', authRoutes);

// todas as rotas de dados exigem estar logado (ver middleware/auth.js); as de
// leitura pesada têm limite de requisições por usuário (middleware/limiteRotasPesadas.js)
app.use('/api/clientes', requireAuth, limiteRotasPesadas, clientesRoutes);
app.use('/api/clientes', requireAuth, limiteRotasPesadas, clientesClassificatorioRoutes); // /classificatorio/... - registrado depois, cai aqui só se clientesRoutes não bater
app.use('/api/produtos', requireAuth, limiteRotasPesadas, produtosRoutes);
app.use('/api/pedidos', requireAuth, limiteRotasPesadas, pedidosRoutes);
app.use('/api/levantamentos', requireAuth, limiteRotasPesadas, levantamentosRoutes);
app.use('/api/previsao-estoque', requireAuth, limiteRotasPesadas, previsaoEstoqueRoutes);
app.use('/api/configuracoes', requireAuth, limiteRotasPesadas, configuracoesRoutes);
app.use('/api/fichas-tecnicas', requireAuth, limiteRotasPesadas, fichasTecnicasRoutes);
app.use('/api/codigos-produto', requireAuth, limiteRotasPesadas, codigosProdutoRoutes);
app.use('/api/pedidos-oficiais', requireAuth, limiteRotasPesadas, pedidosOficiaisRoutes);
app.use('/api/assistente', requireAuth, limiteRotasPesadas, assistenteRoutes);
app.use('/api/catalogo-precos', requireAuth, limiteRotasPesadas, catalogoPrecosRoutes);
app.use('/api/produtos-promocionais', requireAuth, limiteRotasPesadas, produtosPromocionaisRoutes);
app.use('/api/recompra', requireAuth, limiteRotasPesadas, recompraRoutes);
app.use('/api/ocorrencias', requireAuth, limiteRotasPesadas, ocorrenciasRoutes); // ocorrência no Pós-Vendas (selo no pedido)
app.use('/api/acordos-pacb', requireAuth, limiteRotasPesadas, acordosPacbRoutes); // acordo PACB (expositores) assinado no app
app.use('/api/reativacao', requireAuth, limiteRotasPesadas, reativacaoRoutes);
app.use('/api/visitas', requireAuth, limiteRotasPesadas, visitasRoutes);
app.use('/api/inadimplencia', requireAuth, limiteRotasPesadas, inadimplenciaRoutes);
app.use('/api/produto-fotos', requireAuth, limiteRotasPesadas, produtoFotosRoutes);
app.use('/api/produto-vetores', requireAuth, limiteRotasPesadas, produtoVetoresRoutes); // índice do reconhecimento por foto
app.use('/api/novidades', requireAuth, limiteRotasPesadas, novidadesRoutes);
app.use('/api/segunda-tela', requireAuth, limiteRotasPesadas, segundaTelaRoutes); // tablet como tela do cliente
// /arquivo pela chave do script do Gmail; /status exige login (dentro da rota)
app.use('/api/importacao-email', rateLimit({ windowMs: 15 * 60 * 1000, limit: 120, standardHeaders: true, legacyHeaders: false }), importacaoEmailRoutes);
app.use('/api', requireAuth, limiteRotasPesadas, relatoriosRoutes); // /api/clientes/:id/historico, /rotatividade, etc.
app.use('/api', requireAuth, limiteRotasPesadas, radarCnpjRoutes); // /api/clientes/:id/ficha-cnpj, /api/radar-cnpj/:cnpj

// Rede de segurança final: qualquer erro que escape dos try/catch das rotas
// (síncrono ou de promise, via express-async-errors) cai aqui em vez de
// derrubar o servidor - resposta genérica pro cliente, detalhe só no log.
app.use((err, req, res, next) => {
  const erroDoCorpo = err && (err.type === 'entity.too.large' || err.type === 'entity.parse.failed');
  if (!erroDoCorpo) console.error('Erro não tratado:', err);
  if (res.headersSent) return next(err);
  // Erros do leitor do corpo (express.json) são do pedido, não do servidor: com
  // 500 o app mostrava "Erro interno" pra um arquivo grande demais.
  // Importação por e-mail: o script do Gmail só desiste do arquivo com 422 (com 413 ele
  // tentaria pra sempre e seguraria os relatórios seguintes da fila).
  if (err && err.type === 'entity.too.large' && req.path.startsWith('/api/importacao-email')) return res.status(422).json({ erro: 'Arquivo grande demais.' });
  if (err && err.type === 'entity.too.large') return res.status(413).json({ erro: 'Arquivo ou envio grande demais pra essa operação.' });
  if (err && err.type === 'entity.parse.failed') return res.status(400).json({ erro: 'Pedido inválido.' });
  res.status(500).json({ erro: 'Erro interno do servidor.' });
});

const PORT = process.env.PORT || 10000;

let servidor = null;

runMigrations()
  .then(() => {
    servidor = app.listen(PORT, () => {
      console.log(`Servidor rodando na porta ${PORT}`);
      // completa sozinho, de madrugada, as fichas de CNPJ que faltam
      iniciarPreenchimentoAutomatico(pool, radarCnpjRoutes.obterFicha);
      // e a posição aproximada das lojas pelo endereço da ficha ("Perto de mim")
      iniciarGeocodificacaoAutomatica(pool);
      // avisos no celular de importação feita fora do horário (dia útil, 7h-20h)
      iniciarEnvioAgendado();
    });
  })
  .catch(err => {
    console.error('Erro ao rodar migrações do banco:', err);
    process.exit(1);
  });

// Desligamento organizado. O Render manda SIGTERM a cada deploy/reinício e mata
// o processo uns 30 s depois. Sem isso a requisição em andamento (importação,
// pedido) era cortada no meio - o Postgres desfaz a transação, mas o app recebia
// erro. Agora: para de aceitar conexão nova, deixa as em andamento terminarem,
// fecha o pool e sai; se passar de PRAZO_DESLIGAMENTO_MS, sai assim mesmo.
const PRAZO_DESLIGAMENTO_MS = 25000;
let desligando = false;
function desligar(sinal) {
  if (desligando) return;
  desligando = true;
  console.log(`${sinal} recebido: encerrando (esperando as requisições em andamento)...`);
  const forcar = setTimeout(() => {
    console.error('Desligamento passou do prazo; saindo assim mesmo.');
    process.exit(1);
  }, PRAZO_DESLIGAMENTO_MS);
  forcar.unref();
  // o tablet da tela do cliente deixa uma requisição esperando até 25 s: responde já
  segundaTelaRoutes.acordarTodas();
  const fecharPool = () => Promise.resolve()
    .then(() => pool.end && pool.end())
    .catch((e) => console.error('Erro ao fechar o pool do banco:', e))
    .then(() => process.exit(0));
  if (!servidor) return fecharPool();
  servidor.close(fecharPool);
  // conexões keep-alive paradas não seguram o close (repetido porque a conexão
  // de uma requisição em andamento só fica parada depois que a resposta sai)
  if (servidor.closeIdleConnections) {
    servidor.closeIdleConnections();
    setInterval(() => servidor.closeIdleConnections(), 250).unref();
  }
}
process.on('SIGTERM', () => desligar('SIGTERM'));
process.on('SIGINT', () => desligar('SIGINT'));
