// Diagnóstico SOMENTE LEITURA: por que uma conta mostra "Valor pago" diferente do valor da conta.
// Lista, para as contas pagas do aluno, os lançamentos de pagamento e as baixas do Mercado Pago.
// Não imprime CPF, e-mail nem telefone.
// Uso: node scripts/diagnosticar-valor-pago.js "parte do nome"
const db = require('../src/db/client');
const reais = (c) => (Number(c || 0) / 100).toFixed(2);

async function main() {
  const termo = process.argv[2];
  if (!termo) { console.error('Uso: node scripts/diagnosticar-valor-pago.js "nome do aluno"'); process.exit(1); }
  const alunos = (await db.execute({ sql: 'SELECT id, nome, status FROM alunos WHERE nome LIKE ?', args: [`%${termo}%`] })).rows;
  for (const a of alunos) {
    console.log(`\n=== ${a.nome} (${a.status}) ===`);
    const contas = (await db.execute({
      sql: `SELECT c.id, c.descricao, c.valor_centavos, c.status, c.vencimento, c.provedor, c.metodo_pagamento,
                   COALESCE((SELECT SUM(p.valor_centavos) FROM pagamentos_cobranca p WHERE p.cobranca_id = c.id), 0) AS pago
            FROM cobrancas c WHERE c.aluno_id = ? ORDER BY c.vencimento DESC`, args: [a.id],
    })).rows;
    for (const c of contas.filter((x) => Number(x.pago) !== Number(x.valor_centavos) && x.status === 'pago')) {
      console.log(`\nConta ${c.vencimento} | valor ${reais(c.valor_centavos)} | pago ${reais(c.pago)} | provedor=${c.provedor} método=${c.metodo_pagamento}`);
      const pags = (await db.execute({ sql: 'SELECT data, valor_centavos, tipo FROM pagamentos_cobranca WHERE cobranca_id = ?', args: [c.id] })).rows;
      pags.forEach((p) => console.log(`  lançamento: ${p.data} ${reais(p.valor_centavos)} (${p.tipo})`));
      const mp = await db.execute({ sql: 'SELECT payment_id, valor_centavos, baixa, criado_em FROM assinaturas_mp_pagamentos WHERE cobranca_id = ?', args: [c.id] }).then((r) => r.rows).catch(() => []);
      mp.forEach((m) => console.log(`  baixa Mercado Pago: pagamento ${m.payment_id} | ${reais(m.valor_centavos)} | ${m.baixa} | ${m.criado_em}`));
    }
  }
}
main().then(() => process.exit(0)).catch((e) => { console.error(e.message); process.exit(1); });
