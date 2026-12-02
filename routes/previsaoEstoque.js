const express = require('express');
const router = express.Router();
const { pool, registrarImportacao } = require('../db');
const { avisarImportacao, quantos } = require('./lib/novidades');
const { lerComCache, esquecerTabela } = require('./lib/cacheTabela');

// Devolve a previsão de todos os produtos - qualquer usuário logado pode
// ver (todo mundo precisa do aviso de estoque na busca, não só o admin).
router.get('/', async (req, res) => {
  try {
    // todo aparelho pede ao abrir o app: do cache enquanto a tabela não mudar (egress do Supabase)
    res.json(await lerComCache('previsao_estoque', 'previsao_estoque', 'SELECT * FROM previsao_estoque'));
  } catch (e) {
    console.error(e);
    res.status(500).json({ erro: 'Erro ao buscar previsão de estoque.' });
  }
});

// Substitui a previsão inteira pela planilha nova, em uma operação em lote
// (evita o mesmo problema de timeout que já vimos antes com laço item a
// item). Só admin (auditoria de segurança 12/2026: substitui a previsão de
// todos os aparelhos); a importação por e-mail chama importarPrevisaoEstoque direto.
router.post('/importar', async (req, res) => {
  if (!req.usuario?.is_admin) return res.status(403).json({ erro: 'Só administrador pode importar a previsão de estoque.' });
  const r = await importarPrevisaoEstoque(req.body && req.body.itens, req.usuario);
  res.status(r.status).json(r.json);
});

// Também chamada pela importação automática por e-mail (routes/importacaoEmail.js)
// - devolve { status, json } em vez de responder direto.
async function importarPrevisaoEstoque(itens, usuario) {
  if (!Array.isArray(itens) || itens.length === 0) return { status: 400, json: { erro: 'Envie { itens: [...] }' } };

  // Dedup em memória por codigo_sku (mantendo a última ocorrência) -
  // codigo_sku é chave primária, então duas linhas com o mesmo código no
  // mesmo lote violariam a constraint dentro do próprio INSERT.
  const porCodigo = new Map();
  for (const i of itens) porCodigo.set(String(i.codigo_sku), i);
  const unicos = Array.from(porCodigo.values());

  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query('DELETE FROM previsao_estoque');
    await client.query(
      `INSERT INTO previsao_estoque (codigo_sku, qt_disponivel, qt_carteira, qt_compra, previsao, saldo)
       SELECT * FROM UNNEST($1::text[], $2::numeric[], $3::numeric[], $4::numeric[], $5::date[], $6::numeric[])`,
      [
        unicos.map(i => String(i.codigo_sku)),
        unicos.map(i => Number(i.qt_disponivel) || 0),
        unicos.map(i => Number(i.qt_carteira) || 0),
        unicos.map(i => Number(i.qt_compra) || 0),
        unicos.map(i => i.previsao || null),
        unicos.map(i => Number(i.saldo) || 0),
      ]
    );
    await client.query('COMMIT');
    esquecerTabela('previsao_estoque');
    console.log(`Previsão de estoque importada: ${unicos.length} produto(s), por ${usuario?.email}.`);
    await registrarImportacao(usuario?.id, 'previsao-estoque/importar', unicos.length);
    await avisarImportacao('previsao-estoque', quantos(unicos.length, 'item', 'itens'));
    return { status: 200, json: { ok: true, total: unicos.length } };
  } catch (e) {
    if (client) {
      try { await client.query('ROLLBACK'); } catch (rollbackErr) { console.error('Erro no rollback:', rollbackErr); }
    }
    console.error(e);
    return { status: 500, json: { erro: 'Erro ao importar previsão de estoque.' } };
  } finally {
    if (client) client.release();
  }
}

module.exports = router;
module.exports.importarPrevisaoEstoque = importarPrevisaoEstoque;
