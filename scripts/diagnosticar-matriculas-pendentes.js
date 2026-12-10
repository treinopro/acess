// Diagnóstico SOMENTE LEITURA: matrículas que ficaram "pendente" mesmo com conta paga.
// Nesse estado o gerador de mensalidades (que só olha matrículas "ativa") nunca cria as próximas contas.
// Não imprime CPF, e-mail nem telefone. Uso: node scripts/diagnosticar-matriculas-pendentes.js
const db = require('../src/db/client');
const reais = (c) => (Number(c || 0) / 100).toFixed(2);

async function main() {
  const linhas = (await db.execute(`
    SELECT a.nome, a.status AS aluno_status, p.nome AS plano, m.id AS matricula_id, m.data_inicio, m.data_fim,
           (SELECT COUNT(*) FROM cobrancas c WHERE c.matricula_id = m.id AND c.status = 'pago') AS contas_pagas,
           (SELECT MAX(c.pago_em) FROM cobrancas c WHERE c.matricula_id = m.id AND c.status = 'pago') AS ultimo_pagamento,
           (SELECT SUM(c.valor_centavos) FROM cobrancas c WHERE c.matricula_id = m.id AND c.status = 'pago') AS total_pago,
           (SELECT COUNT(*) FROM cobrancas c WHERE c.matricula_id = m.id AND c.status IN ('pendente','atrasado')) AS contas_abertas,
           (SELECT COUNT(*) FROM matriculas m2 WHERE m2.aluno_id = m.aluno_id AND m2.status = 'ativa') AS outras_ativas
    FROM matriculas m
    JOIN alunos a ON a.id = m.aluno_id
    LEFT JOIN planos p ON p.id = m.plano_id
    WHERE m.status = 'pendente'
      AND EXISTS (SELECT 1 FROM cobrancas c WHERE c.matricula_id = m.id AND c.status = 'pago')
    ORDER BY m.data_inicio DESC`)).rows;

  if (!linhas.length) { console.log('Nenhuma matrícula pendente com conta paga.'); return; }
  console.log(`${linhas.length} matrícula(s) pendente(s) com conta paga:\n`);
  for (const l of linhas) {
    console.log(`${l.nome} (${l.aluno_status}) | ${l.plano || 'plano ?'} | ${l.data_inicio} a ${l.data_fim || '—'} | ` +
      `${l.contas_pagas} paga(s) = R$ ${reais(l.total_pago)}, último pagamento ${String(l.ultimo_pagamento || '').slice(0, 10)} | ` +
      `${l.contas_abertas} em aberto | outras matrículas ativas: ${l.outras_ativas}`);
  }
  console.log('\nNada foi alterado. "outras matrículas ativas" > 0 indica que o aluno já tem outra matrícula funcionando (provável sobra de renovação antiga).');
}
main().then(() => process.exit(0)).catch((e) => { console.error(e.message); process.exit(1); });
