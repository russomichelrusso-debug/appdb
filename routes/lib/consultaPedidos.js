// "Consultar pedido" (12/2026, pedido do usuário: "às vezes o vendedor só vai
// consultar se um pedido foi faturado"; mockups "Cortag · Abrir o app:
// continuar ou começar + consultar pedido", opções D/D2/E). Monta a lista dos
// pedidos dos últimos N dias: os do relatório oficial (ERP), com a situação de
// cada um, e os do app do vendedor - ligados ao do ERP quando dá.
//
// O pedido do app não guarda o número do ERP. A ligação é pela mesma régua de
// "compra em dobro" (comprasApp.js): mesmo cliente (código do ERP), pedido do
// ERP implantado entre JANELA_DIAS_ANTES antes e JANELA_DIAS_DEPOIS depois do
// dia do pedido do app, com pelo menos um produto em comum (promocional
// P/P1/P2 = base). Vence o que tem mais produtos em comum; empate, a data mais
// perto. Cada pedido do ERP fica com um pedido do app só (o mais antigo
// primeiro), pra dois pedidos do app no mesmo dia não apontarem pro mesmo.
// A série de 7 dígitos (itens avulsos) aparece na lista, mas não é ligada.

const { JANELA_DIAS_ANTES, JANELA_DIAS_DEPOIS, diaISO } = require('./comprasApp');

function somarDias(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function diasEntre(a, b) {
  return Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000);
}
// "P60863"/"P160863"/"P260863" = 60863 (código de 5 dígitos do catálogo)
function skuBase(sku) {
  const s = String(sku || '').trim();
  const m = /^P[12]?(\d{5})$/.exec(s);
  return m ? m[1] : s;
}

// Situação do pedido do ERP, na ordem do que mais importa pro vendedor.
//  - bloqueado (e-mail "Pedido Bloqueado" ainda valendo)
//  - avista: à vista aguardando pagamento (aba do relatório, e-mail, ou NF com título em aberto)
//  - faturado: tudo faturado
//  - parcial: parte faturada, parte em carteira (ou "Atendido Parcial" sem o saldo no relatório)
//  - carteira: nenhuma nota ainda
function situacaoDoPedido(p) {
  if (p.bloqueado) return 'bloqueado';
  if (p.aguardando_pagamento) return 'avista';
  const temFaturado = Number(p.valor_faturado) > 0 || (p.notas && p.notas.length > 0) || !!p.faturado_em;
  if (!temFaturado) return 'carteira';
  if (Number(p.produtos_carteira) > 0 || p.parcial) return 'parcial';
  return 'faturado';
}

// erp: linhas agregadas por pedido (com `skus`, `codigo`, `implantacao`, `faturado_em`)
// app: pedidos do app do vendedor (com `dia`, `codigo_oficial`, `skus`)
// Devolve um Map id do pedido do app -> nr_pedido do ERP.
function ligarPedidosDoApp(erp, app) {
  const porCodigo = new Map();
  for (const p of erp) {
    // série de 7 dígitos (10xxxxx-13xxxxx): itens avulsos, nunca o pedido que o vendedor fechou no app
    if (!p.codigo || nrNormalizado(p.nr_pedido).length > 6) continue;
    const c = String(p.codigo);
    if (!porCodigo.has(c)) porCodigo.set(c, []);
    porCodigo.get(c).push(p);
  }
  const usados = new Set();
  const ligacao = new Map();
  const ordem = app.slice().sort((a, b) => String(a.dia).localeCompare(String(b.dia)) || Number(a.id) - Number(b.id));
  for (const a of ordem) {
    if (!a.codigo_oficial || !a.dia) continue;
    const dia = diaISO(a.dia);
    const inicio = somarDias(dia, -JANELA_DIAS_ANTES);
    const fim = somarDias(dia, JANELA_DIAS_DEPOIS);
    const meus = new Set((a.skus || []).map(skuBase));
    let melhor = null;
    for (const p of porCodigo.get(String(a.codigo_oficial)) || []) {
      if (usados.has(String(p.nr_pedido))) continue;
      const data = p.implantacao || p.faturado_em;
      if (!data) continue;
      const d = diaISO(data);
      if (d < inicio || d > fim) continue;
      const comuns = new Set((p.skus || []).map(skuBase).filter(s => meus.has(s))).size;
      if (!comuns) continue;
      const distancia = Math.abs(diasEntre(d, dia));
      if (!melhor || comuns > melhor.comuns || (comuns === melhor.comuns && distancia < melhor.distancia)) {
        melhor = { p, comuns, distancia };
      }
    }
    if (melhor) {
      usados.add(String(melhor.p.nr_pedido));
      ligacao.set(String(a.id), String(melhor.p.nr_pedido));
    }
  }
  return ligacao;
}

// Normaliza o número do pedido como a importação faz ("00677375" = "677375")
function nrNormalizado(nr) {
  const s = String(nr == null ? '' : nr).trim();
  return /^\d+$/.test(s) ? s.replace(/^0+(?=\d)/, '') : s;
}

// Junta tudo na resposta da rota. `clientesPorCodigo`: código do ERP -> { id, nome }.
function montarConsulta({ erp, pendentes, titulos, bloqueados, app, clientesPorCodigo, desde }) {
  const pendentesPorNr = new Map((pendentes || []).map(p => [nrNormalizado(p.nr_pedido), p]));
  const titulosPorNf = new Set((titulos || []).map(t => nrNormalizado(t.titulo)));
  const bloqueadosPorNr = new Map((bloqueados || []).map(b => [nrNormalizado(b.nr_pedido), b]));
  const ligacao = ligarPedidosDoApp(erp, app || []);
  const appPorNr = new Map();
  const appPorId = new Map((app || []).map(a => [String(a.id), a]));
  for (const [id, nr] of ligacao) appPorNr.set(nr, appPorId.get(id));
  const cliente = (codigo, nome) => {
    const c = codigo != null ? clientesPorCodigo.get(String(codigo)) : null;
    return { cliente_id: c ? c.id : null, cliente_nome: (c && c.nome) || nome || (codigo ? `Cód. ${codigo}` : 'Cliente') };
  };
  const pedidos = [];
  const vistos = new Set();
  for (const p of erp) {
    const nr = nrNormalizado(p.nr_pedido);
    vistos.add(nr);
    const b = bloqueadosPorNr.get(nr);
    const notas = (p.notas || []).map(String);
    const doApp = appPorNr.get(nr);
    const linha = {
      nr_pedido: nr,
      ...cliente(p.codigo),
      implantacao: p.implantacao ? diaISO(p.implantacao) : null,
      faturado_em: p.faturado_em ? diaISO(p.faturado_em) : null,
      total: Number(p.total) || 0,
      valor_faturado: Number(p.valor_faturado) || 0,
      valor_carteira: Number(p.valor_carteira) || 0,
      produtos: Number(p.produtos) || 0,
      produtos_carteira: Number(p.produtos_carteira) || 0,
      notas,
      transportadora: p.transportadora || null,
      parcial: !!p.parcial,
      aguardando_pagamento: pendentesPorNr.has(nr) || notas.some(nf => titulosPorNf.has(nrNormalizado(nf))),
      bloqueado: b ? { motivo: b.motivo || null, desde: b.recebido_em ? diaISO(b.recebido_em) : null } : null,
      app: doApp ? { id: doApp.id, data_pedido: doApp.data_pedido } : null,
    };
    linha.situacao = situacaoDoPedido(linha);
    pedidos.push(linha);
  }
  // à vista e bloqueado que ainda não vieram no relatório (e-mail do dia)
  for (const [nr, pe] of pendentesPorNr) {
    if (vistos.has(nr)) continue;
    const dia = pe.data_implantacao ? diaISO(pe.data_implantacao) : null;
    if (desde && dia && dia < desde) continue;
    vistos.add(nr);
    const b = bloqueadosPorNr.get(nr);
    pedidos.push({ nr_pedido: nr, ...cliente(pe.cliente_codigo_oficial, pe.cliente_nome), implantacao: dia, faturado_em: null,
      total: Number(pe.valor) || 0, valor_faturado: 0, valor_carteira: Number(pe.valor) || 0, produtos: 0, produtos_carteira: 0, notas: [],
      transportadora: null, parcial: false, aguardando_pagamento: true,
      bloqueado: b ? { motivo: b.motivo || null, desde: b.recebido_em ? diaISO(b.recebido_em) : null } : null, app: null,
      situacao: b ? 'bloqueado' : 'avista', so_email: true });
  }
  for (const [nr, b] of bloqueadosPorNr) {
    if (vistos.has(nr)) continue;
    pedidos.push({ nr_pedido: nr, ...cliente(b.cliente_codigo_oficial, b.cliente_nome), implantacao: null, faturado_em: null,
      total: 0, valor_faturado: 0, valor_carteira: 0, produtos: 0, produtos_carteira: 0, notas: [], transportadora: null, parcial: false,
      aguardando_pagamento: false, bloqueado: { motivo: b.motivo || null, desde: b.recebido_em ? diaISO(b.recebido_em) : null }, app: null,
      situacao: 'bloqueado', so_email: true });
  }
  // mais recente primeiro: a data que mexeu por último (faturamento, implantação, bloqueio)
  const quando = (p) => [p.faturado_em, p.implantacao, p.bloqueado && p.bloqueado.desde].filter(Boolean).sort().pop() || '';
  pedidos.sort((a, b) => quando(b).localeCompare(quando(a)) || b.nr_pedido.localeCompare(a.nr_pedido));
  const appSemErp = (app || []).filter(a => !ligacao.has(String(a.id))).map(a => ({
    id: a.id, cliente_id: a.cliente_id, cliente_nome: a.cliente_nome, data_pedido: a.data_pedido,
    dia: a.dia ? diaISO(a.dia) : null, total: Number(a.total) || 0, produtos: (a.skus || []).length,
    sem_codigo: !a.codigo_oficial,
  }));
  const ligados = [...ligacao].map(([id, nr]) => ({ id: Number(id), nr_pedido: nr }));
  return { pedidos, app_sem_erp: appSemErp, app_ligados: ligados };
}

module.exports = { montarConsulta, ligarPedidosDoApp, situacaoDoPedido, skuBase, nrNormalizado };
