'use strict';

const { idadeEm } = require('./alunos.standalone');

// ─────────────────────────────────────────────────────────────────
// Adaptador integrado: o cadastro vem da tabela `alunos` do
// academia-gestao; o AvaliaPro só guarda as avaliações.
//
// Duas particularidades do schema de lá que precisam de tradução:
//
//  • a coluna é `data_nascimento`, não `nascimento`;
//  • **não existe coluna de sexo** em `alunos`. E sexo não é opcional
//    aqui: as equações de Jackson & Pollock têm coeficientes
//    diferentes por sexo, então sem ele a adipometria não fecha. Por
//    isso o espelho local (`avaliandos.sexo`) continua sendo a fonte
//    desse campo, preenchido na primeira avaliação e mantido no
//    AvaliaPro. É o único dado cadastral que o modo integrado guarda
//    por conta própria, e é deliberado.
//
// `status` do aluno (ativo/inativo/trancado/inadimplente) é repassado
// como informação, mas NÃO bloqueia avaliação: inadimplência é assunto
// do financeiro, não da avaliação física.
//
// ── por que o espelho é PREGUIÇOSO ──────────────────────────────
// A primeira versão deste arquivo criava/atualizava a linha-espelho de
// TODO aluno em TODA chamada de `listar()` — uma escrita por aluno,
// uma de cada vez, esperando cada round-trip terminar antes da
// próxima. Com 253 alunos reais e o banco no Turso (rede, não disco
// local), isso significava 253 idas e vindas sequenciais só para abrir
// a lista — dezenas de segundos travado em "Carregando…", e o
// travamento cresce junto com o número de alunos.
//
// A correção: `listar()` faz UMA leitura em lote da tabela `alunos` e
// UMA leitura em lote de quem já tem espelho (`avaliandos`), junta as
// duas em memória e não escreve nada. Quem ainda não tem espelho
// aparece na lista mesmo assim — usando o PRÓPRIO id do aluno no
// academia-gestao como id provisório. O espelho de verdade só é
// gravado (uma escrita, não 253) quando alguém de fato abre aquele
// aluno (`buscar`) ou salva algo para ele (`atualizar`).
//
// Isso só funciona porque, ao criar um espelho novo, `id` do espelho é
// definido IGUAL ao id do aluno no academia-gestao (em vez de um UUID
// aleatório) — então o id provisório mostrado na lista e o id definitivo
// do espelho são o MESMO valor, e nada muda de baixo do usuário entre
// abrir a lista e abrir a ficha.
// ─────────────────────────────────────────────────────────────────

function criarAdapter({ dbGet, dbAll, dbRun, academia }) {
  // `academia` são os helpers de acesso ao banco do academia-gestao.
  // Quando o AvaliaPro está montado dentro dele, é o mesmo banco e os
  // mesmos helpers; quando é um banco separado, são helpers próprios.
  const aGet = academia.dbGet;
  const aAll = academia.dbAll;

  const SELECT_ALUNO = `SELECT id, nome, email, telefone, data_nascimento,
    foto_url, status, observacoes, categoria FROM alunos`;

  // Versão enxuta para a LISTAGEM: sem `foto_url`. O AvaliaPro não exibe
  // essa foto em nenhuma tela hoje, e no academia-gestao ela pode vir
  // como base64 inteiro dentro da coluna — arrastar isso pelas centenas
  // de linhas da lista, toda vez que a lista abre, é rede gasta à toa
  // com um dado que nem aparece. `buscar()` (uma linha só) continua
  // trazendo, por ser praticamente de graça nesse caso.
  const SELECT_ALUNO_LISTA = `SELECT id, nome, email, telefone, data_nascimento,
    status, observacoes, categoria FROM alunos`;

  // Monta o objeto avaliando a partir do aluno + do espelho (que pode
  // não existir ainda). NÃO escreve nada — é usado tanto pela listagem
  // em lote quanto por `buscar`, depois que o espelho já foi resolvido.
  function montarSemEscrever(aluno, espelho) {
    if (!aluno) return null;
    return {
      // Sem espelho ainda: o id provisório é o próprio id do aluno no
      // academia-gestao — é também o id que `espelhar()` vai usar se
      // algum dia precisar criar o espelho de verdade, então nunca muda.
      id: espelho ? espelho.id : aluno.id,
      nome: aluno.nome,
      email: aluno.email || '',
      telefone: aluno.telefone || '',
      nascimento: aluno.data_nascimento || '',
      sexo: (espelho && espelho.sexo) || '',
      objetivo: '',
      observacoes: aluno.observacoes || '',
      origem: 'academia',
      externo_id: aluno.id,
      arquivado: aluno.status === 'inativo',
      // Extras do academia-gestao, só para exibição.
      status: aluno.status,
      categoria: aluno.categoria,
      foto_url: aluno.foto_url || '',
    };
  }

  // Garante a linha-espelho em `avaliandos` para UM aluno específico —
  // chamada só quando esse aluno de fato está sendo aberto ou
  // atualizado, nunca em massa. Mantém nome/telefone/nascimento em dia
  // a cada abertura, para o relatório nunca mostrar um nome velho.
  async function espelhar(aluno) {
    if (!aluno) return null;
    const existente = await dbGet(
      `SELECT id, sexo FROM avaliandos WHERE origem='academia' AND externo_id=?`,
      aluno.id
    );
    if (existente) {
      await dbRun(
        `UPDATE avaliandos SET nome=?, email=?, telefone=?, nascimento=?,
           observacoes=?, updated_at=datetime('now') WHERE id=?`,
        aluno.nome, aluno.email || null, aluno.telefone || null,
        aluno.data_nascimento || null, aluno.observacoes || null, existente.id
      );
      return { id: existente.id, sexo: existente.sexo };
    }
    // Id do espelho = id do aluno, de propósito — ver comentário no
    // topo do arquivo. É o que permite `listar()` mostrar um id
    // provisório sem escrever, e esse id bater com o espelho real
    // criado aqui.
    await dbRun(
      `INSERT INTO avaliandos (id, nome, email, telefone, nascimento,
         observacoes, origem, externo_id)
       VALUES (?,?,?,?,?,?,'academia',?)`,
      aluno.id, aluno.nome, aluno.email || null, aluno.telefone || null,
      aluno.data_nascimento || null, aluno.observacoes || null, aluno.id
    );
    return { id: aluno.id, sexo: null };
  }

  return {
    nome: 'academia',
    // O cadastro é somente leitura: aluno novo entra pelo
    // academia-gestao, como já é hoje. Só `sexo` é gravável daqui.
    somenteLeitura: true,
    idadeEm,

    async listar({ busca, incluirArquivados } = {}) {
      const where = [];
      const args = [];
      // `categoria` visitante não costuma fazer avaliação física, mas
      // não é excluído — só desce na ordenação por não ter avaliação.
      if (!incluirArquivados) where.push(`status <> 'inativo'`);
      if (busca) {
        where.push('(lower(nome) LIKE ? OR lower(email) LIKE ? OR telefone LIKE ? OR cpf LIKE ?)');
        const t = `%${String(busca).toLowerCase()}%`;
        args.push(t, t, `%${busca}%`, `%${busca}%`);
      }

      // Duas leituras em lote — nunca uma por aluno.
      const [rows, espelhos] = await Promise.all([
        aAll(
          `${SELECT_ALUNO_LISTA} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
           ORDER BY nome COLLATE NOCASE LIMIT 500`,
          ...args
        ),
        dbAll(`SELECT id, externo_id, sexo FROM avaliandos WHERE origem='academia'`),
      ]);

      const porExterno = new Map(espelhos.map((e) => [e.externo_id, e]));
      return rows.map((aluno) => montarSemEscrever(aluno, porExterno.get(aluno.id)));
    },

    // Aceita tanto o id do espelho quanto o id do aluno no
    // academia-gestao (que, para quem ainda não tem espelho, é o mesmo
    // valor — ver comentário no topo) — quem chama não precisa saber a
    // diferença. Esta é a única operação de leitura que grava: abrir um
    // aluno específico é o gatilho certo para materializar o espelho
    // dele, não a listagem inteira.
    async buscar(id) {
      let externoId = id;
      const espelho = await dbGet(
        `SELECT externo_id FROM avaliandos WHERE id=? AND origem='academia'`, id);
      if (espelho) externoId = espelho.externo_id;
      const aluno = await aGet(`${SELECT_ALUNO} WHERE id=?`, externoId);
      if (!aluno) return null;
      return montarSemEscrever(aluno, await espelhar(aluno));
    },

    async criar() {
      const e = new Error(
        'Neste modo o cadastro de alunos é do sistema de gestão da academia. ' +
        'Cadastre o aluno lá e ele aparece aqui automaticamente.');
      e.codigo = 'CADASTRO_SOMENTE_LEITURA';
      e.status = 409;
      throw e;
    },

    // Só `sexo` é gravável daqui, e no espelho local — ver o comentário
    // no topo do arquivo. Qualquer outro campo é ignorado de propósito,
    // em silêncio não: o serviço avisa quem chamou.
    async atualizar(id, dados) {
      // Garante que o espelho exista ANTES de tentar o UPDATE — se
      // `id` ainda for só o id provisório (aluno nunca aberto antes),
      // um UPDATE direto não acharia nenhuma linha e o sexo se perderia
      // em silêncio.
      const atual = await this.buscar(id);
      if (!atual) return null;

      if (dados.sexo === 'M' || dados.sexo === 'F') {
        await dbRun(
          `UPDATE avaliandos SET sexo=?, updated_at=datetime('now')
           WHERE id=? AND origem='academia'`, dados.sexo, atual.id);
        atual.sexo = dados.sexo;
      }
      const camposIgnorados = Object.keys(dados)
        .filter((k) => k !== 'sexo' && dados[k] !== undefined);
      if (camposIgnorados.length) atual._ignorados = camposIgnorados;
      return atual;
    },

    async arquivar() {
      const e = new Error(
        'O status do aluno é controlado pelo sistema de gestão da academia.');
      e.codigo = 'CADASTRO_SOMENTE_LEITURA';
      e.status = 409;
      throw e;
    },
  };
}

module.exports = { criarAdapter };
