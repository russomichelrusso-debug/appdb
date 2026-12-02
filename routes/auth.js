const express = require('express');
const router = express.Router();
const { pool } = require('../db');
const { generateToken, hashToken, verificarGoogleIdToken } = require('../auth-utils');
const { requireAuth, esquecerSessao, esquecerSessoesDoUsuario, consultarSessao, responderOcupado, renovarSessao,
  SESSAO_INATIVIDADE_DIAS } = require('../middleware/auth');
const { validarIdInteiro } = require('../middleware/validarId');

router.param('id', validarIdInteiro);

// Mesmo Client ID usado no botão "Entrar com Google" do frontend (index.html)
// - dá pra sobrescrever por variável de ambiente se o client ID for trocado
// no futuro, sem precisar reeditar os dois lados (front e back) juntos.
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '587215783588-g9nrt4mq8onu12qkj4r8h4ao307478i4.apps.googleusercontent.com';

// Sessão de login fica "lembrada": vence depois de SESSAO_INATIVIDADE_DIAS (30) sem
// uso, e cada uso empurra o prazo (middleware/auth.js, renovarSessao). Até 12/2026
// era fixa em 90 dias, sem renovar.
const DURACAO_SESSAO_DIAS = SESSAO_INATIVIDADE_DIAS;

// "ru***@gmail.com": login recusado vai pro log do Render sem o e-mail inteiro de quem não é da equipe
function emailMascarado(email) {
  const [nome, dominio] = String(email || '').split('@');
  return `${(nome || '').slice(0, 2)}***@${dominio || '?'}`;
}

// Login único, via "Entrar com Google" (ID token do Google Identity Services).
// Se ainda não existe NENHUM usuário cadastrado, a conta do e-mail de ADMIN_EMAIL
// vira o primeiro admin (substitui o antigo /setup de usuário/senha; sem a
// variável, banco vazio não aceita login). Depois
// que já existe alguém, só entra quem tiver esse e-mail cadastrado antes por
// um admin (POST /usuarios) - continua não sendo auto-cadastro livre.
router.post('/google', async (req, res) => {
  const { id_token } = req.body;
  if (!id_token) return res.status(400).json({ erro: 'Envie { id_token }.' });

  let google;
  try {
    google = await verificarGoogleIdToken(id_token, GOOGLE_CLIENT_ID);
  } catch (e) {
    console.error('Erro ao verificar token do Google:', e);
    return res.status(502).json({ erro: 'Não foi possível confirmar sua conta Google agora — tente de novo.' });
  }
  if (!google) return res.status(401).json({ erro: 'Login do Google inválido ou expirado — tente de novo.' });

  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    // LOCK previne a corrida de dois primeiros logins simultâneos os dois
    // lendo "tabela vazia" e virando admin ao mesmo tempo - com o lock, o
    // segundo espera o primeiro terminar a transação e já encontra a tabela
    // não mais vazia.
    await client.query('LOCK TABLE usuarios IN EXCLUSIVE MODE');
    const totalUsuarios = await client.query('SELECT COUNT(*) FROM usuarios');
    let usuario;
    if (Number(totalUsuarios.rows[0].count) === 0) {
      // Sem ADMIN_EMAIL, banco novo (a v2, por exemplo) não tem dono: quem abrisse a URL
      // primeiro virava admin. Agora o primeiro admin só entra com a variável definida.
      const adminEmail = (process.env.ADMIN_EMAIL || '').toLowerCase().trim();
      if (!adminEmail) {
        await client.query('ROLLBACK');
        console.error('Login recusado: banco sem usuários e ADMIN_EMAIL não definida no servidor.');
        return res.status(403).json({ erro: 'Nenhum administrador cadastrado ainda — defina ADMIN_EMAIL no servidor com o e-mail do primeiro administrador.' });
      }
      if (adminEmail !== google.email) {
        await client.query('ROLLBACK');
        return res.status(403).json({ erro: 'Esse e-mail do Google não está cadastrado — peça pra um administrador te cadastrar antes.' });
      }
      const criado = await client.query(
        'INSERT INTO usuarios (nome, email, google_sub, is_admin) VALUES ($1, $2, $3, true) RETURNING id, nome, email, is_admin',
        [google.nome, google.email, google.sub]
      );
      usuario = criado.rows[0];
      console.log(`Primeiro usuário criado via Google (admin): ${usuario.email}`);
    } else {
      // google_sub primeiro (é o identificador estável da conta Google) -
      // só cai pra e-mail, e só entre quem ainda não tem google_sub gravado
      // (cadastro feito por um admin, ainda nunca logou de fato). Um e-mail
      // que já tem google_sub de outra conta Google associado não entra por
      // aqui - evita que reatribuir o e-mail (comum em Workspace) dê acesso
      // à conta de quem usava esse e-mail antes.
      const porSub = await client.query('SELECT id, nome, email, is_admin, google_sub, ativo, telefone FROM usuarios WHERE google_sub = $1', [google.sub]);
      const existente = porSub.rows.length > 0
        ? porSub
        : await client.query('SELECT id, nome, email, is_admin, google_sub, ativo, telefone FROM usuarios WHERE email = $1 AND google_sub IS NULL', [google.email]);
      if (existente.rows.length === 0) {
        await client.query('ROLLBACK');
        console.warn(`Login recusado (não cadastrado): ${emailMascarado(google.email)}`);
        return res.status(403).json({ erro: 'Esse e-mail do Google não está cadastrado — peça pra um administrador te cadastrar antes.' });
      }
      usuario = existente.rows[0];
      // vendedor que saiu: desativado pelo admin (o histórico dele continua), não entra mais
      if (usuario.ativo === false) {
        await client.query('ROLLBACK');
        console.warn(`Login recusado (desativado): ${emailMascarado(google.email)}`);
        return res.status(403).json({ erro: 'Seu acesso foi desativado — fale com o administrador.' });
      }
      if (!usuario.google_sub) {
        // primeira vez que esse cadastro (feito por e-mail pelo admin) loga de
        // fato - grava o "sub" do Google pra próxima vez conferir por ele também.
        await client.query('UPDATE usuarios SET google_sub = $1 WHERE id = $2', [google.sub, usuario.id]);
      }
    }

    const token = generateToken();
    await client.query(
      `INSERT INTO sessoes (token, usuario_id, expira_em) VALUES ($1, $2, now() + ($3 || ' days')::interval)`,
      [hashToken(token), usuario.id, DURACAO_SESSAO_DIAS]
    );
    await client.query('COMMIT');
    console.log(`Login via Google: ${usuario.email}`);
    res.json({ token, id: usuario.id, nome: usuario.nome, email: usuario.email, is_admin: usuario.is_admin, telefone: usuario.telefone ?? null });
  } catch (e) {
    if (client) {
      try { await client.query('ROLLBACK'); } catch (rollbackErr) { console.error('Erro no rollback:', rollbackErr); }
    }
    console.error(e);
    if (e.code === '23505') return res.status(409).json({ erro: 'Corrida rara no primeiro login — tente de novo.' });
    res.status(500).json({ erro: 'Erro ao entrar.' });
  } finally {
    if (client) client.release();
  }
});

// Confirma se o token guardado no aparelho ainda é válido, e devolve quem é
// o usuário - usado quando o app abre, pra pular a tela de login se já
// tiver uma sessão válida guardada.
router.get('/me', async (req, res) => {
  const token = (req.header('Authorization') || '').replace('Bearer ', '');
  if (!token) return res.status(401).json({ erro: 'Sem sessão.' });
  try {
    // mesma consulta (e mesma fila) do requireAuth: na abertura do app o /me e as outras
    // requisições com o mesmo token dividem uma consulta só
    const linha = await consultarSessao(hashToken(token));
    if (!linha) return res.status(401).json({ erro: 'Sessão expirada ou inválida.' });
    renovarSessao(hashToken(token), linha.expira_em);
    const { expira_em, ...usuario } = linha;
    res.json(usuario);
  } catch (e) {
    if (e && e.ocupado) return responderOcupado(res);
    console.error(e);
    res.status(500).json({ erro: 'Erro ao verificar sessão.' });
  }
});

router.post('/logout', async (req, res) => {
  const token = (req.header('Authorization') || '').replace('Bearer ', '');
  try {
    if (token) {
      esquecerSessao(hashToken(token));
      await pool.query('DELETE FROM sessoes WHERE token = $1', [hashToken(token)]);
      esquecerSessao(hashToken(token)); // de novo: requisição que conferiu entre os dois não fica guardada
    }
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ erro: 'Erro ao sair.' });
  }
});

// "Sair de todos os aparelhos" (auditoria de segurança 12/2026): celular perdido ou
// token copiado - apaga todas as sessões de quem pediu (inclusive a deste aparelho)
// e os avisos no celular delas. O admin desativa um vendedor por PATCH /usuarios/:id.
router.post('/logout-todos', requireAuth, async (req, res) => {
  try {
    esquecerSessoesDoUsuario(req.usuario.id);
    const r = await pool.query('DELETE FROM sessoes WHERE usuario_id = $1', [req.usuario.id]);
    esquecerSessoesDoUsuario(req.usuario.id); // de novo: requisição que conferiu entre os dois não fica guardada
    await pool.query('DELETE FROM push_inscricoes WHERE usuario_id = $1', [req.usuario.id]);
    console.log(`Saiu de todos os aparelhos: ${req.usuario.email} (${r.rowCount} sessões)`);
    res.json({ ok: true, sessoes: r.rowCount });
  } catch (e) {
    console.error(e);
    res.status(500).json({ erro: 'Erro ao sair dos aparelhos.' });
  }
});

// Registro de alterações (middleware/registroAlteracoes.js) - só admin, mais novo
// primeiro. ?limite= (até 500, padrão 200) e ?antes=<id> pra paginar.
router.get('/registro', requireAuth, async (req, res) => {
  if (!req.usuario.is_admin) return res.status(403).json({ erro: 'Só administrador pode ver o registro de alterações.' });
  const limite = Math.min(500, Math.max(1, Number(req.query.limite) || 200));
  const antes = /^\d{1,9}$/.test(String(req.query.antes || '')) ? Number(req.query.antes) : null;
  try {
    const r = await pool.query(
      `/* registro:listar */ SELECT r.id, r.acao, r.alvo, r.detalhe, r.criado_em, r.usuario_id,
              COALESCE(u.nome, r.usuario_email) AS quem
       FROM registro_alteracoes r LEFT JOIN usuarios u ON u.id = r.usuario_id
       WHERE ($2::int IS NULL OR r.id < $2) ORDER BY r.id DESC LIMIT $1`,
      [limite, antes]);
    res.json({ itens: r.rows });
  } catch (e) {
    console.error(e);
    res.status(500).json({ erro: 'Erro ao ler o registro de alterações.' });
  }
});

// Cadastra um novo usuário pelo e-mail da conta Google dele - só admin (é
// isso que decide quem pode entrar no sistema, diferente das importações em
// massa de dados). A pessoa só consegue de fato entrar depois, fazendo
// "Entrar com Google" com esse mesmo e-mail.
router.post('/usuarios', requireAuth, async (req, res) => {
  if (!req.usuario.is_admin) return res.status(403).json({ erro: 'Só administrador pode cadastrar usuário.' });
  const { nome, email, is_admin } = req.body;
  if (!nome || !email) return res.status(400).json({ erro: 'Informe nome e e-mail.' });
  const tornarAdmin = !!is_admin;
  try {
    const result = await pool.query(
      'INSERT INTO usuarios (nome, email, is_admin) VALUES ($1, $2, $3) RETURNING id, nome, email, is_admin',
      [nome, String(email).toLowerCase().trim(), tornarAdmin]
    );
    console.log(`Usuário cadastrado por ${req.usuario?.email || '?'}: ${result.rows[0].email}${tornarAdmin ? ' (admin)' : ''}`);
    res.status(201).json(result.rows[0]);
  } catch (e) {
    console.error(e);
    if (e.code === '23505') return res.status(400).json({ erro: 'Esse e-mail já está cadastrado.' });
    res.status(500).json({ erro: 'Erro ao criar usuário.' });
  }
});

// Lista todos os usuários - só admin vê essa lista (painel de gerenciamento).
router.get('/usuarios', requireAuth, async (req, res) => {
  if (!req.usuario.is_admin) return res.status(403).json({ erro: 'Só administrador pode ver a lista de usuários.' });
  try {
    const result = await pool.query('SELECT id, nome, email, is_admin, ativo, telefone, criado_em FROM usuarios ORDER BY ativo DESC, nome');
    res.json(result.rows);
  } catch (e) {
    console.error(e);
    res.status(500).json({ erro: 'Erro ao listar usuários.' });
  }
});

// Troca o nome do usuário (aparece no card de oferta, no PDF do orçamento e
// como vendedor do pedido/levantamento). Admin troca o de qualquer um; quem
// não é admin, só o próprio. 2 a 60 letras, sem quebra de linha.
router.put('/usuarios/:id/nome', requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ erro: 'Usuário inválido.' });
  if (!req.usuario.is_admin && id !== req.usuario.id) return res.status(403).json({ erro: 'Você só pode trocar o seu próprio nome.' });
  const nome = String((req.body && req.body.nome) ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (nome.length < 2 || nome.length > 60) return res.status(400).json({ erro: 'O nome precisa ter de 2 a 60 letras.' });
  try {
    const result = await pool.query(
      '/* usuarios:nome */ UPDATE usuarios SET nome = $2 WHERE id = $1 RETURNING id, nome, email, is_admin, ativo',
      [id, nome]
    );
    if (result.rows.length === 0) return res.status(404).json({ erro: 'Usuário não encontrado.' });
    esquecerSessoesDoUsuario(id);
    console.log(`Nome do usuário ${result.rows[0].email} trocado por ${req.usuario.email}.`);
    res.json(result.rows[0]);
  } catch (e) {
    console.error(e);
    res.status(500).json({ erro: 'Erro ao trocar o nome.' });
  }
});

// Troca o telefone do vendedor (rodapé do card de oferta, PDF/imagem/texto do
// orçamento, apresentação) - cadastrado uma vez, vale em todos os aparelhos.
// Mesmas regras do nome: admin troca o de qualquer um, quem não é admin só o
// próprio. Vazio apaga (grava ''); senão, de 10 a 13 dígitos (DDD + número,
// com ou sem 55), guardado como foi digitado (até 25 letras).
router.put('/usuarios/:id/telefone', requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ erro: 'Usuário inválido.' });
  if (!req.usuario.is_admin && id !== req.usuario.id) return res.status(403).json({ erro: 'Você só pode trocar o seu próprio telefone.' });
  const telefone = String((req.body && req.body.telefone) ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  const digitos = telefone.replace(/\D/g, '').length;
  if (telefone && (digitos < 10 || digitos > 13 || telefone.length > 25 || /[^\d\s()+.\-]/.test(telefone))) {
    return res.status(400).json({ erro: 'Telefone inválido — use DDD + número, ex.: (44) 99999-0000.' });
  }
  try {
    const result = await pool.query(
      '/* usuarios:telefone */ UPDATE usuarios SET telefone = $2 WHERE id = $1 RETURNING id, nome, email, is_admin, ativo, telefone',
      [id, telefone]
    );
    if (result.rows.length === 0) return res.status(404).json({ erro: 'Usuário não encontrado.' });
    res.json(result.rows[0]);
  } catch (e) {
    console.error(e);
    res.status(500).json({ erro: 'Erro ao trocar o telefone.' });
  }
});

// Desativa/reativa um usuário - só admin. É o caminho pro vendedor que saiu:
// excluir não dá quando ele tem pedidos/importações gravados (o histórico
// continua com o nome dele). Desativado não entra (login Google recusa) e a
// sessão que ele tinha deixa de valer; aqui também apaga as sessões e os avisos
// no celular (push) dele. Mesmas travas da exclusão: não desativa a si mesmo
// nem o último admin ativo.
router.patch('/usuarios/:id', requireAuth, async (req, res) => {
  if (!req.usuario.is_admin) return res.status(403).json({ erro: 'Só administrador pode desativar ou reativar usuário.' });
  const { id } = req.params;
  const { ativo } = req.body || {};
  if (typeof ativo !== 'boolean') return res.status(400).json({ erro: 'Envie { ativo: true | false }.' });
  if (!ativo && Number(id) === req.usuario.id) {
    return res.status(400).json({ erro: 'Você não pode desativar a própria conta enquanto estiver logado nela.' });
  }
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    // Ao desativar, trava os admins ativos ANTES do alvo e sempre na mesma ordem:
    // duas desativações de admins diferentes ao mesmo tempo esperam uma pela
    // outra em vez de travar cruzado (deadlock - achado do revisor-cortag), e
    // não zeram os admins (ver exclusão abaixo)
    const admins = ativo ? null
      : await client.query('SELECT id FROM usuarios WHERE is_admin = true AND ativo = true FOR UPDATE');
    const alvo = await client.query('SELECT id, is_admin, ativo FROM usuarios WHERE id = $1 FOR UPDATE', [id]);
    if (alvo.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ erro: 'Usuário não encontrado.' });
    }
    if (!ativo && alvo.rows[0].is_admin && alvo.rows[0].ativo) {
      if (admins.rows.length <= 1) {
        await client.query('ROLLBACK');
        return res.status(400).json({ erro: 'Esse é o último administrador ativo do sistema — não é possível desativá-lo. Promova outro usuário a admin antes.' });
      }
    }
    const result = await client.query(
      'UPDATE usuarios SET ativo = $2 WHERE id = $1 RETURNING id, nome, email, is_admin, ativo, criado_em',
      [id, ativo]
    );
    if (!ativo) {
      await client.query('DELETE FROM sessoes WHERE usuario_id = $1', [id]);
      await client.query('DELETE FROM push_inscricoes WHERE usuario_id = $1', [id]);
    }
    esquecerSessoesDoUsuario(id); // antes também: quem chega durante o COMMIT não herda a consulta de sessão de antes dele
    await client.query('COMMIT');
    esquecerSessoesDoUsuario(id);
    console.log(`Usuário ${ativo ? 'reativado' : 'desativado'}: ${result.rows[0].email} por ${req.usuario.email}`);
    res.json(result.rows[0]);
  } catch (e) {
    if (client) {
      try { await client.query('ROLLBACK'); } catch (rollbackErr) { console.error('Erro no rollback:', rollbackErr); }
    }
    console.error(e);
    res.status(500).json({ erro: 'Erro ao alterar o usuário.' });
  } finally {
    if (client) client.release();
  }
});

// Exclui um usuário - só admin. Duas proteções pra não travar o sistema:
// não pode se auto-excluir (evita ficar sem acesso sem querer), e não pode
// excluir o último admin ativo. Usuário com pedidos/importações gravados não
// sai (chave estrangeira) - responde 409 pedindo pra desativar em vez disso.
router.delete('/usuarios/:id', requireAuth, async (req, res) => {
  if (!req.usuario.is_admin) return res.status(403).json({ erro: 'Só administrador pode excluir usuário.' });
  const { id } = req.params;
  if (Number(id) === req.usuario.id) {
    return res.status(400).json({ erro: 'Você não pode excluir a própria conta enquanto estiver logado nela.' });
  }
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const alvo = await client.query('SELECT is_admin, ativo FROM usuarios WHERE id = $1', [id]);
    if (alvo.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ erro: 'Usuário não encontrado.' });
    }
    if (alvo.rows[0].is_admin && alvo.rows[0].ativo) {
      // FOR UPDATE trava as linhas de admin até o fim da transação - sem
      // isso, duas exclusões concorrentes podiam cada uma contar ">1 admin"
      // antes da outra terminar, e as duas passarem, zerando os admins.
      // (Postgres não aceita FOR UPDATE junto de COUNT(*)/agregação, por
      // isso traz as linhas e conta em JS.)
      const totalAdmins = await client.query('SELECT id FROM usuarios WHERE is_admin = true AND ativo = true FOR UPDATE');
      if (totalAdmins.rows.length <= 1) {
        await client.query('ROLLBACK');
        return res.status(400).json({ erro: 'Esse é o último administrador do sistema — não é possível excluí-lo. Promova outro usuário a admin antes.' });
      }
    }
    const result = await client.query('DELETE FROM usuarios WHERE id = $1 RETURNING nome, email', [id]);
    esquecerSessoesDoUsuario(id); // antes também: quem chega durante o COMMIT não herda a consulta de sessão de antes dele
    await client.query('COMMIT');
    esquecerSessoesDoUsuario(id);
    console.log(`Usuário excluído: ${result.rows[0].email} por ${req.usuario.email}`);
    res.json({ ok: true });
  } catch (e) {
    if (client) {
      try { await client.query('ROLLBACK'); } catch (rollbackErr) { console.error('Erro no rollback:', rollbackErr); }
    }
    if (e.code === '23503') {
      return res.status(409).json({ erro: 'Esse usuário tem pedidos, levantamentos ou importações gravados — desative em vez de excluir (o histórico continua com o nome dele).' });
    }
    console.error(e);
    res.status(500).json({ erro: 'Erro ao excluir usuário.' });
  } finally {
    if (client) client.release();
  }
});

module.exports = router;
