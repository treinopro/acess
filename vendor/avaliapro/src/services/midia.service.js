'use strict';

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

// ─────────────────────────────────────────────────────────────────
// Guarda fotos e vídeos como ARQUIVO no disco, não como base64 dentro
// do banco.
//
// O TreinoPro guarda a foto postural inteira em
// `assessment_photos.image_data` (base64) e limita a 4 MB por foto
// (server.js:471) porque roda em host com disco efêmero e não tem onde
// mais salvar. O custo disso é real: cada consulta que toca a tabela
// arrasta a imagem junto, e vídeo em base64 é inviável — daí o
// protocolo de lá simplesmente descartar o vídeo.
//
// Aqui o app roda no notebook. Arquivo em pasta resolve os dois
// problemas de uma vez, e é o que torna possível guardar o vídeo
// original, que era um pedido explícito.
//
// O caminho gravado no banco é sempre RELATIVO à pasta de mídia, para
// que a pasta possa ser copiada para outro notebook (ou para um HD
// externo) sem quebrar registro nenhum.
// ─────────────────────────────────────────────────────────────────

const ROOT = path.join(__dirname, '..', '..');

const MEDIA_DIR = path.resolve(
  ROOT,
  process.env.MEDIA_DIR || path.join('data', 'midia')
);

const EXTENSAO_POR_MIME = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/heic': '.heic',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
};

// Tetos generosos porque o destino é disco local, não uma coluna de
// banco. Existem para barrar engano (arrastar um arquivo de 2 GB), não
// para economizar espaço.
const LIMITE_BYTES = {
  foto_postural: 25 * 1024 * 1024,
  anotacao: 25 * 1024 * 1024,
  miniatura: 5 * 1024 * 1024,
  video_funcional: 500 * 1024 * 1024,
  video_marcado: 500 * 1024 * 1024,
};

// Na nuvem (MIDIA_ARMAZENAMENTO=banco) a hospedagem não tem disco que
// sobreviva a um deploy, então as imagens vão em base64 para a tabela
// `midias_dados`, como o TreinoPro faz. O teto é bem menor — a coluna é
// de banco, não de disco — e vídeo fica de fora: não cabe nesse modelo.
const LIMITE_BYTES_BANCO = {
  foto_postural: 6 * 1024 * 1024,
  anotacao: 6 * 1024 * 1024,
  miniatura: 2 * 1024 * 1024,
};
const PREFIXO_BANCO = 'banco:';

function armazenamentoPadrao() {
  const v = (process.env.MIDIA_ARMAZENAMENTO || 'disco').toLowerCase();
  return v === 'banco' || v === 'misto' ? v : 'disco';
}

function garantirPasta(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

// Caminho no disco a partir do caminho relativo do banco, com trava
// contra path traversal: nada fora de MEDIA_DIR é acessível, mesmo que
// o valor no banco tenha sido adulterado.
function caminhoAbsoluto(relativo) {
  const abs = path.resolve(MEDIA_DIR, relativo);
  const raiz = MEDIA_DIR.endsWith(path.sep) ? MEDIA_DIR : MEDIA_DIR + path.sep;
  if (abs !== MEDIA_DIR && !abs.startsWith(raiz)) {
    throw new Error('Caminho de mídia fora da pasta permitida.');
  }
  return abs;
}

// Organização em disco: <avaliando>/<avaliacao>/<categoria>-<chave>-<id>.ext
// Legível a olho nu — abrir a pasta e entender o que é cada arquivo
// importa no dia em que o app estiver fora do ar e os dados precisarem
// ser recuperados à mão.
function caminhoRelativo({ avaliandoId, avaliacaoId, categoria, chave, mime }) {
  const ext = EXTENSAO_POR_MIME[mime] || '.bin';
  const sufixo = crypto.randomBytes(4).toString('hex');
  const nome = [categoria, chave, sufixo].filter(Boolean).join('-') + ext;
  return path.join(avaliandoId, avaliacaoId, nome).split(path.sep).join('/');
}

function criarServico({ dbGet, dbAll, dbRun, armazenamento }) {
  const modoArmazenamento = armazenamento || armazenamentoPadrao();
  // 'disco'  → tudo em arquivo (computador da recepção, banco local)
  // 'banco'  → imagens no banco, vídeo recusado (versão online)
  // 'misto'  → imagens no banco e vídeo em arquivo: o computador da
  //            recepção quando usa o MESMO banco da nuvem, para que as
  //            fotos feitas lá apareçam online (vídeo continua só local)
  const soBanco = modoArmazenamento === 'banco';
  const imagemNoBanco = modoArmazenamento !== 'disco';
  if (!soBanco) garantirPasta(MEDIA_DIR);

  return {
    MEDIA_DIR,
    caminhoAbsoluto,
    armazenamento: modoArmazenamento,
    // Vídeo dos testes funcionais só cabe em disco.
    aceitaVideo: !soBanco,

    // `dados` é um Buffer. `mime` e `categoria` são obrigatórios.
    async salvar({ avaliandoId, avaliacaoId, categoria, chave, mime, dados, largura, altura }) {
      const vaiParaBanco = imagemNoBanco && !!LIMITE_BYTES_BANCO[categoria];
      if (soBanco && !LIMITE_BYTES_BANCO[categoria]) {
        const e = new Error(
          'Vídeos dos testes funcionais só são guardados no computador da ' +
          'recepção — esta versão online guarda apenas fotos.');
        e.status = 415;
        throw e;
      }
      const limite = (vaiParaBanco ? LIMITE_BYTES_BANCO : LIMITE_BYTES)[categoria] || 25 * 1024 * 1024;
      if (dados.length > limite) {
        const e = new Error(
          `Arquivo de ${(dados.length / 1024 / 1024).toFixed(1)} MB excede o limite ` +
          `de ${Math.round(limite / 1024 / 1024)} MB para ${categoria}.`);
        e.status = 413;
        throw e;
      }
      if (!EXTENSAO_POR_MIME[mime]) {
        const e = new Error(`Tipo de arquivo não suportado: ${mime}`);
        e.status = 415;
        throw e;
      }

      const id = crypto.randomUUID();
      let relativo;
      if (vaiParaBanco) {
        relativo = PREFIXO_BANCO + id;
      } else {
        relativo = caminhoRelativo({ avaliandoId, avaliacaoId, categoria, chave, mime });
        const absoluto = caminhoAbsoluto(relativo);
        garantirPasta(path.dirname(absoluto));
        await fsp.writeFile(absoluto, dados);
      }

      // Uma foto postural por vista e um vídeo por teste: substituir o
      // anterior em vez de acumular. O arquivo velho sai do disco junto
      // com a linha, senão a pasta vira um cemitério de tentativas.
      if (chave && (categoria === 'foto_postural' || categoria === 'video_funcional')) {
        const antigas = await dbAll(
          `SELECT id, caminho FROM midias
           WHERE avaliacao_id=? AND categoria=? AND chave=?`,
          avaliacaoId, categoria, chave);
        for (const a of antigas) await this.apagar(a.id);
      }

      await dbRun(
        `INSERT INTO midias (id, avaliacao_id, categoria, chave, caminho,
           mime, bytes, largura, altura)
         VALUES (?,?,?,?,?,?,?,?,?)`,
        id, avaliacaoId, categoria, chave || null, relativo,
        mime, dados.length, largura || null, altura || null
      );
      if (vaiParaBanco) {
        try {
          await dbRun('INSERT INTO midias_dados (midia_id, dados_base64) VALUES (?,?)',
            id, dados.toString('base64'));
        } catch (e) {
          // Sem os bytes a linha não serve para nada: não deixar órfã.
          await dbRun('DELETE FROM midias WHERE id=?', id);
          throw e;
        }
      }
      return { id, caminho: relativo, bytes: dados.length, mime };
    },

    async listar(avaliacaoId, categoria) {
      const rows = categoria
        ? await dbAll(
          `SELECT * FROM midias WHERE avaliacao_id=? AND categoria=? ORDER BY created_at`,
          avaliacaoId, categoria)
        : await dbAll(
          `SELECT * FROM midias WHERE avaliacao_id=? ORDER BY categoria, created_at`,
          avaliacaoId);
      return rows.map((r) => ({
        id: r.id,
        categoria: r.categoria,
        chave: r.chave,
        mime: r.mime,
        bytes: r.bytes,
        largura: r.largura,
        altura: r.altura,
        liberado: !!r.liberado_em,
        liberado_em: r.liberado_em,
        url: `midias/${r.id}`,
        created_at: r.created_at,
      }));
    },

    async buscar(id) {
      return dbGet('SELECT * FROM midias WHERE id=?', id);
    },

    async ler(id) {
      const m = await this.buscar(id);
      if (!m) return null;
      if (m.liberado_em) return { ...m, dados: null, liberado: true };
      if (String(m.caminho).startsWith(PREFIXO_BANCO)) {
        const row = await dbGet('SELECT dados_base64 FROM midias_dados WHERE midia_id=?', id);
        if (!row) return { ...m, dados: null, ausente: true };
        return { ...m, dados: Buffer.from(row.dados_base64, 'base64') };
      }
      try {
        const dados = await fsp.readFile(caminhoAbsoluto(m.caminho));
        return { ...m, dados };
      } catch (e) {
        if (e.code === 'ENOENT') return { ...m, dados: null, ausente: true };
        throw e;
      }
    },

    async apagarArquivo(relativo) {
      // Mídia no banco: quem apaga os bytes é apagar() / a cascata.
      if (String(relativo).startsWith(PREFIXO_BANCO)) return;
      try {
        await fsp.unlink(caminhoAbsoluto(relativo));
      } catch (e) {
        // Arquivo já sumiu: o objetivo (não existir) foi atingido.
        if (e.code !== 'ENOENT') throw e;
      }
    },

    async apagar(id) {
      const m = await this.buscar(id);
      if (!m) return false;
      await this.apagarArquivo(m.caminho);
      if (String(m.caminho).startsWith(PREFIXO_BANCO)) {
        await dbRun('DELETE FROM midias_dados WHERE midia_id=?', id);
      }
      await dbRun('DELETE FROM midias WHERE id=?', id);
      return true;
    },

    // Política de retenção: libera o arquivo pesado (o vídeo original)
    // mas mantém a linha com `liberado_em`, para que o histórico
    // continue mostrando que o vídeo existiu e quando saiu. A análise,
    // a série temporal, a miniatura e o vídeo marcado permanecem — é
    // exatamente o que o TreinoPro guarda hoje.
    async liberarOriginais({ manterUltimos = 8, avaliandoId } = {}) {
      const args = [];
      let sql = `SELECT m.id, m.caminho, m.bytes, a.avaliando_id, a.data
                 FROM midias m JOIN avaliacoes a ON a.id = m.avaliacao_id
                 WHERE m.categoria='video_funcional' AND m.liberado_em IS NULL`;
      if (avaliandoId) { sql += ' AND a.avaliando_id=?'; args.push(avaliandoId); }
      sql += ' ORDER BY a.avaliando_id, a.data DESC';

      const rows = await dbAll(sql, ...args);
      const porAvaliando = new Map();
      let liberados = 0;
      let bytesLiberados = 0;

      for (const r of rows) {
        const n = (porAvaliando.get(r.avaliando_id) || 0) + 1;
        porAvaliando.set(r.avaliando_id, n);
        if (n <= manterUltimos) continue;
        await this.apagarArquivo(r.caminho);
        await dbRun(
          `UPDATE midias SET liberado_em=datetime('now') WHERE id=?`, r.id);
        liberados++;
        bytesLiberados += r.bytes || 0;
      }
      return { liberados, bytesLiberados };
    },

    // Quanto espaço a pasta de mídia ocupa, por categoria. Alimenta o
    // medidor na tela inicial.
    async uso() {
      const rows = await dbAll(
        `SELECT categoria, COUNT(*) AS n, COALESCE(SUM(bytes),0) AS total
         FROM midias WHERE liberado_em IS NULL GROUP BY categoria`);
      const porCategoria = {};
      let total = 0;
      for (const r of rows) {
        porCategoria[r.categoria] = { arquivos: Number(r.n), bytes: Number(r.total) };
        total += Number(r.total);
      }
      const lib = await dbGet(
        `SELECT COUNT(*) AS n FROM midias WHERE liberado_em IS NOT NULL`);
      return {
        total,
        porCategoria,
        liberados: Number(lib?.n || 0),
        pasta: soBanco ? '(banco de dados)' : MEDIA_DIR,
        armazenamento: modoArmazenamento,
      };
    },
  };
}

module.exports = { criarServico, MEDIA_DIR, EXTENSAO_POR_MIME, caminhoAbsoluto };
