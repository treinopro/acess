'use strict';

const crypto = require('crypto');

// Adaptador padrão: o cadastro de avaliandos é do próprio AvaliaPro.
// Ver adapters/README.md para o contrato.

const COLUNAS = `id, nome, email, telefone, nascimento, sexo, objetivo,
  observacoes, origem, externo_id, arquivado, created_at, updated_at`;

function normalizar(row) {
  if (!row) return null;
  return {
    id: row.id,
    nome: row.nome,
    email: row.email || '',
    telefone: row.telefone || '',
    nascimento: row.nascimento || '',
    sexo: row.sexo || '',
    objetivo: row.objetivo || '',
    observacoes: row.observacoes || '',
    origem: row.origem,
    externo_id: row.externo_id || null,
    arquivado: !!row.arquivado,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

// Idade em anos completos na data de referência. Usada para
// pré-preencher a idade da adipometria — hoje, no TreinoPro, o avaliador
// digita a idade em toda avaliação, e digitar errado muda o %G.
function idadeEm(nascimento, referencia) {
  if (!nascimento) return null;
  const nasc = new Date(nascimento + 'T00:00:00');
  if (Number.isNaN(nasc.getTime())) return null;
  const ref = referencia ? new Date(referencia + 'T00:00:00') : new Date();
  if (Number.isNaN(ref.getTime())) return null;
  let idade = ref.getFullYear() - nasc.getFullYear();
  const m = ref.getMonth() - nasc.getMonth();
  if (m < 0 || (m === 0 && ref.getDate() < nasc.getDate())) idade--;
  return idade >= 0 && idade < 130 ? idade : null;
}

function criarAdapter({ dbGet, dbAll, dbRun }) {
  return {
    nome: 'standalone',
    somenteLeitura: false,
    idadeEm,

    async listar({ busca, incluirArquivados } = {}) {
      const where = [];
      const args = [];
      if (!incluirArquivados) where.push('arquivado = 0');
      if (busca) {
        where.push('(lower(nome) LIKE ? OR lower(email) LIKE ? OR telefone LIKE ?)');
        const t = `%${String(busca).toLowerCase()}%`;
        args.push(t, t, `%${busca}%`);
      }
      const rows = await dbAll(
        `SELECT ${COLUNAS} FROM avaliandos
         ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
         ORDER BY nome COLLATE NOCASE`,
        ...args
      );
      return rows.map(normalizar);
    },

    async buscar(id) {
      return normalizar(await dbGet(`SELECT ${COLUNAS} FROM avaliandos WHERE id = ?`, id));
    },

    async criar(dados) {
      const id = crypto.randomUUID();
      await dbRun(
        `INSERT INTO avaliandos (id, nome, email, telefone, nascimento, sexo,
           objetivo, observacoes, origem, externo_id)
         VALUES (?,?,?,?,?,?,?,?,?,?)`,
        id,
        String(dados.nome || '').trim(),
        dados.email || null,
        dados.telefone || null,
        dados.nascimento || null,
        dados.sexo === 'M' || dados.sexo === 'F' ? dados.sexo : null,
        dados.objetivo || null,
        dados.observacoes || null,
        dados.origem || 'manual',
        dados.externo_id || null
      );
      return this.buscar(id);
    },

    async atualizar(id, dados) {
      const atual = await this.buscar(id);
      if (!atual) return null;
      const v = (campo, fallback) =>
        dados[campo] !== undefined ? dados[campo] : fallback;
      await dbRun(
        `UPDATE avaliandos SET nome=?, email=?, telefone=?, nascimento=?, sexo=?,
           objetivo=?, observacoes=?, updated_at=datetime('now') WHERE id=?`,
        String(v('nome', atual.nome) || '').trim(),
        v('email', atual.email) || null,
        v('telefone', atual.telefone) || null,
        v('nascimento', atual.nascimento) || null,
        (() => {
          const s = v('sexo', atual.sexo);
          return s === 'M' || s === 'F' ? s : null;
        })(),
        v('objetivo', atual.objetivo) || null,
        v('observacoes', atual.observacoes) || null,
        id
      );
      return this.buscar(id);
    },

    async arquivar(id, arquivado = true) {
      await dbRun(
        `UPDATE avaliandos SET arquivado=?, updated_at=datetime('now') WHERE id=?`,
        arquivado ? 1 : 0, id
      );
    },
  };
}

module.exports = { criarAdapter, idadeEm, normalizar };
