// Ativa matrículas que ficaram "pendente" mesmo com conta paga (ver diagnosticar-matriculas-pendentes.js).
// Só mexe em matrícula pendente com conta paga E sem outra matrícula ativa do mesmo aluno.
// NÃO gera nenhuma cobrança: depois, use "Gerar Contas a Receber" no painel escolhendo o período.
// Por padrão só MOSTRA o que faria; para aplicar: --aplicar
// Uso: node scripts/ativar-matriculas-pendentes.js [--aplicar]
const db = require('../src/db/client');

async function main() {
  const aplicar = process.argv.includes('--aplicar');
  const linhas = (await db.execute(`
    SELECT m.id, a.nome, m.data_inicio, m.data_fim
    FROM matriculas m JOIN alunos a ON a.id = m.aluno_id
    WHERE m.status = 'pendente'
      AND EXISTS (SELECT 1 FROM cobrancas c WHERE c.matricula_id = m.id AND c.status = 'pago')
      AND NOT EXISTS (SELECT 1 FROM matriculas m2 WHERE m2.aluno_id = m.aluno_id AND m2.status = 'ativa')
    ORDER BY a.nome`)).rows;
  if (!linhas.length) { console.log('Nenhuma matrícula para ativar.'); return; }
  let n = 0;
  for (const l of linhas) {
    console.log(`${l.nome} | ${l.data_inicio} a ${l.data_fim || '—'}`);
    if (!aplicar) continue;
    const r = await db.execute({ sql: `UPDATE matriculas SET status = 'ativa' WHERE id = ? AND status = 'pendente'`, args: [l.id] });
    n += r.rowsAffected;
  }
  console.log(aplicar ? `\n${n} matrícula(s) ativada(s). Nenhuma cobrança foi gerada.` : '\nSimulação: nada foi alterado. Rode com --aplicar para ativar.');
}
main().then(() => process.exit(0)).catch((e) => { console.error(e.message); process.exit(1); });
