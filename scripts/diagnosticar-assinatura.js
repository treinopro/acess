// Diagnóstico (SÓ LEITURA) da recorrência (assinatura no cartão) de um aluno: matrículas, assinatura, parcelas já
// processadas, contas e o que o Mercado Pago responde agora. Não altera nada e não imprime CPF, e-mail nem chaves.
//
// Como rodar (na pasta academia-gestao do PC cujo .env aponta para o banco de PRODUÇÃO):
//   node scripts/diagnosticar-assinatura.js "denise bertoldo"
const db = require('../src/db/client');

const busca = (process.argv[2] || '').trim();
if (!busca) { console.error('Uso: node scripts/diagnosticar-assinatura.js "nome do aluno"'); process.exit(1); }
const reais = (c) => (c == null ? '—' : `R$ ${(Number(c) / 100).toFixed(2).replace('.', ',')}`);
const curto = (t) => (t ? `${String(t).slice(0, 8)}…` : '—');

async function main() {
  const banco = process.env.DATABASE_URL || 'file:./local.db';
  console.log('Banco consultado:', /^libsql:|^https?:/.test(banco) ? 'remoto (Turso)' : `ARQUIVO LOCAL (${banco}) — se era pra ser produção, o .env deste PC não está apontando pro Turso`);
  console.log('Recorrência ligada neste ambiente (MERCADOPAGO_ASSINATURAS):', process.env.MERCADOPAGO_ASSINATURAS === '1' ? 'sim' : 'NÃO');
  console.log('Token do Mercado Pago neste PC:', process.env.MERCADOPAGO_ACCESS_TOKEN ? 'sim' : 'NÃO (a consulta ao Mercado Pago será pulada)');
  try { await db.execute('SELECT 1'); console.log('Conexão com o banco: OK'); } catch (e) {
    console.error('Conexão com o banco: FALHOU ->', e.message, (e.cause && (e.cause.code || e.cause.message)) || '');
    throw e;
  }
  const palavras = busca.toLowerCase().split(/\s+/).filter(Boolean);
  const alunos = (await db.execute({
    sql: `SELECT id, nome, status, categoria FROM alunos WHERE ${palavras.map(() => 'lower(nome) LIKE ?').join(' AND ')} ORDER BY nome LIMIT 10`,
    args: palavras.map((p) => `%${p}%`),
  })).rows;
  if (!alunos.length) { console.log(`\nNenhum aluno encontrado com "${busca}".`); return; }
  for (const a of alunos) {
    console.log(`\n================ ${a.nome} | cadastro: ${a.status} | categoria: ${a.categoria || 'aluno'}`);
    const mats = (await db.execute({ sql: 'SELECT m.id, m.status, m.data_inicio, m.data_fim, m.renovacao_automatica, p.nome AS plano, p.valor_centavos FROM matriculas m LEFT JOIN planos p ON p.id = m.plano_id WHERE m.aluno_id = ? ORDER BY m.criado_em DESC', args: [a.id] })).rows;
    console.log(`Matrículas (${mats.length}):`);
    mats.forEach((m) => console.log(`  - ${curto(m.id)} | ${m.plano || '?'} (${reais(m.valor_centavos)}) | ${m.status} | início ${m.data_inicio} | fim ${m.data_fim || '—'} | renovação automática: ${m.renovacao_automatica ? 'sim' : 'não'}`));
    const ass = (await db.execute({ sql: 'SELECT * FROM assinaturas_mp WHERE aluno_id = ? ORDER BY criado_em DESC', args: [a.id] })).rows;
    console.log(`Assinaturas no cartão (${ass.length}):`);
    if (!ass.length) console.log('  (nenhuma — a recorrência não foi criada para este aluno)');
    for (const s of ass) {
      console.log(`  - ${curto(s.id)} | status local: ${s.status} | ${s.modalidade} | ${reais(s.valor_centavos)}/ciclo (cheio ${reais(s.valor_cheio_centavos)}, desconto ${reais(s.desconto_centavos)}) | a cada ${s.frequencia_meses} mês(es)`);
      console.log(`      limite de cobranças: ${s.limite_cobrancas ?? 'contínua'} | processadas: ${s.cobrancas_processadas} | 1ª cobrança: ${s.data_primeira_cobranca || '—'} | origem: ${s.origem || '—'} | combo: ${s.combo_nome || '—'} (+${reais(s.adicional_centavos)})`);
      console.log(`      criada: ${s.criado_em} | atualizada: ${s.atualizado_em} | cobrança inicial criada: ${s.cobranca_inicial_criada ? 'sim' : 'não'} | matrícula: ${curto(s.matricula_id)}`);
      const pg = (await db.execute({ sql: 'SELECT payment_id, cobranca_id, valor_centavos, baixa, criado_em FROM assinaturas_mp_pagamentos WHERE assinatura_id = ? ORDER BY criado_em', args: [s.id] })).rows;
      console.log(`      parcelas já registradas: ${pg.length}`);
      pg.forEach((p) => console.log(`        · pagamento ${curto(p.payment_id)} | ${reais(p.valor_centavos)} | ${p.baixa} | conta ${curto(p.cobranca_id)} | ${p.criado_em}`));
      if (process.env.MERCADOPAGO_ACCESS_TOKEN) {
        try {
          const mp = await require('../src/services/payment/mercadopago.service').consultarAssinatura(s.preapproval_id);
          const reg = mp.auto_recurring || {};
          console.log(`      Mercado Pago agora: status "${mp.status}" | ${reg.transaction_amount} ${reg.currency_id || ''} a cada ${reg.frequency} ${reg.frequency_type || ''} | próxima cobrança: ${mp.next_payment_date || '—'} | início: ${reg.start_date || '—'} | fim: ${reg.end_date || '—'}`);
          if (mp.status !== s.status) console.log(`      ⚠ O status no Mercado Pago ("${mp.status}") é diferente do local ("${s.status}").`);
        } catch (e) { console.log('      Mercado Pago: não consegui consultar →', e.message); }
      }
    }
    const cob = (await db.execute({ sql: 'SELECT id, descricao, valor_centavos, status, vencimento, provedor, metodo_pagamento, pago_em FROM cobrancas WHERE aluno_id = ? ORDER BY vencimento DESC LIMIT 12', args: [a.id] })).rows;
    console.log(`Contas mais recentes (${cob.length} de até 12):`);
    cob.forEach((c) => {
      const pg = c.status === 'pago' ? `pago em ${c.pago_em || '—'} (${c.metodo_pagamento || '—'})` : c.status;
      console.log(`  - ${curto(c.id)} | venc ${c.vencimento} | ${reais(c.valor_centavos)} | ${pg} | ${c.provedor} | ${c.descricao || '—'}`);
    });
  }
}
main().then(() => process.exit(0)).catch((e) => {
  console.error('Erro:', e.message);
  // "fetch failed" esconde o motivo real (DNS, internet, certificado, proxy...) dentro de e.cause
  const c = e.cause || {};
  if (c.code || c.message) console.error('Motivo real:', c.code || '', c.message || '', c.hostname ? `(endereço: ${c.hostname})` : '');
  if (e.code) console.error('Código:', e.code);
  process.exit(1);
});
