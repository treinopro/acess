// Remove lançamentos de pagamento DUPLICADOS (mesma conta, mesma data, mesmo valor e tipo) quando a soma dos
// lançamentos passa do valor da conta — efeito de várias confirmações simultâneas do mesmo Pix.
// Mantém UM lançamento por grupo. Por padrão só MOSTRA o que faria; para aplicar: --aplicar
// Uso: node scripts/corrigir-pagamentos-duplicados.js [--aplicar]
const db = require('../src/db/client');
const reais = (c) => (Number(c || 0) / 100).toFixed(2);

async function main() {
  const aplicar = process.argv.includes('--aplicar');
  const grupos = (await db.execute(`
    SELECT p.cobranca_id, p.data, p.valor_centavos, p.tipo, COUNT(*) AS n, c.valor_centavos AS valor_conta, a.nome
    FROM pagamentos_cobranca p
    JOIN cobrancas c ON c.id = p.cobranca_id
    LEFT JOIN alunos a ON a.id = c.aluno_id
    GROUP BY p.cobranca_id, p.data, p.valor_centavos, p.tipo
    HAVING COUNT(*) > 1 AND (SELECT SUM(valor_centavos) FROM pagamentos_cobranca WHERE cobranca_id = p.cobranca_id) > c.valor_centavos`)).rows;
  if (!grupos.length) { console.log('Nenhum lançamento duplicado encontrado.'); return; }
  let removidos = 0;
  for (const g of grupos) {
    console.log(`${g.nome || '?'} | conta ${reais(g.valor_conta)} | ${g.n}× ${reais(g.valor_centavos)} (${g.tipo}) em ${g.data}`);
    if (!aplicar) continue;
    // mantém o mais antigo do grupo, apaga os demais
    const r = await db.execute({
      sql: `DELETE FROM pagamentos_cobranca WHERE cobranca_id = ? AND data = ? AND valor_centavos = ? AND COALESCE(tipo,'') = COALESCE(?, '')
            AND rowid NOT IN (SELECT MIN(rowid) FROM pagamentos_cobranca WHERE cobranca_id = ? AND data = ? AND valor_centavos = ? AND COALESCE(tipo,'') = COALESCE(?, ''))`,
      args: [g.cobranca_id, g.data, g.valor_centavos, g.tipo, g.cobranca_id, g.data, g.valor_centavos, g.tipo],
    });
    removidos += r.rowsAffected;
  }
  console.log(aplicar ? `\nRemovidos ${removidos} lançamento(s) duplicado(s).` : '\nSimulação: nada foi alterado. Rode com --aplicar para remover.');
}
main().then(() => process.exit(0)).catch((e) => { console.error(e.message); process.exit(1); });
