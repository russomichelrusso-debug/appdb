const express = require('express');
const { limparNomeCliente } = require('../clientMatcher');
const router = express.Router();
const { esquecerTabela, lerComCache } = require('./lib/cacheTabela');
const { pool, registrarImportacao } = require('../db');
const { validarIdInteiro } = require('../middleware/validarId');
const { sqlBloqueioAtivo } = require('./lib/pedidosBloqueados');
const { sqlAvisoCancelamentoAtivo, sqlCamposAviso } = require('./lib/cancelamentoSaldo');
const { sqlChaveEndereco } = require('./lib/geocodificacao');
const { clientesDeOutroVendedor } = require('./lib/contasSalesforce');
const { normalizarTelefoneBr, normalizarEmails } = require('./lib/contatosCliente');
const { ordenarClientesPorBusca } = require('./lib/buscaCliente');
const { clientesComDescontoCortadores } = require('./lib/campanhaCortadores');
const { sqlFaturadoDeFato } = require('./lib/faturadoDeFato');

router.param('id', validarIdInteiro);
// Gravou em cliente: o /sync (em cache) não pode devolver o valor antigo a quem acabou de
// gravar - o app confirma WhatsApp/contatos/nome do arquivo pela resposta e o /sync logo
// depois sobrescrevia a cópia (os contadores do Postgres chegam com até ~10 s de atraso)
router.use((req, res, next) => {
  if (req.method !== 'GET') res.on('finish', () => { if (res.statusCode < 400) esquecerTabela('clientes'); });
  next();
});

// Formata CNPJ (14 dígitos) ou CPF (11 dígitos) com a pontuação padrão -
// mesma regra usada no formulário de cliente novo (index.html). Aplicada
// aqui também nos caminhos de escrita que não passam por esse formulário
// (import em lote, correção administrativa), pra não gravar documento sem
// pontuação por esses caminhos.
function formatarDocumento(v) {
  const d = String(v || '').replace(/\D/g, '');
  if (d.length === 14) return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
  if (d.length === 11) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
  return String(v || '').trim();
}

// Busca clientes por nome ou documento - usado pelo app pra autocompletar
// "qual cliente é esse" ao salvar um levantamento ou pedido.
router.get('/', async (req, res) => {
  const busca = String(req.query.busca || '').trim(); // ?busca=a&busca=b chega como lista
  try {
    if (busca) {
      // A carteira inteira (centenas de clientes) e a ordem pela busca em memória:
      // sem acento, palavras em qualquer ordem, CNPJ com ou sem pontuação, código
      // do ERP, nome fantasia e cidade da ficha de CNPJ (routes/lib/buscaCliente.js).
      const todos = await pool.query(
        `/* clientes:busca */ SELECT c.id, c.nome, c.documento, c.contato, c.classificatorio_tipo, c.classificatorio_desconto, c.codigo_oficial,
                c.nome_arquivo, c.nome_arquivo_em, c.whatsapp_comprador, c.whatsapp_comprador_nome, c.whatsapp_comprador_em,
                f.nome_fantasia, f.municipio, f.uf
         FROM clientes c LEFT JOIN cliente_cnpj_ficha f ON f.cliente_id = c.id`
      );
      return res.json(ordenarClientesPorBusca(todos.rows, busca.slice(0, 100), 20));
    }
    const result = await pool.query('SELECT id, nome, documento, contato, classificatorio_tipo, classificatorio_desconto, codigo_oficial, nome_arquivo, nome_arquivo_em, whatsapp_comprador, whatsapp_comprador_nome, whatsapp_comprador_em FROM clientes ORDER BY nome LIMIT 50');
    res.json(result.rows);
  } catch (e) {
    console.error(e);
    res.status(500).json({ erro: 'Erro ao buscar clientes.' });
  }
});

// Lista enxuta (id, nome, documento) de TODOS os clientes - usada pra manter
// uma cópia local no aparelho (qualquer usuário logado, não só admin), pra
// dar pra escolher o cliente de um levantamento/pedido mesmo sem internet no
// momento. Roda sozinha em segundo plano (ver carregarCatalogoEExtras no
// front); por isso só os campos que a busca offline precisa, nada mais.
// regime_tributario ('simples' | 'mei' | 'normal' | null sem ficha) vem da
// ficha de CNPJ e ajusta o recado de ICMS-ST do orçamento, que é gerado offline.
// nome_arquivo/nome_arquivo_em: nome escolhido pro CSV do cliente (ver
// PUT /:id/nome-arquivo), pra valer em todos os aparelhos e sem internet.
// whatsapp_comprador(_nome/_em): WhatsApp do comprador (PUT /:id/whatsapp),
// destino direto do texto do orçamento; telefone_ficha (da ficha de CNPJ) é
// só sugestão na hora de escolher o número.
// latitude/longitude (posição da loja gravada ao salvar o levantamento) e
// endereco (da ficha de CNPJ, null sem ficha) são o destino do botão "Waze"
// no card do cliente - na rua, sem internet, o app abre a rota com eles. O
// tipo do logradouro ("AVENIDA") só existe em dados_brutos: a coluna
// logradouro guarda o nome sem ele, e "COLOMBO, MARINGA" o Waze não acha.
// latitude_aprox/longitude_aprox/localizacao_nivel: posição aproximada pelo
// endereço da ficha (routes/lib/geocodificacao.js), só enquanto a ficha tiver
// o mesmo endereço consultado - "Clientes perto de mim" usa quando não há GPS.
// desconto_cortadores ({ate, primeira, valor12m, cortadoresAnoAnterior}): cliente com o desconto extra
// da campanha de cortadores manuais valendo (routes/lib/campanhaCortadores.js).
router.get('/sync', async (req, res) => {
  try {
    // As três leituras não dependem uma da outra: saem juntas (em série, o log [lenta] de 12/11/2026
    // mostrava 1-3,7 s por sync, a cada 5 min em todo aparelho aberto).
    const outrosP = clientesDeOutroVendedor();
    // campanha dos cortadores manuais (5% no preço fixo na 1ª compra): falha aqui não derruba o sync
    const cortadoresP = clientesComDescontoCortadores(pool).catch(e => { console.error('campanha cortadores:', e.message); return new Map(); });
    // Todo aparelho chama a cada 5 min (e ao abrir e ao voltar a rede): a carteira inteira saía do
    // banco toda vez (egress do Supabase, auditoria 11/2026). Do cache enquanto as tabelas não mudam;
    // a hora de Brasília na versão relê ao menos 1x/hora (bloqueio e aviso vencem pelo now()).
    const hora = new Date().toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' }).slice(0, 13);
    const linhasP = lerComCache('clientes:sync',
      ['clientes', 'cliente_cnpj_ficha', 'cliente_geocodificacao', 'pedidos_bloqueados', 'avisos_cancelamento_saldo', 'pedidos_oficiais_itens', 'import_log',
        'acordos_pacb', 'titulos_avista_pendentes', 'cliente_classificatorio_erp', 'contas_salesforce'],
      `/* clientes:sync */ SELECT c.id, c.nome, c.documento, c.codigo_oficial, c.nome_arquivo, c.nome_arquivo_em,
              c.classificatorio_tipo, c.classificatorio_desconto, -- preço da oferta pro comprador (aba Produtos), sem internet
              c.whatsapp_comprador, c.whatsapp_comprador_nome, c.whatsapp_comprador_em, f.telefone AS telefone_ficha,
              c.telefone_comercial, c.email_comercial, c.email_nfe, c.contatos_em, f.email AS email_ficha, -- "Contatos" do card
              CASE
                WHEN f.dados_brutos->'mei'->>'optante' = 'true' THEN 'mei'
                WHEN f.dados_brutos->'simples'->>'optante' = 'true' THEN 'simples'
                WHEN f.dados_brutos->'simples'->>'optante' = 'false' THEN 'normal'
              END AS regime_tributario,
              c.latitude, c.longitude,
              f.nome_fantasia, -- a busca sem internet também acha pelo nome fantasia
              -- na lista de devedores contumazes da Receita (ficha de CNPJ): o dia da
              -- conferência, ou 'sim' sem ele; null = não consta/não conferido
              CASE WHEN f.dados_brutos->'devedorContumaz'->>'consta' = 'true'
                THEN coalesce(f.dados_brutos->'devedorContumaz'->>'conferidoEm', 'sim') END AS devedor_contumaz,
              CASE WHEN f.cliente_id IS NOT NULL THEN json_build_object(
                'tipo', f.dados_brutos->'endereco'->>'tipoLogradouro', 'logradouro', f.logradouro,
                'numero', f.numero, 'municipio', f.municipio, 'uf', f.uf
              ) END AS endereco,
              g.latitude AS latitude_aprox, g.longitude AS longitude_aprox, g.nivel AS localizacao_nivel,
              erp.gestor, -- Regional de Vendas (planilha Classificatório): já vem preenchida no acordo PACB
              -- "Classificatório Atual (SalesForce)" do PACB quando o cadastro não tem (RUSSO'S = 'Representante')
              (SELECT sf.classificatorio FROM contas_salesforce sf WHERE sf.cliente_id = c.id
               ORDER BY (sf.codigo_oficial = c.codigo_oficial) DESC NULLS LAST LIMIT 1) AS classificatorio_salesforce,
              -- último acordo PACB (routes/acordosPacb.js) com o faturado de fato do CNPJ nos 6 meses dele
              (SELECT json_build_object('data', a.data_acordo::text, 'ate', (a.data_acordo + interval '6 months')::date::text,
                 'valor', a.valor, 'qtd_62522', a.qtd_62522, 'qtd_62521', a.qtd_62521,
                 'faturado', coalesce((SELECT sum(poi.valor) FROM pedidos_oficiais_itens poi
                    WHERE c.codigo_oficial IS NOT NULL AND poi.cliente_codigo_oficial = c.codigo_oficial
                      AND poi.data_faturamento >= a.data_acordo AND poi.data_faturamento <= a.data_acordo + interval '6 months' -- "vale até" inclui o último dia
                      AND ${sqlFaturadoDeFato('poi')}), 0))
               FROM acordos_pacb a WHERE a.cliente_id = c.id ORDER BY a.data_acordo DESC, a.id DESC LIMIT 1) AS acordo_pacb,
              -- pedidos bloqueados ainda valendo (selo no card do cliente, sem internet)
              (SELECT json_agg(json_build_object('nr_pedido', pb.nr_pedido, 'motivo', pb.motivo, 'recebido_em', pb.recebido_em) ORDER BY pb.recebido_em DESC)
               FROM pedidos_bloqueados pb
               WHERE c.codigo_oficial IS NOT NULL AND pb.cliente_codigo_oficial = c.codigo_oficial AND ${sqlBloqueioAtivo('pb')}) AS bloqueados,
              -- saldo em carteira com aviso de cancelamento (faixa no card do cliente, sem internet)
              (SELECT json_agg(json_build_object(${sqlCamposAviso('acs')}) ORDER BY acs.data_aviso DESC, acs.nr_pedido)
               FROM avisos_cancelamento_saldo acs
               WHERE c.codigo_oficial IS NOT NULL AND acs.cliente_codigo_oficial = c.codigo_oficial AND ${sqlAvisoCancelamentoAtivo('acs')}) AS cancelamentos
       FROM clientes c
       LEFT JOIN cliente_cnpj_ficha f ON f.cliente_id = c.id
       LEFT JOIN cliente_geocodificacao g ON g.cliente_id = c.id AND g.latitude IS NOT NULL AND g.endereco = ${sqlChaveEndereco('f')}
       LEFT JOIN cliente_classificatorio_erp erp ON erp.cliente_id = c.id
       ORDER BY c.nome`, [], hora
    );
    const [outros, cortadores, linhas] = await Promise.all([outrosP, cortadoresP, linhasP]);
    // conta ativa de outro vendedor (Salesforce): fica na busca, sai de Perto de mim/Rota
    // (cópia: as linhas do cache são compartilhadas entre requisições)
    const clientes = linhas.map(l => {
      const c = { ...l };
      const dono = outros.get(String(c.id));
      if (dono) c.outro_vendedor = dono;
      const cort = c.codigo_oficial ? cortadores.get(String(c.codigo_oficial)) : null;
      if (cort) c.desconto_cortadores = cort;
      return c;
    });
    // corpo sem hora (o app não usava o atualizadoEm): carteira igual = mesmo ETag e 304 sem corpo
    res.set('Cache-Control', 'private, no-cache');
    res.json({ clientes });
  } catch (e) {
    console.error(e);
    res.status(500).json({ erro: 'Erro ao sincronizar clientes.' });
  }
});

// Lista TODOS os clientes sem limite - usado só pelo diagnóstico de
// integridade no Admin (comparar com uma planilha de referência). Nome
// diferente de "/" de propósito, pra não confundir com a busca do dia a dia
// (que tem limite baixo, pensada pra autocompletar).
router.get('/todos', async (req, res) => {
  if (!req.usuario?.is_admin) return res.status(403).json({ erro: 'Só administrador pode listar todos os clientes.' });
  try {
    const result = await pool.query('SELECT id, nome, documento, contato, classificatorio_tipo, classificatorio_desconto FROM clientes ORDER BY nome');
    res.json(result.rows);
  } catch (e) {
    console.error(e);
    res.status(500).json({ erro: 'Erro ao listar clientes.' });
  }
});

router.get('/:id', async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM clientes WHERE id = $1', [req.params.id]);
    if (result.rows.length === 0) return res.status(404).json({ erro: 'Cliente não encontrado.' });
    res.json(result.rows[0]);
  } catch (e) {
    console.error(e);
    res.status(500).json({ erro: 'Erro ao buscar cliente.' });
  }
});

// Cria um cliente novo, ou devolve o já existente se o documento (CNPJ/CPF)
// já estiver cadastrado - evita duplicar o mesmo cliente em visitas diferentes.
router.post('/', async (req, res) => {
  const { documento, contato } = req.body;
  const nome = limparNomeCliente(req.body.nome); // sem "\" de exportação de planilha
  if (!nome) return res.status(400).json({ erro: 'Nome é obrigatório.' });
  const documentoFormatado = documento ? formatarDocumento(documento) : null;
  try {
    if (documentoFormatado) {
      // compara só os dígitos - sem isso, "12345678000199" e
      // "12.345.678/0001-99" eram tratados como clientes diferentes.
      const existing = await pool.query(
        `SELECT * FROM clientes WHERE regexp_replace(documento, '\\D', '', 'g') = regexp_replace($1, '\\D', '', 'g')`,
        [documentoFormatado]
      );
      if (existing.rows.length > 0) return res.json(existing.rows[0]);
    }
    const result = await pool.query(
      'INSERT INTO clientes (nome, documento, contato) VALUES ($1, $2, $3) RETURNING *',
      [nome, documentoFormatado, contato || null]
    );
    res.status(201).json(result.rows[0]);
  } catch (e) {
    // corrida: dois cadastros do mesmo documento quase ao mesmo tempo -
    // devolve o cliente que já ficou gravado, em vez de 500.
    if (e.code === '23505' && documentoFormatado) {
      const existing = await pool.query('SELECT * FROM clientes WHERE documento = $1', [documentoFormatado]);
      if (existing.rows.length > 0) return res.json(existing.rows[0]);
    }
    console.error(e);
    res.status(500).json({ erro: 'Erro ao criar cliente.' });
  }
});

// Importa clientes em lote (ex: planilha de Razão Social + CNPJ). Mesma
// lógica de "uma operação só" usada no sync de produtos - evita o mesmo
// problema de tempo limite que já vimos lá. Não apaga ninguém, só cria ou
// atualiza o nome de quem já existe (por CNPJ).
router.post('/import', async (req, res) => {
  // só admin (auditoria de segurança 12/2026): troca o nome de clientes em lote
  if (!req.usuario?.is_admin) return res.status(403).json({ erro: 'Só administrador pode importar clientes.' });
  const clientes = req.body.clientes;
  if (!Array.isArray(clientes)) return res.status(400).json({ erro: 'Envie { clientes: [...] }' });

  const validos = clientes.filter(c => c.nome && c.cnpj);
  if (validos.length === 0) return res.json({ criados: 0, atualizados: 0, total: clientes.length });

  // Dedup em memória por documento formatado (mantendo a última ocorrência) -
  // o UNNEST + ON CONFLICT DO UPDATE abaixo falha com "cannot affect row a
  // second time" se o mesmo CNPJ/CPF aparecer duas vezes no mesmo lote.
  const porDocumento = new Map();
  for (const c of validos) porDocumento.set(formatarDocumento(c.cnpj), c);
  const unicos = Array.from(porDocumento.entries()).map(([documento, c]) => ({ nome: limparNomeCliente(c.nome), documento }));

  const nomes = unicos.map(c => c.nome);
  const documentos = unicos.map(c => c.documento);

  try {
    const result = await pool.query(
      `WITH entrada AS (
         SELECT * FROM UNNEST($1::text[], $2::text[]) AS t(nome, documento)
       ),
       upsert AS (
         INSERT INTO clientes (nome, documento)
         SELECT nome, documento FROM entrada
         ON CONFLICT (documento) DO UPDATE SET nome = EXCLUDED.nome
         RETURNING (xmax = 0) AS inserted
       )
       SELECT
         COUNT(*) FILTER (WHERE inserted) AS criados,
         COUNT(*) FILTER (WHERE NOT inserted) AS atualizados
       FROM upsert`,
      [nomes, documentos]
    );
    const { criados, atualizados } = result.rows[0];
    console.log(`Import de clientes: ${criados} criado(s), ${atualizados} atualizado(s) de ${clientes.length}.`);
    await registrarImportacao(req.usuario?.id, 'clientes/import', unicos.length);
    res.json({ criados: Number(criados), atualizados: Number(atualizados), total: clientes.length });
  } catch (e) {
    console.error(e);
    res.status(500).json({ erro: 'Erro ao importar clientes.' });
  }
});

// Exclui um cliente. Por padrão, se ele já tiver pedidos ou levantamentos
// registrados, o banco recusa (chave estrangeira) de propósito - evita
// apagar histórico de venda sem querer. Um administrador pode forçar a
// Corrige o documento (CNPJ) de um cliente já cadastrado - usado pelo
// diagnóstico de integridade, pra consertar registros que entraram com o
// CNPJ errado (ex: o da própria Cortag, por um bug já corrigido na extração
// de PDF). Só admin.
router.patch('/:id/documento', async (req, res) => {
  if (!req.usuario?.is_admin) return res.status(403).json({ erro: 'Só administrador pode corrigir o documento de um cliente.' });
  const { documento } = req.body;
  if (!documento) return res.status(400).json({ erro: 'Informe o documento correto.' });
  try {
    const result = await pool.query('UPDATE clientes SET documento = $1 WHERE id = $2 RETURNING nome', [formatarDocumento(documento), req.params.id]);
    if (result.rows.length === 0) return res.status(404).json({ erro: 'Cliente não encontrado.' });
    console.log(`Documento corrigido: ${result.rows[0].nome} (id ${req.params.id}) por ${req.usuario?.email}.`);
    res.json({ ok: true, nome: result.rows[0].nome });
  } catch (e) {
    if (e.code === '23505') return res.status(400).json({ erro: 'Esse CNPJ já pertence a outro cliente cadastrado — use mesclar em vez de corrigir.' });
    console.error(e);
    res.status(500).json({ erro: 'Erro ao corrigir documento.' });
  }
});

// Nome do arquivo CSV do cliente (orçamento e cópia do pedido no Drive),
// escolhido na janela "Salvar orçamento em CSV" com "Usar sempre esse nome pra
// este cliente". Vale pra todos os aparelhos (vem no /sync). Qualquer usuário
// logado: é só o nome do arquivo, não mexe em preço nem histórico. Vazio volta
// pra 1ª palavra do nome do cliente (NULL). Só letras e números, que é o que o
// app reconhece ao abrir o CSV de volta (pedidoPeloNomeDoArquivo).
router.put('/:id/nome-arquivo', async (req, res) => {
  const nomeArquivo = String(req.body.nome_arquivo ?? '').trim();
  if (!/^[A-Za-z0-9]{0,40}$/.test(nomeArquivo)) {
    return res.status(400).json({ erro: 'O nome do arquivo aceita só letras e números (até 40).' });
  }
  try {
    const result = await pool.query(
      'UPDATE clientes SET nome_arquivo = $1, nome_arquivo_em = now() WHERE id = $2 RETURNING id, nome, nome_arquivo, nome_arquivo_em',
      [nomeArquivo || null, req.params.id]
    );
    if (result.rows.length === 0) return res.status(404).json({ erro: 'Cliente não encontrado.' });
    const c = result.rows[0];
    console.log(`Nome do arquivo: ${c.nome} (id ${c.id}) → "${c.nome_arquivo || '(1ª palavra)'}", por ${req.usuario?.email}.`);
    res.json({ id: c.id, nome_arquivo: c.nome_arquivo, nome_arquivo_em: c.nome_arquivo_em });
  } catch (e) {
    console.error(e);
    res.status(500).json({ erro: 'Erro ao salvar o nome do arquivo.' });
  }
});

// WhatsApp do comprador da loja, escolhido no card do cliente (digitado ou dos
// contatos do celular): com ele, o texto do orçamento abre direto na conversa.
// Vale pra todos os aparelhos (vem no /sync). Qualquer usuário logado, como o
// nome do arquivo: não mexe em preço nem histórico. Número vazio apaga os dois
// campos. O app manda o número já com o 55; aqui só confere o formato
// (55 + DDD + 8 ou 9 dígitos).
router.put('/:id/whatsapp', async (req, res) => {
  const bruto = String(req.body.numero ?? '').trim();
  const numero = bruto.replace(/\D/g, '');
  const nome = String(req.body.nome ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100); // nome completo (Salesforce)
  if (bruto && !/^55[1-9]{2}\d{8,9}$/.test(numero)) {
    return res.status(400).json({ erro: 'Número de WhatsApp inválido — use DDD + número (ex: 43 99999-8888).' });
  }
  try {
    const result = await pool.query(
      `UPDATE clientes SET whatsapp_comprador = $1, whatsapp_comprador_nome = $2, whatsapp_comprador_em = now()
       WHERE id = $3 RETURNING id, nome, whatsapp_comprador, whatsapp_comprador_nome, whatsapp_comprador_em`,
      [numero || null, numero && nome ? nome : null, req.params.id]
    );
    if (result.rows.length === 0) return res.status(404).json({ erro: 'Cliente não encontrado.' });
    const c = result.rows[0];
    console.log(`WhatsApp do comprador: ${c.nome} (id ${c.id}) ${c.whatsapp_comprador ? 'definido' : 'apagado'}, por ${req.usuario?.email}.`);
    res.json({ id: c.id, whatsapp_comprador: c.whatsapp_comprador, whatsapp_comprador_nome: c.whatsapp_comprador_nome, whatsapp_comprador_em: c.whatsapp_comprador_em });
  } catch (e) {
    console.error(e);
    res.status(500).json({ erro: 'Erro ao salvar o WhatsApp do comprador.' });
  }
});

// Contatos comerciais do cliente pro Salesforce (janela "Contatos" do card,
// mostrados na Ficha cadastral): telefone comercial, e-mail comercial e e-mail
// NF/XML. Qualquer usuário logado, como o WhatsApp do comprador. Campo vazio
// apaga; fora do formato responde 400 (o app confere antes).
router.put('/:id/contatos', async (req, res) => {
  const corpo = req.body || {};
  const valor = (k) => String(corpo[k] ?? '').trim();
  const tel = valor('telefone_comercial'), email = valor('email_comercial'), nfe = valor('email_nfe');
  const telefone = tel ? normalizarTelefoneBr(tel) : '';
  const emailComercial = email ? normalizarEmails(email, 1) : '';
  const emailNfe = nfe ? normalizarEmails(nfe, 3) : '';
  if (telefone === null) return res.status(400).json({ erro: 'Telefone comercial inválido — use DDD + número (ex: 44 3025-1180).' });
  if (emailComercial === null) return res.status(400).json({ erro: 'E-mail comercial inválido.' });
  if (emailNfe === null) return res.status(400).json({ erro: 'E-mail NF/XML inválido (até 3, separados por ;).' });
  try {
    const result = await pool.query(
      `/* clientes:contatos */ UPDATE clientes SET telefone_comercial = $1, email_comercial = $2, email_nfe = $3, contatos_em = now()
       WHERE id = $4 RETURNING id, nome, telefone_comercial, email_comercial, email_nfe, contatos_em`,
      [telefone || null, emailComercial || null, emailNfe || null, req.params.id]
    );
    if (result.rows.length === 0) return res.status(404).json({ erro: 'Cliente não encontrado.' });
    const c = result.rows[0];
    console.log(`Contatos do cliente: ${c.nome} (id ${c.id}) atualizados por ${req.usuario?.email}.`);
    res.json({ id: c.id, telefone_comercial: c.telefone_comercial, email_comercial: c.email_comercial, email_nfe: c.email_nfe, contatos_em: c.contatos_em });
  } catch (e) {
    console.error(e);
    res.status(500).json({ erro: 'Erro ao salvar os contatos do cliente.' });
  }
});

// Define o grupo (matriz_grupo) de um cliente - agrupa "empresas irmãs" pro
// classificatório somar o faturamento das duas juntas (ver
// routes/clientesClassificatorio.js). Só admin: afeta a classificação e o
// faturamento somado de outros clientes também, não só deste.
router.patch('/:id/matriz-grupo', async (req, res) => {
  if (!req.usuario?.is_admin) return res.status(403).json({ erro: 'Só administrador pode alterar o grupo (matriz) de um cliente.' });
  const matrizGrupo = String(req.body.matriz_grupo || '').trim();
  if (!matrizGrupo) return res.status(400).json({ erro: 'Informe o nome do grupo.' });
  try {
    const result = await pool.query('UPDATE clientes SET matriz_grupo = $1 WHERE id = $2 RETURNING nome', [matrizGrupo, req.params.id]);
    if (result.rows.length === 0) return res.status(404).json({ erro: 'Cliente não encontrado.' });
    console.log(`Grupo (matriz) definido: ${result.rows[0].nome} (id ${req.params.id}) → "${matrizGrupo}", por ${req.usuario?.email}.`);
    res.json({ ok: true, nome: result.rows[0].nome, matrizGrupo });
  } catch (e) {
    console.error(e);
    res.status(500).json({ erro: 'Erro ao definir o grupo do cliente.' });
  }
});

// Mescla dois clientes duplicados: todo o histórico (pedidos e levantamentos)
// do cliente "remover" passa a pertencer ao "manter", e o duplicado é
// excluído. Só admin - é uma operação que reescreve histórico de vendas.
//
// Além de reatribuir o histórico, completa no cliente mantido qualquer campo
// que esteja vazio (documento/CNPJ, contato, código oficial, classificatório)
// usando o valor do cliente removido - nunca sobrescreve um valor que já
// existe. Classificatório (tipo+desconto+data) é tratado como um pacote só,
// pra não misturar o tipo de um cliente com o desconto do outro.
// Desde 11/2026 também passam pro mantido a ocorrência do Pós-Vendas, o "Já falei"
// (Recompra/Para reativar) e o alvo do placar Recuperados, e os contatos, o nome do
// arquivo e a posição da loja entram na mesma regra do "só o que está vazio".
router.post('/mesclar', async (req, res) => {
  if (!req.usuario?.is_admin) return res.status(403).json({ erro: 'Só administrador pode mesclar clientes.' });
  const { manter_id, remover_id, confirmar_codigo_oficial_diferente } = req.body;
  if (!manter_id || !remover_id) return res.status(400).json({ erro: 'Informe manter_id e remover_id.' });
  if (Number(manter_id) === Number(remover_id)) return res.status(400).json({ erro: 'Escolha dois clientes diferentes.' });

  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const ambos = await client.query(
      `SELECT id, nome, documento, contato, codigo_oficial, matriz_grupo, classificatorio_pic, classificatorio_vl_acordo,
              classificatorio_tipo, classificatorio_desconto, classificatorio_atualizado_em,
              whatsapp_comprador, whatsapp_comprador_nome, whatsapp_comprador_em,
              telefone_comercial, email_comercial, email_nfe, nome_arquivo, nome_arquivo_em,
              latitude, longitude, localizacao_precisao_m, localizacao_atualizada_em
       FROM clientes WHERE id = ANY($1::int[]) FOR UPDATE`,
      [[manter_id, remover_id]]
    );
    if (ambos.rows.length !== 2) {
      await client.query('ROLLBACK');
      return res.status(404).json({ erro: 'Um dos dois clientes não foi encontrado.' });
    }
    const manterInfo = ambos.rows.find(r => r.id === Number(manter_id));
    const removerInfo = ambos.rows.find(r => r.id === Number(remover_id));

    // Os dois têm código oficial (ERP) próprio e diferente - não dá pra saber
    // qual dos dois é o certo sem confirmação de quem está mesclando (o do
    // removido seria descartado silenciosamente, perdendo o vínculo com o
    // histórico de pedidos_oficiais_itens dele).
    if (
      manterInfo.codigo_oficial && removerInfo.codigo_oficial &&
      manterInfo.codigo_oficial !== removerInfo.codigo_oficial &&
      !confirmar_codigo_oficial_diferente
    ) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        erro: `Os dois clientes têm código oficial diferente (mantido: ${manterInfo.codigo_oficial}, removido: ${removerInfo.codigo_oficial}) - confirme qual manter antes de mesclar.`,
        codigoOficialManter: manterInfo.codigo_oficial,
        codigoOficialRemover: removerInfo.codigo_oficial,
      });
    }

    await client.query('UPDATE pedidos SET cliente_id = $1 WHERE cliente_id = $2', [manter_id, remover_id]);
    await client.query('UPDATE levantamentos SET cliente_id = $1 WHERE cliente_id = $2', [manter_id, remover_id]);
    // O que mais é do cliente e sumiria com o DELETE (ON DELETE CASCADE): a ocorrência
    // aberta no Pós-Vendas, o "Já falei" da Recompra e do Para reativar e o alvo do
    // placar Recuperados. As três últimas são uma linha por cliente: a do mantido vale.
    await client.query('/* mesclar:ocorrencias */ UPDATE ocorrencias_pos_venda SET cliente_id = $1 WHERE cliente_id = $2', [manter_id, remover_id]);
    await client.query('/* mesclar:acordos-pacb */ UPDATE acordos_pacb SET cliente_id = $1 WHERE cliente_id = $2', [manter_id, remover_id]);
    // ...menos quando a do mantido já perdeu pra do removido (as vencidas nunca são apagadas):
    // "Já falei" que vale até mais tarde, ou "Não reativar" contra um "Já falei".
    await client.query(
      `/* mesclar:vencido-recompra */ DELETE FROM recompra_adiamentos
       WHERE cliente_id = $1 AND ate < (SELECT ate FROM recompra_adiamentos WHERE cliente_id = $2)`,
      [manter_id, remover_id]
    );
    await client.query(
      `/* mesclar:vencido-reativacao */ DELETE FROM reativacao_adiamentos m USING reativacao_adiamentos r
       WHERE m.cliente_id = $1 AND r.cliente_id = $2 AND m.tipo <> 'nao_reativar'
         AND (r.tipo = 'nao_reativar' OR r.ate > m.ate)`,
      [manter_id, remover_id]
    );
    // Ficha de CNPJ e posição pelo endereço são do CNPJ; a foto do ERP e o Sem Compra, do código
    // oficial: só passam quando o mantido fica com o CNPJ/código do removido (senão seriam de
    // outra empresa). Sem isso o CASCADE apagava e o card ficava sem "Oficial do ERP", regime,
    // devedor contumaz e Waze até a próxima planilha ou a rodada da madrugada (auditoria 11/2026).
    const digitos = (d) => String(d || '').replace(/\D/g, '');
    const herdaCnpj = !!removerInfo.documento && (!manterInfo.documento || digitos(manterInfo.documento) === digitos(removerInfo.documento));
    const herdaCodigo = !!removerInfo.codigo_oficial && (!manterInfo.codigo_oficial || manterInfo.codigo_oficial === removerInfo.codigo_oficial);
    const movidos = new Set();
    for (const tabela of ['recompra_adiamentos', 'reativacao_adiamentos', 'reativacao_alvos',
      ...(herdaCnpj ? ['cliente_cnpj_ficha', 'cliente_geocodificacao'] : []),
      ...(herdaCodigo ? ['cliente_classificatorio_erp'] : [])]) {
      const r = await client.query(
        `/* mesclar:${tabela} */ UPDATE ${tabela} SET cliente_id = $1
         WHERE cliente_id = $2 AND NOT EXISTS (SELECT 1 FROM ${tabela} WHERE cliente_id = $1)`,
        [manter_id, remover_id]
      );
      if (r.rowCount > 0) movidos.add(tabela);
    }
    if (herdaCodigo) {
      await client.query('/* mesclar:clientes_sem_compra */ UPDATE clientes_sem_compra SET cliente_id = $1 WHERE cliente_id = $2', [manter_id, remover_id]);
    }
    // Apaga o duplicado ANTES de completar os campos do mantido - documento e
    // codigo_oficial têm índice único, então só dá pra copiar o valor do
    // removido depois que a linha dele já não existe mais (senão as duas
    // linhas teriam o mesmo valor ao mesmo tempo e o UPDATE seguinte falharia).
    await client.query('DELETE FROM clientes WHERE id = $1', [remover_id]);

    const usaClassificatorioDoRemovido = !manterInfo.classificatorio_tipo && !!removerInfo.classificatorio_tipo;
    const novoDocumento = manterInfo.documento || removerInfo.documento || null;
    const novoContato = manterInfo.contato || removerInfo.contato || null;
    const novoCodigoOficial = manterInfo.codigo_oficial || removerInfo.codigo_oficial || null;
    const novoMatrizGrupo = manterInfo.matriz_grupo || removerInfo.matriz_grupo || null;
    const novoPic = manterInfo.classificatorio_pic || removerInfo.classificatorio_pic || false;
    const novoVlAcordo = manterInfo.classificatorio_vl_acordo ?? removerInfo.classificatorio_vl_acordo ?? null;

    // Contatos, nome do arquivo e posição da loja: mesma regra (só o que está vazio).
    // WhatsApp do comprador (número + nome), nome do arquivo e posição vão em pacote.
    const vazio = (v) => v == null || v === '';
    const usaWhats = vazio(manterInfo.whatsapp_comprador) && !vazio(removerInfo.whatsapp_comprador);
    const usaNomeArquivo = vazio(manterInfo.nome_arquivo) && !vazio(removerInfo.nome_arquivo);
    const usaPosicao = manterInfo.latitude == null && removerInfo.latitude != null && removerInfo.longitude != null;
    const contatosDoRemovido = ['telefone_comercial', 'email_comercial', 'email_nfe']
      .filter(campo => vazio(manterInfo[campo]) && !vazio(removerInfo[campo]));
    const pega = (usa, campo) => (usa ? removerInfo[campo] : manterInfo[campo]);

    const camposCompletados = [];
    if (usaWhats) camposCompletados.push('WhatsApp do comprador');
    if (contatosDoRemovido.length) camposCompletados.push('contatos comerciais');
    if (usaNomeArquivo) camposCompletados.push('nome do arquivo');
    if (usaPosicao) camposCompletados.push('posição da loja');
    if (!manterInfo.documento && novoDocumento) camposCompletados.push('CNPJ/CPF');
    if (!manterInfo.contato && novoContato) camposCompletados.push('contato');
    if (!manterInfo.codigo_oficial && novoCodigoOficial) camposCompletados.push('código oficial');
    if (!manterInfo.matriz_grupo && novoMatrizGrupo) camposCompletados.push('grupo (matriz)');
    if (!manterInfo.classificatorio_pic && novoPic) camposCompletados.push('PIC');
    if (manterInfo.classificatorio_vl_acordo == null && novoVlAcordo != null) camposCompletados.push('valor de acordo');
    if (usaClassificatorioDoRemovido) camposCompletados.push('classificatório');
    if (movidos.has('cliente_cnpj_ficha')) camposCompletados.push('ficha de CNPJ');
    if (movidos.has('cliente_classificatorio_erp')) camposCompletados.push('oficial do ERP');

    await client.query(
      `UPDATE clientes SET
         documento = $2, contato = $3, codigo_oficial = $4,
         matriz_grupo = $5, classificatorio_pic = $6, classificatorio_vl_acordo = $7,
         classificatorio_tipo = $8, classificatorio_desconto = $9, classificatorio_atualizado_em = $10
       WHERE id = $1`,
      [
        manter_id,
        novoDocumento,
        novoContato,
        novoCodigoOficial,
        novoMatrizGrupo,
        novoPic,
        novoVlAcordo,
        usaClassificatorioDoRemovido ? removerInfo.classificatorio_tipo : manterInfo.classificatorio_tipo,
        usaClassificatorioDoRemovido ? removerInfo.classificatorio_desconto : manterInfo.classificatorio_desconto,
        usaClassificatorioDoRemovido ? removerInfo.classificatorio_atualizado_em : manterInfo.classificatorio_atualizado_em,
      ]
    );

    if (usaWhats || contatosDoRemovido.length || usaNomeArquivo || usaPosicao) {
      // as datas (_em) sobem pra agora: no aparelho vale a troca mais nova
      await client.query(
        `/* mesclar:contatos */ UPDATE clientes SET
           whatsapp_comprador = $2, whatsapp_comprador_nome = $3,
           whatsapp_comprador_em = CASE WHEN $4 THEN now() ELSE whatsapp_comprador_em END,
           telefone_comercial = $5, email_comercial = $6, email_nfe = $7,
           contatos_em = CASE WHEN $8 THEN now() ELSE contatos_em END,
           nome_arquivo = $9, nome_arquivo_em = CASE WHEN $10 THEN now() ELSE nome_arquivo_em END,
           latitude = $11, longitude = $12, localizacao_precisao_m = $13, localizacao_atualizada_em = $14
         WHERE id = $1`,
        [
          manter_id,
          pega(usaWhats, 'whatsapp_comprador'), pega(usaWhats, 'whatsapp_comprador_nome'), usaWhats,
          pega(contatosDoRemovido.includes('telefone_comercial'), 'telefone_comercial'),
          pega(contatosDoRemovido.includes('email_comercial'), 'email_comercial'),
          pega(contatosDoRemovido.includes('email_nfe'), 'email_nfe'),
          contatosDoRemovido.length > 0,
          pega(usaNomeArquivo, 'nome_arquivo'), usaNomeArquivo,
          pega(usaPosicao, 'latitude'), pega(usaPosicao, 'longitude'),
          pega(usaPosicao, 'localizacao_precisao_m'), pega(usaPosicao, 'localizacao_atualizada_em'),
        ]
      );
    }

    await client.query('COMMIT');
    esquecerTabela('pedidos'); esquecerTabela('pedido_itens'); esquecerTabela('clientes');
    console.log(`Clientes mesclados: "${removerInfo.nome}" (id ${remover_id}) → "${manterInfo.nome}" (id ${manter_id}), por ${req.usuario?.email}. Campos completados: ${camposCompletados.join(', ') || 'nenhum'}.`);
    res.json({ ok: true, manteve: manterInfo.nome, removeu: removerInfo.nome, camposCompletados });
  } catch (e) {
    if (client) {
      try { await client.query('ROLLBACK'); } catch (rollbackErr) { console.error('Erro no rollback:', rollbackErr); }
    }
    console.error(e);
    res.status(500).json({ erro: 'Erro ao mesclar clientes.' });
  } finally {
    if (client) client.release();
  }
});

// Exclui um cliente - só administrador (S13 da revisão de segurança: excluir
// cliente sem confirmar antes era liberado pra qualquer usuário logado).
// Por padrão, se ele já tiver pedidos ou levantamentos registrados, o banco
// recusa (chave estrangeira) de propósito - evita apagar histórico de venda
// sem querer. Mandando ?forcar=1, força a exclusão total (cliente +
// histórico junto).
router.delete('/:id', async (req, res) => {
  if (!req.usuario?.is_admin) return res.status(403).json({ erro: 'Só administrador pode excluir cliente.' });
  const { id } = req.params;
  const forcar = req.query.forcar === '1' && !!req.usuario?.is_admin;

  if (!forcar) {
    try {
      const result = await pool.query('DELETE FROM clientes WHERE id = $1 RETURNING nome', [id]);
      if (result.rows.length === 0) return res.status(404).json({ erro: 'Cliente não encontrado.' });
      console.log(`Cliente excluído: ${result.rows[0].nome} (id ${id}) por ${req.usuario?.email || '?'}`);
      return res.json({ ok: true });
    } catch (e) {
      if (e.code === '23503') {
        return res.status(400).json({ erro: 'Esse cliente já tem pedidos ou levantamentos registrados — só um administrador pode excluir junto com o histórico.' });
      }
      console.error(e);
      return res.status(500).json({ erro: 'Erro ao excluir cliente.' });
    }
  }

  // exclusão forçada (só admin chega aqui) - apaga o histórico ligado a esse
  // cliente antes, numa transação só, pra não deixar registro órfão.
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query(
      `DELETE FROM pedido_itens WHERE pedido_id IN (SELECT id FROM pedidos WHERE cliente_id = $1)`, [id]
    );
    await client.query('DELETE FROM pedidos WHERE cliente_id = $1', [id]);
    await client.query(
      `DELETE FROM levantamento_itens WHERE levantamento_id IN (SELECT id FROM levantamentos WHERE cliente_id = $1)`, [id]
    );
    await client.query('DELETE FROM levantamentos WHERE cliente_id = $1', [id]);
    const result = await client.query('DELETE FROM clientes WHERE id = $1 RETURNING nome', [id]);
    if (result.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ erro: 'Cliente não encontrado.' });
    }
    await client.query('COMMIT');
    esquecerTabela('pedidos'); esquecerTabela('pedido_itens'); esquecerTabela('clientes');
    console.log(`Cliente EXCLUÍDO COM HISTÓRICO: ${result.rows[0].nome} (id ${id}) por ${req.usuario?.email || '?'} (admin)`);
    res.json({ ok: true, historico_apagado: true });
  } catch (e) {
    if (client) {
      try { await client.query('ROLLBACK'); } catch (rollbackErr) { console.error('Erro no rollback:', rollbackErr); }
    }
    console.error(e);
    res.status(500).json({ erro: 'Erro ao excluir cliente e histórico.' });
  } finally {
    if (client) client.release();
  }
});

module.exports = router;
