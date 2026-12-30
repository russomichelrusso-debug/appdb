// CNPJ/CPF num lugar só. Desde 07/2026 a Receita emite CNPJ com letras nas 12
// primeiras posições ("12.ABC.345/01DE-35"; os 2 verificadores continuam
// números). Tirar "tudo que não é dígito" estragava esse CNPJ: usar sempre
// limparDocumento (JS) / sqlDocumentoLimpo (SQL), nunca replace(/\D/g, '').
// limparDocumento mora no <motor-busca-cliente>, copiado igual no index.html.
const { limparDocumento } = require('./buscaCliente');

// CNPJ (14) ou CPF (11) com a pontuação padrão; outro tamanho volta como veio.
function formatarDocumento(v) {
  const d = limparDocumento(v);
  if (d.length === 14) return d.replace(/^(.{2})(.{3})(.{3})(.{4})(.{2})$/, '$1.$2.$3/$4-$5');
  if (d.length === 11) return d.replace(/^(.{3})(.{3})(.{3})(.{2})$/, '$1.$2.$3-$4');
  return String(v || '').trim();
}

// A mesma regra do limparDocumento em SQL. NULL continua NULL.
function sqlDocumentoLimpo(coluna) {
  const alfa = `regexp_replace(upper(regexp_replace(${coluna}, '[^0-9A-Za-z]', '', 'g')), '^(CNPJ|CPF)+', '')`;
  return `(CASE WHEN ${alfa} ~ '^[0-9A-Z]{12}[0-9]{2}$' THEN ${alfa} ELSE regexp_replace(${coluna}, '[^0-9]', '', 'g') END)`;
}

module.exports = { limparDocumento, formatarDocumento, sqlDocumentoLimpo };
