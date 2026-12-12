// ---------------------------------------------------------------------------
// Academia Gestão - painel administrativo (vanilla JS, sem build step)
// Consome a API definida em src/routes/*. Token JWT guardado em localStorage.
// ---------------------------------------------------------------------------

const estado = {
  token: localStorage.getItem('token') || null,
  usuario: JSON.parse(localStorage.getItem('usuario') || 'null'),
};

// ---------------- Helpers de UI ----------------

function mostrarToast(mensagem, erro = false) {
  const toast = document.getElementById('toast');
  toast.textContent = mensagem;
  toast.classList.toggle('erro', erro);
  toast.classList.remove('oculto');
  clearTimeout(mostrarToast._t);
  mostrarToast._t = setTimeout(() => toast.classList.add('oculto'), 3500);
}

function formatarMoeda(centavos) {
  return (Number(centavos || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

// ---------------- Botão (x) de limpar dentro das caixas de pesquisa ----------------
// Um único handler genérico cobre todas as caixas de busca do painel (Alunos,
// Pagamento Rápido, Contas a Receber, Relatórios) — cada botão só precisa do
// atributo data-alvo apontando pro id do <input> que ele limpa. O botão
// aparece/some sozinho via CSS (:not(:placeholder-shown), ver style.css),
// sem precisar de JS pra isso. Disparar um evento "input" de verdade (em vez
// de só zerar o .value) garante que o listener de busca de cada campo (que já
// existe e roda a cada digitação) reaja exatamente como se a pessoa tivesse
// apagado o texto na mão. Alguns campos (Relatórios) só buscam ao clicar um
// botão "Filtrar" em vez de reagir à digitação — pra esses, data-buscar
// aponta pro id desse botão, que é clicado logo em seguida.
document.querySelectorAll('.btn-limpar-busca').forEach((botao) => {
  botao.addEventListener('click', () => {
    const alvo = document.getElementById(botao.dataset.alvo);
    if (!alvo) return;
    alvo.value = '';
    alvo.dispatchEvent(new Event('input', { bubbles: true }));
    alvo.focus();
    if (botao.dataset.buscar) document.getElementById(botao.dataset.buscar)?.click();
  });
});

// Mostra o toast certo depois de uma gravação de cadastro/pagamento: se o
// modo totem offline-resiliente guardou a alteração numa fila local (porque
// o Turso não respondeu na hora — ver filaCadastroOffline.service.js), avisa
// isso em vez de dizer que já foi salvo; senão, mostra a mensagem normal de
// sucesso.
function avisarSincronizacaoOuSucesso(resp, mensagemSucesso) {
  if (resp && resp.enfileirado) {
    mostrarToast(resp.aviso || 'Sem conexão com o Turso agora — alteração guardada e será sincronizada quando a internet voltar.');
  } else {
    mostrarToast(mensagemSucesso);
  }
}

// O SQLite grava `datetime('now')` como "AAAA-MM-DD HH:MM:SS" em UTC, sem 'Z' nem
// deslocamento — sem essa marcação, o navegador interpreta a string como se já
// fosse horário local (em vez de UTC), deixando a hora exibida errada (deslocada
// pelo fuso, ex.: 3h adiantada no Brasil). Strings que já vêm com 'Z'/offset
// (geradas por `new Date().toISOString()` em outros pontos do backend) passam
// direto, sem alteração. Usar esta função (em vez de `new Date(...)` puro) em
// qualquer timestamp com hora vindo do servidor (criado_em, pago_em, último acesso etc.).
function parseDataHoraServidor(str) {
  if (!str) return null;
  const temFusoExplicito = /[zZ]|[+-]\d{2}:?\d{2}$/.test(str);
  const pareceDataHoraSemFuso = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}/.test(str);
  const normalizado = pareceDataHoraSemFuso && !temFusoExplicito ? `${str.replace(' ', 'T')}Z` : str;
  return new Date(normalizado);
}

// Formata uma data-só (YYYY-MM-DD, sem hora — ex: vencimento, data de pagamento)
// pro padrão brasileiro SEM passar por Date/fuso-horário: "new Date('YYYY-MM-DD')"
// é interpretado como meia-noite UTC pelo JS, o que mostra o dia ANTERIOR pra
// qualquer fuso atrás de UTC (Brasil inteiro) — foi esse o bug de "data de
// pagamento um dia antes". Se a string tiver hora, cai pro parser que já trata
// fuso (parseDataHoraServidor). Use esta função pra exibir qualquer campo que
// seja só data (data, vencimento, data_avaliacao, data_inicio, data_fim...).
function formatarDataOuDataHora(str) {
  if (!str) return '—';
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    const [ano, mes, dia] = str.split('-');
    return `${dia}/${mes}/${ano}`;
  }
  return parseDataHoraServidor(str).toLocaleDateString('pt-BR');
}

// Data local (YYYY-MM-DD) de HOJE, sem passar por toISOString() — esse método
// converte pra UTC antes de cortar a data, o que mostra o dia SEGUINTE em
// qualquer horário da noite no Brasil (fuso UTC-3). Use esta função em vez de
// `new Date().toISOString().slice(0, 10)` pra pré-preencher campos de data.
function hojeLocalISO() {
  const d = new Date();
  const ano = d.getFullYear();
  const mes = String(d.getMonth() + 1).padStart(2, '0');
  const dia = String(d.getDate()).padStart(2, '0');
  return `${ano}-${mes}-${dia}`;
}

// Idade em anos completos na data de referência (padrão: hoje), a partir de
// uma data de nascimento — ambas em 'YYYY-MM-DD'. Faz a conta manualmente
// nos componentes ano/mês/dia (em vez de subtrair objetos Date) pelo mesmo
// motivo do resto deste arquivo: evita qualquer confusão de fuso horário
// (ver comentário de formatarDataOuDataHora/hojeLocalISO acima).
function calcularIdade(dataNascimentoISO, dataReferenciaISO) {
  if (!dataNascimentoISO || !/^\d{4}-\d{2}-\d{2}$/.test(dataNascimentoISO)) return null;
  const referencia = dataReferenciaISO && /^\d{4}-\d{2}-\d{2}$/.test(dataReferenciaISO) ? dataReferenciaISO : hojeLocalISO();
  const [anoNasc, mesNasc, diaNasc] = dataNascimentoISO.split('-').map(Number);
  const [anoRef, mesRef, diaRef] = referencia.split('-').map(Number);
  let idade = anoRef - anoNasc;
  if (mesRef < mesNasc || (mesRef === mesNasc && diaRef < diaNasc)) idade -= 1;
  return idade >= 0 ? idade : null;
}

// Atualiza um campo de idade (readonly) a partir dos ids dos campos de data de
// nascimento e, opcionalmente, de uma data de referência (ex.: data da
// avaliação) — usado no cadastro/perfil do aluno e nas avaliações físicas.
function atualizarCampoIdade(idCampoIdade, idCampoNascimento, idCampoReferencia) {
  const idade = calcularIdade(
    document.getElementById(idCampoNascimento).value,
    idCampoReferencia ? document.getElementById(idCampoReferencia).value : null,
  );
  // Valor numérico puro (não "34 anos") — os campos que chamam esta função são
  // readonly e alimentados só por aqui, e a avaliação física lê este mesmo
  // valor pra mandar pro servidor (ver form-avaliacao), então precisa
  // continuar um número direto, sem sufixo de texto.
  document.getElementById(idCampoIdade).value = idade === null ? '' : idade;
}

// Rótulos das categorias de pessoa (2026-07 — ver alunos.categoria em
// schema.sql). Compartilhado entre a listagem de Alunos e a Recuperação de
// Clientes (aba "Todos os ativos").
const CATEGORIA_LABEL = {
  aluno: 'Aluno', professor: 'Professor', visitante: 'Visitante', colaborador: 'Colaborador', bolsista: 'Bolsista',
};

function el(html) {
  // Usa <template> em vez de <div>: uma <div> descarta elementos de tabela
  // (<tr>, <td>...) quando não há um <table> ancestral, deixando firstChild nulo.
  // <template> faz o parsing correto de qualquer fragmento, inclusive linhas de tabela.
  const template = document.createElement('template');
  template.innerHTML = html.trim();
  return template.content.firstElementChild;
}

// Escapa caracteres especiais de HTML antes de interpolar dados em innerHTML/el().
// Necessário porque muitos campos (nome, email, observações, objetivo...) vêm de
// cadastros públicos e não-autenticados (totem, portal, "indicar visitante/amigo",
// cadastro-mobile.html) — sem isso, alguém poderia registrar um nome tipo
// "<img src=x onerror=...>" e executar JS na sessão do admin (que tem o token JWT
// em localStorage) assim que a listagem/perfil for aberta. Sempre usar em qualquer
// texto vindo da API antes de jogar dentro de um template `el(...)`/innerHTML.
function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ---------------- Chamadas à API ----------------

function mostrarAvisoDadosOffline(mostrar) {
  let aviso = document.getElementById('aviso-dados-offline');
  if (!mostrar) { if (aviso) aviso.remove(); return; }
  if (aviso) return;
  aviso = document.createElement('div');
  aviso.id = 'aviso-dados-offline';
  aviso.textContent = '⚠ Sem conexão com o banco online: você está vendo dados salvos neste computador, que podem estar desatualizados (alunos novos podem não aparecer). Tentando reconectar...';
  aviso.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:600;background:#fef0c7;color:#93370d;border-bottom:1px solid #f79009;padding:8px 14px;font-size:13px;text-align:center';
  document.body.appendChild(aviso);
}

async function api(caminho, opcoes = {}) {
  const headers = { ...(opcoes.headers || {}) };
  if (opcoes.body) headers['Content-Type'] = 'application/json';
  if (estado.token) headers.Authorization = `Bearer ${estado.token}`;

  const resp = await fetch(caminho, { ...opcoes, headers });
  // O servidor local (modo totem) devolve este header quando não conseguiu falar com o
  // banco online e respondeu com o espelho salvo no PC — dado possivelmente antigo.
  if (resp.headers.get('X-Dados-Offline') === '1') mostrarAvisoDadosOffline(true);
  else if (caminho.startsWith('/api/alunos')) mostrarAvisoDadosOffline(false);
  const contentType = resp.headers.get('content-type') || '';
  const dados = contentType.includes('application/json') ? await resp.json() : null;

  if (!resp.ok) {
    if (resp.status === 401) fazerLogout();
    throw new Error((dados && dados.erro) || `Erro ${resp.status}`);
  }
  return dados;
}

// Baixa um arquivo autenticado (backup JSON, exportação CSV...) direto pro computador
// do usuário. Precisa ser separado de api() porque a resposta não é JSON, e um <a href>
// comum não consegue mandar o header Authorization exigido por essas rotas.
async function baixarArquivoAutenticado(caminho, nomeArquivoFallback) {
  const headers = {};
  if (estado.token) headers.Authorization = `Bearer ${estado.token}`;
  const resp = await fetch(caminho, { headers });

  if (!resp.ok) {
    let mensagem = `Erro ${resp.status}`;
    try {
      const dados = await resp.json();
      if (dados?.erro) mensagem = dados.erro;
    } catch (err) { /* corpo não era JSON, mantém a mensagem genérica */ }
    throw new Error(mensagem);
  }

  const blob = await resp.blob();
  const disposition = resp.headers.get('content-disposition') || '';
  const match = disposition.match(/filename="?([^"]+)"?/);
  const nomeArquivo = match ? match[1] : nomeArquivoFallback;

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nomeArquivo;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// ---------------- Login / Logout ----------------

function confirmar(mensagem) {
  return window.confirm(mensagem);
}

function mostrarApp() {
  document.getElementById('tela-login').classList.add('oculto');
  document.getElementById('tela-app').classList.remove('oculto');
  document.getElementById('usuario-nome').textContent = estado.usuario?.nome || '';
  document.getElementById('nav-usuarios').classList.toggle('oculto', estado.usuario?.papel !== 'admin');
  document.getElementById('nav-acesso-portal').classList.toggle('oculto', !['admin', 'recepcao'].includes(estado.usuario?.papel));
  document.getElementById('nav-config').classList.toggle('oculto', estado.usuario?.papel !== 'admin');
  document.getElementById('nav-catraca').classList.toggle('oculto', estado.usuario?.papel !== 'admin');
  document.getElementById('nav-recuperacao').classList.toggle('oculto', estado.usuario?.papel !== 'admin');
  document.getElementById('btn-acessos-recentes').classList.toggle('oculto', estado.usuario?.papel !== 'admin');
  document.getElementById('btn-liberar-rapido').classList.toggle('oculto', estado.usuario?.papel !== 'admin');
  document.getElementById('link-liberacao-rapida').classList.toggle('oculto', estado.usuario?.papel !== 'admin');
  // btn-comando-voz também some se o navegador não suportar Web Speech API —
  // ver checagem de suporte perto da implementação, mais abaixo neste arquivo.
  document.getElementById('btn-comando-voz').classList.toggle('oculto', estado.usuario?.papel !== 'admin' || !window.__reconhecimentoVozSuportado);
  document.getElementById('grupo-gerar-recorrentes').classList.toggle('oculto', estado.usuario?.papel !== 'admin');
  // "Chamado do aluno" (2026-09-02) — qualquer papel pode querer receber o
  // aviso quando um aluno tocar em "Chamar professor" no portal, não só
  // admin (diferente dos botões acima, que são ações administrativas).
  document.getElementById('btn-ativar-notificacoes-staff').classList.remove('oculto');
  carregarSecao('alunos');
  // Aviso de aniversariantes de hoje (feature de Recuperação de Clientes) —
  // roda logo após o login, sem precisar abrir a aba, pra quem tem permissão vê-la.
  if (estado.usuario?.papel === 'admin') verificarAniversariantesHoje(true);
}

// ---------------- Identidade do app (nome + "licenciado para") ----------------
// Roda antes mesmo do login (tela de login também mostra o nome do app), e de novo
// depois que o admin salva mudanças em Configurações.
async function carregarConfigApp() {
  try {
    const config = await api('/api/config');
    document.title = config.nome_app || 'Academia Gestão';
    document.getElementById('login-nome-app').textContent = config.nome_app || 'Academia Gestão';
    document.getElementById('sidebar-nome-app').textContent = config.nome_app || 'Academia Gestão';
    document.getElementById('topo-mobile-nome-app').textContent = config.nome_app || 'Academia Gestão';

    const licenciadoTexto = config.licenciado_para ? `Licenciado para ${config.licenciado_para}` : '';
    ['login-licenciado-para', 'sidebar-licenciado-para'].forEach((id) => {
      const el = document.getElementById(id);
      el.textContent = licenciadoTexto;
      el.classList.toggle('oculto', !licenciadoTexto);
    });

    aplicarOrdemMenu(config.menu_ordem);
  } catch (err) {
    // Falha em buscar config não pode travar o app — segue com os valores padrão do HTML.
  }
}

// ---------------- Ordem dos menus (reordenável pelo admin em Configurações) ----------------

const LABELS_MENU = {
  alunos: 'Alunos',
  planos: 'Planos',
  agenda: 'Turmas & Agenda',
  pagamentos: 'Contas a Receber',
  'contas-pagar': 'Contas a Pagar',
  'pagamento-rapido': 'Pagamento Rápido',
  relatorios: 'Relatórios',
  biblioteca: 'Biblioteca de Exercícios',
  recuperacao: 'Recuperação de Clientes',
  usuarios: 'Usuários',
  config: 'Configurações',
  catraca: 'Catraca',
};
const ORDEM_MENU_PADRAO = ['alunos', 'planos', 'agenda', 'pagamentos', 'contas-pagar', 'pagamento-rapido', 'relatorios', 'biblioteca', 'recuperacao', 'usuarios', 'config', 'catraca'];
let ordemMenuAtual = [...ORDEM_MENU_PADRAO];

// Reordena os botões <nav> de verdade na barra lateral (move os elementos já
// existentes — não recria nada, então os listeners de clique continuam valendo).
function aplicarOrdemMenu(ordem) {
  const nav = document.querySelector('.sidebar nav') || document.querySelector('nav');
  if (!nav || !Array.isArray(ordem) || !ordem.length) return;
  // "Catraca" fica sempre por último, não importa a ordem salva pelo admin —
  // é assim que garantimos que "Acessos recentes"/"Sair" (fixados logo abaixo
  // do <nav> na barra lateral) sempre apareçam imediatamente abaixo dela.
  ordem.filter((secao) => secao !== 'catraca').forEach((secao) => {
    const btn = nav.querySelector(`.nav-btn[data-secao="${secao}"]`);
    if (btn) nav.appendChild(btn);
  });
  const btnCatraca = nav.querySelector('.nav-btn[data-secao="catraca"]');
  if (btnCatraca) nav.appendChild(btnCatraca);
}

// Desenha a listinha com setas ▲▼ na tela de Configurações, a partir do
// estado em memória `ordemMenuAtual` (só é gravado no servidor ao clicar "Salvar ordem").
function renderizarOrdemMenu() {
  const lista = document.getElementById('lista-ordem-menu');
  if (!lista) return;
  lista.innerHTML = '';
  ordemMenuAtual.forEach((secao, idx) => {
    const li = el(`
      <li style="display:flex;align-items:center;gap:8px;padding:6px 10px;border:1px solid #e4e7ec;border-radius:8px">
        <span style="flex:1">${escapeHtml(LABELS_MENU[secao] || secao)}</span>
        <button type="button" class="btn-linha" data-acao="subir" ${idx === 0 ? 'disabled' : ''}>▲</button>
        <button type="button" class="btn-linha" data-acao="descer" ${idx === ordemMenuAtual.length - 1 ? 'disabled' : ''}>▼</button>
      </li>
    `);
    li.querySelector('[data-acao="subir"]').addEventListener('click', () => {
      if (idx === 0) return;
      [ordemMenuAtual[idx - 1], ordemMenuAtual[idx]] = [ordemMenuAtual[idx], ordemMenuAtual[idx - 1]];
      renderizarOrdemMenu();
    });
    li.querySelector('[data-acao="descer"]').addEventListener('click', () => {
      if (idx === ordemMenuAtual.length - 1) return;
      [ordemMenuAtual[idx + 1], ordemMenuAtual[idx]] = [ordemMenuAtual[idx], ordemMenuAtual[idx + 1]];
      renderizarOrdemMenu();
    });
    lista.appendChild(li);
  });
}

document.getElementById('btn-salvar-ordem-menu').addEventListener('click', async () => {
  try {
    await api('/api/config', { method: 'PUT', body: JSON.stringify({ menu_ordem: ordemMenuAtual }) });
    aplicarOrdemMenu(ordemMenuAtual);
    mostrarToast('Ordem dos menus salva.');
  } catch (err) { mostrarToast(err.message, true); }
});

function mostrarLogin() {
  document.getElementById('tela-app').classList.add('oculto');
  document.getElementById('tela-login').classList.remove('oculto');
}

function fazerLogout() {
  estado.token = null;
  estado.usuario = null;
  localStorage.removeItem('token');
  localStorage.removeItem('usuario');
  fecharPainelAcessos();
  mostrarLogin();
}

document.getElementById('form-login').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const identificador = document.getElementById('login-email').value.trim();
  const senha = document.getElementById('login-senha').value;
  const erroEl = document.getElementById('login-erro');
  erroEl.textContent = '';

  try {
    const resp = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ identificador, senha }) });
    estado.token = resp.token;
    estado.usuario = resp.usuario;
    localStorage.setItem('token', resp.token);
    localStorage.setItem('usuario', JSON.stringify(resp.usuario));
    mostrarApp();
  } catch (err) {
    erroEl.textContent = err.message;
  }
});

document.getElementById('btn-sair').addEventListener('click', fazerLogout);

// Autosservico: qualquer papel logado troca a propria senha, sem precisar de
// admin (diferente do botao "Redefinir senha" em Usuarios, so-admin — 2026-09-08).
document.getElementById('btn-trocar-minha-senha').addEventListener('click', async () => {
  const senhaAtual = window.prompt('Digite sua senha atual:');
  if (senhaAtual === null) return;
  const senhaNova = window.prompt('Digite a nova senha (mínimo 6 caracteres):');
  if (senhaNova === null) return;
  try {
    await api('/api/auth/trocar-senha', {
      method: 'POST',
      body: JSON.stringify({ senha_atual: senhaAtual, senha_nova: senhaNova }),
    });
    mostrarToast('Senha alterada com sucesso.');
  } catch (err) { mostrarToast(err.message, true); }
});

// ---------------- Menu mobile (sidebar em modo "gaveta" abaixo de 900px) ----------------
// Fora da media query mobile isso não tem efeito visual nenhum (a sidebar fica fixa
// como sempre) — a classe "aberta" só é interpretada pelo CSS dentro de @media.
function fecharMenuMobile() {
  document.getElementById('sidebar').classList.remove('aberta');
  document.getElementById('sidebar-overlay').classList.remove('aberta');
}
function alternarMenuMobile() {
  document.getElementById('sidebar').classList.toggle('aberta');
  document.getElementById('sidebar-overlay').classList.toggle('aberta');
}
document.getElementById('btn-menu-mobile').addEventListener('click', alternarMenuMobile);
document.getElementById('sidebar-overlay').addEventListener('click', fecharMenuMobile);

// ---------------- Navegação entre seções ----------------

document.querySelectorAll('.nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    fecharMenuMobile(); // no celular, escolher uma seção já fecha a gaveta sozinho
    // Catraca virou uma janela flutuante (sobreposta), não uma seção de página —
    // abre por cima do que já está na tela, sem trocar de aba.
    if (btn.dataset.secao === 'catraca') {
      abrirJanelaCatraca();
      return;
    }
    descartarRascunhoSeExistir();
    document.querySelectorAll('.nav-btn').forEach((b) => b.classList.remove('ativo'));
    btn.classList.add('ativo');
    document.querySelectorAll('.secao').forEach((s) => s.classList.add('oculto'));
    document.getElementById(`secao-${btn.dataset.secao}`).classList.remove('oculto');
    carregarSecao(btn.dataset.secao);
  });
});

function carregarSecao(nome) {
  if (nome === 'alunos') carregarAlunos();
  if (nome === 'planos') carregarPlanos();
  if (nome === 'produtos-servicos') carregarProdutosServicos();
  if (nome === 'pendencias') carregarPendencias();
  if (nome === 'agenda') carregarAgenda();
  if (nome === 'pagamentos') carregarPagamentos();
  if (nome === 'contas-pagar') carregarSecaoContasPagar();
  if (nome === 'pagamento-rapido') iniciarPagamentoRapido();
  if (nome === 'usuarios') carregarUsuarios();
  if (nome === 'acesso-portal') carregarAcessoPortal();
  if (nome === 'config') {
    carregarAparelhosTotem(); carregarConfiguracoesForm(); carregarConfigCooldown(); carregarConfigChamarProfessor(); carregarConfigDemoVideos();
    carregarProvedorPix(); carregarConfigBiometriaCatraca(); carregarConfigBackup(); carregarConfigOfertaAssinatura(); carregarPlanosCadastroRecorrencia(); carregarCombosRecorrencia(); carregarPendenciasSincronizacao();
  }
  if (nome === 'recuperacao') carregarSecaoRecuperacao();
  if (nome === 'relatorios') carregarSecaoRelatorios();
  if (nome === 'biblioteca') carregarSecaoBiblioteca();
}

// ---------------- Janela flutuante da catraca (sobreposta, arrastável) ----------------

function abrirJanelaCatraca() {
  document.getElementById('janela-catraca').classList.remove('oculto');
  restaurarJanela(document.getElementById('janela-catraca'));
  carregarSecaoCatraca();
}
function fecharJanelaCatraca() {
  document.getElementById('janela-catraca').classList.add('oculto');
  reposicionarJanelasMinimizadas();
}
document.getElementById('btn-fechar-janela-catraca').addEventListener('click', fecharJanelaCatraca);

// ---------------- Liberar rápido (atalho no menu lateral) ----------------
// Mesma ação do modo "Liberar somente um acesso" (sem indicar pessoa) da janela
// da catraca, só que num único clique direto do menu, sem precisar abrir a
// janela inteira — pensado pro dia a dia da recepção (alguém chega, clica,
// libera). A janela completa da catraca continua existindo do jeito que já
// era, com todas as opções (indicar pessoa, pânico, IP/porta manual etc.).
document.getElementById('btn-liberar-rapido').addEventListener('click', async () => {
  const botao = document.getElementById('btn-liberar-rapido');
  botao.disabled = true;
  try {
    await api('/api/terminal/catraca/liberar', {
      method: 'POST',
      body: JSON.stringify({ mensagem: 'Liberação rápida pelo menu lateral' }),
    });
    mostrarToast('Catraca liberada.');
    // Se a janela da catraca estiver aberta, atualiza o histórico dela também.
    if (!document.getElementById('janela-catraca').classList.contains('oculto')) {
      carregarAcessosCatraca();
    }
  } catch (err) {
    mostrarToast(err.message, true);
  } finally {
    botao.disabled = false;
  }
});

// ---------------- Comando de voz (atalho pra admin, pedido 30/07/2026) ----------------
// Usa a Web Speech API nativa do navegador (só Chrome/Edge têm suporte de
// verdade hoje — Firefox/Safari não implementam SpeechRecognition; nesse caso
// o botão fica escondido sozinho, ver toggle de visibilidade admin acima).
// Conjunto pequeno de comandos DE PROPÓSITO (em vez de linguagem livre) —
// reconhecimento de voz solto erra muito em ambiente de academia (barulho,
// sotaque, gente falando perto do computador), então cada comando casa por
// palavras-chave (não frase exata) contra o texto reconhecido, sem exigir
// dizer a frase perfeita. Comandos que fazem algo irreversível/físico
// (liberar a catraca) pedem confirmação visual antes de executar; comandos
// de navegação (abrir uma seção) executam direto, por serem inofensivos.
const MAPA_ACENTOS_VOZ = { á: 'a', à: 'a', â: 'a', ã: 'a', é: 'e', ê: 'e', í: 'i', ó: 'o', ô: 'o', õ: 'o', ú: 'u', ç: 'c' };
function normalizarTextoVoz(texto) {
  return (texto || '')
    .toLowerCase()
    .split('')
    .map((c) => MAPA_ACENTOS_VOZ[c] || c)
    .join('')
    .trim();
}

const COMANDOS_VOZ = [
  {
    id: 'liberar_catraca',
    palavrasChave: ['liberar', 'catraca'],
    rotulo: 'Liberar catraca',
    // 2026-07-31: sem confirmação de propósito, a pedido do dono do sistema —
    // ele quer o comando de voz mais rápido que clicar em botões pra esse
    // caso específico (liberação da catraca), mesmo sabendo que isso
    // significa que um reconhecimento errado libera a catraca na hora, sem
    // chance de cancelar.
    pedirConfirmacao: false,
    executar: async () => {
      await api('/api/terminal/catraca/liberar', {
        method: 'POST',
        body: JSON.stringify({ mensagem: 'Liberação por comando de voz' }),
      });
      mostrarToast('Catraca liberada por comando de voz.');
    },
  },
  {
    id: 'abrir_contas_pagar',
    palavrasChave: ['contas', 'pagar'],
    rotulo: 'Abrir Contas a Pagar',
    pedirConfirmacao: false,
    executar: async () => {
      document.querySelector('.nav-btn[data-secao="contas-pagar"]')?.click();
    },
  },
  {
    id: 'abrir_relatorios',
    palavrasChave: ['relatorio'],
    rotulo: 'Abrir Relatórios',
    pedirConfirmacao: false,
    executar: async () => {
      document.querySelector('.nav-btn[data-secao="relatorios"]')?.click();
    },
  },
];

function encontrarComandoVoz(textoReconhecido) {
  const normalizado = normalizarTextoVoz(textoReconhecido);
  return COMANDOS_VOZ.find((cmd) => cmd.palavrasChave.every((palavra) => normalizado.includes(palavra)));
}

const ReconhecimentoVozAPI = window.SpeechRecognition || window.webkitSpeechRecognition;
window.__reconhecimentoVozSuportado = Boolean(ReconhecimentoVozAPI);

if (ReconhecimentoVozAPI) {
  let comandoVozPendente = null;
  let reconhecimentoAtivo = null;
  let timeoutSegurancaVoz = null;
  const painelVoz = document.getElementById('comando-voz-status');
  const textoVoz = document.getElementById('comando-voz-texto');
  const confirmacaoVoz = document.getElementById('comando-voz-confirmacao');

  function mostrarStatusVoz(mensagem) {
    textoVoz.textContent = mensagem;
    painelVoz.classList.remove('oculto');
  }
  // Sempre limpa TUDO: esconde o painel, cancela o timeout de segurança e
  // para o reconhecimento em andamento (se houver) — chamada tanto quando
  // termina normal quanto quando o usuário força o fechamento. Sem isso, um
  // celular que nunca dispara onresult/onerror (visto na prática — "fica
  // ouvindo e trava, sem jeito de sair") deixava a tela presa pra sempre,
  // já que o botão fechar nem existia antes.
  function esconderStatusVoz() {
    painelVoz.classList.add('oculto');
    confirmacaoVoz.classList.add('oculto');
    comandoVozPendente = null;
    if (timeoutSegurancaVoz) { clearTimeout(timeoutSegurancaVoz); timeoutSegurancaVoz = null; }
    if (reconhecimentoAtivo) {
      const r = reconhecimentoAtivo;
      reconhecimentoAtivo = null;
      try { r.abort(); } catch { /* já pode ter parado sozinho */ }
    }
  }
  async function executarComandoVoz(cmd) {
    mostrarStatusVoz(`Executando: ${cmd.rotulo}...`);
    try {
      await cmd.executar();
    } catch (err) {
      mostrarToast(err.message, true);
    } finally {
      setTimeout(esconderStatusVoz, 1500);
    }
  }

  document.getElementById('btn-comando-voz').addEventListener('click', () => {
    const reconhecimento = new ReconhecimentoVozAPI();
    reconhecimentoAtivo = reconhecimento;
    reconhecimento.lang = 'pt-BR';
    reconhecimento.interimResults = false;
    reconhecimento.maxAlternatives = 1;

    mostrarStatusVoz('🎤 Ouvindo... fale o comando (ex: "liberar catraca")');
    // Rede de segurança: se o navegador nunca disparar onresult/onerror/onend
    // (visto no celular — tela ficava "ouvindo" pra sempre), força o
    // fechamento sozinho depois de 10s em vez de deixar preso.
    timeoutSegurancaVoz = setTimeout(() => {
      mostrarStatusVoz('Tempo esgotado esperando o comando. Tente de novo.');
      setTimeout(esconderStatusVoz, 2500);
    }, 10000);

    reconhecimento.onresult = (ev) => {
      reconhecimentoAtivo = null;
      if (timeoutSegurancaVoz) { clearTimeout(timeoutSegurancaVoz); timeoutSegurancaVoz = null; }
      const textoReconhecido = ev.results[0][0].transcript;
      const cmd = encontrarComandoVoz(textoReconhecido);
      if (!cmd) {
        mostrarStatusVoz(`Não entendi: "${textoReconhecido}". Tente de novo.`);
        setTimeout(esconderStatusVoz, 4000);
        return;
      }
      if (cmd.pedirConfirmacao) {
        comandoVozPendente = cmd;
        mostrarStatusVoz(`Comando reconhecido: "${cmd.rotulo}". Confirma?`);
        confirmacaoVoz.classList.remove('oculto');
      } else {
        executarComandoVoz(cmd);
      }
    };
    reconhecimento.onerror = (ev) => {
      reconhecimentoAtivo = null;
      if (timeoutSegurancaVoz) { clearTimeout(timeoutSegurancaVoz); timeoutSegurancaVoz = null; }
      // 'no-speech' é o caso comum de "clicou e não falou nada" — sem
      // precisar tratar como erro de verdade, só some sozinho.
      if (ev.error === 'no-speech' || ev.error === 'aborted') { esconderStatusVoz(); return; }
      mostrarStatusVoz(`Erro no reconhecimento de voz: ${ev.error}. Toque em ✕ e tente de novo.`);
    };
    reconhecimento.onend = () => {
      reconhecimentoAtivo = null;
    };

    reconhecimento.start();
  });

  document.getElementById('btn-confirmar-comando-voz').addEventListener('click', () => {
    if (!comandoVozPendente) return;
    const cmd = comandoVozPendente;
    confirmacaoVoz.classList.add('oculto');
    executarComandoVoz(cmd);
  });
  document.getElementById('btn-cancelar-comando-voz').addEventListener('click', esconderStatusVoz);
  document.getElementById('btn-fechar-comando-voz').addEventListener('click', esconderStatusVoz);
}

// Torna uma janela flutuante arrastável a partir de uma "alça" (ex.: a barra do topo).
// Reaproveitável para outras janelas flutuantes que venham a existir no futuro.
function tornarArrastavel(janela, alca) {
  let arrastando = false;
  let deslocX = 0;
  let deslocY = 0;

  alca.addEventListener('mousedown', (ev) => {
    // Minimizada, a janela vira uma "aba" presa na barra de tarefas — não faz
    // sentido arrastar (e arrastar bagunçaria o alinhamento das outras abas).
    if (janela.classList.contains('janela-flutuante-minimizada')) return;
    arrastando = true;
    const retangulo = janela.getBoundingClientRect();
    deslocX = ev.clientX - retangulo.left;
    deslocY = ev.clientY - retangulo.top;
    // Passa a posicionar por left/top em pixels absolutos (em vez do CSS inicial).
    janela.style.left = `${retangulo.left}px`;
    janela.style.top = `${retangulo.top}px`;
    ev.preventDefault();
  });

  document.addEventListener('mousemove', (ev) => {
    if (!arrastando) return;
    const larguraJanela = janela.offsetWidth;
    const alturaJanela = janela.offsetHeight;
    let novoX = ev.clientX - deslocX;
    let novoY = ev.clientY - deslocY;
    // Mantém a janela dentro da área visível da tela.
    novoX = Math.max(0, Math.min(novoX, window.innerWidth - larguraJanela));
    novoY = Math.max(0, Math.min(novoY, window.innerHeight - alturaJanela));
    janela.style.left = `${novoX}px`;
    janela.style.top = `${novoY}px`;
  });

  document.addEventListener('mouseup', () => { arrastando = false; });
}

// Reposiciona todas as janelas minimizadas lado a lado, coladas na "barra de
// tarefas" (rodapé da tela) — como qualquer SO faz. Chamada sempre que uma
// janela é minimizada, restaurada ou fechada, pra quem restar não deixar buraco.
function reposicionarJanelasMinimizadas() {
  const ESPACO = 12;
  let esquerdaAcumulada = ESPACO;
  // ":not(.oculto)" — uma janela fechada continua com a classe de minimizada
  // (fechar não desfaz minimizar), mas está com display:none, então não deve
  // contar/ocupar espaço na fileira da barra de tarefas.
  document.querySelectorAll('.janela-flutuante.janela-flutuante-minimizada:not(.oculto)').forEach((janela) => {
    janela.style.left = `${esquerdaAcumulada}px`;
    esquerdaAcumulada += janela.offsetWidth + ESPACO;
  });
}

// Minimizar recolhe pra virar uma "aba" presa na barra de tarefas (rodapé),
// igual qualquer janela de sistema operacional — antes disso, minimizar só
// recolhia o corpo mas deixava a barra do topo na posição em que a janela
// tinha sido arrastada, então cada janela minimizada "sumia" num lugar
// diferente da tela em vez de ficar visível e acessível no rodapé.
function minimizarJanela(janela) {
  janela.dataset.antesMinimizar = JSON.stringify({
    top: janela.style.top || '',
    left: janela.style.left || '',
    width: janela.style.width || '',
  });
  janela.classList.remove('janela-flutuante-maximizada');
  janela.classList.add('janela-flutuante-minimizada');
  janela.style.top = '';
  janela.style.width = '';
  reposicionarJanelasMinimizadas();
}

// Restaura uma janela minimizada pra posição/tamanho de antes de minimizar.
// Seguro chamar mesmo se a janela não estiver minimizada (não faz nada de errado).
function restaurarJanela(janela) {
  const estavaMinimizada = janela.classList.contains('janela-flutuante-minimizada');
  janela.classList.remove('janela-flutuante-minimizada');
  if (estavaMinimizada) {
    const anterior = janela.dataset.antesMinimizar ? JSON.parse(janela.dataset.antesMinimizar) : null;
    janela.style.top = anterior?.top || '';
    janela.style.left = anterior?.left || '';
    janela.style.width = anterior?.width || '';
    delete janela.dataset.antesMinimizar;
  }
  reposicionarJanelasMinimizadas();
}

function alternarMinimizarJanela(janela) {
  if (janela.classList.contains('janela-flutuante-minimizada')) restaurarJanela(janela);
  else minimizarJanela(janela);
}

// Adiciona os botões de minimizar/maximizar na barra do topo de uma janela
// flutuante (o fechar já existe em cada janela, esse aqui é genérico/reaproveitável).
// Minimizar recolhe pra só a barra do topo continuar visível, presa no rodapé
// (não fecha de fato). Maximizar aumenta pra um tamanho maior - NÃO é tela
// cheia de verdade, só "grande", com margem - clicando de novo volta pro
// tamanho/posição de antes.
function adicionarControlesJanela(janela) {
  if (!janela) return;
  const topo = janela.querySelector('.janela-flutuante-topo');
  const botaoFechar = topo ? topo.querySelector('.btn-fechar-painel') : null;
  if (!topo || !botaoFechar) return;

  const btnMinimizar = document.createElement('button');
  btnMinimizar.type = 'button';
  btnMinimizar.className = 'btn-minimizar-painel';
  btnMinimizar.title = 'Minimizar';
  btnMinimizar.innerHTML = '&#8211;';
  btnMinimizar.addEventListener('click', () => alternarMinimizarJanela(janela));

  const btnMaximizar = document.createElement('button');
  btnMaximizar.type = 'button';
  btnMaximizar.className = 'btn-maximizar-painel';
  btnMaximizar.title = 'Maximizar';
  btnMaximizar.innerHTML = '&#9633;';
  btnMaximizar.addEventListener('click', () => alternarMaximizarJanela(janela));

  topo.insertBefore(btnMinimizar, botaoFechar);
  topo.insertBefore(btnMaximizar, botaoFechar);
}

function alternarMaximizarJanela(janela) {
  if (janela.classList.contains('janela-flutuante-maximizada')) {
    janela.classList.remove('janela-flutuante-maximizada');
    const anterior = janela.dataset.antesMaximizar ? JSON.parse(janela.dataset.antesMaximizar) : null;
    janela.style.width = anterior?.width || '';
    janela.style.height = anterior?.height || '';
    janela.style.top = anterior?.top || '';
    janela.style.left = anterior?.left || '';
    delete janela.dataset.antesMaximizar;
  } else {
    janela.dataset.antesMaximizar = JSON.stringify({
      width: janela.style.width || '',
      height: janela.style.height || '',
      top: janela.style.top || '',
      left: janela.style.left || '',
    });
    janela.classList.remove('janela-flutuante-minimizada');
    delete janela.dataset.antesMinimizar;
    janela.classList.add('janela-flutuante-maximizada');
    janela.style.width = '90vw';
    janela.style.height = '85vh';
    janela.style.top = '6vh';
    janela.style.left = '5vw';
    reposicionarJanelasMinimizadas();
  }
}

tornarArrastavel(document.getElementById('janela-catraca'), document.getElementById('janela-catraca-alca'));
adicionarControlesJanela(document.getElementById('janela-catraca'));

tornarArrastavel(document.getElementById('painel-acessos'), document.getElementById('painel-acessos-alca'));
adicionarControlesJanela(document.getElementById('painel-acessos'));

// ---------------- Configurações (nome do app, licenciado para, backup) ----------------

// Padrões espelhando PADROES.som_totem em config.routes.js — usados aqui só
// pra preencher o formulário quando ainda não existe nada salvo.
const SOM_TOTEM_PADRAO = {
  primeiroAcesso: { tipo: 'voz', texto: 'Bom treino!' },
  acessoLiberado: { tipo: 'beep', beeps: 1, texto: 'Acesso liberado' },
  acessoNegado: { tipo: 'beep', beeps: 2, texto: 'Acesso negado' },
};
const SITUACOES_SOM_TOTEM = ['primeiroAcesso', 'acessoLiberado', 'acessoNegado'];

function atualizarVisibilidadeCamposSom(situacao) {
  const linha = document.querySelector(`[data-som-linha="${situacao}"]`);
  if (!linha) return;
  const tipo = linha.querySelector('.som-totem-tipo').value;
  linha.querySelector('.som-totem-campo-texto').classList.toggle('oculto', tipo !== 'voz');
  linha.querySelector('.som-totem-campo-beeps').classList.toggle('oculto', tipo !== 'beep');
}

function preencherLinhaSomTotem(situacao, dados) {
  const linha = document.querySelector(`[data-som-linha="${situacao}"]`);
  if (!linha) return;
  linha.querySelector('.som-totem-tipo').value = dados.tipo || 'beep';
  linha.querySelector('.som-totem-texto').value = dados.texto || '';
  linha.querySelector('.som-totem-beeps').value = dados.beeps || 1;
  atualizarVisibilidadeCamposSom(situacao);
}

function lerLinhaSomTotem(situacao) {
  const linha = document.querySelector(`[data-som-linha="${situacao}"]`);
  return {
    tipo: linha.querySelector('.som-totem-tipo').value,
    texto: linha.querySelector('.som-totem-texto').value.trim(),
    beeps: Number(linha.querySelector('.som-totem-beeps').value) || 1,
  };
}

document.querySelectorAll('.som-totem-tipo').forEach((sel) => {
  sel.addEventListener('change', () => atualizarVisibilidadeCamposSom(sel.dataset.somSituacao));
});

// ---------------- Testar aviso sonoro (admin) ----------------
// Mesma lógica de tocarAvisoSonoro/tocarBeep/falarTexto do totem (ver
// public/terminal.js) — duplicada aqui de propósito: cada página deste
// projeto carrega seu próprio .js isolado, sem sistema de módulos
// compartilhados (mesmo motivo documentado em
// filaCadastroOffline.service.js pra duplicar trechos pequenos em vez de
// arriscar um require circular).
let audioCtxSomAdmin = null;
function tocarBeepAdmin(vezes = 1) {
  try {
    audioCtxSomAdmin = audioCtxSomAdmin || new (window.AudioContext || window.webkitAudioContext)();
    const ctx = audioCtxSomAdmin;
    for (let i = 0; i < vezes; i++) {
      const inicio = ctx.currentTime + i * 0.35;
      const osc = ctx.createOscillator();
      const ganho = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = 880;
      ganho.gain.setValueAtTime(0.0001, inicio);
      ganho.gain.exponentialRampToValueAtTime(0.3, inicio + 0.02);
      ganho.gain.exponentialRampToValueAtTime(0.0001, inicio + 0.18);
      osc.connect(ganho);
      ganho.connect(ctx.destination);
      osc.start(inicio);
      osc.stop(inicio + 0.2);
    }
  } catch { /* som é só reforço, nunca deve travar nada */ }
}

function falarTextoAdmin(texto) {
  try {
    if (!('speechSynthesis' in window) || !texto) return;
    speechSynthesis.cancel();
    const fala = new SpeechSynthesisUtterance(texto);
    fala.lang = 'pt-BR';
    speechSynthesis.speak(fala);
  } catch { /* idem */ }
}

document.querySelectorAll('.btn-testar-som').forEach((btn) => {
  btn.addEventListener('click', () => {
    const dados = lerLinhaSomTotem(btn.dataset.somSituacao);
    if (dados.tipo === 'voz') falarTextoAdmin(dados.texto);
    else if (dados.tipo === 'beep') tocarBeepAdmin(dados.beeps);
    else mostrarToast('Situação configurada como "Nenhum" — não toca som.');
  });
});

document.getElementById('form-config-som-totem').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const somTotem = {};
  SITUACOES_SOM_TOTEM.forEach((situacao) => { somTotem[situacao] = lerLinhaSomTotem(situacao); });
  try {
    await api('/api/config', { method: 'PUT', body: JSON.stringify({ som_totem: somTotem }) });
    mostrarToast('Aviso sonoro salvo.');
  } catch (err) { mostrarToast(err.message, true); }
});

async function carregarConfiguracoesForm() {
  try {
    const config = await api('/api/config');
    document.getElementById('config-nome-app').value = config.nome_app || '';
    document.getElementById('config-licenciado-para').value = config.licenciado_para || '';
    document.getElementById('config-treino-app-url').value = config.treino_app_url || '';
    document.getElementById('config-whatsapp-contato').value = config.whatsapp_contato || '';
    document.getElementById('config-link-portal').value = `${window.location.origin}/portal.html`;
    ordemMenuAtual = Array.isArray(config.menu_ordem) && config.menu_ordem.length
      ? [...config.menu_ordem]
      : [...ORDEM_MENU_PADRAO];
    renderizarOrdemMenu();

    const somConfig = config.som_totem && typeof config.som_totem === 'object' ? config.som_totem : {};
    SITUACOES_SOM_TOTEM.forEach((situacao) => {
      preencherLinhaSomTotem(situacao, { ...SOM_TOTEM_PADRAO[situacao], ...(somConfig[situacao] || {}) });
    });
  } catch (err) { mostrarToast(err.message, true); }
}

document.getElementById('form-config-app').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const dados = {
    nome_app: document.getElementById('config-nome-app').value.trim() || 'Academia Gestão',
    licenciado_para: document.getElementById('config-licenciado-para').value.trim(),
    treino_app_url: document.getElementById('config-treino-app-url').value.trim(),
    whatsapp_contato: document.getElementById('config-whatsapp-contato').value.trim(),
  };
  try {
    await api('/api/config', { method: 'PUT', body: JSON.stringify(dados) });
    mostrarToast('Configurações salvas.');
    carregarConfigApp();
  } catch (err) { mostrarToast(err.message, true); }
});

document.getElementById('btn-copiar-link-portal').addEventListener('click', async () => {
  const input = document.getElementById('config-link-portal');
  try {
    await navigator.clipboard.writeText(input.value);
    mostrarToast('Link copiado.');
  } catch {
    input.select();
    mostrarToast('Selecione e copie manualmente (Ctrl+C).', true);
  }
});

document.getElementById('btn-baixar-backup').addEventListener('click', async () => {
  try {
    mostrarToast('Gerando backup...');
    await baixarArquivoAutenticado('/api/config/backup', `backup-academia-${hojeLocalISO()}.json`);
    mostrarToast('Backup baixado.');
  } catch (err) { mostrarToast(err.message, true); }
});

// ---------------- Cooldown de acesso: tempo mínimo entre liberações da mesma pessoa ----------------
// Guardado fora de GET/PUT /api/config (que é público) — mesmo padrão do
// backup-config logo abaixo. Ver /api/config/cooldown-acesso em
// src/routes/config.routes.js.
// ---------------- Aparelhos do totem (pareamento) ----------------
function dataHoraAparelho(s) {
  if (!s) return '—';
  const d = new Date(String(s).replace(' ', 'T') + 'Z');
  return Number.isNaN(d.getTime()) ? s : d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

async function carregarAparelhosTotem() {
  const tbody = document.getElementById('lista-aparelhos');
  if (!tbody) return;
  try {
    const { aparelhos } = await api('/api/terminal/aparelhos');
    const ativos = aparelhos.filter((a) => !a.revogado_em);
    tbody.innerHTML = ativos.length ? '' : '<tr><td colspan="4">Nenhum aparelho pareado ainda. Gere um código acima.</td></tr>';
    ativos.forEach((a) => {
      const tr = el(`<tr><td>${escapeHtml(a.nome)}</td><td>${escapeHtml(dataHoraAparelho(a.criado_em))}</td><td>${escapeHtml(dataHoraAparelho(a.ultimo_uso))}</td>
        <td><button type="button" class="btn-secundario perigo">Revogar</button></td></tr>`);
      tr.querySelector('button').addEventListener('click', async () => {
        if (!window.confirm(`Revogar "${a.nome}"? Ele para de funcionar como totem até ser pareado de novo.`)) return;
        try { await api(`/api/terminal/aparelhos/${encodeURIComponent(a.id)}`, { method: 'DELETE' }); mostrarToast('Aparelho revogado.'); carregarAparelhosTotem(); } catch (err) { mostrarToast(err.message, true); }
      });
      tbody.appendChild(tr);
    });
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="4">${escapeHtml(err.message)}</td></tr>`;
  }
}

let timerCodigoAparelho = null;
document.getElementById('btn-aparelho-codigo')?.addEventListener('click', async () => {
  try {
    const nome = document.getElementById('aparelho-nome').value.trim();
    const r = await api('/api/terminal/aparelhos/codigo', { method: 'POST', body: JSON.stringify({ nome }) });
    const caixa = document.getElementById('aparelho-codigo-box');
    document.getElementById('aparelho-codigo-texto').textContent = r.codigo;
    caixa.classList.remove('oculto');
    const fim = new Date(r.expira_em).getTime();
    clearInterval(timerCodigoAparelho);
    const atualizar = () => {
      const falta = Math.max(0, Math.round((fim - Date.now()) / 1000));
      document.getElementById('aparelho-codigo-validade').textContent = falta > 0 ? `Vale por mais ${Math.floor(falta / 60)}:${String(falta % 60).padStart(2, '0')} — uso único` : 'Expirado. Gere outro.';
      if (falta === 0) { clearInterval(timerCodigoAparelho); carregarAparelhosTotem(); }
    };
    atualizar();
    timerCodigoAparelho = setInterval(atualizar, 1000);
    document.getElementById('aparelho-nome').value = '';
    carregarAparelhosTotem();
  } catch (err) { mostrarToast(err.message, true); }
});

async function carregarConfigCooldown() {
  try {
    const config = await api('/api/config/cooldown-acesso');
    document.getElementById('cfg-cooldown-facial').value = config.cooldown_facial_segundos ?? 6;
    document.getElementById('cfg-cooldown-biometria').value = config.cooldown_biometria_segundos ?? 6;
  } catch (err) { mostrarToast(err.message, true); }
}

document.getElementById('form-config-cooldown').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const dados = {
    cooldown_facial_segundos: Number(document.getElementById('cfg-cooldown-facial').value) || 0,
    cooldown_biometria_segundos: Number(document.getElementById('cfg-cooldown-biometria').value) || 0,
  };
  try {
    await api('/api/config/cooldown-acesso', { method: 'PUT', body: JSON.stringify(dados) });
    mostrarToast('Tempo mínimo entre liberações salvo.');
  } catch (err) { mostrarToast(err.message, true); }
});

// ---------------- Chamar professor: horário permitido (admin) ----------------
// Mesmo padrão do cooldown-acesso acima — ver /api/config/chamar-professor-horario
// em src/routes/config.routes.js.
async function carregarConfigChamarProfessor() {
  try {
    const config = await api('/api/config/chamar-professor-horario');
    document.getElementById('cfg-chamar-professor-restrito').checked = !!config.restrito;
    document.getElementById('cfg-chamar-professor-hora-inicio').value = config.horaInicio || '06:00';
    document.getElementById('cfg-chamar-professor-hora-fim').value = config.horaFim || '22:00';
    document.getElementById('cfg-chamar-professor-pausa-ativa').checked = !!config.pausaAtiva;
    document.getElementById('cfg-chamar-professor-pausa-inicio').value = config.pausaInicio || '12:00';
    document.getElementById('cfg-chamar-professor-pausa-fim').value = config.pausaFim || '13:00';
  } catch (err) { mostrarToast(err.message, true); }
}

document.getElementById('form-config-chamar-professor').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const dados = {
    chamar_professor_restrito: document.getElementById('cfg-chamar-professor-restrito').checked,
    chamar_professor_hora_inicio: document.getElementById('cfg-chamar-professor-hora-inicio').value || '06:00',
    chamar_professor_hora_fim: document.getElementById('cfg-chamar-professor-hora-fim').value || '22:00',
    chamar_professor_pausa_ativa: document.getElementById('cfg-chamar-professor-pausa-ativa').checked,
    chamar_professor_pausa_inicio: document.getElementById('cfg-chamar-professor-pausa-inicio').value || '12:00',
    chamar_professor_pausa_fim: document.getElementById('cfg-chamar-professor-pausa-fim').value || '13:00',
  };
  try {
    await api('/api/config/chamar-professor-horario', { method: 'PUT', body: JSON.stringify(dados) });
    mostrarToast('Horário do "Chamar professor" salvo.');
  } catch (err) { mostrarToast(err.message, true); }
});

// ---------------- Demonstração em vídeo no portal (admin) ----------------
// Playlist do YouTube + quem pode ver — ver /api/config/demo-videos em
// src/routes/config.routes.js e GET /api/portal/demonstracao.
async function carregarConfigDemoVideos() {
  try {
    const config = await api('/api/config/demo-videos');
    document.getElementById('cfg-demo-playlist').value = config.playlist
      ? `https://www.youtube.com/playlist?list=${config.playlist}`
      : '';
    document.getElementById('cfg-demo-visibilidade').value = config.visibilidade || 'professores';
    document.getElementById('cfg-demo-repetir').checked = config.repetir !== false;
  } catch (err) { mostrarToast(err.message, true); }
}

document.getElementById('form-config-demo-videos').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const dados = {
    demo_videos_playlist: document.getElementById('cfg-demo-playlist').value.trim(),
    demo_videos_visibilidade: document.getElementById('cfg-demo-visibilidade').value,
    demo_videos_repetir: document.getElementById('cfg-demo-repetir').checked,
  };
  try {
    await api('/api/config/demo-videos', { method: 'PUT', body: JSON.stringify(dados) });
    mostrarToast('Demonstração em vídeo salva.');
    carregarConfigDemoVideos();
  } catch (err) { mostrarToast(err.message, true); }
});

// ---------------- Biometria da catraca por horário (admin) ----------------
// Mesmo padrão do cooldown-acesso acima — ver /api/config/biometria-catraca-horario
// em src/routes/config.routes.js. Janelas são uma lista dinâmica (o admin
// pode ter mais de uma, ex.: antes de abrir e depois de fechar).
function linhaJanelaBiometriaCatraca(inicio = '06:00', fim = '08:00') {
  const linha = el(`
    <div class="grid-2" style="align-items:end;margin-bottom:8px">
      <div><label>Habilitado de</label><input type="time" class="cfg-biometria-janela-inicio" value="${inicio}" /></div>
      <div style="display:flex;gap:8px;align-items:end">
        <div style="flex:1"><label>Até</label><input type="time" class="cfg-biometria-janela-fim" value="${fim}" /></div>
        <button type="button" class="btn-secundario perigo" title="Remover esta janela">Remover</button>
      </div>
    </div>
  `);
  linha.querySelector('button').addEventListener('click', () => linha.remove());
  return linha;
}

async function carregarConfigBiometriaCatraca() {
  try {
    const config = await api('/api/config/biometria-catraca-horario');
    document.getElementById('cfg-biometria-catraca-ativo').checked = !!config.ativo;
    document.getElementById('cfg-biometria-catraca-reagir-desconexao').checked = !!config.reagirDesconexao;
    const container = document.getElementById('cfg-biometria-catraca-janelas');
    container.innerHTML = '';
    (config.janelas || []).forEach((j) => container.appendChild(linhaJanelaBiometriaCatraca(j.inicio, j.fim)));
  } catch (err) { mostrarToast(err.message, true); }
}

document.getElementById('btn-biometria-catraca-adicionar-janela').addEventListener('click', () => {
  document.getElementById('cfg-biometria-catraca-janelas').appendChild(linhaJanelaBiometriaCatraca());
});

document.getElementById('form-config-biometria-catraca').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const janelas = [...document.querySelectorAll('#cfg-biometria-catraca-janelas > div')].map((linha) => ({
    inicio: linha.querySelector('.cfg-biometria-janela-inicio').value,
    fim: linha.querySelector('.cfg-biometria-janela-fim').value,
  }));
  if (janelas.some((j) => !j.inicio || !j.fim)) {
    mostrarToast('Preencha os dois horários de cada janela (ou remova a que ficou incompleta).', true);
    return;
  }
  if (janelas.some((j) => j.inicio === j.fim)) {
    mostrarToast('Horário inicial e final não podem ser iguais em uma janela.', true);
    return;
  }
  const dados = {
    biometria_catraca_agendamento_ativo: document.getElementById('cfg-biometria-catraca-ativo').checked,
    biometria_catraca_janelas: janelas,
    biometria_catraca_reagir_desconexao: document.getElementById('cfg-biometria-catraca-reagir-desconexao').checked,
  };
  try {
    await api('/api/config/biometria-catraca-horario', { method: 'PUT', body: JSON.stringify(dados) });
    mostrarToast('Agendamento de biometria da catraca salvo.');
  } catch (err) { mostrarToast(err.message, true); }
});

// ---------------- Backup automático: destino + agendamento (admin) ----------------
// Guardado fora de GET/PUT /api/config (que é público) — ver endpoints
// próprios /api/config/backup-config em src/routes/config.routes.js.
function atualizarVisibilidadeDiaSemanaBackup() {
  const ehSemanal = document.getElementById('cfg-backup-frequencia').value === 'semanal';
  document.getElementById('campo-backup-dia-semana').classList.toggle('oculto', !ehSemanal);
}
document.getElementById('cfg-backup-frequencia').addEventListener('change', atualizarVisibilidadeDiaSemanaBackup);

// ── Configurações > Pagamento automático: oferta e desconto ─────────────────
// Edita os textos da página /assinar/:id e o desconto para quem assina no cartão.
// Guardado em `configuracoes.assinatura_oferta` (ver src/services/assinaturas.service.js).
let planosRecorrentesOferta = [];
let ofertaPadrao = null;

// Modalidades, preços e descontos para novos cadastros.
function linhaPlanoRecorrenciaCadastro(p = {}) {
  const d = p.desconto || {};
  const valor = (Number(p.valor_centavos || 0) / 100).toFixed(2);
  const descontoValor = d.tipo === 'valor' ? (Number(d.valor_centavos || 0) / 100).toFixed(2) : (d.percentual || '');
  const linha = el(`
    <div class="form-painel plano-recorrencia-cadastro-linha" style="border:1px solid #d0d5dd;margin:10px 0;padding:14px">
      <input type="hidden" class="prc-id" value="${escapeHtml(p.id || '')}" />
      <div class="grid-2">
        <div><label>Nome da modalidade</label><input class="prc-nome" maxlength="80" value="${escapeHtml(p.nome || '')}" placeholder="Ex.: Compromisso anual" required /></div>
        <div><label>Valor mensal (R$)</label><input class="prc-valor" type="number" min="1" step="0.01" value="${valor}" required /></div>
        <div><label>Número de cobranças (vazio = sem limite)</label><input class="prc-limite" type="number" min="1" max="120" step="1" value="${p.limite_cobrancas == null ? '' : p.limite_cobrancas}" placeholder="Sem limite" /></div>
        <div><label>Desconto</label><div style="display:flex;gap:8px"><select class="prc-desc-tipo"><option value="percentual" ${d.tipo !== 'valor' ? 'selected' : ''}>%</option><option value="valor" ${d.tipo === 'valor' ? 'selected' : ''}>R$</option></select><input class="prc-desc-valor" type="number" min="0" step="0.01" value="${descontoValor}" placeholder="0" /></div></div>
      </div>
      <div style="display:flex;gap:18px;align-items:center;flex-wrap:wrap;margin-top:10px">
        <label style="display:flex;gap:6px;align-items:center"><input class="prc-ativo" type="checkbox" ${p.ativo === false ? '' : 'checked'} style="width:auto" /> Ativa (se desmarcar, ninguém enxerga — nem os liberados abaixo)</label>
        <label style="display:flex;gap:6px;align-items:center"><input class="prc-desc-ativo" type="checkbox" ${d.ativo ? 'checked' : ''} style="width:auto" /> Aplicar desconto</label>
        <button type="button" class="btn-secundario perigo prc-remover">Remover modalidade</button>
      </div>
      <div style="margin-top:12px;border-top:1px dashed #d0d5dd;padding-top:10px">
        <label style="display:flex;gap:6px;align-items:center"><input class="prc-restrito" type="checkbox" ${p.restrito ? 'checked' : ''} style="width:auto" /> Visível só para pessoas selecionadas (modo teste — os demais alunos não enxergam)</label>
        <div class="prc-restricao" style="${p.restrito ? '' : 'display:none;'}margin-top:8px">
          <label>CPFs liberados (um por linha)</label>
          <textarea class="prc-cpfs" rows="3" placeholder="000.000.000-00">${escapeHtml((p.cpfs_permitidos || []).join('\n'))}</textarea>
          <label style="margin-top:6px">Categorias liberadas</label>
          <div style="display:flex;gap:14px;flex-wrap:wrap">${['professor', 'colaborador', 'bolsista', 'visitante', 'aluno'].map((c) => `<label style="display:flex;gap:4px;align-items:center"><input class="prc-cat" type="checkbox" value="${c}" ${(p.categorias_permitidas || []).includes(c) ? 'checked' : ''} style="width:auto" /> ${c}</label>`).join('')}</div>
          <small style="color:#667085">Sem nenhum CPF/categoria marcado, ninguém além do painel vê esta modalidade (rascunho).</small>
        </div>
      </div>
    </div>`);
  linha.querySelector('.prc-remover').addEventListener('click', () => linha.remove());
  linha.querySelector('.prc-restrito').addEventListener('change', (ev) => { linha.querySelector('.prc-restricao').style.display = ev.target.checked ? '' : 'none'; });
  return linha;
}

// Combos (adicional mensal embutido na assinatura, ex.: avaliação física).
function linhaComboRecorrencia(c = {}) {
  const valor = (Number(c.adicional_centavos || 0) / 100).toFixed(2);
  const linha = el(`
    <div class="form-painel combo-recorrencia-linha" style="border:1px solid #d0d5dd;margin:10px 0;padding:14px">
      <input type="hidden" class="cmb-id" value="${escapeHtml(c.id || '')}" />
      <div class="grid-2">
        <div><label>Nome do combo</label><input class="cmb-nome" maxlength="80" value="${escapeHtml(c.nome || '')}" placeholder="Ex.: Plano + avaliação física" required /></div>
        <div><label>Adicional por mês (R$)</label><input class="cmb-valor" type="number" min="0" step="0.01" value="${valor}" required /></div>
      </div>
      <div style="display:flex;gap:18px;align-items:center;flex-wrap:wrap;margin-top:10px">
        <label style="display:flex;gap:6px;align-items:center"><input class="cmb-ativo" type="checkbox" ${c.ativo === false ? '' : 'checked'} style="width:auto" /> Ativo (aparece para novas adesões)</label>
        <button type="button" class="btn-secundario perigo cmb-remover">Remover combo</button>
      </div>
      <div style="margin-top:12px;border-top:1px dashed #d0d5dd;padding-top:10px">
        <label style="display:flex;gap:6px;align-items:center"><input class="cmb-restrito" type="checkbox" ${c.restrito ? 'checked' : ''} style="width:auto" /> Visível só para pessoas selecionadas (modo teste, os demais alunos não enxergam)</label>
        <div class="cmb-restricao" style="${c.restrito ? '' : 'display:none;'}margin-top:8px">
          <label>CPFs liberados (um por linha)</label>
          <textarea class="cmb-cpfs" rows="3" placeholder="000.000.000-00">${escapeHtml((c.cpfs_permitidos || []).join('\n'))}</textarea>
          <label style="margin-top:6px">Categorias liberadas</label>
          <div style="display:flex;gap:14px;flex-wrap:wrap">${['professor', 'colaborador', 'bolsista', 'visitante', 'aluno'].map((x) => `<label style="display:flex;gap:4px;align-items:center"><input class="cmb-cat" type="checkbox" value="${x}" ${(c.categorias_permitidas || []).includes(x) ? 'checked' : ''} style="width:auto" /> ${x}</label>`).join('')}</div>
          <small style="color:#667085">Sem nenhum CPF ou categoria marcado, ninguém além do painel vê este combo (rascunho).</small>
        </div>
      </div>
    </div>`);
  linha.querySelector('.cmb-remover').addEventListener('click', () => linha.remove());
  linha.querySelector('.cmb-restrito').addEventListener('change', (ev) => { linha.querySelector('.cmb-restricao').style.display = ev.target.checked ? '' : 'none'; });
  return linha;
}

async function carregarCombosRecorrencia() {
  const container = document.getElementById('lista-combos-recorrencia');
  if (!container) return;
  try {
    const r = await api('/api/pagamentos/assinaturas/combos');
    container.innerHTML = '';
    (r.combos || []).forEach((c) => container.appendChild(linhaComboRecorrencia(c)));
  } catch (err) { mostrarToast(err.message, true); }
}

document.getElementById('btn-adicionar-combo').addEventListener('click', () => {
  const container = document.getElementById('lista-combos-recorrencia');
  if (container.children.length >= 6) return mostrarToast('Limite de 6 combos atingido.', true);
  container.appendChild(linhaComboRecorrencia());
});

document.getElementById('form-combos-recorrencia').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const usados = new Set();
  const combos = [...document.querySelectorAll('#lista-combos-recorrencia .combo-recorrencia-linha')].map((linha, i) => {
    const nome = linha.querySelector('.cmb-nome').value.trim();
    const slug = nome.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 30) || ('combo_' + (i + 1));
    let id = linha.querySelector('.cmb-id').value || slug;
    if (usados.has(id)) id = slug + '_' + (i + 1);
    usados.add(id);
    return { id, nome, adicional_centavos: Math.round(Number(linha.querySelector('.cmb-valor').value) * 100), ativo: linha.querySelector('.cmb-ativo').checked,
      restrito: linha.querySelector('.cmb-restrito').checked,
      cpfs_permitidos: linha.querySelector('.cmb-cpfs').value.split(/[\s,;]+/).map((x) => x.replace(/\D/g, '')).filter((x) => x.length === 11),
      categorias_permitidas: [...linha.querySelectorAll('.cmb-cat:checked')].map((x) => x.value) };
  });
  if (combos.some((c) => !c.nome || !Number.isFinite(c.adicional_centavos) || c.adicional_centavos < 0)) return mostrarToast('Informe nome e adicional mensal válido em todos os combos.', true);
  try {
    const r = await api('/api/pagamentos/assinaturas/combos', { method: 'PUT', body: JSON.stringify({ combos }) });
    const container = document.getElementById('lista-combos-recorrencia');
    container.innerHTML = '';
    (r.combos || []).forEach((c) => container.appendChild(linhaComboRecorrencia(c)));
    mostrarToast('Combos salvos. Valem para novas adesões; assinaturas existentes não mudam.');
  } catch (err) { mostrarToast(err.message, true); }
});

async function carregarPlanosCadastroRecorrencia() {
  const container = document.getElementById('lista-planos-recorrencia-cadastro');
  if (!container) return;
  try {
    const r = await api('/api/pagamentos/assinaturas/planos-cadastro');
    container.innerHTML = '';
    (r.planos || []).forEach(p => container.appendChild(linhaPlanoRecorrenciaCadastro(p)));
    if (!container.children.length) container.appendChild(linhaPlanoRecorrenciaCadastro());
  } catch (err) { mostrarToast(err.message, true); }
}

document.getElementById('btn-adicionar-plano-recorrencia').addEventListener('click', () => {
  const container = document.getElementById('lista-planos-recorrencia-cadastro');
  if (container.children.length >= 12) return mostrarToast('Limite de 12 modalidades atingido.', true);
  container.appendChild(linhaPlanoRecorrenciaCadastro());
});

document.getElementById('form-planos-recorrencia-cadastro').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const linhas = [...document.querySelectorAll('#lista-planos-recorrencia-cadastro .plano-recorrencia-cadastro-linha')];
  if (!linhas.length) return mostrarToast('Cadastre ao menos uma modalidade.', true);
  const usados = new Set();
  const planos = linhas.map((linha, i) => {
    const nome = linha.querySelector('.prc-nome').value.trim();
    const slug = nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 30) || ('modalidade_' + (i + 1));
    let id = linha.querySelector('.prc-id').value || slug;
    if (usados.has(id)) id = slug + '_' + (i + 1);
    usados.add(id);
    const valor = Number(linha.querySelector('.prc-valor').value);
    const limiteTexto = linha.querySelector('.prc-limite').value.trim();
    const tipo = linha.querySelector('.prc-desc-tipo').value;
    const descValor = Number(linha.querySelector('.prc-desc-valor').value) || 0;
    return { id, nome, valor_centavos: Math.round(valor * 100), limite_cobrancas: limiteTexto ? Number(limiteTexto) : null,
      ativo: linha.querySelector('.prc-ativo').checked,
      restrito: linha.querySelector('.prc-restrito').checked,
      cpfs_permitidos: linha.querySelector('.prc-cpfs').value.split(/[\s,;]+/).map((x) => x.replace(/\D/g, '')).filter((x) => x.length === 11),
      categorias_permitidas: [...linha.querySelectorAll('.prc-cat:checked')].map((x) => x.value),
      desconto: { ativo: linha.querySelector('.prc-desc-ativo').checked && descValor > 0, tipo,
        percentual: tipo === 'percentual' ? descValor : 0, valor_centavos: tipo === 'valor' ? Math.round(descValor * 100) : 0 } };
  });
  if (planos.some(p => !p.nome || !Number.isFinite(p.valor_centavos) || p.valor_centavos < 100))
    return mostrarToast('Informe nome e valor mensal válido (mínimo R$ 1,00) em todas as modalidades.', true);
  if (planos.some(p => p.limite_cobrancas !== null && (!Number.isInteger(p.limite_cobrancas) || p.limite_cobrancas < 1 || p.limite_cobrancas > 120)))
    return mostrarToast('O número de cobranças deve ser de 1 a 120 ou ficar vazio para sem limite.', true);
  try {
    const r = await api('/api/pagamentos/assinaturas/planos-cadastro', { method: 'PUT', body: JSON.stringify({ planos }) });
    const container = document.getElementById('lista-planos-recorrencia-cadastro');
    container.innerHTML = '';
    (r.planos || []).forEach(p => container.appendChild(linhaPlanoRecorrenciaCadastro(p)));
    mostrarToast('Modalidades salvas. Novos contratos usarão estes valores; assinaturas existentes não serão alteradas.');
  } catch (err) { mostrarToast(err.message, true); }
});

function preencherFormOferta(o) {
  document.getElementById('oferta-selo').value = o.selo || '';
  document.getElementById('oferta-titulo').value = o.titulo || '';
  document.getElementById('oferta-subtitulo').value = o.subtitulo || '';
  document.getElementById('oferta-beneficios').value = (o.beneficios || []).join('\n');
  document.getElementById('oferta-botao').value = o.botao || '';
  document.getElementById('oferta-microtexto').value = o.microtexto || '';
  document.getElementById('oferta-faq').value = (o.faq || []).map((x) => `${x.p} | ${x.r}`).join('\n');
  const d = o.desconto || {};
  document.getElementById('oferta-desc-ativo').checked = !!d.ativo;
  document.getElementById('oferta-desc-tipo').value = d.tipo === 'valor' ? 'valor' : 'percentual';
  document.getElementById('oferta-desc-valor').value = d.tipo === 'valor'
    ? ((d.valor_centavos || 0) / 100).toFixed(2)
    : (d.percentual || '');
  atualizarBlocoDescontoOferta();
}

function lerDescontoOfertaDoForm() {
  const ativo = document.getElementById('oferta-desc-ativo').checked;
  const tipo = document.getElementById('oferta-desc-tipo').value;
  const numero = parseFloat(document.getElementById('oferta-desc-valor').value);
  const valido = Number.isFinite(numero) && numero > 0;
  return {
    ativo: ativo && valido,
    tipo,
    percentual: tipo === 'percentual' && valido ? numero : 0,
    valor_centavos: tipo === 'valor' && valido ? Math.round(numero * 100) : 0,
  };
}

// Mostra o efeito do desconto em cada plano recorrente (o aluno vê "de X por Y").
function atualizarBlocoDescontoOferta() {
  const ativo = document.getElementById('oferta-desc-ativo').checked;
  const bloco = document.getElementById('oferta-desc-bloco');
  bloco.style.display = ativo ? 'flex' : 'none';
  const tipo = document.getElementById('oferta-desc-tipo').value;
  document.getElementById('oferta-desc-label').textContent = tipo === 'percentual' ? 'Desconto (%)' : 'Desconto (R$)';
  const exemplos = document.getElementById('oferta-desc-exemplos');
  const d = lerDescontoOfertaDoForm();
  if (!ativo) { exemplos.textContent = 'Sem desconto: quem assina paga o valor cheio do plano.'; return; }
  if (!d.ativo) { exemplos.textContent = 'Informe o valor do desconto.'; return; }
  exemplos.innerHTML = planosRecorrentesOferta.map((pl) => {
    const bruto = d.tipo === 'valor' ? d.valor_centavos : Math.round(pl.valor_centavos * (d.percentual / 100));
    const desc = Math.max(0, Math.min(bruto, pl.valor_centavos - 100));
    return `${escapeHtml(pl.nome)}: ${formatarMoeda(pl.valor_centavos)} → <strong>${formatarMoeda(pl.valor_centavos - desc)}</strong> (economia de ${formatarMoeda(desc)})`;
  }).join('<br>') || 'Cadastre um plano recorrente (mensal, trimestral...) para ver o efeito.';
}

async function carregarConfigOfertaAssinatura() {
  if (!document.getElementById('form-oferta-assinatura')) return;
  try {
    const [cfg, planos] = await Promise.all([
      api('/api/pagamentos/assinaturas/oferta-config'),
      api('/api/planos').catch(() => []),
    ]);
    ofertaPadrao = cfg.padrao;
    planosRecorrentesOferta = (Array.isArray(planos) ? planos : [])
      .filter((p) => p.ativo !== 0 && ['mensal', 'trimestral', 'semestral', 'anual'].includes(p.tipo));
    document.getElementById('oferta-aviso-desligado').classList.toggle('oculto', !!cfg.habilitado);
    preencherFormOferta(cfg.oferta);
  } catch (err) {
    // Sem permissão (não-admin) ou rota indisponível: esconde o painel em vez de quebrar a tela.
    document.getElementById('form-oferta-assinatura').classList.add('oculto');
  }
}

document.getElementById('oferta-desc-ativo').addEventListener('change', atualizarBlocoDescontoOferta);
document.getElementById('oferta-desc-tipo').addEventListener('change', atualizarBlocoDescontoOferta);
document.getElementById('oferta-desc-valor').addEventListener('input', atualizarBlocoDescontoOferta);

document.getElementById('btn-oferta-padrao').addEventListener('click', () => {
  if (!ofertaPadrao) return;
  if (!confirmar('Restaurar os textos padrão? O desconto não muda. Nada é salvo até você clicar em "Salvar oferta".')) return;
  const atual = lerDescontoOfertaDoForm();
  preencherFormOferta({ ...ofertaPadrao, desconto: { ...atual, ativo: document.getElementById('oferta-desc-ativo').checked } });
});

document.getElementById('btn-oferta-previa').addEventListener('click', () => {
  window.open('/assinar/preview', '_blank', 'noopener');
});

document.getElementById('form-oferta-assinatura').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const linhas = (id) => document.getElementById(id).value.split('\n').map((l) => l.trim()).filter(Boolean);
  const faq = linhas('oferta-faq').map((l) => {
    const i = l.indexOf('|');
    return i > 0 ? { p: l.slice(0, i).trim(), r: l.slice(i + 1).trim() } : null;
  });
  if (faq.some((x) => x === null || !x.p || !x.r)) {
    mostrarToast('Cada dúvida precisa estar no formato: Pergunta | Resposta', true);
    return;
  }
  const desconto = lerDescontoOfertaDoForm();
  if (document.getElementById('oferta-desc-ativo').checked && !desconto.ativo) {
    mostrarToast('Informe um valor de desconto maior que zero (ou desmarque o desconto).', true);
    return;
  }
  try {
    const r = await api('/api/pagamentos/assinaturas/oferta-config', {
      method: 'PUT',
      body: JSON.stringify({
        selo: document.getElementById('oferta-selo').value.trim(),
        titulo: document.getElementById('oferta-titulo').value.trim(),
        subtitulo: document.getElementById('oferta-subtitulo').value.trim(),
        beneficios: linhas('oferta-beneficios'),
        botao: document.getElementById('oferta-botao').value.trim(),
        microtexto: document.getElementById('oferta-microtexto').value.trim(),
        faq,
        desconto,
      }),
    });
    preencherFormOferta(r.oferta);
    mostrarToast('Oferta salva. Use "Ver prévia" para conferir como o aluno vê.');
  } catch (err) { mostrarToast(err.message, true); }
});

async function carregarConfigBackup() {
  try {
    const config = await api('/api/config/backup-config');
    document.getElementById('cfg-backup-destino').value = config.backup_destino || 'local';
    document.getElementById('cfg-backup-email').value = config.backup_email_destino || '';
    document.getElementById('cfg-backup-frequencia').value = config.backup_agendamento_frequencia || 'diario';
    document.getElementById('cfg-backup-hora').value = config.backup_agendamento_hora || '03:00';
    document.getElementById('cfg-backup-dia-semana').value = config.backup_agendamento_dia_semana || '0';
    atualizarVisibilidadeDiaSemanaBackup();
  } catch (err) { mostrarToast(err.message, true); }
}

document.getElementById('form-config-backup').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const dados = {
    backup_destino: document.getElementById('cfg-backup-destino').value,
    backup_email_destino: document.getElementById('cfg-backup-email').value.trim(),
    backup_agendamento_frequencia: document.getElementById('cfg-backup-frequencia').value,
    backup_agendamento_hora: document.getElementById('cfg-backup-hora').value || '03:00',
    backup_agendamento_dia_semana: Number(document.getElementById('cfg-backup-dia-semana').value),
  };
  try {
    await api('/api/config/backup-config', { method: 'PUT', body: JSON.stringify(dados) });
    mostrarToast('Agendamento de backup salvo.');
  } catch (err) { mostrarToast(err.message, true); }
});

// ---------------- Pendências de sincronização (modo totem offline-resiliente) ----------------
// Só aparece algo aqui em academias usando o processo "academia-gestao-totem"
// (ver ecosystem.config.js) — o painel normal na nuvem nunca gera pendência
// nenhuma. O painel busca sempre (é barato, uma linha na tabela config se
// não houver nada) e só mostra o bloco quando existe pelo menos uma pendência.

function descreverCampoPendencia(item) {
  // 2026-07-14: prioriza o nome do aluno (item.alunoNome, resolvido no
  // servidor no momento em que a pendência foi criada) quando disponível.
  // Pendências criadas ANTES dessa correção não têm esse campo — nesses
  // casos cai pro texto antigo (descricaoResumo com o id bruto), que
  // continua funcionando igual, só sem o nome.
  if (item.tipo === 'pagamento') {
    return item.alunoNome
      ? `Pagamento de ${formatarMoeda(item.pagamento?.valor_centavos)} de ${escapeHtml(item.alunoNome)}`
      : (escapeHtml(item.descricaoResumo) || `Pagamento de ${formatarMoeda(item.pagamento?.valor_centavos)} (conta ${item.registroId})`);
  }
  return escapeHtml(item.descricaoResumo) || `Alteração em ${item.tabela} (${item.registroId})`;
}

function renderizarValorPendencia(valor) {
  if (valor === null || valor === undefined || valor === '') return '<em>vazio</em>';
  return escapeHtml(String(valor));
}

async function carregarPendenciasSincronizacao() {
  const painel = document.getElementById('painel-pendencias-sincronizacao');
  const lista = document.getElementById('lista-pendencias-sincronizacao');
  try {
    const pendencias = await api('/api/alunos/pendencias-sincronizacao');
    if (!pendencias.length) {
      painel.classList.add('oculto');
      lista.innerHTML = '';
      return;
    }
    painel.classList.remove('oculto');
    lista.innerHTML = pendencias.map((item) => {
      const dataFormatada = parseDataHoraServidor(item.criadoEm).toLocaleString('pt-BR');
      if (!item.conflito) {
        return `
          <div class="form-painel" style="margin-bottom:8px;background:#f9fafb">
            <strong>${descreverCampoPendencia(item)}</strong>
            <p style="margin:4px 0 0;color:#667085;font-size:13px">
              Feito offline em ${dataFormatada} — ainda aguardando a próxima sincronização (nenhum conflito detectado até agora).
            </p>
          </div>`;
      }

      // Pra pagamento, o "editado offline" não é um valor de campo (é uma
      // conta nova sendo inserida) — o que importa comparar é só o status da
      // conta antes/agora. Pra edição de cadastro, mostra campo a campo.
      const camposConflito = item.tipo === 'pagamento'
        ? [{ nome: 'status da conta', atual: item.valoresAtuaisNoConflito?.status, editadoOffline: `(pagamento de ${formatarMoeda(item.pagamento?.valor_centavos)} pendente de aplicar)` }]
        : Object.keys(item.campos || {}).map((campo) => ({
          nome: campo,
          atual: (item.valoresAtuaisNoConflito || {})[campo],
          editadoOffline: item.campos[campo],
        }));

      const linhasConflito = camposConflito.map((c) => `
        <tr>
          <td>${c.nome}</td>
          <td>${renderizarValorPendencia(c.atual)}</td>
          <td>${renderizarValorPendencia(c.editadoOffline)}</td>
        </tr>`).join('');

      return `
        <div class="form-painel" style="margin-bottom:8px;border:1px solid #f59e0b;background:#fffbeb">
          <strong>⚠️ Conflito — ${descreverCampoPendencia(item)}</strong>
          <p style="margin:4px 0 8px;color:#667085;font-size:13px">
            Editado offline em ${dataFormatada}, mas o valor no sistema mudou por outro caminho enquanto a
            academia estava sem internet. Confira abaixo e decida o que manter.
          </p>
          <table class="tabela" style="margin-bottom:8px">
            <thead><tr><th>Campo</th><th>Valor atual no sistema</th><th>Valor editado offline</th></tr></thead>
            <tbody>${linhasConflito}</tbody>
          </table>
          <div class="form-acoes">
            <button type="button" class="btn-secundario" data-pendencia-descartar="${item.id}">Manter valor atual do sistema</button>
            <button type="button" class="btn-primario" data-pendencia-aplicar="${item.id}">Aplicar edição feita offline</button>
          </div>
        </div>`;
    }).join('');
  } catch (err) {
    painel.classList.add('oculto');
  }
}

document.getElementById('lista-pendencias-sincronizacao').addEventListener('click', async (ev) => {
  const idAplicar = ev.target.dataset.pendenciaAplicar;
  const idDescartar = ev.target.dataset.pendenciaDescartar;
  const id = idAplicar || idDescartar;
  if (!id) return;

  const decisao = idAplicar ? 'aplicar' : 'descartar';
  ev.target.disabled = true;
  try {
    await api(`/api/alunos/pendencias-sincronizacao/${id}/resolver`, { method: 'POST', body: JSON.stringify({ decisao }) });
    mostrarToast(decisao === 'aplicar' ? 'Edição offline aplicada.' : 'Mantido o valor atual do sistema.');
    await carregarPendenciasSincronizacao();
  } catch (err) {
    mostrarToast(err.message, true);
    ev.target.disabled = false;
  }
});

// Sai do perfil do aluno e volta para a listagem, reativando o item de navegação.
function voltarParaAlunos() {
  descartarRascunhoSeExistir();
  if (typeof pararCameraPerfil === 'function') pararCameraPerfil();
  document.getElementById('secao-perfil-aluno').classList.add('oculto');
  document.querySelectorAll('.secao').forEach((s) => s.classList.add('oculto'));
  document.getElementById('secao-alunos').classList.remove('oculto');
  document.querySelectorAll('.nav-btn').forEach((b) => b.classList.remove('ativo'));
  document.querySelector('.nav-btn[data-secao="alunos"]').classList.add('ativo');
  carregarAlunos();
}
document.getElementById('btn-voltar-alunos').addEventListener('click', voltarParaAlunos);

// ---------------- ALUNOS ----------------

// Estado de ordenação da tabela de Alunos (clique no título da coluna).
// "id" ordena por data de criação de verdade (o id é um UUID, não sequencial) —
// primeiro clique mostra do mais recente ao mais antigo, como pedido.
const DIRECAO_INICIAL_COLUNA_ALUNOS = { id: 'desc', nome: 'asc', contato: 'asc', status: 'asc' };
// Padrão da tela: mais recente cadastrado primeiro (mesma regra do clique na coluna ID).
let ordenacaoAlunos = { campo: 'id', direcao: 'desc' };

function alternarOrdenacaoAlunos(campo) {
  if (ordenacaoAlunos.campo === campo) {
    ordenacaoAlunos.direcao = ordenacaoAlunos.direcao === 'asc' ? 'desc' : 'asc';
  } else {
    ordenacaoAlunos = { campo, direcao: DIRECAO_INICIAL_COLUNA_ALUNOS[campo] || 'asc' };
  }
  carregarAlunos();
}

function ordenarAlunos(lista) {
  if (!ordenacaoAlunos.campo) return lista;
  const { campo, direcao } = ordenacaoAlunos;
  const mult = direcao === 'asc' ? 1 : -1;
  const valorDe = (aluno) => {
    if (campo === 'id') return aluno.criado_em || '';
    if (campo === 'contato') return [aluno.email, aluno.telefone].filter(Boolean).join(' · ');
    return (aluno[campo] || '').toString().toLowerCase();
  };
  return [...lista].sort((a, b) => {
    const va = valorDe(a);
    const vb = valorDe(b);
    if (va < vb) return -1 * mult;
    if (va > vb) return 1 * mult;
    return 0;
  });
}

function atualizarSetasOrdenacaoAlunos() {
  document.querySelectorAll('#secao-alunos .seta-ordenacao').forEach((span) => {
    const campo = span.dataset.seta;
    span.textContent = ordenacaoAlunos.campo !== campo ? '' : (ordenacaoAlunos.direcao === 'asc' ? '▲' : '▼');
  });
}

document.querySelectorAll('#secao-alunos .th-ordenavel').forEach((th) => {
  th.addEventListener('click', () => alternarOrdenacaoAlunos(th.dataset.sort));
});

async function carregarAlunos() {
  try {
    const busca = document.getElementById('busca-aluno').value.trim();
    const mostrarInativos = document.getElementById('mostrar-inativos-alunos').checked;
    const params = new URLSearchParams();
    if (busca) params.set('busca', busca);
    if (mostrarInativos) params.set('incluir_inativos', 'true');
    const alunosBrutos = await api(`/api/alunos${params.toString() ? '?' + params.toString() : ''}`);
    // "Só sem rosto cadastrado" (2026-08-25): filtro só no front, sem parâmetro novo na API.
    // 2026-10-09: GET /api/alunos não devolve mais o face_descriptor (era ~0.5 MB à toa) —
    // vem tem_rosto (0/1). `?? face_descriptor` cobre um servidor ainda na versão antiga.
    const somenteSemRosto = document.getElementById('filtro-sem-rosto-alunos').checked;
    const alunosFiltrados = somenteSemRosto ? alunosBrutos.filter((a) => !(a.tem_rosto ?? a.face_descriptor)) : alunosBrutos;
    const alunos = ordenarAlunos(alunosFiltrados);
    atualizarSetasOrdenacaoAlunos();
    const tbody = document.getElementById('lista-alunos');
    const resumoEl = document.getElementById('alunos-total-resumo');
    tbody.innerHTML = '';
    if (resumoEl) {
      const totalAtivos = alunos.filter((a) => a.status === 'ativo').length;
      resumoEl.textContent = alunos.length
        ? `${alunos.length} aluno(s) no total — ${totalAtivos} ativo(s)`
        : '';
    }
    alunos.forEach((aluno) => {
      const contato = [aluno.email, aluno.telefone].filter(Boolean).join(' · ') || '—';
      const tr = el(`
        <tr>
          <td title="${aluno.id}">${aluno.id.slice(0, 8)}</td>
          <td><span class="nome-clicavel" style="cursor:pointer;color:#1d4ed8;text-decoration:underline">${escapeHtml(aluno.nome)}</span></td>
          <td>${escapeHtml(contato)}</td>
          <td>${escapeHtml(CATEGORIA_LABEL[aluno.categoria] || aluno.categoria || 'Aluno')}</td>
          <td><span class="badge ${escapeHtml(aluno.status)}">${escapeHtml(aluno.status)}</span></td>
          <td>
            <button class="btn-linha" data-acao="perfil">Perfil</button>
            <button class="btn-linha" data-acao="editar">Editar</button>
            <select class="btn-linha" data-acao="status" style="padding:5px">
              <option value="ativo">ativo</option>
              <option value="inativo">inativo</option>
              <option value="trancado">trancado</option>
              <option value="inadimplente">inadimplente</option>
            </select>
            <button class="btn-linha perigo" data-acao="excluir">Excluir</button>
          </td>
        </tr>
      `);
      tr.querySelector('[data-acao="status"]').value = aluno.status;
      tr.querySelector('.nome-clicavel').addEventListener('click', () => abrirPerfilAluno(aluno.id));
      tr.querySelector('[data-acao="perfil"]').addEventListener('click', () => abrirPerfilAluno(aluno.id));
      tr.querySelector('[data-acao="editar"]').addEventListener('click', () => abrirFormAluno(aluno));
      tr.querySelector('[data-acao="status"]').addEventListener('change', async (ev) => {
        try {
          await api(`/api/alunos/${aluno.id}/status`, { method: 'PATCH', body: JSON.stringify({ status: ev.target.value }) });
          mostrarToast('Status atualizado.');
          carregarAlunos();
        } catch (err) { mostrarToast(err.message, true); }
      });
      tr.querySelector('[data-acao="excluir"]').addEventListener('click', async () => {
        if (!confirmar(`Excluir o aluno "${aluno.nome}"? Isso também remove matrículas, agendamentos e cobranças dele. Esta ação não pode ser desfeita.`)) return;
        try {
          await api(`/api/alunos/${aluno.id}`, { method: 'DELETE' });
          mostrarToast('Aluno excluído.');
          carregarAlunos();
        } catch (err) { mostrarToast(err.message, true); }
      });
      tbody.appendChild(tr);
    });
  } catch (err) { mostrarToast(err.message, true); }
}

let buscaAlunoTimeout = null;
document.getElementById('busca-aluno').addEventListener('input', () => {
  clearTimeout(buscaAlunoTimeout);
  buscaAlunoTimeout = setTimeout(carregarAlunos, 300);
});
document.getElementById('filtro-sem-rosto-alunos').addEventListener('change', carregarAlunos);
document.getElementById('mostrar-inativos-alunos').addEventListener('change', () => {
  carregarAlunos();
});

// ---------------- Importar / exportar alunos (CSV) ----------------

document.getElementById('btn-exportar-alunos').addEventListener('click', async () => {
  try {
    await baixarArquivoAutenticado('/api/alunos/exportar', `alunos-${hojeLocalISO()}.csv`);
  } catch (err) { mostrarToast(err.message, true); }
});

document.getElementById('btn-importar-alunos').addEventListener('click', () => {
  document.getElementById('input-importar-alunos').click();
});

document.getElementById('input-importar-alunos').addEventListener('change', async (ev) => {
  const arquivo = ev.target.files[0];
  ev.target.value = ''; // permite selecionar o mesmo arquivo de novo depois
  if (!arquivo) return;
  if (!confirmar(`Importar alunos do arquivo "${arquivo.name}"? Alunos com o mesmo CPF ou e-mail já cadastrados serão atualizados; os demais serão criados.`)) return;

  try {
    const texto = await arquivo.text();
    const resp = await api('/api/alunos/importar', { method: 'POST', body: JSON.stringify({ csv: texto }) });
    const resumo = `${resp.criados} criado(s), ${resp.atualizados} atualizado(s)${resp.erros.length ? `, ${resp.erros.length} erro(s)` : ''}.`;
    mostrarToast(`Importação concluída: ${resumo}`, resp.erros.length > 0);
    if (resp.erros.length) console.warn('Erros na importação de alunos:', resp.erros);
    carregarAlunos();
  } catch (err) { mostrarToast(err.message, true); }
});

async function popularSelectPlanoDoFormAluno() {
  try {
    const planos = await api('/api/planos');
    const select = document.getElementById('aluno-plano');
    select.innerHTML = '<option value="">Nenhum (matricular depois)</option>' +
      planos.map((p) => `<option value="${p.id}">${escapeHtml(p.nome)} (${formatarMoeda(p.valor_centavos)})</option>`).join('');
  } catch (err) { mostrarToast(err.message, true); }
}

async function abrirFormAluno(aluno = null) {
  const form = document.getElementById('form-aluno');
  form.classList.remove('oculto');
  document.getElementById('aluno-id').value = aluno?.id || '';
  document.getElementById('aluno-nome').value = aluno?.nome || '';
  document.getElementById('aluno-email').value = aluno?.email || '';
  document.getElementById('aluno-telefone').value = aluno?.telefone || '';
  document.getElementById('aluno-cpf').value = aluno?.cpf || '';
  document.getElementById('aluno-nascimento').value = aluno?.data_nascimento || '';
  atualizarCampoIdade('aluno-idade', 'aluno-nascimento');
  document.getElementById('aluno-categoria').value = aluno?.categoria || 'aluno';
  document.getElementById('aluno-observacoes').value = aluno?.observacoes || '';
  document.getElementById('aluno-plano-data').value = hojeLocalISO();
  await popularSelectPlanoDoFormAluno();
  document.getElementById('aluno-plano').value = '';

  // A avaliação física inicial só faz sentido no cadastro de um aluno novo —
  // para alunos já existentes, use a aba "Perfil" para adicionar avaliações.
  document.getElementById('bloco-avaliacao-inicial').classList.toggle('oculto', Boolean(aluno));
  document.getElementById('aluno-avaliacao-peso').value = '';
  document.getElementById('aluno-avaliacao-altura').value = '';
  document.getElementById('aluno-avaliacao-gordura').value = '';
  document.getElementById('aluno-avaliacao-objetivo').value = '';

  form.querySelector('h3').textContent = aluno ? 'Editar aluno' : 'Novo aluno';
  form.scrollIntoView({ behavior: 'smooth' });
}

// "+ Novo aluno" já cria o registro (com nome provisório) e abre direto no perfil
// completo — as mesmas abas de um aluno existente (Biometria, Financeiro, Avaliações,
// Matrículas...). Enquanto a aba "Dados pessoais" não for salva pelo menos uma vez,
// esse registro é só um rascunho: sair sem salvar apaga ele (ver descartarRascunhoSeExistir).
document.getElementById('btn-novo-aluno').addEventListener('click', async () => {
  try {
    const criado = await api('/api/alunos', { method: 'POST', body: JSON.stringify({ nome: 'Novo aluno' }) });
    rascunhoNovoAlunoId = criado.id;
    await abrirPerfilAluno(criado.id);
    const campoNome = document.getElementById('perfil-nome');
    campoNome.focus();
    campoNome.select();
    mostrarToast('Preencha os dados e clique em "Salvar dados". Se sair sem salvar, o cadastro é descartado.');
  } catch (err) { mostrarToast(err.message, true); }
});
document.getElementById('btn-cancelar-aluno').addEventListener('click', () => {
  document.getElementById('form-aluno').classList.add('oculto');
});

document.getElementById('form-aluno').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const id = document.getElementById('aluno-id').value;
  const planoId = document.getElementById('aluno-plano').value;
  const planoData = document.getElementById('aluno-plano-data').value;
  const dados = {
    nome: document.getElementById('aluno-nome').value.trim(),
    email: document.getElementById('aluno-email').value.trim() || null,
    telefone: document.getElementById('aluno-telefone').value.trim() || null,
    cpf: document.getElementById('aluno-cpf').value.trim() || null,
    data_nascimento: document.getElementById('aluno-nascimento').value || null,
    categoria: document.getElementById('aluno-categoria').value,
    observacoes: document.getElementById('aluno-observacoes').value.trim() || null,
  };

  try {
    let alunoId = id;
    if (id) {
      const respPut = await api(`/api/alunos/${id}`, { method: 'PUT', body: JSON.stringify(dados) });
      avisarSincronizacaoOuSucesso(respPut, 'Aluno atualizado.');
    } else {
      const criado = await api('/api/alunos', { method: 'POST', body: JSON.stringify(dados) });
      alunoId = criado.id;
      mostrarToast('Aluno cadastrado.');
    }

    if (planoId) {
      try {
        await api('/api/planos/matricular', {
          method: 'POST',
          body: JSON.stringify({ aluno_id: alunoId, plano_id: planoId, data_inicio: planoData || hojeLocalISO() }),
        });
        mostrarToast('Aluno matriculado no plano. Primeira cobrança gerada em Contas a Receber.');
      } catch (err) {
        mostrarToast(`Aluno salvo, mas não foi possível matricular: ${err.message}`, true);
      }
    }

    if (!id) {
      const peso = document.getElementById('aluno-avaliacao-peso').value;
      const altura = document.getElementById('aluno-avaliacao-altura').value;
      const gordura = document.getElementById('aluno-avaliacao-gordura').value;
      const objetivo = document.getElementById('aluno-avaliacao-objetivo').value.trim();
      if (peso || altura || gordura || objetivo) {
        try {
          await api(`/api/alunos/${alunoId}/avaliacoes`, {
            method: 'POST',
            body: JSON.stringify({
              data_avaliacao: hojeLocalISO(),
              peso_kg: peso ? Number(peso) : null,
              altura_cm: altura ? Number(altura) : null,
              percentual_gordura: gordura ? Number(gordura) : null,
              objetivo: objetivo || null,
            }),
          });
        } catch (err) {
          mostrarToast(`Aluno salvo, mas não foi possível registrar a avaliação física: ${err.message}`, true);
        }
      }
    }

    document.getElementById('form-aluno').classList.add('oculto');
    ev.target.reset();
    carregarAlunos();
  } catch (err) { mostrarToast(err.message, true); }
});

// ---------------- PERFIL DO ALUNO ----------------

let perfilAtualId = null;

// Id do aluno "rascunho" criado pelo fluxo de "+ Novo aluno" (ver mais abaixo). Enquanto
// não for salvo pelo menos uma vez na aba "Dados pessoais", sair do perfil sem salvar
// apaga esse registro — assim nenhum cadastro vazio/incompleto fica esquecido no banco.
let rascunhoNovoAlunoId = null;

// Chamada sempre que o usuário sai do perfil (Voltar, trocar de menu, etc.) — se havia um
// rascunho de aluno novo ainda não salvo, descarta (apaga) e avisa; senão não faz nada.
async function descartarRascunhoSeExistir() {
  if (!rascunhoNovoAlunoId) return;
  const id = rascunhoNovoAlunoId;
  rascunhoNovoAlunoId = null;
  try {
    await api(`/api/alunos/${id}`, { method: 'DELETE' });
    mostrarToast('Cadastro não concluído — descartado.');
  } catch (err) {
    // Se der erro ao apagar (ex.: já tinha sido salvo por outra aba), não trava a navegação.
  }
}

// Aviso nativo do navegador ao fechar a aba/janela com um rascunho aberto. Não consegue
// apagar o registro nesse caso (não dá pra fazer chamada autenticada de forma confiável
// no evento de descarregar a página) — só avisa, pra reduzir a chance de esquecer aberto.
window.addEventListener('beforeunload', (ev) => {
  if (!rascunhoNovoAlunoId) return;
  ev.preventDefault();
  ev.returnValue = '';
});

async function abrirPerfilAluno(alunoId, abaInicial = 'dados') {
  perfilAtualId = alunoId;
  perfilAcessosCarregadoPara = null;
  document.getElementById('perfil-acessos-de').value = '';
  document.getElementById('perfil-acessos-ate').value = '';
  document.querySelectorAll('.secao').forEach((s) => s.classList.add('oculto'));
  document.getElementById('secao-perfil-aluno').classList.remove('oculto');
  trocarAbaPerfil(abaInicial); // por padrão sempre volta pra primeira aba ao abrir um aluno diferente — Pendências
  // (ver carregarPendencias) pode pedir pra abrir direto numa aba específica, ex.: "treino" pra prescrever.
  await carregarPerfilAluno();
}

// ---------------- Abas do perfil do aluno (Dados / Biometria / Avaliações [Anamnese+Avaliações+Agendamentos] / Matrículas / Financeiro) ----------------

function trocarAbaPerfil(nomeAba) {
  document.querySelectorAll('.perfil-tab-btn').forEach((b) => b.classList.toggle('ativo', b.dataset.tab === nomeAba));
  document.querySelectorAll('.perfil-tab-painel').forEach((p) => p.classList.toggle('oculto', p.dataset.tabPainel !== nomeAba));
  if (nomeAba === 'acessos' && perfilAtualId && perfilAcessosCarregadoPara !== perfilAtualId) carregarAcessosRecentesPerfil();
}

// Aba Acessos: só carrega ao abrir a aba (os mais recentes) — o período completo só é buscado
// ao clicar em "Buscar período", pra não pesar a abertura do cadastro nem o banco.
let perfilAcessosCarregadoPara = null;

function renderizarAcessosPerfil(lista, resumo) {
  const tbody = document.getElementById('perfil-acessos-lista');
  document.getElementById('perfil-acessos-resumo').textContent = resumo;
  tbody.innerHTML = lista.length ? '' : '<tr><td colspan="4">Nenhum acesso encontrado.</td></tr>';
  lista.forEach((a) => {
    tbody.appendChild(el(`
      <tr>
        <td>${parseDataHoraServidor(a.criado_em).toLocaleString('pt-BR')}</td>
        <td>${escapeHtml(a.metodo)}</td>
        <td><span class="badge ${a.resultado === 'liberado' ? 'ativo' : 'inadimplente'}">${escapeHtml(a.resultado)}</span></td>
        <td>${escapeHtml(a.mensagem) || '—'}</td>
      </tr>
    `));
  });
}

async function carregarAcessosRecentesPerfil() {
  const alunoId = perfilAtualId;
  try {
    const lista = await api(`/api/alunos/${alunoId}/acessos`);
    if (alunoId !== perfilAtualId) return;
    perfilAcessosCarregadoPara = alunoId;
    renderizarAcessosPerfil(lista, lista.length
      ? `Últimos ${lista.length} acesso(s). Escolha um período para ver o histórico completo.`
      : 'Nenhum acesso registrado. Escolha um período para buscar.');
  } catch (err) { mostrarToast(err.message, true); }
}

async function buscarAcessosPeriodoPerfil() {
  const de = document.getElementById('perfil-acessos-de').value;
  const ate = document.getElementById('perfil-acessos-ate').value;
  if (!de || !ate) { mostrarToast('Selecione a data inicial e a final do período.', true); return; }
  if (de > ate) { mostrarToast('A data inicial não pode ser depois da final.', true); return; }
  const alunoId = perfilAtualId;
  try {
    const lista = await api(`/api/alunos/${alunoId}/acessos?data_inicio=${de}&data_fim=${ate}`);
    if (alunoId !== perfilAtualId) return;
    renderizarAcessosPerfil(lista, `${lista.length} acesso(s) de ${formatarDataOuDataHora(de)} a ${formatarDataOuDataHora(ate)}${lista.length >= 500 ? ' (mostrando os 500 mais recentes — reduza o período)' : ''}.`);
  } catch (err) { mostrarToast(err.message, true); }
}

document.getElementById('btn-perfil-acessos-buscar').addEventListener('click', buscarAcessosPeriodoPerfil);
document.getElementById('btn-perfil-acessos-recentes').addEventListener('click', () => {
  document.getElementById('perfil-acessos-de').value = '';
  document.getElementById('perfil-acessos-ate').value = '';
  carregarAcessosRecentesPerfil();
});

document.querySelectorAll('.perfil-tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => trocarAbaPerfil(btn.dataset.tab));
});

// Resumo de uma avaliação do AvaliaPro para a linha da tabela do perfil —
// cada tipo destaca as medidas que o staff mais quer ver de relance
// (ver também public/app/avaliandos.js do AvaliaPro, mesma ideia).
function resumoAvaliacaoStaff(av) {
  const f = av.fields || {};
  const c = av.computed || {};
  const partes = [];
  if (c.bf != null) partes.push(`%G ${c.bf}%`);
  if (c.imc != null) partes.push(`IMC ${c.imc}`);
  if (c.rcq != null) partes.push(`RCQ ${c.rcq}`);
  if (f.peso != null) partes.push(`${f.peso} kg`);
  if (f.cintura != null) partes.push(`cintura ${f.cintura} cm`);
  if (c.recomendacaoMedica) partes.push('⚠ recomenda avaliação médica');
  if (!partes.length && av.tipo === 'Postural') partes.push('avaliação postural (fotos no AvaliaPro)');
  if (!partes.length && av.tipo === 'Funcional') partes.push('avaliação funcional (vídeos no AvaliaPro)');
  return escapeHtml(partes.join(' · ') || 'sem valores');
}

// ---------------- Relatório completo de avaliação física (imprimir/PDF) ----------------
// Mesmo padrão de imprimirRelatorioTabela (ver Relatórios): abre uma janela
// em branco, escreve um HTML autocontido e chama print() — sem depender de
// nenhuma lib de gráfico/PDF no servidor. Os gráficos são SVG desenhado à
// mão (poucos pontos, não vale trazer uma biblioteca só pra isso).

function svgGraficoLinhaAvaliacao(pontos, { largura = 480, altura = 170, cor = '#2563eb', unidade = '' } = {}) {
  if (pontos.length < 2) return null;
  const valores = pontos.map((p) => p.valor);
  const min = Math.min(...valores);
  const max = Math.max(...valores);
  const margemX = 28;
  const margemY = 26;
  const faixaY = max - min || 1;
  const passoX = (largura - margemX * 2) / (pontos.length - 1);
  const coordX = (i) => margemX + i * passoX;
  const coordY = (v) => altura - margemY - ((v - min) / faixaY) * (altura - margemY * 2);
  const linha = pontos.map((p, i) => `${i === 0 ? 'M' : 'L'} ${coordX(i).toFixed(1)} ${coordY(p.valor).toFixed(1)}`).join(' ');
  const marcadores = pontos.map((p, i) => `
    <circle cx="${coordX(i).toFixed(1)}" cy="${coordY(p.valor).toFixed(1)}" r="3" fill="${cor}" />
    <text x="${coordX(i).toFixed(1)}" y="${(coordY(p.valor) - 8).toFixed(1)}" font-size="10" text-anchor="middle" fill="#333">${p.valor}${unidade}</text>
    <text x="${coordX(i).toFixed(1)}" y="${altura - 6}" font-size="9" text-anchor="middle" fill="#667085">${escapeHtml(p.rotulo)}</text>
  `).join('');
  return `<svg viewBox="0 0 ${largura} ${altura}" width="100%" height="${altura}" xmlns="http://www.w3.org/2000/svg">
    <line x1="${margemX}" y1="${altura - margemY}" x2="${largura - margemX}" y2="${altura - margemY}" stroke="#e4e7ec" />
    <path d="${linha}" fill="none" stroke="${cor}" stroke-width="2" />
    ${marcadores}
  </svg>`;
}

// Um mesmo envio de "Nova avaliação" pode gravar peso em mais de uma linha
// (ex.: Antropometria E Bioimpedância, quando peso e % de gordura são
// preenchidos juntos — ver POST /:id/avaliacoes) — sem isso, o gráfico
// ganharia dois pontos sobrepostos na mesma data. Fica só um ponto por
// data (o último encontrado, já que avaliacoesAsc está em ordem crescente).
function extrairSerieAvaliacao(avaliacoesAsc, origem, campo) {
  const porData = new Map();
  avaliacoesAsc.forEach((av) => {
    const v = av[origem] && av[origem][campo];
    if (v == null || v === '') return;
    porData.set(av.data, { valor: Number(v), rotulo: formatarDataOuDataHora(av.data) });
  });
  return [...porData.values()];
}

function imprimirRelatorioAvaliacaoFisica(aluno, avaliacoes) {
  const janela = window.open('', '_blank');
  if (!janela) {
    mostrarToast('Não foi possível abrir a janela de impressão — verifique se o navegador bloqueou pop-ups.', true);
    return;
  }
  const asc = [...avaliacoes].sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0));

  const series = [
    { titulo: 'Peso (kg)', dados: extrairSerieAvaliacao(asc, 'fields', 'peso'), cor: '#2563eb', unidade: '' },
    { titulo: '% de gordura', dados: extrairSerieAvaliacao(asc, 'computed', 'bf'), cor: '#dc2626', unidade: '%' },
    { titulo: 'IMC', dados: extrairSerieAvaliacao(asc, 'computed', 'imc'), cor: '#16a34a', unidade: '' },
    { titulo: 'Cintura (cm)', dados: extrairSerieAvaliacao(asc, 'fields', 'cintura'), cor: '#d97706', unidade: '' },
    { titulo: 'Quadril (cm)', dados: extrairSerieAvaliacao(asc, 'fields', 'quadril'), cor: '#7c3aed', unidade: '' },
  ];
  const graficosHtml = series
    .map((s) => {
      const svg = svgGraficoLinhaAvaliacao(s.dados, { cor: s.cor, unidade: s.unidade });
      return svg ? `<div class="grafico"><h3>${escapeHtml(s.titulo)}</h3>${svg}</div>` : '';
    })
    .join('');

  const linhasTabela = avaliacoes.map((av) => {
    const f = av.fields || {};
    const c = av.computed || {};
    const detalhes = [];
    if (f.peso != null) detalhes.push(`Peso ${f.peso} kg`);
    if (f.altura != null) detalhes.push(`Altura ${f.altura} cm`);
    if (c.imc != null) detalhes.push(`IMC ${c.imc}${c.imcLabel ? ` (${c.imcLabel})` : ''}`);
    if (c.bf != null) detalhes.push(`% gordura ${c.bf}%${c.bfLabel ? ` (${c.bfLabel})` : ''}`);
    if (c.massaGorda != null) detalhes.push(`Massa gorda ${c.massaGorda} kg`);
    if (c.massaMagra != null) detalhes.push(`Massa magra ${c.massaMagra} kg`);
    if (f.cintura != null) detalhes.push(`Cintura ${f.cintura} cm`);
    if (f.quadril != null) detalhes.push(`Quadril ${f.quadril} cm`);
    if (c.rcq != null) detalhes.push(`RCQ ${c.rcq}${c.rcqLabel ? ` (${c.rcqLabel})` : ''}`);
    if (f.torax != null) detalhes.push(`Peito ${f.torax} cm`);
    if (f.braco_d != null) detalhes.push(`Braço ${f.braco_d} cm`);
    if (f.coxa_d != null) detalhes.push(`Coxa ${f.coxa_d} cm`);
    if (av.observacoes) detalhes.push(`Obs.: ${av.observacoes}`);
    return `<tr><td>${formatarDataOuDataHora(av.data)}</td><td>${escapeHtml(av.tipo)}</td><td>${escapeHtml(detalhes.join(' · ') || '—')}</td></tr>`;
  }).join('');

  janela.document.write(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8">
<title>Relatório de avaliação física — ${escapeHtml(aluno.nome)}</title>
<style>
  body { font-family: Arial, Helvetica, sans-serif; padding: 24px; color: #111; }
  h1 { font-size: 19px; margin: 0 0 4px; }
  .subtitulo { font-size: 12px; color: #555; margin: 0 0 20px; }
  h2 { font-size: 14px; margin: 24px 0 8px; }
  .graficos { display: grid; grid-template-columns: repeat(2, 1fr); gap: 16px; }
  .grafico { border: 1px solid #e4e7ec; border-radius: 8px; padding: 10px 12px; }
  .grafico h3 { margin: 0 0 6px; font-size: 12px; color: #344054; }
  table { width: 100%; border-collapse: collapse; font-size: 11px; }
  th, td { border: 1px solid #ccc; padding: 6px 8px; text-align: left; vertical-align: top; }
  th { background: #f2f2f2; }
  @media print { body { padding: 0; } .grafico { break-inside: avoid; } }
</style></head>
<body>
  <h1>Relatório de avaliação física — ${escapeHtml(aluno.nome)}</h1>
  <p class="subtitulo">Gerado em ${formatarDataOuDataHora(new Date().toISOString())} · ${avaliacoes.length} avaliação(ões) registrada(s)</p>
  ${graficosHtml
    ? `<h2>Evolução</h2><div class="graficos">${graficosHtml}</div>`
    : '<p style="color:#667085">Ainda não há avaliações suficientes (mínimo 2, com o mesmo campo preenchido) para gerar gráficos de evolução.</p>'}
  <h2>Histórico completo</h2>
  <table><thead><tr><th>Data</th><th>Tipo</th><th>Detalhes</th></tr></thead>
  <tbody>${linhasTabela || '<tr><td colspan="3">Nenhuma avaliação registrada.</td></tr>'}</tbody></table>
</body></html>`);
  janela.document.close();
  janela.focus();
  setTimeout(() => janela.print(), 300);
}

document.getElementById('btn-imprimir-relatorio-avaliacao').addEventListener('click', () => {
  if (!perfilAtualAlunoCache) return;
  imprimirRelatorioAvaliacaoFisica(perfilAtualAlunoCache, perfilAtualAvaliacoesCache);
});

// Cache do aluno/avaliações do perfil aberto no momento — usado pelo botão
// "Imprimir relatório completo" (ver imprimirRelatorioAvaliacaoFisica) pra
// não precisar buscar tudo de novo só pra montar o relatório.
let perfilAtualAlunoCache = null;
let perfilAtualAvaliacoesCache = [];

async function carregarPerfilAluno() {
  try {
    const perfil = await api(`/api/alunos/${perfilAtualId}/perfil`);
    const { aluno, anamnese, avaliacoes, matriculas, agendamentos, cobrancas } = perfil;
    perfilAtualAlunoCache = aluno;
    perfilAtualAvaliacoesCache = avaliacoes;

    document.getElementById('perfil-nome-aluno').textContent = `Perfil de ${aluno.nome}`;
    document.getElementById('perfil-aluno-id').value = aluno.id;
    atualizarFotoPerfilExibida(aluno.foto_url);
    document.getElementById('perfil-nome').value = aluno.nome || '';
    document.getElementById('perfil-email').value = aluno.email || '';
    document.getElementById('perfil-telefone').value = aluno.telefone || '';
    document.getElementById('perfil-cpf').value = aluno.cpf || '';
    document.getElementById('perfil-nascimento').value = aluno.data_nascimento || '';
    atualizarCampoIdade('perfil-idade', 'perfil-nascimento');
    atualizarCampoIdade('avaliacao-idade', 'perfil-nascimento', 'avaliacao-data');
    document.getElementById('perfil-categoria').value = aluno.categoria || 'aluno';
    document.getElementById('perfil-status').value = aluno.status || 'ativo';
    document.getElementById('perfil-observacoes').value = aluno.observacoes || '';
    document.getElementById('perfil-datas-registro').textContent = `Cadastrado em ${aluno.criado_em ? parseDataHoraServidor(aluno.criado_em).toLocaleString('pt-BR') : '—'} · Última modificação: ${aluno.atualizado_em ? parseDataHoraServidor(aluno.atualizado_em).toLocaleString('pt-BR') : 'nenhuma desde o cadastro'}`;
    document.getElementById('perfil-biometria-id').value = aluno.biometria_id || '';
    document.getElementById('perfil-link-acesso').value = aluno.codigo_acesso
      ? `${window.location.origin}/meu-acesso.html?codigo=${aluno.codigo_acesso}`
      : '';
    atualizarInfoAmostrasFace(aluno.id, Boolean(aluno.face_descriptor));

    document.getElementById('anamnese-peso').value = anamnese?.peso_kg ?? '';
    document.getElementById('anamnese-altura').value = anamnese?.altura_cm ?? '';
    document.getElementById('anamnese-historico').value = anamnese?.historico_saude || '';
    document.getElementById('anamnese-restricoes').value = anamnese?.restricoes || '';
    document.getElementById('anamnese-observacoes').value = anamnese?.observacoes_medicas || '';
    carregarAnamnesePortalPerfil(aluno.id);

    const tbodyAval = document.getElementById('lista-avaliacoes');
    tbodyAval.innerHTML = avaliacoes.length ? '' : '<tr><td colspan="4">Nenhuma avaliação registrada.</td></tr>';
    avaliacoes.forEach((av) => {
      const tr = el(`
        <tr>
          <td>${formatarDataOuDataHora(av.data)}</td>
          <td>${escapeHtml(av.tipo)}${av.origem === 'importado' ? ' <span title="Importado do histórico antigo" style="opacity:.6">(importado)</span>' : ''}</td>
          <td>${resumoAvaliacaoStaff(av)}</td>
          <td><button class="btn-linha perigo" data-acao="excluir-avaliacao">Excluir</button></td>
        </tr>
      `);
      tr.querySelector('[data-acao="excluir-avaliacao"]').addEventListener('click', async () => {
        if (!confirmar('Excluir esta avaliação física?')) return;
        try {
          await api(`/api/alunos/avaliacoes/${av.id}`, { method: 'DELETE' });
          mostrarToast('Avaliação excluída.');
          carregarPerfilAluno();
        } catch (err) { mostrarToast(err.message, true); }
      });
      tbodyAval.appendChild(tr);
    });

    const assinaturaHabilitada = await api('/api/pagamentos/assinaturas/config').then((r) => r.habilitado).catch(() => false);
    const tbodyMatriculas = document.getElementById('perfil-lista-matriculas');
    tbodyMatriculas.innerHTML = matriculas.length ? '' : '<tr><td colspan="5">Nenhuma matrícula.</td></tr>';
    matriculas.forEach((m) => {
      const tr = el(`
        <tr>
          <td>${escapeHtml(m.plano_nome)}<br>${etiquetaRecorrencia(m.recorrencia, { detalhe: true })}</td>
          <td>${formatarDataOuDataHora(m.data_inicio)}</td>
          <td>${m.data_fim ? formatarDataOuDataHora(m.data_fim) : '—'}</td>
          <td><span class="badge ${escapeHtml(m.status)}">${escapeHtml(m.status)}</span></td>
          <td>${(m.status === 'ativa' || m.status === 'pendente') ? '<button class="btn-linha perigo" data-acao="cancelar-matricula">Cancelar</button>' : '—'}</td>
        </tr>`);
      const botaoCancelar = tr.querySelector('[data-acao="cancelar-matricula"]');
      if (botaoCancelar) {
        botaoCancelar.addEventListener('click', async () => {
          const msg = m.status === 'pendente'
            ? `Cancelar a pré-matrícula pendente de "${aluno.nome}" no plano "${m.plano_nome}" (aguardando 1º pagamento no totem)?`
            : `Cancelar a matrícula de "${aluno.nome}" no plano "${m.plano_nome}"? Isso interrompe a geração automática das próximas mensalidades.`;
          if (!confirmar(msg)) return;
          try {
            await api(`/api/planos/matriculas/${m.id}/status`, { method: 'PATCH', body: JSON.stringify({ status: 'cancelada' }) });
            mostrarToast('Matrícula cancelada.');
            carregarPerfilAluno();
          } catch (err) { mostrarToast(err.message, true); }
        });
      }
      if (assinaturaHabilitada && m.status === 'ativa' && m.plano_tipo === 'mensal') { // recorrência no cartão só para plano mensal
        const botaoAssinar = el('<button class="btn-assinar-cartao" type="button">💳 Assinar no cartão</button>');
        botaoAssinar.addEventListener('click', () => abrirDialogoAssinatura(m, aluno));
        tr.lastElementChild.appendChild(botaoAssinar);
      }
      tbodyMatriculas.appendChild(tr);
    });

    await popularSelectPlanosDoPerfil();
    if (!document.getElementById('perfil-matricula-data').value) {
      document.getElementById('perfil-matricula-data').value = hojeLocalISO();
    }

    document.getElementById('perfil-lista-agendamentos').innerHTML = agendamentos.length
      ? agendamentos.map((a) => `
        <tr>
          <td>${formatarDataOuDataHora(a.data_aula)}</td>
          <td>${escapeHtml(a.turma_nome)}</td>
          <td><span class="badge ${escapeHtml(a.status)}">${escapeHtml(a.status)}</span></td>
        </tr>`).join('')
      : '<tr><td colspan="3">Nenhum agendamento.</td></tr>';

    // A aba Financeiro usa carregarFinanceiroPerfil() (endpoint com valor pago/ações),
    // não o array "cobrancas" simplificado que já vem no /perfil — evita ficarem dessincronizados.
    await carregarFinanceiroPerfil();

    inicializarAbaTreino(aluno.treino_modo || 'nativo');
  } catch (err) {
    mostrarToast(err.message, true);
  }
}

// ---------------- Aba Treino do perfil ----------------

const DIAS_SEMANA_LABELS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
let treinosCache = [];
let treinoAtivoId = null;

function inicializarAbaTreino(modoAtual) {
  document.getElementById(modoAtual === 'app_externo' ? 'treino-modo-externo' : 'treino-modo-nativo').checked = true;
  atualizarPainelModoTreino(modoAtual);
  if (modoAtual === 'nativo') {
    carregarTreinosPerfil();
    carregarTreinoTemplates();
  } else {
    atualizarLinkTreinoExterno();
  }
}

function atualizarPainelModoTreino(modo) {
  document.getElementById('treino-painel-nativo').classList.toggle('oculto', modo !== 'nativo');
  document.getElementById('treino-painel-externo').classList.toggle('oculto', modo !== 'app_externo');
}

document.querySelectorAll('input[name="treino-modo"]').forEach((radio) => {
  radio.addEventListener('change', async (ev) => {
    const modo = ev.target.value;
    atualizarPainelModoTreino(modo);
    try {
      const respModo = await api(`/api/alunos/${perfilAtualId}`, { method: 'PUT', body: JSON.stringify({ treino_modo: modo }) });
      if (respModo && respModo.enfileirado) mostrarToast(respModo.aviso);
      if (modo === 'nativo') carregarTreinosPerfil(); else atualizarLinkTreinoExterno();
    } catch (err) { mostrarToast(err.message, true); }
  });
});

async function atualizarLinkTreinoExterno() {
  try {
    const config = await api('/api/config');
    const link = document.getElementById('link-treino-app-externo');
    const aviso = document.getElementById('aviso-sem-link-app');
    if (config.treino_app_url) {
      link.href = config.treino_app_url;
      link.classList.remove('oculto');
      aviso.classList.add('oculto');
    } else {
      link.classList.add('oculto');
      aviso.classList.remove('oculto');
    }
  } catch (err) { /* silencioso — não é crítico pra tela abrir */ }
}

async function carregarTreinosPerfil() {
  try {
    treinosCache = await api(`/api/treinos?aluno_id=${perfilAtualId}`);
    await carregarPeriodizacao();
    renderizarAbasTreino();
  } catch (err) { mostrarToast(err.message, true); }
}

function renderizarAbasTreino() {
  const caixa = document.getElementById('treino-abas');
  caixa.innerHTML = '';
  if (!treinosCache.length) {
    document.getElementById('treino-sem-treinos').classList.remove('oculto');
    document.getElementById('treino-conteudo-ativo').classList.add('oculto');
    treinoAtivoId = null;
    return;
  }
  document.getElementById('treino-sem-treinos').classList.add('oculto');

  if (!treinoAtivoId || !treinosCache.some((t) => t.id === treinoAtivoId)) {
    treinoAtivoId = treinosCache[0].id;
  }

  treinosCache.forEach((t) => {
    // Indicador visual rápido: treino oculto manualmente pelo professor ou
    // com o período (data_fim) já vencido — em ambos os casos o aluno não
    // vê mais no portal, mas o treino continua aqui normalmente.
    const ocultoDoAluno = t.visivel_portal === 0 || t.visivel_portal === false
      || (t.data_fim && t.data_fim < new Date().toISOString().slice(0, 10));
    const btn = el(`<button type="button" class="btn-linha ${t.id === treinoAtivoId ? 'btn-primario' : ''}" title="${ocultoDoAluno ? 'Oculto para o aluno no portal' : 'Visível para o aluno no portal'}">${escapeHtml(t.nome)}${ocultoDoAluno ? ' 🚫' : ''}</button>`);
    btn.addEventListener('click', () => { treinoAtivoId = t.id; renderizarAbasTreino(); });
    caixa.appendChild(btn);
  });

  renderizarTreinoAtivo();
}

function renderizarTreinoAtivo() {
  const treino = treinosCache.find((t) => t.id === treinoAtivoId);
  document.getElementById('treino-conteudo-ativo').classList.toggle('oculto', !treino);
  if (!treino) return;

  document.getElementById('treino-nome-ativo').textContent = treino.nome;

  document.getElementById('treino-visivel-portal').checked = !(treino.visivel_portal === 0 || treino.visivel_portal === false);
  document.getElementById('treino-data-fim').value = treino.data_fim || '';

  const diasBox = document.getElementById('treino-dias-semana');
  diasBox.innerHTML = '';
  DIAS_SEMANA_LABELS.forEach((label, idx) => {
    const marcado = treino.dias_semana.includes(idx);
    const wrapper = el(`
      <label style="display:flex;align-items:center;gap:4px;font-size:13px">
        <input type="checkbox" style="width:auto" ${marcado ? 'checked' : ''} /> ${label}
      </label>
    `);
    wrapper.querySelector('input').addEventListener('change', async (ev) => {
      const dias = new Set(treino.dias_semana);
      if (ev.target.checked) dias.add(idx); else dias.delete(idx);
      treino.dias_semana = [...dias].sort();
      try {
        await api(`/api/treinos/${treino.id}`, { method: 'PUT', body: JSON.stringify({ dias_semana: treino.dias_semana }) });
      } catch (err) { mostrarToast(err.message, true); }
    });
    diasBox.appendChild(wrapper);
  });

  const tbody = document.getElementById('treino-lista-exercicios');
  tbody.innerHTML = treino.exercicios.length ? '' : '<tr><td colspan="8">Nenhum exercício cadastrado ainda.</td></tr>';
  treino.exercicios.forEach((ex) => {
    // "Aluno reportou" (2026-08-27): peso/repetições da última vez que o
    // aluno marcou este exercício como feito no portal (ver
    // ultimo_peso_usado/ultimo_repeticoes_max em schema.sql). Quando
    // precisa_ajuste_carga estiver ligado (aluno passou de 13 repetições),
    // a linha inteira fica destacada — mesmo sinal já visível em Pendências,
    // só que aqui, direto na ficha, pro professor bater o olho e já ajustar.
    const temReporte = ex.ultimo_repeticoes_max != null || ex.ultimo_peso_usado;
    const reporteTexto = temReporte
      ? `${ex.ultimo_peso_usado ? escapeHtml(ex.ultimo_peso_usado) : '—'} · ${ex.ultimo_repeticoes_max ?? '—'} rep.`
      : '—';
    const precisaAjuste = Boolean(ex.precisa_ajuste_carga);
    const tr = el(`
      <tr draggable="true" data-id="${ex.id}"${precisaAjuste ? ' style="background:#fff7ed"' : ''}>
        <td class="arrastar-alca" title="Arraste para reordenar" style="cursor:grab;color:#98a2b3;user-select:none">⠿</td>
        <td>${escapeHtml(ex.exercicio)}</td>
        <td>${celulaComFase(ex.series, ex.hoje && ex.hoje.series)}</td>
        <td>${celulaComFase(ex.carga, ex.hoje && ex.hoje.carga)}</td>
        <td>${celulaComFase(ex.intervalo, ex.hoje && ex.hoje.intervalo)}</td>
        <td>${celulaComFase(ex.observacao, ex.hoje && ex.hoje.observacao)}</td>
        <td title="${precisaAjuste ? 'Aluno passou de 13 repetições — considere aumentar a carga.' : ''}">${reporteTexto}${precisaAjuste ? ' ⚠️' : ''}</td>
        <td>
          <button type="button" class="btn-linha" data-acao="editar">Editar</button>
          <button type="button" class="btn-linha perigo" data-acao="excluir">Excluir</button>
        </td>
      </tr>
    `);
    tr.querySelector('[data-acao="editar"]').addEventListener('click', () => abrirFormExercicio(ex));
    tr.querySelector('[data-acao="excluir"]').addEventListener('click', async () => {
      if (!confirmar('Excluir este exercício?')) return;
      try {
        await api(`/api/treinos/exercicios/${ex.id}`, { method: 'DELETE' });
        mostrarToast('Exercício excluído.');
        carregarTreinosPerfil();
      } catch (err) { mostrarToast(err.message, true); }
    });
    tbody.appendChild(tr);
  });
  ativarReordenacaoExercicios(tbody, treino);
}

// Arrastar e soltar pra reordenar os exercícios de um treino — grava a nova
// ordem em treino_exercicios.ordem (coluna que já existia, usada até aqui só
// pra sequência de inserção). Reordena a linha na tela em tempo real durante
// o arraste (dragover) e só grava no servidor quando solta (drop), pra não
// martelar a API a cada pixel movido.
function ativarReordenacaoExercicios(tbody, treino) {
  let linhaArrastada = null;
  tbody.querySelectorAll('tr[draggable="true"]').forEach((tr) => {
    tr.addEventListener('dragstart', () => {
      linhaArrastada = tr;
      tr.style.opacity = '0.4';
    });
    tr.addEventListener('dragend', () => {
      tr.style.opacity = '';
      linhaArrastada = null;
    });
    tr.addEventListener('dragover', (ev) => {
      ev.preventDefault();
      if (!linhaArrastada || linhaArrastada === tr) return;
      const rect = tr.getBoundingClientRect();
      const depois = (ev.clientY - rect.top) / rect.height > 0.5;
      tbody.insertBefore(linhaArrastada, depois ? tr.nextSibling : tr);
    });
    tr.addEventListener('drop', async (ev) => {
      ev.preventDefault();
      const idsNaOrdemNova = [...tbody.querySelectorAll('tr[data-id]')].map((r) => r.dataset.id);
      try {
        await Promise.all(idsNaOrdemNova.map((exId, idx) =>
          api(`/api/treinos/exercicios/${exId}`, { method: 'PUT', body: JSON.stringify({ ordem: idx }) })));
        treino.exercicios.sort((a, b) => idsNaOrdemNova.indexOf(a.id) - idsNaOrdemNova.indexOf(b.id));
      } catch (err) {
        mostrarToast(err.message, true);
        carregarTreinosPerfil();
      }
    });
  });
}

// Visibilidade do treino no portal do aluno (2026-08-15) — ver comentário em
// schema.sql junto de "treinos". Os dois campos abaixo vivem na mesma linha
// do treino ativo, então basta ler treinoAtivoId/treinosCache no momento do
// evento (mesmo padrão dos checkboxes de dias da semana acima).
document.getElementById('treino-visivel-portal').addEventListener('change', async (ev) => {
  const treino = treinosCache.find((t) => t.id === treinoAtivoId);
  if (!treino) return;
  const visivel = ev.target.checked;
  try {
    await api(`/api/treinos/${treino.id}`, { method: 'PUT', body: JSON.stringify({ visivel_portal: visivel }) });
    treino.visivel_portal = visivel;
    mostrarToast(visivel ? 'Treino visível para o aluno no portal.' : 'Treino ocultado do portal do aluno.');
  } catch (err) {
    ev.target.checked = !visivel;
    mostrarToast(err.message, true);
  }
});

async function salvarTreinoDataFim(dataFim) {
  const treino = treinosCache.find((t) => t.id === treinoAtivoId);
  if (!treino) return;
  try {
    await api(`/api/treinos/${treino.id}`, { method: 'PUT', body: JSON.stringify({ data_fim: dataFim || null }) });
    treino.data_fim = dataFim || null;
    mostrarToast(dataFim ? `Treino some do portal do aluno após ${dataFim}.` : 'Sem data de fim — o treino não expira mais sozinho no portal.');
  } catch (err) { mostrarToast(err.message, true); }
}
document.getElementById('treino-data-fim').addEventListener('change', (ev) => salvarTreinoDataFim(ev.target.value));
document.getElementById('btn-limpar-treino-data-fim').addEventListener('click', () => {
  document.getElementById('treino-data-fim').value = '';
  salvarTreinoDataFim('');
});

document.getElementById('btn-novo-treino').addEventListener('click', async () => {
  const nome = prompt('Nome do treino (ex: Treino A):', `Treino ${String.fromCharCode(65 + treinosCache.length)}`);
  if (!nome || !nome.trim()) return;
  try {
    const novo = await api('/api/treinos', {
      method: 'POST',
      body: JSON.stringify({ aluno_id: perfilAtualId, nome: nome.trim(), dias_semana: [] }),
    });
    treinoAtivoId = novo.id;
    await carregarTreinosPerfil();
  } catch (err) { mostrarToast(err.message, true); }
});

document.getElementById('btn-renomear-treino').addEventListener('click', async () => {
  const treino = treinosCache.find((t) => t.id === treinoAtivoId);
  if (!treino) return;
  const novoNome = prompt('Novo nome do treino:', treino.nome);
  if (!novoNome || !novoNome.trim()) return;
  try {
    await api(`/api/treinos/${treino.id}`, { method: 'PUT', body: JSON.stringify({ nome: novoNome.trim() }) });
    await carregarTreinosPerfil();
  } catch (err) { mostrarToast(err.message, true); }
});

document.getElementById('btn-excluir-treino').addEventListener('click', async () => {
  const treino = treinosCache.find((t) => t.id === treinoAtivoId);
  if (!treino) return;
  if (!confirmar(`Excluir o treino "${treino.nome}" e todos os exercícios dele?`)) return;
  try {
    await api(`/api/treinos/${treino.id}`, { method: 'DELETE' });
    treinoAtivoId = null;
    await carregarTreinosPerfil();
  } catch (err) { mostrarToast(err.message, true); }
});

// Ao criar exercícios novos (modo criação), o trainer pode marcar vários da
// biblioteca de uma vez — esse Set guarda os ids marcados entre re-renders da
// lista (ex: ao digitar na busca) pra não perder a seleção.
let bibliotecaMultiSelecionados = new Set();

// Grupo principal + grupos extras (mesmo exercício em mais de um grupamento).
function gruposDoExercicio(ex) {
  return [ex.grupo_muscular].concat(String(ex.outros_grupos || '').split(',')).map((g) => g.trim()).filter(Boolean);
}

function renderizarListaLibMulti(filtro) {
  const box = document.getElementById('exercicio-lib-multi');
  const termo = (filtro || '').trim().toLowerCase();
  const lista = termo
    ? bibliotecaCache.filter((ex) => ex.nome.toLowerCase().includes(termo) || gruposDoExercicio(ex).join(' ').toLowerCase().includes(termo))
    : bibliotecaCache;
  if (!lista.length) { box.innerHTML = '<p style="color:#667085;font-size:13px;margin:4px 0">Nenhum exercício encontrado.</p>'; return; }
  box.innerHTML = lista.map((ex) => `
    <label style="display:flex;align-items:center;gap:8px;padding:4px 0;border-bottom:1px solid #f2f4f7">
      <input type="checkbox" class="exercicio-lib-check" value="${ex.id}" data-nome="${escapeHtml(ex.nome)}" style="width:auto" ${bibliotecaMultiSelecionados.has(ex.id) ? 'checked' : ''} />
      <span style="flex:1">${escapeHtml(ex.nome)}</span>
      <span class="tag">${escapeHtml(gruposDoExercicio(ex).join(' / '))}</span>
    </label>
  `).join('');
  box.querySelectorAll('.exercicio-lib-check').forEach((chk) => {
    chk.addEventListener('change', () => {
      if (chk.checked) bibliotecaMultiSelecionados.add(chk.value); else bibliotecaMultiSelecionados.delete(chk.value);
      aoMudarSelecaoExercicios();
    });
  });
}

function atualizarContadorLibMulti() {
  const n = bibliotecaMultiSelecionados.size;
  document.getElementById('exercicio-multi-contador').textContent = n
    ? `${n} exercício(s) selecionado(s) — método, observação e dica abaixo valem pra todos; séries, repetições, carga e intervalo também, mas dá pra ajustar cada exercício.`
    : '';
}

// Séries/repetições/carga/intervalo (2026-10-05): preenchidos uma vez no bloco
// "valem pra todos" e copiados pra cada exercício marcado; cada linha da lista
// de ajuste individual pode divergir. Um campo que o professor editou à mão
// (valor diferente do geral) fica "manual" e NÃO é mais sobrescrito quando o
// valor geral muda — voltar pro mesmo valor do geral devolve o seguimento.
const CAMPOS_MEDIDA = ['series', 'reps', 'carga', 'intervalo'];
const CHAVE_EXERCICIO_AVULSO = '__avulso__';
let medidasPorExercicio = new Map(); // chave (id da biblioteca | avulso) -> { valores, manuais:Set }

function medidasGerais() {
  const geral = {};
  CAMPOS_MEDIDA.forEach((campo) => { geral[campo] = document.getElementById(`exercicio-todos-${campo}`).value.trim(); });
  return geral;
}

function exerciciosDoModalCriacao() {
  const lista = [...bibliotecaMultiSelecionados].map((idBiblioteca) => {
    const ex = bibliotecaCache.find((e) => e.id === idBiblioteca);
    return { chave: idBiblioteca, nome: ex ? ex.nome : 'Exercício', biblioteca_id: idBiblioteca };
  });
  const nomeManual = document.getElementById('exercicio-nome').value.trim();
  if (nomeManual) lista.push({ chave: CHAVE_EXERCICIO_AVULSO, nome: nomeManual, biblioteca_id: null });
  return lista;
}

function renderizarAjusteIndividual() {
  const itens = exerciciosDoModalCriacao();
  const geral = medidasGerais();
  const chavesAtuais = new Set(itens.map((i) => i.chave));
  [...medidasPorExercicio.keys()].forEach((k) => { if (!chavesAtuais.has(k)) medidasPorExercicio.delete(k); });
  itens.forEach((i) => {
    if (!medidasPorExercicio.has(i.chave)) medidasPorExercicio.set(i.chave, { valores: { ...geral }, manuais: new Set() });
  });

  const area = document.getElementById('exercicio-ajuste-individual');
  const lista = document.getElementById('exercicio-ajuste-lista');
  area.classList.toggle('oculto', itens.length === 0);
  lista.innerHTML = itens.map((i) => {
    const { valores } = medidasPorExercicio.get(i.chave);
    return `
      <div class="exercicio-ajuste-linha" data-chave="${escapeHtml(i.chave)}">
        <span class="exercicio-ajuste-nome" title="${escapeHtml(i.nome)}">${escapeHtml(i.nome)}</span>
        ${CAMPOS_MEDIDA.map((campo) => `<input data-campo="${campo}" value="${escapeHtml(valores[campo])}" aria-label="${campo} — ${escapeHtml(i.nome)}" />`).join('')}
      </div>`;
  }).join('');

  lista.querySelectorAll('.exercicio-ajuste-linha').forEach((linha) => {
    const estado = medidasPorExercicio.get(linha.dataset.chave);
    linha.querySelectorAll('input').forEach((inp) => {
      inp.addEventListener('input', () => {
        const campo = inp.dataset.campo;
        estado.valores[campo] = inp.value.trim();
        if (estado.valores[campo] !== medidasGerais()[campo]) estado.manuais.add(campo); else estado.manuais.delete(campo);
      });
    });
  });
}

function aoMudarSelecaoExercicios() {
  atualizarContadorLibMulti();
  renderizarAjusteIndividual();
}

CAMPOS_MEDIDA.forEach((campo) => {
  document.getElementById(`exercicio-todos-${campo}`).addEventListener('input', (ev) => {
    const novo = ev.target.value.trim();
    medidasPorExercicio.forEach((estado, chave) => {
      if (estado.manuais.has(campo)) return;
      estado.valores[campo] = novo;
      const inp = document.querySelector(`#exercicio-ajuste-lista .exercicio-ajuste-linha[data-chave="${CSS.escape(chave)}"] input[data-campo="${campo}"]`);
      if (inp) inp.value = novo;
    });
  });
});
document.getElementById('exercicio-nome').addEventListener('input', () => {
  if (!document.getElementById('exercicio-modo-criacao').classList.contains('oculto')) renderizarAjusteIndividual();
});

// "3" + "12" -> "3x12". Só um dos dois preenchido: mantém o que foi digitado
// (compatível com quem escreve "4x12" direto no campo de séries).
function comporSeriesReps(series, reps) {
  if (series && reps) return `${series}x${reps}`;
  if (series) return series;
  if (reps) return `${reps} reps`;
  return null;
}

document.getElementById('exercicio-lib-busca').addEventListener('input', (ev) => renderizarListaLibMulti(ev.target.value));

async function abrirFormExercicio(exercicio) {
  document.getElementById('exercicio-id').value = exercicio?.id || '';
  document.getElementById('exercicio-nome').value = exercicio?.exercicio || '';
  document.getElementById('exercicio-series').value = exercicio?.series || '';
  document.getElementById('exercicio-carga').value = exercicio?.carga || '';
  document.getElementById('exercicio-intervalo').value = exercicio?.intervalo || '';
  document.getElementById('exercicio-observacao').value = exercicio?.observacao || '';
  document.getElementById('exercicio-metodo').value = exercicio?.metodo || '';
  document.getElementById('exercicio-dica').value = exercicio?.dica || '';
  document.getElementById('exercicio-video').value = exercicio?.video_url || '';

  const modoEdicao = document.getElementById('exercicio-modo-edicao');
  const modoCriacao = document.getElementById('exercicio-modo-criacao');
  const nomeLabel = document.getElementById('exercicio-nome-label');
  const btnSalvar = document.getElementById('btn-salvar-exercicio-form');
  const titulo = document.getElementById('exercicio-modal-titulo');

  if (exercicio) {
    // Editando um exercício já existente do treino — continua sendo 1 por vez.
    modoEdicao.classList.remove('oculto');
    modoCriacao.classList.add('oculto');
    await popularSelectLibTreino();
    document.getElementById('exercicio-lib-select').value = exercicio.biblioteca_id || '';
    document.getElementById('exercicio-lib-preview').innerHTML = exercicio.video_url ? videoPreviewHtml(exercicio.video_url) : '';
    nomeLabel.textContent = 'Exercício *';
    btnSalvar.textContent = 'Salvar exercício';
    titulo.textContent = `Editar exercício — ${exercicio.exercicio}`;
    document.getElementById('exercicio-medidas-todos').classList.add('oculto');
    document.getElementById('exercicio-medidas-edicao').classList.remove('oculto');
    document.getElementById('exercicio-intervalo-wrap').classList.remove('oculto');
  } else {
    // Adicionando exercício(s) novo(s) — pode marcar vários da biblioteca.
    modoEdicao.classList.add('oculto');
    modoCriacao.classList.remove('oculto');
    bibliotecaMultiSelecionados = new Set();
    medidasPorExercicio = new Map();
    CAMPOS_MEDIDA.forEach((campo) => { document.getElementById(`exercicio-todos-${campo}`).value = ''; });
    document.getElementById('exercicio-medidas-todos').classList.remove('oculto');
    document.getElementById('exercicio-medidas-edicao').classList.add('oculto');
    document.getElementById('exercicio-intervalo-wrap').classList.add('oculto');
    await garantirBibliotecaCarregada();
    document.getElementById('exercicio-lib-busca').value = '';
    renderizarListaLibMulti('');
    aoMudarSelecaoExercicios();
    document.getElementById('exercicio-lib-preview').innerHTML = '';
    nomeLabel.textContent = 'Exercício avulso (opcional se já marcou algum acima)';
    btnSalvar.textContent = 'Salvar exercício(s)';
    titulo.textContent = 'Adicionar exercício';
  }

  await prepararPeriodizacaoNoExercicio(exercicio);
  document.getElementById('modal-exercicio').classList.remove('oculto');
}

document.getElementById('btn-toggle-exercicio').addEventListener('click', () => abrirFormExercicio(null));
document.getElementById('btn-cancelar-exercicio').addEventListener('click', () => {
  document.getElementById('modal-exercicio').classList.add('oculto');
});
document.getElementById('btn-fechar-modal-exercicio').addEventListener('click', () => {
  document.getElementById('modal-exercicio').classList.add('oculto');
});

document.getElementById('form-exercicio').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const id = document.getElementById('exercicio-id').value;
  // Campos comuns a todos (criação e edição). Séries/carga/intervalo são
  // lidos à parte: na edição vêm dos campos do modal, na criação vêm da lista
  // de ajuste individual (ver renderizarAjusteIndividual).
  const metodologia = {
    observacao: document.getElementById('exercicio-observacao').value.trim() || null,
    metodo: document.getElementById('exercicio-metodo').value || null,
    dica: document.getElementById('exercicio-dica').value.trim() || null,
  };
  const nomeManual = document.getElementById('exercicio-nome').value.trim();
  const videoManual = document.getElementById('exercicio-video').value.trim() || null;

  try {
    if (id) {
      // Edição de um único exercício existente — comportamento de sempre.
      if (!nomeManual) { mostrarToast('Informe o nome do exercício.', true); return; }
      const dados = {
        exercicio: nomeManual,
        ...metodologia,
        series: document.getElementById('exercicio-series').value.trim() || null,
        carga: document.getElementById('exercicio-carga').value.trim() || null,
        intervalo: document.getElementById('exercicio-intervalo').value.trim() || null,
        biblioteca_id: document.getElementById('exercicio-lib-select').value || null,
        video_url: videoManual,
      };
      await api(`/api/treinos/exercicios/${id}`, { method: 'PUT', body: JSON.stringify(dados) });
      await salvarPeriodizacaoDoExercicio(id);
      mostrarToast('Exercício salvo.');
    } else {
      // Criação — um ou mais exercícios de uma vez, todos com a mesma metodologia
      // preenchida no formulário. Cada item da biblioteca herda seu próprio
      // vídeo/imagem no backend (herdarMidiaDaBiblioteca), então o campo de
      // vídeo manual só é usado no exercício avulso digitado.
      // Usa o Set persistido (bibliotecaMultiSelecionados), não o DOM: a lista é
      // filtrada pela busca, então um exercício marcado numa busca anterior já
      // não está mais no DOM quando o formulário é enviado — só o Set sobrevive
      // às trocas de filtro (bug real: só o último marcado era salvo).
      const selecionados = exerciciosDoModalCriacao().map((i) => ({
        chave: i.chave,
        exercicio: i.nome,
        biblioteca_id: i.biblioteca_id,
        video_url: i.biblioteca_id ? null : videoManual,
      }));
      if (!selecionados.length) { mostrarToast('Selecione ao menos um exercício da biblioteca ou digite um nome.', true); return; }

      // Séries/reps/carga/intervalo de cada exercício vêm da lista de ajuste
      // individual (que já nasce com os valores gerais e só diverge onde o
      // professor mexeu).
      const geral = medidasGerais();
      for (const { chave, ...item } of selecionados) {
        const v = medidasPorExercicio.get(chave)?.valores || geral;
        await api(`/api/treinos/${treinoAtivoId}/exercicios`, {
          method: 'POST',
          body: JSON.stringify({
            ...item,
            ...metodologia,
            series: comporSeriesReps(v.series, v.reps),
            carga: v.carga || null,
            intervalo: v.intervalo || null,
          }),
        });
      }
      mostrarToast(selecionados.length > 1 ? `${selecionados.length} exercícios salvos.` : 'Exercício salvo.');
    }
    document.getElementById('modal-exercicio').classList.add('oculto');
    await carregarTreinosPerfil();
  } catch (err) { mostrarToast(err.message, true); }
});

// ---------------- Aba Financeiro do perfil (espelha Contas a Receber, filtrado no aluno) ----------------

// Resumo da lateral da aba Financeiro (2026-10-14): mesmos números do "Total / Em atraso"
// da tela Contas a Receber do sistema antigo. Contas canceladas/estornadas não contam.
// Em atraso = ainda não quitada e com vencimento antes de hoje (não depende do job que
// troca pendente->atrasado); mostra só o que FALTA pagar (valor - o já pago parcialmente).
function resumirContasAluno(contas, hoje) {
  const r = {
    total: { qtd: 0, valor: 0 }, pago: { qtd: 0, valor: 0 }, aVencer: { qtd: 0, valor: 0 }, emAtraso: { qtd: 0, valor: 0 },
  };
  contas.forEach((c) => {
    if (c.status === 'cancelado' || c.status === 'estornado') return;
    const valorPago = Number(c.valor_pago_centavos || 0) || (c.status === 'pago' ? c.valor_centavos : 0);
    r.total.qtd += 1;
    r.total.valor += c.valor_centavos;
    r.pago.valor += valorPago;
    if (c.status === 'pago') { r.pago.qtd += 1; return; }
    const restante = Math.max(0, c.valor_centavos - valorPago);
    const venceu = c.vencimento && String(c.vencimento).slice(0, 10) < hoje;
    const alvo = venceu ? r.emAtraso : r.aVencer;
    alvo.qtd += 1;
    alvo.valor += restante;
  });
  return r;
}

function renderizarResumoFinanceiroPerfil(resumo) {
  const campos = { total: 'total', pago: 'pago', aVencer: 'avencer', emAtraso: 'atraso' };
  Object.entries(campos).forEach(([chave, sufixo]) => {
    document.getElementById(`fin-resumo-${sufixo}-qtd`).textContent = resumo ? resumo[chave].qtd : '—';
    document.getElementById(`fin-resumo-${sufixo}-valor`).textContent = resumo ? formatarMoeda(resumo[chave].valor) : '—';
  });
  document.getElementById('fin-resumo-atraso-linha').classList.toggle('atraso-ativo', Boolean(resumo && resumo.emAtraso.qtd > 0));
}

// Status de acesso = a mesma regra que libera a catraca (GET /api/alunos/:id/status-acesso).
// Só informativo: se falhar, mostra "—" e não atrapalha a lista de contas.
async function atualizarStatusAcessoResumoPerfil(alunoId) {
  const valor = document.getElementById('fin-resumo-acesso');
  const motivo = document.getElementById('fin-resumo-acesso-motivo');
  valor.textContent = '…'; valor.className = ''; motivo.textContent = '';
  try {
    const status = await api(`/api/alunos/${alunoId}/status-acesso`);
    if (document.getElementById('perfil-aluno-id').value !== alunoId) return; // trocou de aluno enquanto carregava
    valor.textContent = status.liberado ? 'Liberado' : 'Bloqueado';
    valor.className = status.liberado ? 'liberado' : 'bloqueado';
    motivo.textContent = status.liberado ? '' : (status.motivo || '');
  } catch {
    valor.textContent = '—';
  }
}

async function carregarFinanceiroPerfil() {
  const alunoId = document.getElementById('perfil-aluno-id').value;
  const tbody = document.getElementById('perfil-lista-cobrancas');
  if (!alunoId) { tbody.innerHTML = ''; renderizarResumoFinanceiroPerfil(null); return; }
  atualizarStatusAcessoResumoPerfil(alunoId);
  try {
    const contas = await api(`/api/pagamentos/cobrancas?aluno_id=${alunoId}`);
    tbody.innerHTML = contas.length ? '' : '<tr><td colspan="7">Nenhuma conta encontrada.</td></tr>';
    renderizarResumoFinanceiroPerfil(resumirContasAluno(contas, hojeLocalISO()));
    if (!contas.length) return;
    contas.forEach((c) => {
      const valorPago = Number(c.valor_pago_centavos || 0) || (c.status === 'pago' ? c.valor_centavos : 0);
      const dataPago = c.data_pago_calc || (c.status === 'pago' ? c.pago_em : null);
      const tr = el(`
        <tr>
          <td>${escapeHtml(c.descricao) || '—'}<br>${etiquetaRecorrencia(c.recorrencia)}</td>
          <td>${formatarMoeda(c.valor_centavos)}</td>
          <td>${c.vencimento ? formatarDataOuDataHora(c.vencimento) : '—'}</td>
          <td><span class="badge ${escapeHtml(c.status)}">${escapeHtml(c.status)}</span></td>
          <td>${formatarDataOuDataHora(dataPago)}</td>
          <td>${valorPago > 0 ? formatarMoeda(valorPago) : '—'}</td>
          <td>
            <button class="btn-linha" data-acao="editar">Alterar</button>
            <button class="btn-linha" data-acao="parcelar">Parcelar</button>
            <button class="btn-linha perigo" data-acao="excluir">Excluir</button>
          </td>
        </tr>
      `);
      tr.querySelector('[data-acao="editar"]').addEventListener('click', () => abrirModalConta(c));
      tr.querySelector('[data-acao="parcelar"]').addEventListener('click', () => abrirModalParcelamento({ modo: 'existente', conta: c }));
      tr.querySelector('[data-acao="excluir"]').addEventListener('click', async () => {
        if (!confirmar('Excluir esta conta a receber?')) return;
        try {
          await api(`/api/pagamentos/cobrancas/${c.id}`, { method: 'DELETE' });
          mostrarToast('Conta excluída.');
          carregarFinanceiroPerfil();
        } catch (err) { mostrarToast(err.message, true); }
      });
      tbody.appendChild(tr);
    });
  } catch (err) { mostrarToast(err.message, true); }
}

document.getElementById('btn-toggle-conta-perfil').addEventListener('click', () => {
  document.getElementById('form-conta-perfil').classList.toggle('oculto');
  popularSelectPlanoParaConta(document.getElementById('conta-perfil-plano'));
});
document.getElementById('btn-cancelar-conta-perfil').addEventListener('click', () => {
  document.getElementById('form-conta-perfil').classList.add('oculto');
});

document.getElementById('form-conta-perfil').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  try {
    const vendeu = await tentarVenderProdutoServicoNaConta(
      document.getElementById('conta-perfil-plano'),
      perfilAtualId,
      document.getElementById('conta-perfil-vencimento'),
    );
    if (!vendeu) {
      const dados = {
        aluno_id: perfilAtualId,
        descricao: document.getElementById('conta-perfil-descricao').value.trim() || 'Mensalidade',
        valor_centavos: Math.round(parseFloat(document.getElementById('conta-perfil-valor').value) * 100),
        vencimento: document.getElementById('conta-perfil-vencimento').value || null,
        status: document.getElementById('conta-perfil-status').value,
        // Plano escolhido → o servidor liga a conta na matrícula desse plano (traz o
        // desconto no pagamento e evita o gerador criar a mesma mensalidade de novo).
        plano_id: document.getElementById('conta-perfil-plano').selectedOptions[0]?.dataset.tipo === 'plano'
          ? document.getElementById('conta-perfil-plano').value : null,
      };
      await api('/api/pagamentos/cobrancas', { method: 'POST', body: JSON.stringify(dados) });
    }
    mostrarToast(vendeu ? 'Venda registrada — conta gerada em Contas a Receber.' : 'Conta cadastrada.');
    ev.target.reset();
    document.getElementById('conta-perfil-descricao').value = 'Mensalidade';
    document.getElementById('form-conta-perfil').classList.add('oculto');
    carregarFinanceiroPerfil();
  } catch (err) { mostrarToast(err.message, true); }
});

document.getElementById('btn-nova-conta-parcelada-perfil').addEventListener('click', () => {
  abrirModalParcelamento({ modo: 'novo', alunoIdPreselect: perfilAtualId });
});

document.getElementById('form-perfil-dados').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const dados = {
    nome: document.getElementById('perfil-nome').value.trim(),
    email: document.getElementById('perfil-email').value.trim() || null,
    telefone: document.getElementById('perfil-telefone').value.trim() || null,
    cpf: document.getElementById('perfil-cpf').value.trim() || null,
    data_nascimento: document.getElementById('perfil-nascimento').value || null,
    categoria: document.getElementById('perfil-categoria').value,
    observacoes: document.getElementById('perfil-observacoes').value.trim() || null,
  };
  try {
    const respDados = await api(`/api/alunos/${perfilAtualId}`, { method: 'PUT', body: JSON.stringify(dados) });
    if (rascunhoNovoAlunoId === perfilAtualId) rascunhoNovoAlunoId = null; // confirmado: não é mais rascunho
    avisarSincronizacaoOuSucesso(respDados, 'Dados do aluno atualizados.');
    document.getElementById('perfil-nome-aluno').textContent = `Perfil de ${dados.nome}`;
  } catch (err) { mostrarToast(err.message, true); }
});

// ---------------- Foto de perfil (2026-07-28) ----------------
// Padrão: preenchida sozinha no primeiro cadastro de reconhecimento facial
// do aluno (ver facial-guiado.js/obterFotoRecorte + salvarFaceDescriptor no
// servidor, que só grava se ainda não houver foto). Aqui é o caminho manual
// — enviar uma foto direto no painel sempre substitui a atual.
function atualizarFotoPerfilExibida(fotoUrl) {
  const img = document.getElementById('perfil-foto-preview');
  const placeholder = document.getElementById('perfil-foto-placeholder');
  if (fotoUrl) {
    img.src = fotoUrl;
    img.classList.remove('oculto');
    placeholder.classList.add('oculto');
  } else {
    img.src = '';
    img.classList.add('oculto');
    placeholder.classList.remove('oculto');
  }
}

document.getElementById('btn-perfil-foto-enviar').addEventListener('click', () => {
  document.getElementById('perfil-foto-input').click();
});

document.getElementById('perfil-foto-input').addEventListener('change', async (ev) => {
  const arquivo = ev.target.files[0];
  ev.target.value = ''; // permite escolher o mesmo arquivo de novo depois, se precisar
  if (!arquivo) return;
  if (!arquivo.type.startsWith('image/')) {
    mostrarToast('Escolha um arquivo de imagem.', true);
    return;
  }
  try {
    // Redimensiona/comprime no navegador antes de mandar (mesmo padrão da
    // foto capturada no reconhecimento facial — ver obterFotoRecorte em
    // facial-guiado.js) — evita gravar fotos gigantes no banco.
    const bitmap = await createImageBitmap(arquivo);
    const lado = Math.min(bitmap.width, bitmap.height);
    const origemX = (bitmap.width - lado) / 2;
    const origemY = (bitmap.height - lado) / 2;
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 320;
    canvas.getContext('2d').drawImage(bitmap, origemX, origemY, lado, lado, 0, 0, 320, 320);
    const fotoDataUrl = canvas.toDataURL('image/jpeg', 0.85);

    await api(`/api/alunos/${perfilAtualId}/foto`, { method: 'PATCH', body: JSON.stringify({ foto_url: fotoDataUrl }) });
    atualizarFotoPerfilExibida(fotoDataUrl);
    mostrarToast('Foto atualizada.');
  } catch (err) { mostrarToast(err.message, true); }
});

document.getElementById('btn-perfil-foto-remover').addEventListener('click', async () => {
  if (!confirmar('Remover a foto de perfil deste aluno?')) return;
  try {
    await api(`/api/alunos/${perfilAtualId}/foto`, { method: 'PATCH', body: JSON.stringify({ foto_url: null }) });
    atualizarFotoPerfilExibida(null);
    mostrarToast('Foto removida.');
  } catch (err) { mostrarToast(err.message, true); }
});

document.getElementById('btn-excluir-aluno').addEventListener('click', async () => {
  const nome = document.getElementById('perfil-nome').value;
  if (!confirmar(`Excluir o aluno "${nome}"? Isso também remove matrículas, agendamentos e cobranças dele. Esta ação não pode ser desfeita.`)) return;
  try {
    await api(`/api/alunos/${perfilAtualId}`, { method: 'DELETE' });
    mostrarToast('Aluno excluído.');
    voltarParaAlunos();
  } catch (err) { mostrarToast(err.message, true); }
});

// Status do aluno também editável direto no perfil (2026-09-14) — antes só
// dava pra mudar pela lista de Alunos; mesmo endpoint e mesmas opções do
// <select data-acao="status"> de lá.
document.getElementById('perfil-status').addEventListener('change', async (ev) => {
  const novoStatus = ev.target.value;
  const statusAnterior = perfilAtualAlunoCache?.status || 'ativo';
  try {
    await api(`/api/alunos/${perfilAtualId}/status`, { method: 'PATCH', body: JSON.stringify({ status: novoStatus }) });
    if (perfilAtualAlunoCache) perfilAtualAlunoCache.status = novoStatus;
    mostrarToast('Status atualizado.');
  } catch (err) {
    ev.target.value = statusAnterior;
    mostrarToast(err.message, true);
  }
});

document.getElementById('form-biometria').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const biometriaId = document.getElementById('perfil-biometria-id').value.trim();
  if (!biometriaId) return mostrarToast('Informe o ID biométrico retornado pelo leitor.', true);
  try {
    await api(`/api/alunos/${perfilAtualId}/biometria`, { method: 'PATCH', body: JSON.stringify({ biometria_id: biometriaId }) });
    mostrarToast('ID biométrico salvo.');
  } catch (err) { mostrarToast(err.message, true); }
});

document.getElementById('btn-remover-biometria').addEventListener('click', async () => {
  try {
    await api(`/api/alunos/${perfilAtualId}/biometria`, { method: 'DELETE' });
    document.getElementById('perfil-biometria-id').value = '';
    mostrarToast('Cadastro biométrico removido.');
  } catch (err) { mostrarToast(err.message, true); }
});

// "Excluir biometria da catraca": diferente do botão acima — manda a catraca
// apagar o(s) dedo(s) cadastrado(s) de verdade (comando ativo pro painel web
// dela), não só o campo aqui no sistema. Útil pra recomeçar um cadastro que
// deu errado ou parou de reconhecer o dedo.
document.getElementById('btn-excluir-biometria-catraca').addEventListener('click', async () => {
  const biometriaId = document.getElementById('perfil-biometria-id').value.trim();
  if (!biometriaId) return mostrarToast('Este aluno não tem ID biométrico salvo.', true);
  if (!confirmar(`Excluir a biometria cadastrada na catraca (matrícula ${biometriaId})? Isso apaga o(s) dedo(s) de verdade no equipamento — não dá pra desfazer, só cadastrar de novo depois.`)) return;
  const btn = document.getElementById('btn-excluir-biometria-catraca');
  const status = document.getElementById('status-captura-biometria');
  btn.disabled = true;
  status.textContent = 'Excluindo biometria na catraca...';
  try {
    const resultado = await api(`/api/alunos/${perfilAtualId}/biometria/catraca`, { method: 'DELETE' });
    if (resultado.sucesso) document.getElementById('perfil-biometria-id').value = '';
    status.textContent = resultado.mensagem || (resultado.sucesso ? 'Biometria excluída.' : 'Não foi possível excluir.');
    mostrarToast(resultado.sucesso ? 'Biometria excluída da catraca.' : (resultado.mensagem || 'Falha ao excluir.'), !resultado.sucesso);
  } catch (err) {
    status.textContent = '';
    mostrarToast(err.message, true);
  } finally {
    btn.disabled = false;
  }
});

// "Capturar pela catraca": pede pro agente local aguardar a próxima leitura de
// digital na catraca (só funciona se BIOMETRIA_CATRACA_ATIVA=true no agente-local
// e ele estiver conectado) e preenche o campo com o id lido — não salva sozinho,
// o admin ainda confirma clicando em "Salvar ID biométrico" depois de conferir.
document.getElementById('btn-capturar-biometria-catraca').addEventListener('click', async () => {
  const btn = document.getElementById('btn-capturar-biometria-catraca');
  const status = document.getElementById('status-captura-biometria');
  btn.disabled = true;
  status.textContent = 'Aguardando leitura... peça pro aluno tocar o dedo no leitor da catraca agora (até 25s).';
  try {
    const resultado = await api('/api/alunos/biometria/capturar-catraca', { method: 'POST', body: JSON.stringify({}) });
    document.getElementById('perfil-biometria-id').value = resultado.biometria_id;
    status.textContent = `Leitura capturada: ${resultado.biometria_id}. Confira e clique em "Salvar ID biométrico".`;
  } catch (err) {
    status.textContent = '';
    mostrarToast(err.message, true);
  } finally {
    btn.disabled = false;
  }
});

// "Cadastrar biometria na catraca": diferente do botão acima, manda a
// catraca aprender um dedo NOVO agora (comando ativo pro painel web dela) —
// não precisa que a digital já exista fisicamente cadastrada em lugar
// nenhum antes. Cobre os dois casos sozinho, sem o admin precisar escolher:
// se o aluno já tem um ID biométrico salvo, só captura nele; se não tem, o
// backend cria o cadastro na catraca automaticamente (próxima matrícula
// livre) antes de capturar, e preenche o campo sozinho no final.
document.getElementById('btn-cadastrar-nova-biometria').addEventListener('click', async () => {
  const btn = document.getElementById('btn-cadastrar-nova-biometria');
  const status = document.getElementById('status-captura-biometria');
  const jaTinhaId = Boolean(document.getElementById('perfil-biometria-id').value.trim());
  btn.disabled = true;
  status.textContent = jaTinhaId
    ? 'Comando enviado pra catraca... peça pro aluno aproximar o dedo do leitor agora (até 45s).'
    : 'Criando cadastro novo na catraca e enviando comando de captura... peça pro aluno aproximar o dedo do leitor agora (até 45s).';
  try {
    const resultado = await api(`/api/alunos/${perfilAtualId}/biometria/cadastrar-nova`, { method: 'POST', body: JSON.stringify({}) });
    if (resultado.biometria_id) document.getElementById('perfil-biometria-id').value = resultado.biometria_id;
    status.textContent = resultado.mensagem || (resultado.sucesso ? 'Digital cadastrada com sucesso.' : 'Não foi possível confirmar o cadastro.');
    mostrarToast(resultado.sucesso ? 'Biometria cadastrada na catraca.' : (resultado.mensagem || 'Falha ao cadastrar.'), !resultado.sucesso);
  } catch (err) {
    status.textContent = '';
    mostrarToast(err.message, true);
  } finally {
    btn.disabled = false;
  }
});

async function copiarParaClipboard(texto) {
  try {
    await navigator.clipboard.writeText(texto);
    mostrarToast('Link copiado para a área de transferência.');
  } catch {
    mostrarToast('Link gerado (copie manualmente do campo).');
  }
}

document.getElementById('btn-gerar-link-acesso').addEventListener('click', async () => {
  try {
    const resp = await api(`/api/alunos/${perfilAtualId}/codigo-acesso`, { method: 'PATCH' });
    const link = `${window.location.origin}/meu-acesso.html?codigo=${resp.codigo_acesso}`;
    document.getElementById('perfil-link-acesso').value = link;
    await copiarParaClipboard(link);
  } catch (err) { mostrarToast(err.message, true); }
});

document.getElementById('btn-regenerar-link-acesso').addEventListener('click', async () => {
  if (!confirmar('Gerar um novo link invalida o QR/link antigo do aluno. Continuar?')) return;
  try {
    const resp = await api(`/api/alunos/${perfilAtualId}/codigo-acesso?regenerar=1`, { method: 'PATCH' });
    const link = `${window.location.origin}/meu-acesso.html?codigo=${resp.codigo_acesso}`;
    document.getElementById('perfil-link-acesso').value = link;
    await copiarParaClipboard(link);
  } catch (err) { mostrarToast(err.message, true); }
});

document.getElementById('btn-remover-face').addEventListener('click', async () => {
  if (!confirmar('Remover o reconhecimento facial cadastrado deste aluno?')) return;
  try {
    await api(`/api/alunos/${perfilAtualId}/face`, { method: 'DELETE' });
    mostrarToast('Reconhecimento facial removido.');
    atualizarInfoAmostrasFace(perfilAtualId, false);
  } catch (err) { mostrarToast(err.message, true); }
});

// Aprendizado facial (2026-10-07): o sistema guarda até N amostras do rosto do aluno
// vindas de acessos reais no totem (ver faceGaleria.service.js). Aqui só mostra a
// contagem e deixa zerar, caso o reconhecimento comece a errar.
async function atualizarInfoAmostrasFace(alunoId, temRosto) {
  const info = document.getElementById('info-amostras-face');
  const btn = document.getElementById('btn-zerar-amostras-face');
  info.textContent = '';
  btn.classList.add('oculto');
  if (!temRosto) return;
  try {
    const r = await api(`/api/alunos/${alunoId}/face/amostras`);
    if (alunoId !== perfilAtualId) return; // trocou de aluno enquanto carregava
    info.textContent = r.aprendizado_ativo
      ? `Reconhecimento aprendido: ${r.quantidade} de ${r.maximo} amostras (o sistema guarda variações do rosto nos acessos pelo totem).`
      : 'Aprendizado automático do reconhecimento facial está desativado.';
    btn.classList.toggle('oculto', r.quantidade === 0);
  } catch { /* só informativo */ }
}

document.getElementById('btn-zerar-amostras-face').addEventListener('click', async () => {
  if (!confirmar('Esquecer o que o sistema aprendeu do rosto deste aluno nos acessos? Volta a valer só o rosto do cadastro.')) return;
  try {
    await api(`/api/alunos/${perfilAtualId}/face/amostras`, { method: 'DELETE' });
    mostrarToast('Rosto aprendido zerado.');
    atualizarInfoAmostrasFace(perfilAtualId, true);
  } catch (err) { mostrarToast(err.message, true); }
});

// ---------------- Cadastro facial guiado direto pelo painel (câmera do PC) ----------------
// 2026-08-04: antes era um cadastro de clique único (sem liveness — virava só
// de frente, sem virar pros lados/levantar-abaixar o queixo), divergente do
// totem/portal/cadastro pelo celular. Passa a usar o MESMO mecanismo guiado
// compartilhado (executarCadastroFacialGuiado, ver facial-guiado.js — já
// carregado nesta página) — pedido explícito do dono do sistema.

let streamCameraPerfil = null;
// 2026-08-04: frontal/traseira — ver btn-trocar-camera-perfil abaixo (pedido
// explícito pra poder cadastrar o rosto do aluno usando a câmera traseira do
// celular/tablet, mais fácil de mirar do que virar a tela pra frontal).
// 2026-10-06: a traseira passou a ser o PADRÃO toda vez que a câmera abre
// (pedido do dono). 'environment' é só preferência — num PC com webcam única
// o navegador usa a webcam normalmente.
const FACING_MODE_PADRAO_PERFIL = 'environment';
let facingModePerfilAtual = FACING_MODE_PADRAO_PERFIL;
let cadastroFacialPerfilAtual = null; // { cancelar } do cadastro guiado em andamento
let abrindoCameraPerfil = false;

async function iniciarCameraPerfil(video) {
  // 2026-07-22: sem constraints, alguns notebooks escolhem uma resolução
  // baixa/instável (mesma classe de problema já visto na câmera do totem) —
  // pede um mínimo razoável, sem forçar proporção exata (ver comentário
  // equivalente em terminal.js/iniciarCamera).
  streamCameraPerfil = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facingModePerfilAtual, width: { ideal: 1280 } } });
  video.srcObject = streamCameraPerfil;
  // Só a câmera frontal tem o efeito "espelho". Usa o que o aparelho REALMENTE
  // abriu (pode divergir do pedido): se não informar, webcam de PC espelha e
  // celular (traseira) não.
  const facingReal = streamCameraPerfil.getVideoTracks()[0]?.getSettings?.().facingMode;
  const ehCelular = /Android|iPhone|iPad|Mobi/i.test(navigator.userAgent);
  const espelhar = facingReal ? facingReal === 'user' : !ehCelular;
  video.style.transform = espelhar ? 'scaleX(-1)' : 'none';
  await video.play().catch(() => {}); // autoplay já cobre a maioria dos casos; isso só garante antes de liberar o botão
}

function pararCameraPerfil() {
  // Interrompe o cadastro guiado em andamento (se houver) — senão o laço dele
  // continua rodando em segundo plano e estraga o cadastro seguinte (ver
  // `cancelado` em facial-guiado.js).
  if (cadastroFacialPerfilAtual) {
    cadastroFacialPerfilAtual.cancelar();
    cadastroFacialPerfilAtual = null;
  }
  if (streamCameraPerfil) {
    streamCameraPerfil.getTracks().forEach((t) => t.stop());
    streamCameraPerfil = null;
  }
  facingModePerfilAtual = FACING_MODE_PADRAO_PERFIL;
  const video = document.getElementById('video-facial-perfil');
  video.srcObject = null;
  document.getElementById('video-wrap-facial-perfil').classList.add('oculto');
  document.getElementById('dica-facial-perfil').classList.add('oculto');
  document.getElementById('progresso-wrap-facial-perfil').classList.add('oculto');
  document.getElementById('btn-abrir-camera-perfil').classList.remove('oculto');
  document.getElementById('btn-cancelar-camera-perfil').classList.add('oculto');
  document.getElementById('status-facial-perfil').textContent = '';
}

document.getElementById('btn-abrir-camera-perfil').addEventListener('click', async () => {
  // Toque duplo no celular disparava dois cadastros guiados ao mesmo tempo
  // (o botão só some depois de carregar os modelos e abrir a câmera).
  if (abrindoCameraPerfil || cadastroFacialPerfilAtual) return;
  abrindoCameraPerfil = true;
  const status = document.getElementById('status-facial-perfil');
  const video = document.getElementById('video-facial-perfil');
  try {
    try {
      status.textContent = 'Carregando modelos e abrindo câmera...';
      await carregarModelosFaciais();
      await iniciarCameraPerfil(video);
    } catch (err) {
      status.textContent = `Não foi possível abrir a câmera: ${err.message}`;
      return;
    }

    document.getElementById('video-wrap-facial-perfil').classList.remove('oculto');
    document.getElementById('dica-facial-perfil').classList.remove('oculto');
    document.getElementById('progresso-wrap-facial-perfil').classList.remove('oculto');
    document.getElementById('btn-abrir-camera-perfil').classList.add('oculto');
    document.getElementById('btn-cancelar-camera-perfil').classList.remove('oculto');

    const alunoDoCadastro = perfilAtualId; // se o admin trocar de aluno no meio, o rosto vai pro aluno certo
    cadastroFacialPerfilAtual = await executarCadastroFacialGuiado({
      video,
      statusEl: status,
      enviarDescritor: async (descriptor, foto) => {
        pararCameraPerfil();
        await api(`/api/alunos/${alunoDoCadastro}/face`, {
          method: 'PUT',
          body: JSON.stringify({ descriptor, foto }),
        });
        mostrarToast('Rosto cadastrado com sucesso.');
        if (foto && alunoDoCadastro === perfilAtualId) {
          atualizarFotoPerfilExibida(foto); // já mostra a foto nova; o recarregamento abaixo confirma o que ficou salvo
          carregarPerfilAluno();
        }
      },
    });
  } finally {
    abrindoCameraPerfil = false;
  }
});

document.getElementById('btn-cancelar-camera-perfil').addEventListener('click', pararCameraPerfil);

document.getElementById('btn-trocar-camera-perfil').addEventListener('click', async () => {
  const video = document.getElementById('video-facial-perfil');
  if (streamCameraPerfil) { streamCameraPerfil.getTracks().forEach((t) => t.stop()); streamCameraPerfil = null; }
  facingModePerfilAtual = facingModePerfilAtual === 'user' ? 'environment' : 'user';
  try {
    await iniciarCameraPerfil(video);
  } catch (err) {
    // Sem a câmera pedida (ex.: PC sem traseira) — volta pra frontal em vez
    // de deixar a tela sem imagem nenhuma.
    facingModePerfilAtual = 'user';
    await iniciarCameraPerfil(video);
  }
});

document.getElementById('form-anamnese').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const dados = {
    peso_kg: document.getElementById('anamnese-peso').value ? Number(document.getElementById('anamnese-peso').value) : null,
    altura_cm: document.getElementById('anamnese-altura').value ? Number(document.getElementById('anamnese-altura').value) : null,
    historico_saude: document.getElementById('anamnese-historico').value.trim() || null,
    restricoes: document.getElementById('anamnese-restricoes').value.trim() || null,
    observacoes_medicas: document.getElementById('anamnese-observacoes').value.trim() || null,
  };
  try {
    await api(`/api/alunos/${perfilAtualId}/anamnese`, { method: 'PUT', body: JSON.stringify(dados) });
    mostrarToast('Anamnese salva.');
  } catch (err) { mostrarToast(err.message, true); }
});

// Idade recalculada ao vivo: no cadastro/edição do aluno (a partir da própria
// data de nascimento) e na nova avaliação (a partir da data de nascimento do
// aluno já carregado no perfil + a data da avaliação, que pode ser diferente
// de hoje — registra a idade que a pessoa tinha NAQUELA data, não a de hoje).
document.getElementById('aluno-nascimento').addEventListener('input', () => atualizarCampoIdade('aluno-idade', 'aluno-nascimento'));
document.getElementById('perfil-nascimento').addEventListener('input', () => {
  atualizarCampoIdade('perfil-idade', 'perfil-nascimento');
  atualizarCampoIdade('avaliacao-idade', 'perfil-nascimento', 'avaliacao-data');
});
document.getElementById('avaliacao-data').addEventListener('input', () => atualizarCampoIdade('avaliacao-idade', 'perfil-nascimento', 'avaliacao-data'));

document.getElementById('form-avaliacao').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const numOuNull = (id) => (document.getElementById(id).value ? Number(document.getElementById(id).value) : null);
  const dados = {
    data_avaliacao: document.getElementById('avaliacao-data').value,
    idade: numOuNull('avaliacao-idade'),
    peso_kg: numOuNull('avaliacao-peso'),
    altura_cm: numOuNull('avaliacao-altura'),
    percentual_gordura: numOuNull('avaliacao-gordura'),
    medida_cintura_cm: numOuNull('avaliacao-cintura'),
    medida_quadril_cm: numOuNull('avaliacao-quadril'),
    medida_peito_cm: numOuNull('avaliacao-peito'),
    medida_braco_cm: numOuNull('avaliacao-braco'),
    medida_coxa_cm: numOuNull('avaliacao-coxa'),
    objetivo: document.getElementById('avaliacao-objetivo').value.trim() || null,
    observacoes: document.getElementById('avaliacao-observacoes').value.trim() || null,
  };
  try {
    await api(`/api/alunos/${perfilAtualId}/avaliacoes`, { method: 'POST', body: JSON.stringify(dados) });
    mostrarToast('Avaliação registrada.');
    ev.target.reset();
    carregarPerfilAluno();
  } catch (err) { mostrarToast(err.message, true); }
});

// ---------------- CONTAS A PAGAR (2026-07-28) ----------------
// Despesas da própria academia — espelha Contas a Receber, só que do lado de
// saída do caixa. Ver src/routes/contasPagar.routes.js.

document.querySelectorAll('.cp-tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    trocarAbaContasPagar(btn.dataset.cpTab);
    if (btn.dataset.cpTab === 'balanco') carregarBalanco();
  });
});

function trocarAbaContasPagar(nome) {
  document.querySelectorAll('.cp-tab-btn').forEach((b) => b.classList.toggle('ativo', b.dataset.cpTab === nome));
  document.querySelectorAll('.cp-tab-painel').forEach((p) => p.classList.toggle('oculto', p.dataset.cpTabPainel !== nome));
}

async function carregarSecaoContasPagar() {
  trocarAbaContasPagar('contas');
  await buscarContasPagar();
}

async function buscarContasPagar() {
  try {
    const params = new URLSearchParams();
    const vencDe = document.getElementById('cp-vencimento-de').value;
    const vencAte = document.getElementById('cp-vencimento-ate').value;
    const pagoDe = document.getElementById('cp-pago-de').value;
    const pagoAte = document.getElementById('cp-pago-ate').value;
    const busca = document.getElementById('cp-busca').value.trim();
    const status = document.getElementById('cp-status').value;
    if (vencDe) params.set('vencimento_de', vencDe);
    if (vencAte) params.set('vencimento_ate', vencAte);
    if (pagoDe) params.set('pago_de', pagoDe);
    if (pagoAte) params.set('pago_ate', pagoAte);
    if (busca) params.set('busca', busca);
    if (status) params.set('status', status);

    const contas = await api(`/api/contas-pagar${params.toString() ? '?' + params.toString() : ''}`);
    const tbody = document.getElementById('cp-lista');
    tbody.innerHTML = contas.length ? '' : '<tr><td colspan="8">Nenhuma conta encontrada.</td></tr>';
    let totalValor = 0;
    let totalPago = 0;
    contas.forEach((c) => {
      totalValor += c.valor_centavos;
      totalPago += c.valor_pago_centavos || 0;
      const tr = el(`
        <tr>
          <td>${escapeHtml(c.credor)}</td>
          <td>${escapeHtml(c.descricao) || '—'}</td>
          <td>${formatarMoeda(c.valor_centavos)}</td>
          <td>${c.vencimento ? formatarDataOuDataHora(c.vencimento) : '—'}</td>
          <td><span class="badge ${escapeHtml(c.status)}">${escapeHtml(c.status)}</span></td>
          <td>${c.pago_em ? formatarDataOuDataHora(c.pago_em) : '—'}</td>
          <td>${c.valor_pago_centavos ? formatarMoeda(c.valor_pago_centavos) : '—'}</td>
          <td><button class="btn-linha" data-acao="editar">Alterar</button></td>
        </tr>
      `);
      tr.querySelector('[data-acao="editar"]').addEventListener('click', () => abrirModalContaPagar(c));
      tbody.appendChild(tr);
    });
    document.getElementById('cp-total').textContent = contas.length
      ? `${contas.length} conta(s) — total ${formatarMoeda(totalValor)}, pago ${formatarMoeda(totalPago)}`
      : '';
  } catch (err) { mostrarToast(err.message, true); }
}
document.getElementById('btn-cp-buscar').addEventListener('click', buscarContasPagar);

// ---- Modal Conta a Pagar (incluir/editar) ----
let contaPagarEmEdicaoId = null;
let contaPagarStatusAtual = null;

function abrirModalContaPagar(conta = null) {
  contaPagarEmEdicaoId = conta?.id || null;
  document.getElementById('mcp-titulo').textContent = conta ? 'Editar conta a pagar' : 'Nova conta a pagar';
  document.getElementById('mcp-id').value = conta?.id || '';
  document.getElementById('mcp-credor').value = conta?.credor || '';
  document.getElementById('mcp-descricao').value = conta?.descricao || '';
  document.getElementById('mcp-valor').value = conta ? (conta.valor_centavos / 100).toFixed(2) : '';
  document.getElementById('mcp-vencimento').value = conta?.vencimento || '';
  document.getElementById('mcp-forma-pagamento').value = conta?.forma_pagamento || '';
  // Data considerada no Balanço (ver GET /relatorio/balanco) — se a conta já
  // tem um pagamento registrado, mostra a data dele (editável, pra corrigir);
  // senão já vem preenchida com hoje, pronta pro clique em "Marcar como paga".
  document.getElementById('mcp-pago-em').value = conta?.pago_em ? conta.pago_em.slice(0, 10) : hojeLocalISO();

  const badge = document.getElementById('mcp-status-badge');
  const status = conta?.status || 'pendente';
  contaPagarStatusAtual = status;
  badge.textContent = status;
  badge.className = `badge ${status}`;
  document.getElementById('btn-mcp-marcar-paga').classList.toggle('oculto', !conta || status === 'pago' || status === 'cancelado');
  document.getElementById('btn-mcp-marcar-pendente').classList.toggle('oculto', !conta || status !== 'pago');
  document.getElementById('btn-mcp-excluir').classList.toggle('oculto', !conta);

  document.getElementById('modal-conta-pagar').classList.remove('oculto');
}
document.getElementById('btn-mcp-pago-hoje').addEventListener('click', () => {
  document.getElementById('mcp-pago-em').value = hojeLocalISO();
});
document.getElementById('btn-nova-conta-pagar').addEventListener('click', () => abrirModalContaPagar(null));
document.getElementById('btn-fechar-modal-conta-pagar').addEventListener('click', () => {
  document.getElementById('modal-conta-pagar').classList.add('oculto');
});

document.getElementById('form-modal-conta-pagar').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const dados = {
    credor: document.getElementById('mcp-credor').value.trim(),
    descricao: document.getElementById('mcp-descricao').value.trim() || null,
    valor_centavos: Math.round(Number(document.getElementById('mcp-valor').value) * 100),
    vencimento: document.getElementById('mcp-vencimento').value || null,
    forma_pagamento: document.getElementById('mcp-forma-pagamento').value || null,
  };
  // Só manda pago_em aqui se a conta já está paga (permite corrigir a data de
  // um pagamento já registrado) — pra conta ainda pendente, a data só é
  // gravada mesmo no clique em "Marcar como paga" abaixo.
  if (contaPagarStatusAtual === 'pago') {
    dados.pago_em = document.getElementById('mcp-pago-em').value || null;
  }
  try {
    if (contaPagarEmEdicaoId) {
      await api(`/api/contas-pagar/${contaPagarEmEdicaoId}`, { method: 'PUT', body: JSON.stringify(dados) });
      mostrarToast('Conta atualizada.');
    } else {
      await api('/api/contas-pagar', { method: 'POST', body: JSON.stringify(dados) });
      mostrarToast('Conta incluída.');
    }
    document.getElementById('modal-conta-pagar').classList.add('oculto');
    buscarContasPagar();
  } catch (err) { mostrarToast(err.message, true); }
});

document.getElementById('btn-mcp-marcar-paga').addEventListener('click', async () => {
  try {
    const pagoEm = document.getElementById('mcp-pago-em').value || hojeLocalISO();
    await api(`/api/contas-pagar/${contaPagarEmEdicaoId}`, { method: 'PUT', body: JSON.stringify({ status: 'pago', forma_pagamento: document.getElementById('mcp-forma-pagamento').value || null, pago_em: pagoEm }) });
    mostrarToast('Conta marcada como paga.');
    document.getElementById('modal-conta-pagar').classList.add('oculto');
    buscarContasPagar();
  } catch (err) { mostrarToast(err.message, true); }
});

document.getElementById('btn-mcp-marcar-pendente').addEventListener('click', async () => {
  try {
    await api(`/api/contas-pagar/${contaPagarEmEdicaoId}`, { method: 'PUT', body: JSON.stringify({ status: 'pendente' }) });
    mostrarToast('Conta marcada como pendente.');
    document.getElementById('modal-conta-pagar').classList.add('oculto');
    buscarContasPagar();
  } catch (err) { mostrarToast(err.message, true); }
});

document.getElementById('btn-mcp-excluir').addEventListener('click', async () => {
  if (!confirmar('Excluir esta conta a pagar? Esta ação não pode ser desfeita.')) return;
  try {
    await api(`/api/contas-pagar/${contaPagarEmEdicaoId}`, { method: 'DELETE' });
    mostrarToast('Conta excluída.');
    document.getElementById('modal-conta-pagar').classList.add('oculto');
    buscarContasPagar();
  } catch (err) { mostrarToast(err.message, true); }
});

// ---- Balanço ----
async function carregarBalanco() {
  try {
    if (!document.getElementById('bal-de').value) {
      const hoje = hojeLocalISO();
      document.getElementById('bal-de').value = `${hoje.slice(0, 7)}-01`;
      document.getElementById('bal-ate').value = hoje;
    }

    const saldoInicial = await api('/api/contas-pagar/saldo-inicial');
    document.getElementById('bal-saldo-inicial').value = (saldoInicial.saldo_inicial_centavos / 100).toFixed(2);
    document.getElementById('bal-saldo-inicial-data').value = saldoInicial.saldo_inicial_data || hojeLocalISO();
    document.getElementById('bal-saldo-inicial-exibicao').textContent = formatarMoeda(saldoInicial.saldo_inicial_centavos)
      + (saldoInicial.saldo_inicial_data ? ` (em ${formatarDataOuDataHora(saldoInicial.saldo_inicial_data)})` : '');

    const de = document.getElementById('bal-de').value;
    const ate = document.getElementById('bal-ate').value;
    const params = new URLSearchParams();
    if (de) params.set('de', de);
    if (ate) params.set('ate', ate);
    const bal = await api(`/api/contas-pagar/relatorio/balanco?${params.toString()}`);

    document.getElementById('bal-saldo-atual').textContent = formatarMoeda(bal.saldo_atual_centavos);
    document.getElementById('bal-saldo-atual-label').textContent = `Saldo em ${formatarDataOuDataHora(bal.periodo.ate)}`;
    document.getElementById('bal-recebido-periodo').textContent = formatarMoeda(bal.recebido_periodo_centavos);
    document.getElementById('bal-pago-periodo').textContent = formatarMoeda(bal.pago_periodo_centavos);
    document.getElementById('bal-resultado-periodo').textContent = formatarMoeda(bal.resultado_periodo_centavos);
    document.getElementById('bal-previsto-receber').textContent = formatarMoeda(bal.previsto_receber_centavos);
    document.getElementById('bal-previsto-pagar').textContent = formatarMoeda(bal.previsto_pagar_centavos);
    document.getElementById('bal-saldo-projetado').textContent = formatarMoeda(bal.saldo_projetado_centavos);
  } catch (err) { mostrarToast(err.message, true); }
}
document.getElementById('btn-bal-buscar').addEventListener('click', carregarBalanco);

document.getElementById('btn-bal-salvar-saldo-inicial').addEventListener('click', async () => {
  const valor = document.getElementById('bal-saldo-inicial').value;
  const data = document.getElementById('bal-saldo-inicial-data').value;
  if (!data) { mostrarToast('Escolha a data de referência do saldo inicial.', true); return; }
  try {
    await api('/api/contas-pagar/saldo-inicial', {
      method: 'PUT',
      body: JSON.stringify({ saldo_inicial_centavos: Math.round(Number(valor || 0) * 100), saldo_inicial_data: data }),
    });
    mostrarToast('Saldo inicial salvo.');
    carregarBalanco();
  } catch (err) { mostrarToast(err.message, true); }
});

// ---------------- PLANOS ----------------

async function carregarPlanos() {
  try {
    const todos = document.getElementById('chk-planos-todos').checked;
    const planos = await api(`/api/planos${todos ? '?todos=1' : ''}`);
    const tbody = document.getElementById('lista-planos');
    tbody.innerHTML = '';
    planos.forEach((plano) => {
      const tr = el(`
        <tr>
          <td>${escapeHtml(plano.nome)}</td>
          <td>${escapeHtml(plano.tipo)}</td>
          <td>${formatarMoeda(plano.valor_centavos)}</td>
          <td>${plano.duracao_dias ? plano.duracao_dias + ' dias' : '—'}</td>
          <td>${formatarDescontoPlano(plano)}</td>
          <td><span class="badge ${plano.ativo ? 'ativo' : 'inativo'}">${plano.ativo ? 'ativo' : 'desativado'}</span></td>
          <td>
            <button class="btn-linha" data-acao="editar">Editar</button>
            <button class="btn-linha" data-acao="alternar">${plano.ativo ? 'Desativar' : 'Reativar'}</button>
            <button class="btn-linha perigo" data-acao="excluir">Excluir</button>
          </td>
        </tr>
      `);
      tr.querySelector('[data-acao="editar"]').addEventListener('click', () => abrirFormPlano(plano));
      tr.querySelector('[data-acao="alternar"]').addEventListener('click', async () => {
        try {
          await api(`/api/planos/${plano.id}/${plano.ativo ? 'desativar' : 'reativar'}`, { method: 'PATCH' });
          mostrarToast(plano.ativo ? 'Plano desativado.' : 'Plano reativado.');
          carregarPlanos();
        } catch (err) { mostrarToast(err.message, true); }
      });
      tr.querySelector('[data-acao="excluir"]').addEventListener('click', async () => {
        if (!confirmar(`Excluir o plano "${plano.nome}" definitivamente?`)) return;
        try {
          await api(`/api/planos/${plano.id}`, { method: 'DELETE' });
          mostrarToast('Plano excluído.');
          carregarPlanos();
        } catch (err) { mostrarToast(err.message, true); }
      });
      tbody.appendChild(tr);
    });

    await popularSelectAlunos(document.getElementById('matricula-aluno'));
    popularSelectPlanos(document.getElementById('matricula-plano'), planos.filter((p) => p.ativo));
    await carregarMatriculas();
  } catch (err) { mostrarToast(err.message, true); }
}

document.getElementById('chk-planos-todos').addEventListener('change', carregarPlanos);

const ROTULOS_FORMA_PAGAMENTO_PLANO = {
  dinheiro: 'dinheiro', pix: 'Pix', cartao_credito: 'cartão de crédito', cartao_debito: 'cartão de débito',
  transferencia: 'transferência', boleto: 'boleto', outro: 'outra forma',
};

function formatarDescontoPlano(plano) {
  if (!plano.desconto_tipo) return '—';
  const forma = escapeHtml(ROTULOS_FORMA_PAGAMENTO_PLANO[plano.desconto_forma_pagamento] || plano.desconto_forma_pagamento || '—');
  const valor = plano.desconto_tipo === 'percentual'
    ? `${plano.desconto_percentual}%`
    : formatarMoeda(plano.desconto_valor_centavos);
  return `${valor} (${forma})`;
}

function abrirFormPlano(plano = null) {
  const form = document.getElementById('form-plano');
  form.classList.remove('oculto');
  form.querySelector('h3').textContent = plano ? 'Editar plano' : 'Novo plano';
  document.getElementById('plano-id').value = plano?.id || '';
  document.getElementById('plano-nome').value = plano?.nome || '';
  document.getElementById('plano-tipo').value = plano?.tipo || 'mensal';
  document.getElementById('plano-valor').value = plano ? (plano.valor_centavos / 100).toFixed(2) : '';
  document.getElementById('plano-duracao').value = plano?.duracao_dias || '';

  const temDesconto = Boolean(plano?.desconto_tipo);
  document.getElementById('plano-tem-desconto').checked = temDesconto;
  document.getElementById('plano-bloco-desconto').classList.toggle('oculto', !temDesconto);
  document.getElementById('plano-desconto-forma').value = plano?.desconto_forma_pagamento || 'dinheiro';
  document.getElementById('plano-desconto-tipo').value = plano?.desconto_tipo || 'percentual';
  document.getElementById('plano-desconto-valor').value = temDesconto
    ? (plano.desconto_tipo === 'percentual' ? plano.desconto_percentual : (plano.desconto_valor_centavos / 100).toFixed(2))
    : '';
  atualizarLabelDescontoPlano();

  form.scrollIntoView({ behavior: 'smooth' });
}

function atualizarLabelDescontoPlano() {
  const tipo = document.getElementById('plano-desconto-tipo').value;
  document.getElementById('label-plano-desconto-valor').textContent = tipo === 'percentual' ? 'Desconto (%)' : 'Desconto (R$)';
}

document.getElementById('plano-tem-desconto').addEventListener('change', (ev) => {
  document.getElementById('plano-bloco-desconto').classList.toggle('oculto', !ev.target.checked);
});
document.getElementById('plano-desconto-tipo').addEventListener('change', atualizarLabelDescontoPlano);

function popularSelectPlanos(select, planos) {
  select.innerHTML = planos.map((p) => `<option value="${p.id}">${escapeHtml(p.nome)} (${formatarMoeda(p.valor_centavos)})</option>`).join('');
}

// ---------------- Selecionar um plano ou produto/serviço existente ao incluir conta manual ----------------
// Em vez de digitar a descrição/valor de cabeça, o admin pode escolher um dos
// planos cadastrados (ex: "Musculação") ou um item do catálogo de Produtos e
// Serviços (ex: "Avaliação física"), e a descrição/valor já vêm preenchidos
// — "Personalizado" continua disponível pra contas avulsas sem nenhum dos dois.
// Selecionar um produto/serviço muda o que o submit do formulário faz (ver
// selecaoProdutoServicoNaConta): em vez de só criar uma cobrança avulsa, ele
// chama /api/produtos-servicos/vender, que também registra a venda — isso é
// o que faz um serviço com duração (ex: avaliação física) continuar gerando
// pendência de renovação quando vence (aba Pendências), igual à venda feita
// direto pela tela de Produtos e Serviços.

async function popularSelectPlanoParaConta(select) {
  try {
    const [planos, itens] = await Promise.all([api('/api/planos'), api('/api/produtos-servicos')]);
    const opcoesPlanos = planos.map((p) => `<option value="${p.id}" data-tipo="plano" data-nome="${escapeHtml(p.nome)}" data-valor="${p.valor_centavos}">${escapeHtml(p.nome)} (${formatarMoeda(p.valor_centavos)})</option>`).join('');
    const opcoesItens = itens.map((it) => `<option value="${it.id}" data-tipo="produto_servico" data-produto-tipo="${it.tipo}" data-nome="${escapeHtml(it.nome)}" data-valor="${it.valor_centavos}" data-duracao="${it.duracao_dias || ''}">${escapeHtml(it.nome)} (${formatarMoeda(it.valor_centavos)})</option>`).join('');
    select.innerHTML = '<option value="">Personalizado (digitar descrição/valor)</option>'
      + (opcoesPlanos ? `<optgroup label="Planos (mensalidade)">${opcoesPlanos}</optgroup>` : '')
      + (opcoesItens ? `<optgroup label="Produtos e Serviços">${opcoesItens}</optgroup>` : '');
  } catch (err) { mostrarToast(err.message, true); }
}

function aplicarPlanoNaConta(select, descricaoInput, valorInput) {
  const opt = select.selectedOptions[0];
  if (!select.value || !opt) { // "Personalizado" — não mexe no que já foi digitado, libera os campos
    descricaoInput.readOnly = false;
    valorInput.readOnly = false;
    return;
  }
  const ehProdutoServico = opt.dataset.tipo === 'produto_servico';
  descricaoInput.value = ehProdutoServico
    ? `${opt.dataset.produtoTipo === 'servico' ? 'Serviço' : 'Produto'} - ${opt.dataset.nome}`
    : `Mensalidade - ${opt.dataset.nome}`;
  valorInput.value = (Number(opt.dataset.valor) / 100).toFixed(2);
  // Venda de produto/serviço sempre cobra o preço do catálogo (endpoint de
  // venda não aceita valor customizado) — trava os campos pra não sugerir que
  // dá pra editar aqui e o valor real cobrado ser outro.
  descricaoInput.readOnly = ehProdutoServico;
  valorInput.readOnly = ehProdutoServico;
}

// Se o item selecionado for um produto/serviço do catálogo, cadastrar a conta
// deve passar pelo endpoint de venda (não pelo de cobrança avulsa) — assim
// fica registrado em vendas_produtos_servicos e participa da pendência de
// vencimento de serviços com duração. Retorna true se tratou a venda aqui
// (o chamador não deve seguir com o POST genérico de cobrança avulsa).
async function tentarVenderProdutoServicoNaConta(select, alunoId, vencimentoInput) {
  const opt = select.selectedOptions[0];
  if (!opt || opt.dataset.tipo !== 'produto_servico') return false;
  const dataInicio = vencimentoInput.value || hojeLocalISO();
  await api('/api/produtos-servicos/vender', {
    method: 'POST',
    body: JSON.stringify({
      aluno_id: alunoId,
      produto_servico_id: select.value,
      data_inicio: dataInicio,
      vencimento_cobranca: vencimentoInput.value || undefined,
    }),
  });
  return true;
}

document.getElementById('conta-plano').addEventListener('change', (ev) => {
  aplicarPlanoNaConta(ev.target, document.getElementById('conta-descricao'), document.getElementById('conta-valor'));
});
document.getElementById('conta-perfil-plano').addEventListener('change', (ev) => {
  aplicarPlanoNaConta(ev.target, document.getElementById('conta-perfil-descricao'), document.getElementById('conta-perfil-valor'));
});

// ---------------- Matricular em um plano direto pela aba Matrículas do perfil ----------------

async function popularSelectPlanosDoPerfil() {
  try {
    const planos = await api('/api/planos');
    popularSelectPlanos(document.getElementById('perfil-matricula-plano'), planos);
  } catch (err) { mostrarToast(err.message, true); }
}

// ── Assinatura no cartão (Mercado Pago) ──────────────────────────────────────
// Gera o link da página de oferta (/assinar/:id) para o aluno ativar o pagamento
// automático. Se já existe assinatura (aguardando cartão ou ativa), mostra o estado
// em vez de criar outra. Recurso opcional: o botão só aparece com
// MERCADOPAGO_ASSINATURAS=1 no servidor.
const ROTULO_STATUS_ASSINATURA = {
  pending: 'Aguardando o aluno cadastrar o cartão',
  authorized: 'Ativa — cobrança automática funcionando',
  paused: 'Pausada',
  cancelled: 'Cancelada',
};

// Etiqueta que separa recorrência no cartão do plano normal (Pix/balcão, vencimento 10/20).
function etiquetaRecorrencia(rec, { detalhe = false } = {}) {
  if (!rec) return '<small style="color:#667085">Plano normal (Pix/balcão, vence dia 10/20)</small>';
  const rotuloStatus = { pending: 'aguardando cartão', authorized: 'ativa', paused: 'pausada', completed: 'concluída' }[rec.status] || rec.status;
  const cor = rec.status === 'authorized' ? '#065f46' : '#92400e';
  const fundo = rec.status === 'authorized' ? '#d1fae5' : '#fef3c7';
  const parcelas = detalhe && rec.limite_cobrancas ? ` · ${rec.cobrancas_processadas}/${rec.limite_cobrancas} cobranças` : '';
  return `<small style="display:inline-block;background:${fundo};color:${cor};border-radius:999px;padding:2px 8px;font-weight:600">💳 Recorrência: ${escapeHtml(rec.nome)}${rec.combo_nome ? ' + ' + escapeHtml(rec.combo_nome) : ''} (${escapeHtml(rotuloStatus)})${parcelas}</small>`;
}

async function abrirDialogoAssinatura(matricula, aluno) {
  // Modalidades ativas cadastradas em Configurações (mesmas condições do portal do aluno).
  let modalidadesAdmin = [];
  let combosAdmin = [];
  try {
    const rc = await api('/api/pagamentos/assinaturas/combos');
    combosAdmin = (rc.combos || []).filter((c) => c.ativo);
  } catch (e) { /* sem combos: só o plano */ }
  const seletorCombo = (atual) => combosAdmin.length ? '<select data-campo="combo" style="flex:1 1 100%;max-width:100%"><option value="nenhum">Só o plano (sem combo)</option>' + combosAdmin.map((c) => '<option value="' + escapeHtml(c.id) + '"' + (c.id === atual ? ' selected' : '') + '>' + escapeHtml(c.nome) + ' (+' + formatarMoeda(c.adicional_centavos) + '/mês)</option>').join('') + '</select>' : '';
  try {
    const cfg = await api('/api/pagamentos/assinaturas/planos-cadastro');
    modalidadesAdmin = (cfg.planos || []).filter((m) => m.ativo).map((m) => {
      const desc = m.desconto && m.desconto.ativo ? (m.desconto.tipo === 'valor' ? Number(m.desconto.valor_centavos) : Math.round(m.valor_centavos * Number(m.desconto.percentual) / 100)) : 0;
      const final = Math.max(100, m.valor_centavos - desc);
      return { id: m.id, rotulo: m.nome + ' — ' + formatarMoeda(final) + '/mês' + (m.limite_cobrancas ? ' (' + m.limite_cobrancas + ' cobranças)' : ' (sem fidelidade)') };
    });
  } catch (e) { /* sem modalidades: cai no valor do plano */ }
  const dlg = document.createElement('dialog');
  dlg.className = 'dialogo-assinatura';
  document.body.appendChild(dlg);
  const fechar = () => { dlg.close(); dlg.remove(); };
  dlg.addEventListener('cancel', () => dlg.remove());

  const desenhar = (assinatura, ofertaUrl, whatsappLink) => {
    const ativa = assinatura && assinatura.status !== 'cancelled';
    dlg.innerHTML = `
      <h3 style="margin-top:0">💳 Pagamento automático</h3>
      <p><strong>${escapeHtml(aluno.nome)}</strong> — ${escapeHtml(matricula.plano_nome)}</p>
      ${assinatura && Number(assinatura.desconto_centavos) > 0 ? `<p style="margin:4px 0">Valor da assinatura: <strong>${formatarMoeda(assinatura.valor_centavos)}</strong> <span style="color:#667085">(de ${formatarMoeda(assinatura.valor_cheio_centavos)}, desconto de ${formatarMoeda(assinatura.desconto_centavos)})</span></p>` : (assinatura ? `<p style="margin:4px 0">Valor da assinatura: <strong>${formatarMoeda(assinatura.valor_centavos)}</strong></p>` : '')}
      ${ativa ? `<p class="badge ${assinatura.status === 'authorized' ? 'ativa' : 'pendente'}">${escapeHtml(ROTULO_STATUS_ASSINATURA[assinatura.status] || assinatura.status)}</p>` : '<p>Gere o link e envie ao aluno. Ele abre uma página com a oferta e cadastra o cartão no Mercado Pago.</p>'}
      ${ofertaUrl ? `<input type="text" readonly value="${escapeHtml(ofertaUrl)}" style="width:100%;margin:8px 0" />
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="btn-assinar-cartao" data-acao="copiar">Copiar link</button>
          ${whatsappLink ? `<a class="btn-assinar-cartao" style="text-decoration:none" target="_blank" rel="noopener" href="${escapeHtml(whatsappLink)}">Enviar por WhatsApp</a>` : ''}
          <a class="btn-linha" style="text-decoration:none" target="_blank" rel="noopener" href="${escapeHtml(ofertaUrl)}">Ver como o aluno vê</a>
        </div>` : ''}
      ${ativa && assinatura.status === 'pending' && modalidadesAdmin.length ? '<div style="margin-top:12px;border-top:1px dashed #d0d5dd;padding-top:10px"><label>Trocar a modalidade (cancela este link e gera outro):</label><div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px"><select data-campo="modalidade" style="max-width:260px">' + modalidadesAdmin.map((m) => '<option value="' + escapeHtml(m.id) + '"' + (m.id === assinatura.modalidade ? ' selected' : '') + '>' + escapeHtml(m.rotulo) + '</option>').join('') + '</select>' + seletorCombo(assinatura.combo_id) + '<button type="button" class="btn-assinar-cartao" data-acao="gerar">Gerar novo link</button></div></div>' : ''}
      <div style="display:flex;gap:8px;justify-content:space-between;flex-wrap:wrap;margin-top:16px">
        ${ativa ? '<span style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="btn-linha perigo" data-acao="cancelar">Cancelar assinatura</button><button type="button" class="btn-linha" data-acao="sincronizar">Atualizar status</button></span>' : (modalidadesAdmin.length ? '<select data-campo="modalidade" style="flex:1 1 100%;max-width:100%">' + modalidadesAdmin.map((m) => '<option value="' + escapeHtml(m.id) + '">' + escapeHtml(m.rotulo) + '</option>').join('') + '</select>' + seletorCombo(null) : '') + '<button type="button" class="btn-assinar-cartao" data-acao="gerar">Gerar link de assinatura</button>'}
        <button type="button" class="btn-linha" data-acao="fechar">Fechar</button>
      </div>`;
    dlg.querySelector('[data-acao="fechar"]').addEventListener('click', fechar);
    const copiar = dlg.querySelector('[data-acao="copiar"]');
    if (copiar) copiar.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(ofertaUrl); mostrarToast('Link copiado.'); } catch { dlg.querySelector('input').select(); }
    });
    const gerar = dlg.querySelector('[data-acao="gerar"]');
    if (gerar) gerar.addEventListener('click', async () => {
      gerar.disabled = true;
      try {
        const r = await api('/api/pagamentos/assinaturas', { method: 'POST', body: JSON.stringify({ matricula_id: matricula.id, ...(dlg.querySelector('[data-campo="modalidade"]') ? { modalidade: dlg.querySelector('[data-campo="modalidade"]').value } : {}), ...(dlg.querySelector('[data-campo="combo"]') ? { combo: dlg.querySelector('[data-campo="combo"]').value } : {}) }) });
        desenhar({ id: r.id, status: r.status, valor_centavos: r.valor_centavos, valor_cheio_centavos: r.valor_cheio_centavos, desconto_centavos: r.desconto_centavos }, r.oferta_url, r.whatsapp_link);
      } catch (err) { mostrarToast(err.message, true); gerar.disabled = false; }
    });
const sincronizar = dlg.querySelector('[data-acao="sincronizar"]');
    if (sincronizar) sincronizar.addEventListener('click', async () => {
      sincronizar.disabled = true; sincronizar.textContent = 'Consultando…';
      try {
        const r = await api(`/api/pagamentos/assinaturas/${assinatura.id}/sincronizar`, { method: 'POST' });
        const vistas = (r.cobrancas_vistas || []).map((c) => `${c.status || '?'}/${c.pagamento || 'sem pagamento'}`).join(', ') || 'nenhuma';
        const pags = (r.pagamentos_vistos || []).map((p) => `${p.status || '?'}${p.valor != null ? ' R$' + p.valor : ''}`).join(', ') || 'nenhum';
        mostrarToast(r.baixas ? `Pagamento confirmado: ${r.baixas} cobrança(s) baixada(s).` : `Mercado Pago: assinatura ${r.status_mp || r.status}. Cobranças: ${vistas}. Pagamentos: ${pags}. Nenhuma baixa nova.`);
        if (r.baixas) { fechar(); carregarPerfilAluno(); }
      } catch (err) { mostrarToast(err.message, true); }
      sincronizar.disabled = false; sincronizar.textContent = 'Atualizar status';
    });
    const cancelar = dlg.querySelector('[data-acao="cancelar"]');
    if (cancelar) cancelar.addEventListener('click', async () => {
      let previa = null;
      try { previa = await api(`/api/pagamentos/assinaturas/${assinatura.id}/cancelamento-previa`); } catch { /* segue sem prévia */ }
      let isentar = false;
      let aviso = `Cancelar a assinatura automática de "${aluno.nome}"? O Mercado Pago deixa de cobrar o cartão; as contas voltam a depender do pagamento manual.`;
      if (previa && previa.multa_centavos > 0) {
        aviso += `\n\nCompromisso de 12 meses: será gerada uma conta de ${formatarMoeda(previa.multa_centavos)} (devolução do desconto de ${formatarMoeda(previa.desconto_mensal_centavos)} x ${previa.meses_cobrados} mês(es)).`;
        if (!confirmar(aviso)) return;
        isentar = confirmar('Isentar a multa de fidelidade? OK = isentar (sem cobrar), Cancelar = cobrar a multa.');
      } else {
        if (previa && previa.motivo === 'arrependimento') aviso += '\n\nDentro dos 7 dias de arrependimento: sem multa.';
        if (!confirmar(aviso)) return;
      }
      try {
        const rc = await api(`/api/pagamentos/assinaturas/${assinatura.id}${isentar ? '?isentar_multa=1' : ''}`, { method: 'DELETE' });
        mostrarToast(rc && rc.multa ? `Assinatura cancelada. Conta de multa gerada: ${formatarMoeda(rc.multa.valor_centavos)}.` : 'Assinatura cancelada.');
        desenhar(null, null, null);
      } catch (err) { mostrarToast(err.message, true); }
    });
  };

  dlg.innerHTML = '<p>Carregando…</p>';
  dlg.showModal();
  try {
    const lista = await api(`/api/pagamentos/assinaturas?matricula_id=${encodeURIComponent(matricula.id)}`);
    const atual = lista.find((a) => a.status !== 'cancelled') || null;
    // Link da oferta do aluno: reconstruído a partir do id (mesma origem do painel).
    desenhar(atual, atual ? `${location.origin}/assinar/${atual.id}` : null, null);
  } catch (err) {
    dlg.remove();
    mostrarToast(err.message, true);
  }
}

document.getElementById('btn-toggle-matricula-perfil').addEventListener('click', () => {
  document.getElementById('form-matricula-perfil').classList.toggle('oculto');
});

document.getElementById('btn-toggle-avaliacao').addEventListener('click', () => {
  document.getElementById('form-avaliacao').classList.toggle('oculto');
});

document.getElementById('btn-toggle-anamnese').addEventListener('click', () => {
  document.getElementById('form-anamnese').classList.toggle('oculto');
});

document.getElementById('btn-ir-matricular-perfil').addEventListener('click', () => {
  trocarAbaPerfil('matriculas');
  document.getElementById('form-matricula-perfil').classList.remove('oculto');
  document.getElementById('form-matricula-perfil').scrollIntoView({ behavior: 'smooth' });
});

document.getElementById('form-matricula-perfil').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const planoId = document.getElementById('perfil-matricula-plano').value;
  const dataInicio = document.getElementById('perfil-matricula-data').value;
  if (!planoId) { mostrarToast('Selecione um plano.', true); return; }
  try {
    await api('/api/planos/matricular', {
      method: 'POST',
      body: JSON.stringify({
        aluno_id: perfilAtualId,
        plano_id: planoId,
        data_inicio: dataInicio || hojeLocalISO(),
      }),
    });
    mostrarToast('Aluno matriculado. Primeira cobrança gerada em Contas a Receber.');
    document.getElementById('form-matricula-perfil').classList.add('oculto');
    await carregarPerfilAluno();
    if (typeof carregarFinanceiroPerfil === 'function') carregarFinanceiroPerfil();
  } catch (err) { mostrarToast(err.message, true); }
});

async function popularSelectAlunos(select, { incluirInativos = false, comPlaceholder = false } = {}) {
  try {
    const query = incluirInativos ? '?incluir_inativos=true' : '?status=ativo';
    const alunos = await api(`/api/alunos${query}`);
    const placeholder = comPlaceholder ? '<option value="">Selecione...</option>' : '';
    select.innerHTML = placeholder + alunos.map((a) => `<option value="${a.id}">${escapeHtml(a.nome)}</option>`).join('');
  } catch (err) { mostrarToast(err.message, true); }
}

async function carregarMatriculas() {
  try {
    const matriculas = await api('/api/planos/matriculas');
    const tbody = document.getElementById('lista-matriculas');
    tbody.innerHTML = '';
    matriculas.forEach((m) => {
      const tr = el(`
        <tr>
          <td><span class="nome-clicavel" style="cursor:pointer;color:#1d4ed8;text-decoration:underline">${escapeHtml(m.aluno_nome)}</span></td>
          <td>${escapeHtml(m.plano_nome)}</td>
          <td>${formatarDataOuDataHora(m.data_inicio)}</td>
          <td>${m.data_fim ? formatarDataOuDataHora(m.data_fim) : '—'}</td>
          <td><span class="badge ${escapeHtml(m.status)}">${escapeHtml(m.status)}</span></td>
          <td>${(m.status === 'ativa' || m.status === 'pendente') ? '<button class="btn-linha perigo" data-acao="cancelar">Cancelar</button>' : '—'}</td>
        </tr>
      `);
      tr.querySelector('.nome-clicavel').addEventListener('click', () => abrirPerfilAluno(m.aluno_id));
      const botaoCancelar = tr.querySelector('[data-acao="cancelar"]');
      if (botaoCancelar) {
        botaoCancelar.addEventListener('click', async () => {
          const msg = m.status === 'pendente'
            ? `Cancelar a pré-matrícula pendente de "${m.aluno_nome}" no plano "${m.plano_nome}" (aguardando 1º pagamento no totem)?`
            : `Cancelar a matrícula de "${m.aluno_nome}" no plano "${m.plano_nome}"? Isso interrompe a geração automática das próximas mensalidades.`;
          if (!confirmar(msg)) return;
          try {
            await api(`/api/planos/matriculas/${m.id}/status`, { method: 'PATCH', body: JSON.stringify({ status: 'cancelada' }) });
            mostrarToast('Matrícula cancelada.');
            carregarMatriculas();
          } catch (err) { mostrarToast(err.message, true); }
        });
      }
      tbody.appendChild(tr);
    });
  } catch (err) { mostrarToast(err.message, true); }
}

document.getElementById('btn-novo-plano').addEventListener('click', () => abrirFormPlano());
document.getElementById('btn-cancelar-plano').addEventListener('click', () => {
  document.getElementById('form-plano').classList.add('oculto');
});

document.getElementById('form-plano').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const id = document.getElementById('plano-id').value;
  const temDesconto = document.getElementById('plano-tem-desconto').checked;
  const tipoDesconto = document.getElementById('plano-desconto-tipo').value;
  const valorDesconto = parseFloat(document.getElementById('plano-desconto-valor').value);
  const dados = {
    nome: document.getElementById('plano-nome').value.trim(),
    tipo: document.getElementById('plano-tipo').value,
    valor_centavos: Math.round(parseFloat(document.getElementById('plano-valor').value) * 100),
    duracao_dias: document.getElementById('plano-duracao').value ? Number(document.getElementById('plano-duracao').value) : null,
    desconto_tipo: temDesconto ? tipoDesconto : null,
    desconto_forma_pagamento: temDesconto ? document.getElementById('plano-desconto-forma').value : null,
    desconto_percentual: temDesconto && tipoDesconto === 'percentual' && !isNaN(valorDesconto) ? valorDesconto : null,
    desconto_valor_centavos: temDesconto && tipoDesconto === 'valor' && !isNaN(valorDesconto) ? Math.round(valorDesconto * 100) : null,
  };
  try {
    if (id) {
      await api(`/api/planos/${id}`, { method: 'PUT', body: JSON.stringify(dados) });
      mostrarToast('Plano atualizado.');
    } else {
      await api('/api/planos', { method: 'POST', body: JSON.stringify(dados) });
      mostrarToast('Plano criado.');
    }
    document.getElementById('form-plano').classList.add('oculto');
    ev.target.reset();
    document.getElementById('plano-bloco-desconto').classList.add('oculto');
    carregarPlanos();
  } catch (err) { mostrarToast(err.message, true); }
});

document.getElementById('form-matricula').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const botao = ev.target.querySelector('button[type="submit"]');
  const dados = {
    aluno_id: document.getElementById('matricula-aluno').value,
    plano_id: document.getElementById('matricula-plano').value,
    data_inicio: document.getElementById('matricula-data').value,
  };
  botao.disabled = true; // evita matrícula duplicada por duplo clique
  try {
    await api('/api/planos/matricular', { method: 'POST', body: JSON.stringify(dados) });
    mostrarToast('Aluno matriculado. Primeira cobrança já foi gerada em Contas a Receber.');
    carregarMatriculas();
  } catch (err) {
    mostrarToast(err.message, true);
  } finally {
    botao.disabled = false;
  }
});

// ---------------- PRODUTOS E SERVIÇOS (2026-08-14) ----------------

let produtosServicosCache = [];

async function carregarProdutosServicos() {
  try {
    const todos = document.getElementById('chk-produtos-servicos-todos').checked;
    const itens = await api(`/api/produtos-servicos${todos ? '?todos=1' : ''}`);
    produtosServicosCache = itens;
    const tbody = document.getElementById('lista-produtos-servicos');
    tbody.innerHTML = '';
    itens.forEach((item) => {
      const tr = el(`
        <tr>
          <td>${escapeHtml(item.nome)}</td>
          <td>${item.tipo === 'servico' ? 'Serviço' : 'Produto'}</td>
          <td>${formatarMoeda(item.valor_centavos)}</td>
          <td>${item.duracao_dias ? item.duracao_dias + ' dias' : '—'}</td>
          <td>${item.inicia_avaliacao_fisica ? 'Sim (com etapas)' : '—'}</td>
          <td><span class="badge ${item.ativo ? 'ativo' : 'inativo'}">${item.ativo ? 'ativo' : 'desativado'}</span></td>
          <td>
            <button class="btn-linha" data-acao="editar">Editar</button>
            <button class="btn-linha" data-acao="alternar">${item.ativo ? 'Desativar' : 'Reativar'}</button>
            <button class="btn-linha perigo" data-acao="excluir">Excluir</button>
          </td>
        </tr>
      `);
      tr.querySelector('[data-acao="editar"]').addEventListener('click', () => abrirFormProdutoServico(item));
      tr.querySelector('[data-acao="alternar"]').addEventListener('click', async () => {
        try {
          await api(`/api/produtos-servicos/${item.id}/${item.ativo ? 'desativar' : 'reativar'}`, { method: 'PATCH' });
          mostrarToast(item.ativo ? 'Item desativado.' : 'Item reativado.');
          carregarProdutosServicos();
        } catch (err) { mostrarToast(err.message, true); }
      });
      tr.querySelector('[data-acao="excluir"]').addEventListener('click', async () => {
        if (!confirmar(`Excluir "${item.nome}" definitivamente?`)) return;
        try {
          await api(`/api/produtos-servicos/${item.id}`, { method: 'DELETE' });
          mostrarToast('Item excluído.');
          carregarProdutosServicos();
        } catch (err) { mostrarToast(err.message, true); }
      });
      tbody.appendChild(tr);
    });

    popularSelectProdutosServicos(document.getElementById('vender-produto-servico-item'), itens.filter((i) => i.ativo));
    await popularSelectAlunos(document.getElementById('vender-produto-servico-aluno'));
    await popularSelectAlunosComTodos(document.getElementById('vendas-produtos-servicos-filtro-aluno'));
    await carregarVendasProdutosServicos();
  } catch (err) { mostrarToast(err.message, true); }
}

document.getElementById('chk-produtos-servicos-todos').addEventListener('change', carregarProdutosServicos);

function popularSelectProdutosServicos(select, itens) {
  select.innerHTML = itens.map((i) => `<option value="${i.id}">${escapeHtml(i.nome)} (${formatarMoeda(i.valor_centavos)}${i.duracao_dias ? `, ${i.duracao_dias} dias` : ''})</option>`).join('');
  atualizarInfoVenderProdutoServico();
}

function abrirFormProdutoServico(item = null) {
  const form = document.getElementById('form-produto-servico');
  form.classList.remove('oculto');
  form.querySelector('h3').textContent = item ? 'Editar item' : 'Novo item';
  document.getElementById('produto-servico-id').value = item?.id || '';
  document.getElementById('produto-servico-nome').value = item?.nome || '';
  document.getElementById('produto-servico-tipo').value = item?.tipo || 'produto';
  document.getElementById('produto-servico-valor').value = item ? (item.valor_centavos / 100).toFixed(2) : '';
  document.getElementById('produto-servico-duracao').value = item?.duracao_dias || '';
  document.getElementById('produto-servico-inicia-avaliacao').checked = Boolean(item?.inicia_avaliacao_fisica);
  atualizarCampoDuracaoProdutoServico();
  form.scrollIntoView({ behavior: 'smooth' });
}

function atualizarCampoDuracaoProdutoServico() {
  const ehServico = document.getElementById('produto-servico-tipo').value === 'servico';
  document.getElementById('campo-produto-servico-duracao').classList.toggle('oculto', !ehServico);
}
document.getElementById('produto-servico-tipo').addEventListener('change', atualizarCampoDuracaoProdutoServico);

document.getElementById('btn-novo-produto-servico').addEventListener('click', () => abrirFormProdutoServico());
document.getElementById('btn-cancelar-produto-servico').addEventListener('click', () => {
  document.getElementById('form-produto-servico').classList.add('oculto');
});

document.getElementById('form-produto-servico').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const id = document.getElementById('produto-servico-id').value;
  const dados = {
    nome: document.getElementById('produto-servico-nome').value.trim(),
    tipo: document.getElementById('produto-servico-tipo').value,
    valor_centavos: Math.round(parseFloat(document.getElementById('produto-servico-valor').value) * 100),
    duracao_dias: document.getElementById('produto-servico-duracao').value ? Number(document.getElementById('produto-servico-duracao').value) : null,
    inicia_avaliacao_fisica: document.getElementById('produto-servico-inicia-avaliacao').checked,
  };
  try {
    if (id) {
      await api(`/api/produtos-servicos/${id}`, { method: 'PUT', body: JSON.stringify(dados) });
      mostrarToast('Item atualizado.');
    } else {
      await api('/api/produtos-servicos', { method: 'POST', body: JSON.stringify(dados) });
      mostrarToast('Item criado.');
    }
    document.getElementById('form-produto-servico').classList.add('oculto');
    ev.target.reset();
    carregarProdutosServicos();
  } catch (err) { mostrarToast(err.message, true); }
});

function atualizarInfoVenderProdutoServico() {
  const select = document.getElementById('vender-produto-servico-item');
  const item = produtosServicosCache.find((i) => i.id === select.value);
  const info = document.getElementById('vender-produto-servico-info');
  info.textContent = item && item.duracao_dias
    ? `Vence ${item.duracao_dias} dia(s) depois do início — quando vencer, vira pendência se ninguém renovar.`
    : '';
}
document.getElementById('vender-produto-servico-item').addEventListener('change', atualizarInfoVenderProdutoServico);

document.getElementById('form-vender-produto-servico').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const botao = ev.target.querySelector('button[type="submit"]');
  const dados = {
    aluno_id: document.getElementById('vender-produto-servico-aluno').value,
    produto_servico_id: document.getElementById('vender-produto-servico-item').value,
    data_inicio: document.getElementById('vender-produto-servico-data').value,
  };
  botao.disabled = true;
  try {
    await api('/api/produtos-servicos/vender', { method: 'POST', body: JSON.stringify(dados) });
    mostrarToast('Vendido. Cobrança já foi gerada em Contas a Receber.');
    ev.target.reset();
    await carregarVendasProdutosServicos();
  } catch (err) {
    mostrarToast(err.message, true);
  } finally {
    botao.disabled = false;
  }
});

async function carregarVendasProdutosServicos() {
  try {
    const alunoId = document.getElementById('vendas-produtos-servicos-filtro-aluno').value;
    const tbody = document.getElementById('lista-vendas-produtos-servicos');
    const vendas = await api(`/api/produtos-servicos/vendas${alunoId ? `?aluno_id=${encodeURIComponent(alunoId)}` : ''}`);
    tbody.innerHTML = '';
    if (!vendas.length) { tbody.innerHTML = '<tr><td colspan="5">Nenhuma venda pra este aluno ainda.</td></tr>'; return; }
    vendas.forEach((v) => {
      const tr = el(`
        <tr>
          <td>${escapeHtml(v.aluno_nome || '')}</td>
          <td>${escapeHtml(v.nome_produto_servico)}</td>
          <td>${formatarDataOuDataHora(v.data_inicio)}</td>
          <td>${v.data_vencimento ? formatarDataOuDataHora(v.data_vencimento) : '—'}</td>
          <td>${v.cobranca_status ? `<span class="badge ${escapeHtml(v.cobranca_status)}">${escapeHtml(v.cobranca_status)}</span>` : '—'}</td>
        </tr>
      `);
      tbody.appendChild(tr);
    });
  } catch (err) { mostrarToast(err.message, true); }
}
document.getElementById('btn-filtrar-vendas-produtos-servicos').addEventListener('click', carregarVendasProdutosServicos);

// ---------------- PENDÊNCIAS (2026-08-14) ----------------

// texto do botão "avançar etapa" — pra prescrever_treino, o botão de AVANÇAR
// (só marca a etapa como feita) fica com texto diferente do botão de ABRIR o
// perfil na aba Treino (esse é sempre "Prescrever treino", ver mais abaixo),
// senão ficam dois botões com o mesmo nome fazendo coisas diferentes.
const ROTULO_PROXIMA_ETAPA = {
  realizada: { texto: 'Marcar avaliação como realizada', proximaEtapa: 'realizada' },
  prescrever_treino: { texto: 'Marcar treino como prescrito', proximaEtapa: 'prescrever_treino' },
  teste_forca: { texto: 'Marcar teste de força como concluído', proximaEtapa: 'teste_forca' },
  treino_ok: { texto: 'Confirmar treino aplicado', proximaEtapa: 'treino_ok' },
};

async function carregarPendencias() {
  carregarAnamnesePendentes();
  try {
    const { pendencias } = await api('/api/pendencias');
    const badge = document.getElementById('pendencias-badge');
    badge.textContent = String(pendencias.length);
    badge.classList.toggle('oculto', pendencias.length === 0);

    const container = document.getElementById('lista-pendencias');
    document.getElementById('pendencias-vazio').classList.toggle('oculto', pendencias.length > 0);
    container.innerHTML = '';

    pendencias.forEach((p) => {
      const card = el(`
        <div class="cartao" style="text-align:left;margin-bottom:10px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
          <div>
            <span class="nome-clicavel" style="cursor:pointer;color:#1d4ed8;text-decoration:underline;font-weight:600">${escapeHtml(p.aluno_nome)}</span>
            <p style="margin:4px 0 0;font-size:13px;color:#667085">${escapeHtml(p.detalhe)}</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap" id="acoes-pendencia-${p.tipo}-${p.id}"></div>
        </div>
      `);
      card.querySelector('.nome-clicavel').addEventListener('click', () => abrirPerfilAluno(p.aluno_id));

      const acoes = card.querySelector(`#acoes-pendencia-${p.tipo}-${p.id}`);
      if (p.tipo === 'servico_vencido') {
        const btn = el('<button class="btn-secundario">Marcar como resolvido</button>');
        btn.addEventListener('click', async () => {
          try {
            await api(`/api/produtos-servicos/vendas/${p.id}/resolver-pendencia`, { method: 'PATCH' });
            mostrarToast('Pendência resolvida.');
            carregarPendencias();
          } catch (err) { mostrarToast(err.message, true); }
        });
        acoes.appendChild(btn);
      } else if (p.tipo === 'renovacao_avaliacao') {
        const btn = el('<button class="btn-primario">Realizar avaliação</button>');
        btn.addEventListener('click', () => abrirPerfilAluno(p.aluno_id, 'avaliacoes'));
        acoes.appendChild(btn);
        // O aluno já recebe um push automático sozinho (ver
        // src/jobs/avisoRenovacaoAvaliacao.js) — este botão é só pro
        // professor querer reforçar com uma mensagem própria por e-mail/WhatsApp.
        const btnAviso = el('<button class="btn-secundario">Enviar aviso personalizado</button>');
        btnAviso.addEventListener('click', () => {
          recupEstado.diasCache.set(p.aluno_id, { aluno_id: p.aluno_id, nome: p.aluno_nome });
          abrirModalRecupEnviar([p.aluno_id], 'avaliacao');
        });
        acoes.appendChild(btnAviso);
      } else if (p.tipo === 'etapa_avaliacao') {
        const rotulo = ROTULO_PROXIMA_ETAPA[p.etapa];
        if (p.etapa === 'prescrever_treino') {
          const btnTreino = el('<button class="btn-primario">Prescrever treino</button>');
          btnTreino.addEventListener('click', () => abrirPerfilAluno(p.aluno_id, 'treino'));
          acoes.appendChild(btnTreino);
        }
        const btnAvancar = el(`<button class="btn-secundario">${rotulo.texto}</button>`);
        btnAvancar.addEventListener('click', async () => {
          try {
            await api(`/api/pendencias/avaliacao/${p.id}/etapa`, { method: 'PATCH', body: JSON.stringify({ etapa: rotulo.proximaEtapa }) });
            mostrarToast('Etapa atualizada.');
            carregarPendencias();
          } catch (err) { mostrarToast(err.message, true); }
        });
        acoes.appendChild(btnAvancar);
      } else if (p.tipo === 'ajuste_carga') {
        const btnAjustar = el('<button class="btn-primario">Ajustar treino</button>');
        btnAjustar.addEventListener('click', () => abrirPerfilAluno(p.aluno_id, 'treino'));
        acoes.appendChild(btnAjustar);
      }
      // Pequeno "×" no canto (igual ao de limpar as caixas de busca): dispensa o aviso — ex.: aluno que saiu da
      // academia e não tem como ser avisado. Avaliação: só vale para aquela avaliação (uma nova volta a avisar);
      // ajuste de carga: volta só se o aluno passar de 13 repetições de novo; serviço vencido: igual a "Marcar como resolvido".
      const dispensa = {
        renovacao_avaliacao: { url: `/api/pendencias/avaliacao/${p.id}/dispensar`, texto: 'Ele some da lista e só volta se o aluno fizer uma nova avaliação.' },
        etapa_avaliacao: { url: `/api/pendencias/avaliacao/${p.id}/dispensar`, texto: 'Ele some da lista e só volta se o aluno fizer uma nova avaliação.' },
        ajuste_carga: { url: `/api/pendencias/ajuste-carga/${p.id}/dispensar`, texto: 'Ele some da lista e só volta se o aluno passar de 13 repetições de novo.' },
        servico_vencido: { url: `/api/produtos-servicos/vendas/${p.id}/resolver-pendencia`, texto: 'Ele some da lista (igual a "Marcar como resolvido").' },
      }[p.tipo];
      if (dispensa) {
        const btnDispensar = el('<button type="button" class="btn-dispensar-pendencia" title="Dispensar este aviso (aluno que saiu / não precisa mais)" aria-label="Dispensar aviso">&times;</button>');
        btnDispensar.addEventListener('click', async () => {
          if (!confirmar(`Dispensar este aviso de "${p.aluno_nome}"? ${dispensa.texto}`)) return;
          try {
            await api(dispensa.url, { method: 'PATCH' });
            mostrarToast('Aviso dispensado.');
            carregarPendencias();
          } catch (err) { mostrarToast(err.message, true); }
        });
        acoes.appendChild(btnDispensar);
      }
      container.appendChild(card);
    });
  } catch (err) { mostrarToast(err.message, true); }
}

// ---------------- Anamnese pendente: alcançar quem já é aluno (2026-12-08) ----------------
// Alunos ativos com avaliação que ainda não responderam a anamnese do portal. Eles já veem o cartão no próximo acesso;
// aqui a recepção pode avisar na hora, por notificação no celular ou por WhatsApp/e-mail (modelo pronto).
let anamnesePendentes = { total: 0, com_push: 0, template_id: null, alunos: [] };

async function carregarAnamnesePendentes() {
  const card = document.getElementById('anamnese-pendentes-card');
  try {
    anamnesePendentes = await api('/api/anamnese-portal/pendentes');
  } catch (err) { card.classList.add('oculto'); return; }
  if (!anamnesePendentes.total) { card.classList.add('oculto'); return; }
  const { total, com_push: comPush } = anamnesePendentes;
  document.getElementById('anamnese-pendentes-resumo').textContent =
    `${total} aluno(s) com avaliação ainda não responderam a anamnese. ${comPush} têm a notificação do celular ativada; os outros recebem pelo WhatsApp/e-mail ou quando abrirem o portal.`;
  document.getElementById('btn-anamnese-avisar-push').disabled = comPush === 0;
  card.classList.remove('oculto');
  const lista = document.getElementById('anamnese-pendentes-lista');
  lista.innerHTML = anamnesePendentes.alunos.map((a) => {
    const aviso = a.lembrete_em ? ` · avisado ${a.lembrete_qtd}x (último: ${parseDataHoraServidor(a.lembrete_em).toLocaleDateString('pt-BR')})` : '';
    return `<div style="padding:3px 0;border-bottom:1px solid #f2f4f7">${escapeHtml(a.nome)} <span style="color:#98a2b3">${a.tem_push ? '🔔' : '—'}${aviso}</span></div>`;
  }).join('');
}

document.getElementById('btn-anamnese-ver-lista').addEventListener('click', () => {
  document.getElementById('anamnese-pendentes-lista').classList.toggle('oculto');
});

document.getElementById('btn-anamnese-avisar-push').addEventListener('click', async () => {
  const { com_push: comPush } = anamnesePendentes;
  if (!confirmar(`Enviar a notificação "Anamnese rápida" para os alunos pendentes com notificação ativada (${comPush})? Quem já foi avisado nos últimos 3 dias não recebe de novo.`)) return;
  const btn = document.getElementById('btn-anamnese-avisar-push');
  btn.disabled = true;
  try {
    const r = await api('/api/anamnese-portal/avisar', { method: 'POST', body: JSON.stringify({}) });
    mostrarToast(`${r.enviados} aluno(s) avisado(s)` + (r.ja_avisados ? ` · ${r.ja_avisados} já avisados há pouco` : '') + (r.sem_push ? ` · ${r.sem_push} sem notificação (use WhatsApp)` : '') + '.');
  } catch (err) { mostrarToast(err.message, true); }
  carregarAnamnesePendentes();
});

document.getElementById('btn-anamnese-avisar-zap').addEventListener('click', async () => {
  if (!anamnesePendentes.alunos.length) return;
  anamnesePendentes.alunos.forEach((a) => recupEstado.diasCache.set(a.id, { aluno_id: a.id, nome: a.nome }));
  try { await carregarRecupTemplates(); } catch (e) { /* o modal ainda abre; escolhe o modelo à mão */ }
  abrirModalRecupEnviar(anamnesePendentes.alunos.map((a) => a.id), 'anamnese');
  if (anamnesePendentes.template_id) {
    const sel = document.getElementById('recup-enviar-template');
    if ([...sel.options].some((o) => o.value === anamnesePendentes.template_id)) {
      sel.value = anamnesePendentes.template_id;
      sel.dispatchEvent(new Event('change'));
    }
  }
});

// ---------------- Periodização do treino (fases + progressão de carga) — 2026-12-07 ----------------
// Programa por aluno com fases (pelo calendário ou manual); cada exercício pode ter séries/carga/intervalo/observação
// próprios por fase e uma regra de progressão ("sobe X kg a cada N semanas"). O modelo de ciclo (Menstrual /
// Folicular / Ovulatória / Lútea) só aparece para quem informou endometriose na anamnese do portal.
let periodizacaoAtual = { programa: null, fases: [], atual: null, permite_ciclo: false };
let periodizacaoFasesEdicao = [];

// Valor base + o da fase de hoje (quando diferente), para a lista de exercícios mostrar o que o aluno vê hoje.
function celulaComFase(base, hoje) {
  const b = escapeHtml(base) || '—';
  if (hoje == null || String(hoje) === String(base || '')) return b;
  return `<strong title="Valor de hoje, pela fase/progressão. Valor base: ${b}">${escapeHtml(hoje)}</strong><div style="font-size:11px;color:#98a2b3">base: ${b}</div>`;
}

async function carregarPeriodizacao() {
  try {
    periodizacaoAtual = await api(`/api/periodizacao/aluno/${perfilAtualId}`);
  } catch (err) {
    periodizacaoAtual = { programa: null, fases: [], atual: null, permite_ciclo: false };
  }
  renderizarPeriodizacaoCard();
}

function renderizarPeriodizacaoCard() {
  const { programa, fases, atual, permite_ciclo: permiteCiclo } = periodizacaoAtual;
  const resumo = document.getElementById('periodizacao-resumo');
  const forcar = document.getElementById('periodizacao-forcar');
  // Modelo de ciclo: só existe para aluna com endometriose; para os demais o botão nem aparece.
  document.getElementById('btn-periodizacao-modelo-ciclo').classList.toggle('oculto', !permiteCiclo || (programa && programa.tipo === 'ciclo'));
  document.getElementById('btn-periodizacao-configurar').textContent = programa ? 'Editar' : 'Configurar';
  if (!programa || !atual) {
    resumo.textContent = permiteCiclo
      ? 'Sem periodização ativa. Esta aluna informou endometriose: use o modelo de ciclo ou monte o seu.'
      : `Sem periodização: o treino é sempre o mesmo. Configure fases e progressão de carga.${periodizacaoAtual.motivo_sem_ciclo ? ` Modelo de ciclo indisponível: ${periodizacaoAtual.motivo_sem_ciclo}` : ''}`;
    forcar.classList.add('oculto');
    return;
  }
  const rotuloModo = programa.modo === 'calendario' ? 'pelo calendário' : 'manual';
  const forcada = Boolean(programa.fase_manual_id);
  resumo.innerHTML = `<strong>${escapeHtml(programa.nome)}</strong> (${rotuloModo}${programa.tipo === 'ciclo' ? ', ciclo' : ''}) · fase atual: <strong>${escapeHtml(atual.fase.nome)}</strong>`
    + (atual.fase.rpe_alvo ? ` · RPE ${escapeHtml(atual.fase.rpe_alvo)}` : '')
    + (programa.modo === 'calendario' && !forcada ? ` · semana ${atual.semana_na_fase}${atual.dias_total_fase ? ` (fase de ${atual.dias_total_fase} dias)` : ''}` : '')
    + (atual.encerrado ? ' · <em>programa encerrado</em>' : '')
    + (atual.aguardando_inicio ? ' · <em>ainda não começou</em>' : '')
    + (forcada ? ' · <em>fase definida manualmente</em>' : '');
  const sel = document.getElementById('periodizacao-fase-select');
  sel.innerHTML = fases.map((f) => `<option value="${f.id}"${f.id === atual.fase.id ? ' selected' : ''}>${escapeHtml(f.nome)}</option>`).join('');
  forcar.classList.remove('oculto');
  document.getElementById('btn-periodizacao-calendario').classList.toggle('oculto', !(forcada && programa.modo === 'calendario'));
}

document.getElementById('btn-periodizacao-forcar').addEventListener('click', async () => {
  try {
    periodizacaoAtual = await api(`/api/periodizacao/aluno/${perfilAtualId}/fase-atual`, { method: 'POST', body: JSON.stringify({ fase_id: document.getElementById('periodizacao-fase-select').value }) });
    mostrarToast('Fase atual definida.');
    carregarTreinosPerfil();
  } catch (err) { mostrarToast(err.message, true); }
});
document.getElementById('btn-periodizacao-calendario').addEventListener('click', async () => {
  try {
    periodizacaoAtual = await api(`/api/periodizacao/aluno/${perfilAtualId}/fase-atual`, { method: 'DELETE' });
    mostrarToast('Voltou a seguir o calendário.');
    carregarTreinosPerfil();
  } catch (err) { mostrarToast(err.message, true); }
});
document.getElementById('btn-periodizacao-modelo-ciclo').addEventListener('click', async () => {
  const tem = Boolean(periodizacaoAtual.programa);
  if (tem && !confirmar('Já existe uma periodização ativa. Trocar pelo modelo de ciclo (a prescrição por fase dos exercícios atuais será perdida)?')) return;
  try {
    periodizacaoAtual = await api(`/api/periodizacao/aluno/${perfilAtualId}/modelo-ciclo`, { method: 'POST' });
    mostrarToast('Modelo de ciclo criado. Ajuste a prescrição de cada fase nos exercícios.');
    carregarTreinosPerfil();
  } catch (err) { mostrarToast(err.message, true); }
});

// O ajuste automático por fase (% de séries/carga/intervalo) existe só no programa de ciclo (endometriose).
function periodizacaoComAjuste() {
  const p = periodizacaoAtual && periodizacaoAtual.programa;
  return Boolean(p && p.tipo === 'ciclo');
}

function renderizarFasesPeriodizacaoEdicao() {
  const box = document.getElementById('per-fases');
  box.innerHTML = '';
  periodizacaoFasesEdicao.forEach((f, i) => {
    const linha = el(`
      <div style="border:1px solid #e4e7ec;border-radius:8px;padding:8px;margin-bottom:6px">
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:end">
          <div style="flex:1 1 140px"><label style="font-size:12px">Nome *</label><input data-c="nome" value="${escapeHtml(f.nome)}" /></div>
          <div style="width:100px"><label style="font-size:12px">Duração (dias)</label><input data-c="duracao_dias" type="number" min="1" value="${f.duracao_dias ?? ''}" /></div>
          <div style="width:90px"><label style="font-size:12px">RPE alvo</label><input data-c="rpe_alvo" value="${escapeHtml(f.rpe_alvo || '')}" placeholder="7-8" /></div>
          <button type="button" class="btn-linha" data-a="subir" title="Subir">↑</button>
          <button type="button" class="btn-linha" data-a="descer" title="Descer">↓</button>
          <button type="button" class="btn-linha perigo" data-a="remover" title="Remover fase">✕</button>
        </div>
        <label style="font-size:12px;margin-top:4px">Orientação (o aluno vê no portal)</label>
        <input data-c="observacao" value="${escapeHtml(f.observacao || '')}" />
        ${periodizacaoComAjuste() ? `
        <div style="margin-top:6px;font-size:12px;color:#475467">Ajuste automático desta fase, sobre o treino normal (100 = sem mudança):</div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <div style="width:110px"><label style="font-size:12px">% das séries</label><input data-c="pct_series" type="number" min="10" max="200" value="${f.pct_series ?? 100}" /></div>
          <div style="width:110px"><label style="font-size:12px">% da carga</label><input data-c="pct_carga" type="number" min="10" max="200" value="${f.pct_carga ?? 100}" /></div>
          <div style="width:120px"><label style="font-size:12px">% do intervalo</label><input data-c="pct_intervalo" type="number" min="50" max="300" value="${f.pct_intervalo ?? 100}" /></div>
        </div>` : ''}
      </div>`);
    linha.querySelectorAll('[data-c]').forEach((inp) => inp.addEventListener('input', () => {
      const c = inp.dataset.c;
      if (c === 'duracao_dias') f[c] = inp.value ? Number(inp.value) : null;
      else if (c.startsWith('pct_')) f[c] = inp.value ? Number(inp.value) : 100;
      else f[c] = inp.value;
    }));
    linha.querySelector('[data-a="subir"]').addEventListener('click', () => { if (i > 0) { [periodizacaoFasesEdicao[i - 1], periodizacaoFasesEdicao[i]] = [periodizacaoFasesEdicao[i], periodizacaoFasesEdicao[i - 1]]; renderizarFasesPeriodizacaoEdicao(); } });
    linha.querySelector('[data-a="descer"]').addEventListener('click', () => { if (i < periodizacaoFasesEdicao.length - 1) { [periodizacaoFasesEdicao[i + 1], periodizacaoFasesEdicao[i]] = [periodizacaoFasesEdicao[i], periodizacaoFasesEdicao[i + 1]]; renderizarFasesPeriodizacaoEdicao(); } });
    linha.querySelector('[data-a="remover"]').addEventListener('click', () => {
      if (periodizacaoFasesEdicao.length <= 1) { mostrarToast('O programa precisa de pelo menos uma fase.', true); return; }
      if (f.id && !confirmar(`Remover a fase "${f.nome}"? A prescrição dos exercícios nesta fase também é apagada.`)) return;
      periodizacaoFasesEdicao.splice(i, 1);
      renderizarFasesPeriodizacaoEdicao();
    });
    box.appendChild(linha);
  });
}

document.getElementById('btn-periodizacao-configurar').addEventListener('click', () => {
  const { programa, fases } = periodizacaoAtual;
  document.getElementById('per-nome').value = programa ? programa.nome : '';
  document.getElementById('per-modo').value = programa ? programa.modo : 'calendario';
  document.getElementById('per-inicio').value = programa ? programa.data_inicio : new Date().toLocaleDateString('en-CA');
  document.getElementById('per-repetir').checked = programa ? programa.repetir : false;
  periodizacaoFasesEdicao = fases.length ? fases.map((f) => ({ ...f })) : [{ nome: '', duracao_dias: 28, rpe_alvo: '', observacao: '' }];
  document.getElementById('btn-per-encerrar').classList.toggle('oculto', !programa);
  renderizarFasesPeriodizacaoEdicao();
  document.getElementById('modal-periodizacao').classList.remove('oculto');
});
const fecharModalPeriodizacao = () => document.getElementById('modal-periodizacao').classList.add('oculto');
document.getElementById('btn-fechar-modal-periodizacao').addEventListener('click', fecharModalPeriodizacao);
document.getElementById('btn-per-cancelar').addEventListener('click', fecharModalPeriodizacao);
document.getElementById('btn-per-add-fase').addEventListener('click', () => { periodizacaoFasesEdicao.push({ nome: '', duracao_dias: 14, rpe_alvo: '', observacao: '' }); renderizarFasesPeriodizacaoEdicao(); });
document.getElementById('btn-per-bloco').addEventListener('click', () => {
  if (periodizacaoFasesEdicao.some((f) => f.nome) && !confirmar('Substituir as fases atuais pelo modelo de bloco clássico?')) return;
  periodizacaoFasesEdicao = [
    { nome: 'Adaptação', duracao_dias: 14, rpe_alvo: '6', observacao: 'Aprenda os movimentos com carga moderada.' },
    { nome: 'Força', duracao_dias: 28, rpe_alvo: '8', observacao: 'Fase de progredir a carga.' },
    { nome: 'Deload', duracao_dias: 7, rpe_alvo: '5', observacao: 'Semana leve para recuperar.' },
  ];
  if (!document.getElementById('per-nome').value) document.getElementById('per-nome').value = 'Bloco clássico';
  renderizarFasesPeriodizacaoEdicao();
});
document.getElementById('btn-per-encerrar').addEventListener('click', async () => {
  if (!confirmar('Encerrar a periodização? O treino volta a ser sempre o mesmo (a prescrição por fase fica guardada só se você recriar as mesmas fases).')) return;
  try {
    await api(`/api/periodizacao/aluno/${perfilAtualId}`, { method: 'DELETE' });
    fecharModalPeriodizacao();
    mostrarToast('Periodização encerrada.');
    carregarTreinosPerfil();
  } catch (err) { mostrarToast(err.message, true); }
});
document.getElementById('form-periodizacao').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const fases = periodizacaoFasesEdicao.map((f) => ({
    id: f.id || undefined, nome: String(f.nome || '').trim(), duracao_dias: f.duracao_dias || null,
    rpe_alvo: String(f.rpe_alvo || '').trim() || null, observacao: String(f.observacao || '').trim() || null,
    ...(periodizacaoComAjuste() ? { pct_series: Number(f.pct_series ?? 100), pct_carga: Number(f.pct_carga ?? 100), pct_intervalo: Number(f.pct_intervalo ?? 100) } : {}),
  }));
  if (fases.some((f) => !f.nome)) { mostrarToast('Dê um nome a todas as fases.', true); return; }
  try {
    periodizacaoAtual = await api(`/api/periodizacao/aluno/${perfilAtualId}`, {
      method: 'PUT',
      body: JSON.stringify({
        nome: document.getElementById('per-nome').value.trim(), modo: document.getElementById('per-modo').value,
        data_inicio: document.getElementById('per-inicio').value, repetir: document.getElementById('per-repetir').checked, fases,
      }),
    });
    fecharModalPeriodizacao();
    mostrarToast('Periodização salva.');
    carregarTreinosPerfil();
  } catch (err) { mostrarToast(err.message, true); }
});

// --- Prescrição por fase + progressão dentro do formulário do exercício (só no modo edição) ---
async function prepararPeriodizacaoNoExercicio(exercicio) {
  const box = document.getElementById('exercicio-periodizacao');
  const { programa, fases } = periodizacaoAtual;
  if (!exercicio || !programa || !fases.length) { box.classList.add('oculto'); return; }
  let dados = { fases: [], progressao: null };
  try { dados = await api(`/api/periodizacao/exercicio/${exercicio.id}`); } catch (e) { /* abre vazio */ }
  const porFase = new Map(dados.fases.map((f) => [f.fase_id, f]));
  document.getElementById('exercicio-periodizacao-fases').innerHTML = fases.map((f) => {
    const v = porFase.get(f.id) || {};
    return `<div data-fase="${f.id}" style="border-top:1px solid #e4e7ec;padding:6px 0">
      <div style="font-weight:600;font-size:13px">${escapeHtml(f.nome)}</div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:6px">
        <input data-f="series" placeholder="Séries" value="${escapeHtml(v.series || '')}" />
        <input data-f="carga" placeholder="Carga" value="${escapeHtml(v.carga || '')}" />
        <input data-f="intervalo" placeholder="Intervalo" value="${escapeHtml(v.intervalo || '')}" />
        <input data-f="observacao" placeholder="Observação" value="${escapeHtml(v.observacao || '')}" />
      </div></div>`;
  }).join('');
  const p = dados.progressao;
  document.getElementById('prog-incremento').value = p ? p.incremento : '';
  document.getElementById('prog-unidade').value = p ? p.unidade : 'kg';
  document.getElementById('prog-cada').value = p ? p.cada_semanas : 2;
  document.getElementById('prog-limite').value = p && p.limite != null ? p.limite : '';
  box.classList.remove('oculto');
}

async function salvarPeriodizacaoDoExercicio(exercicioId) {
  const box = document.getElementById('exercicio-periodizacao');
  if (box.classList.contains('oculto')) return;
  const fases = [...box.querySelectorAll('[data-fase]')].map((d) => {
    const get = (c) => d.querySelector(`[data-f="${c}"]`).value.trim() || null;
    return { fase_id: d.dataset.fase, series: get('series'), carga: get('carga'), intervalo: get('intervalo'), observacao: get('observacao') };
  });
  const inc = parseFloat(document.getElementById('prog-incremento').value);
  const lim = parseFloat(document.getElementById('prog-limite').value);
  const progressao = Number.isFinite(inc) && inc !== 0
    ? { incremento: inc, unidade: document.getElementById('prog-unidade').value, cada_semanas: parseInt(document.getElementById('prog-cada').value, 10) || 1, limite: Number.isFinite(lim) ? lim : null }
    : null;
  await api(`/api/periodizacao/exercicio/${exercicioId}`, { method: 'PUT', body: JSON.stringify({ fases, progressao }) });
}

// ---------------- Anamnese respondida pelo aluno no portal (aba Avaliações do perfil) ----------------
async function carregarAnamnesePortalPerfil(alunoId) {
  const bloco = document.getElementById('anamnese-portal-bloco');
  bloco.classList.add('oculto');
  try {
    const r = await api(`/api/anamnese-portal/${alunoId}`);
    if (!r.respondida) return;
    document.getElementById('anamnese-portal-data').textContent = r.respondida_em ? `· respondida em ${parseDataHoraServidor(r.respondida_em).toLocaleDateString('pt-BR')}` : '';
    let secao = '';
    document.getElementById('anamnese-portal-itens').innerHTML = r.itens.map((i) => {
      const cab = i.secao !== secao ? `<div style="font-weight:700;margin-top:8px;color:#344054">${escapeHtml(i.secao)}</div>` : '';
      secao = i.secao;
      return `${cab}<div><span style="color:#667085">${escapeHtml(i.pergunta)}</span> <strong>${escapeHtml(i.resposta)}</strong></div>`;
    }).join('');
    const cicloBox = document.getElementById('anamnese-portal-ciclo');
    cicloBox.classList.toggle('oculto', !r.endometriose);
    document.getElementById('anamnese-portal-ciclo-lista').innerHTML = r.registros_ciclo.length
      ? r.registros_ciclo.map((c) => `${escapeHtml(c.data.split('-').reverse().join('/'))}: dor ${c.dor}/10${c.fase_nome ? ` · ${escapeHtml(c.fase_nome)}` : ''}`).join('<br>')
      : 'Nenhum registro ainda.';
    bloco.classList.remove('oculto');
  } catch (err) { /* não é crítico */ }
}

// ---------------- TURMAS & AGENDA ----------------

async function carregarAgenda() {
  await carregarTurmas();
  await carregarAgendamentos();
  await popularSelectAlunos(document.getElementById('agendamento-aluno'));
  await popularSelectAlunos(document.getElementById('cobranca-aluno'));
}

const DIAS_SEMANA = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

async function carregarTurmas() {
  try {
    const turmas = await api('/api/agendamentos/turmas');
    const tbody = document.getElementById('lista-turmas');
    tbody.innerHTML = turmas.map((t) => `
      <tr>
        <td>${escapeHtml(t.nome)}</td>
        <td>${escapeHtml(t.modalidade) || '—'}</td>
        <td>${DIAS_SEMANA[t.dia_semana]}</td>
        <td>${escapeHtml(t.horario_inicio)} - ${escapeHtml(t.horario_fim)}</td>
        <td>${t.capacidade_maxima}</td>
      </tr>
    `).join('');

    const selectTurma = document.getElementById('agendamento-turma');
    selectTurma.innerHTML = turmas.map((t) => `<option value="${t.id}">${escapeHtml(t.nome)} (${DIAS_SEMANA[t.dia_semana]} ${escapeHtml(t.horario_inicio)})</option>`).join('');
  } catch (err) { mostrarToast(err.message, true); }
}

async function carregarAgendamentos() {
  try {
    const agendamentos = await api('/api/agendamentos');
    const tbody = document.getElementById('lista-agendamentos');
    tbody.innerHTML = '';
    agendamentos.forEach((a) => {
      const tr = el(`
        <tr>
          <td>${formatarDataOuDataHora(a.data_aula)}</td>
          <td>${escapeHtml(a.turma_nome)}</td>
          <td><span class="nome-clicavel" style="cursor:pointer;color:#1d4ed8;text-decoration:underline">${escapeHtml(a.aluno_nome)}</span></td>
          <td><span class="badge ${escapeHtml(a.status)}">${escapeHtml(a.status)}</span></td>
          <td>
            <button class="btn-linha" data-acao="checkin">Check-in</button>
            <button class="btn-linha perigo" data-acao="cancelar">Cancelar</button>
          </td>
        </tr>
      `);
      tr.querySelector('.nome-clicavel').addEventListener('click', () => abrirPerfilAluno(a.aluno_id));
      tr.querySelector('[data-acao="checkin"]').addEventListener('click', async () => {
        try {
          await api('/api/agendamentos/checkin', {
            method: 'POST',
            body: JSON.stringify({ aluno_id: a.aluno_id, agendamento_id: a.id, metodo: 'manual' }),
          });
          mostrarToast('Check-in registrado.');
          carregarAgendamentos();
        } catch (err) { mostrarToast(err.message, true); }
      });
      tr.querySelector('[data-acao="cancelar"]').addEventListener('click', async () => {
        try {
          await api(`/api/agendamentos/${a.id}/cancelar`, { method: 'PATCH' });
          mostrarToast('Agendamento cancelado.');
          carregarAgendamentos();
        } catch (err) { mostrarToast(err.message, true); }
      });
      tbody.appendChild(tr);
    });
  } catch (err) { mostrarToast(err.message, true); }
}

document.getElementById('btn-nova-turma').addEventListener('click', () => {
  document.getElementById('form-turma').classList.remove('oculto');
});
document.getElementById('btn-cancelar-turma').addEventListener('click', () => {
  document.getElementById('form-turma').classList.add('oculto');
});

document.getElementById('form-turma').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const dados = {
    nome: document.getElementById('turma-nome').value.trim(),
    modalidade: document.getElementById('turma-modalidade').value.trim() || null,
    dia_semana: Number(document.getElementById('turma-dia').value),
    capacidade_maxima: Number(document.getElementById('turma-capacidade').value) || 20,
    horario_inicio: document.getElementById('turma-inicio').value,
    horario_fim: document.getElementById('turma-fim').value,
  };
  try {
    await api('/api/agendamentos/turmas', { method: 'POST', body: JSON.stringify(dados) });
    mostrarToast('Turma criada.');
    document.getElementById('form-turma').classList.add('oculto');
    ev.target.reset();
    carregarTurmas();
  } catch (err) { mostrarToast(err.message, true); }
});

document.getElementById('form-agendamento').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const dados = {
    aluno_id: document.getElementById('agendamento-aluno').value,
    turma_id: document.getElementById('agendamento-turma').value,
    data_aula: document.getElementById('agendamento-data').value,
  };
  try {
    await api('/api/agendamentos', { method: 'POST', body: JSON.stringify(dados) });
    mostrarToast('Aula agendada.');
    carregarAgendamentos();
  } catch (err) { mostrarToast(err.message, true); }
});

// ---------------- CONTAS A RECEBER (PAGAMENTOS) ----------------

// Período de "Contas a receber" fica lembrado (localStorage) até o usuário trocar por
// outro — a tela nunca lista tudo sem limite nenhum. Sem período salvo ainda, cai no
// mês corrente (do dia 1 ao último dia do mês).
function inicializarPeriodoContas() {
  const campoDe = document.getElementById('conta-periodo-de');
  const campoAte = document.getElementById('conta-periodo-ate');
  const seletorCampoData = document.getElementById('conta-filtro-data-campo');
  const salvoCampoData = localStorage.getItem('contaFiltroDataCampo');
  if (salvoCampoData === 'pagamento' || salvoCampoData === 'vencimento') seletorCampoData.value = salvoCampoData;
  atualizarLabelPeriodoContas();
  if (campoDe.value || campoAte.value) return; // já tem valor (ex.: veio de uma troca recente), não sobrescreve

  const salvoDe = localStorage.getItem('contaPeriodoDe');
  const salvoAte = localStorage.getItem('contaPeriodoAte');
  if (salvoDe || salvoAte) {
    campoDe.value = salvoDe || '';
    campoAte.value = salvoAte || '';
    return;
  }

  const hoje = new Date();
  const primeiroDia = new Date(hoje.getFullYear(), hoje.getMonth(), 1);
  const ultimoDia = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0);
  campoDe.value = primeiroDia.toISOString().slice(0, 10);
  campoAte.value = ultimoDia.toISOString().slice(0, 10);
  localStorage.setItem('contaPeriodoDe', campoDe.value);
  localStorage.setItem('contaPeriodoAte', campoAte.value);
}

async function carregarPagamentos() {
  inicializarPeriodoContas();
  await popularSelectAlunos(document.getElementById('cobranca-aluno'));
  await popularSelectAlunos(document.getElementById('conta-aluno'));
  await popularSelectAlunosComTodos(document.getElementById('filtro-conta-aluno'));
  await carregarContas();
      carregarFinanceiroPerfil();
  if (estado.usuario?.papel === 'admin') carregarStatusGeracaoCobrancas();
}

// ---------------- Gerar Contas a Receber (manual, com escolha de período) ----------------
// 2026-07: deixou de rodar sozinha (nem no boot, nem a cada 24h) — agora só
// gera quando o admin clica o botão, escolhendo até qual mês gerar (mês
// corrente ou um mês futuro, pra adiantar vários meses de uma vez).

function mesAtualISO() {
  const agora = new Date();
  return `${agora.getFullYear()}-${String(agora.getMonth() + 1).padStart(2, '0')}`;
}

// Preenche o seletor de mês com o mês corrente por padrão, na primeira vez
// que a tela de Contas a Receber é aberta.
(function inicializarSeletorPeriodoRecorrentes() {
  const campoPeriodo = document.getElementById('gerar-recorrentes-periodo');
  if (campoPeriodo && !campoPeriodo.value) campoPeriodo.value = mesAtualISO();
})();

async function carregarStatusGeracaoCobrancas() {
  const texto = document.getElementById('txt-ultima-geracao-cobrancas');
  try {
    const status = await api('/api/pagamentos/gerar-recorrentes/status');
    if (!status.executadoEm) {
      texto.textContent = 'Ainda não foi feita nenhuma geração de contas a receber neste sistema.';
    } else {
      const data = parseDataHoraServidor(status.executadoEm).toLocaleString('pt-BR');
      const periodo = status.ateData ? ` (até ${new Date(`${status.ateData}T00:00:00`).toLocaleDateString('pt-BR')})` : '';
      texto.textContent = `Última geração de contas a receber: ${data}${periodo} — ${status.geradas} cobrança(s) gerada(s) nessa execução. Só roda quando você clicar no botão.`;
    }
    texto.classList.remove('oculto');
  } catch (err) {
    texto.classList.add('oculto');
  }
}

document.getElementById('btn-gerar-recorrentes').addEventListener('click', async () => {
  const btn = document.getElementById('btn-gerar-recorrentes');
  const campoPeriodo = document.getElementById('gerar-recorrentes-periodo');
  const periodo = campoPeriodo.value || mesAtualISO(); // "YYYY-MM"
  const [ano, mes] = periodo.split('-').map(Number);

  btn.disabled = true;
  const textoOriginal = btn.textContent;
  btn.textContent = 'Gerando...';
  try {
    const resp = await api('/api/pagamentos/gerar-recorrentes', { method: 'POST', body: JSON.stringify({ ano, mes }) });
    mostrarToast(resp.geradas > 0
      ? `${resp.geradas} conta(s) a receber gerada(s) até ${new Date(`${resp.ateData}T00:00:00`).toLocaleDateString('pt-BR')}.`
      : 'Nenhuma conta nova pra gerar nesse período — tudo em dia.');
    await carregarContas();
    carregarFinanceiroPerfil();
    await carregarStatusGeracaoCobrancas();
  } catch (err) {
    mostrarToast(err.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = textoOriginal;
  }
});

// ---------------- Pagamento Rápido (busca por nome, resolve na hora) ----------------

let prDebounceTimer = null;
let prAlunoSelecionadoId = null;

function iniciarPagamentoRapido() {
  const campo = document.getElementById('pr-busca-nome');
  campo.value = '';
  campo.focus();
  document.getElementById('pr-sugestoes').classList.add('oculto');
  document.getElementById('pr-resultado').classList.add('oculto');
  prAlunoSelecionadoId = null;
}

document.getElementById('pr-busca-nome').addEventListener('input', (ev) => {
  clearTimeout(prDebounceTimer);
  const termo = ev.target.value.trim();
  document.getElementById('pr-resultado').classList.add('oculto');
  if (termo.length < 2) {
    document.getElementById('pr-sugestoes').classList.add('oculto');
    return;
  }
  prDebounceTimer = setTimeout(() => buscarSugestoesPagamentoRapido(termo), 250);
});

// Fecha a lista de sugestões ao clicar fora dela.
document.addEventListener('click', (ev) => {
  const caixa = document.getElementById('pr-sugestoes');
  const campo = document.getElementById('pr-busca-nome');
  if (caixa && !caixa.contains(ev.target) && ev.target !== campo) caixa.classList.add('oculto');
});

async function buscarSugestoesPagamentoRapido(termo) {
  try {
    // incluir_inativos: aluno trancado/inativo pode continuar devendo — a
    // recepção precisa achar e quitar mesmo assim.
    const alunos = await api(`/api/alunos?busca=${encodeURIComponent(termo)}&incluir_inativos=true`);
    const caixa = document.getElementById('pr-sugestoes');
    if (!alunos.length) {
      caixa.innerHTML = '<div style="padding:10px;color:#667085;font-size:13px">Nenhum aluno encontrado.</div>';
      caixa.classList.remove('oculto');
      return;
    }
    caixa.innerHTML = '';
    alunos.slice(0, 15).forEach((a) => {
      const item = el(`
        <div class="pr-sugestao-item" style="padding:10px 12px;cursor:pointer;border-bottom:1px solid #f0f1f3">
          <div style="font-weight:600">${escapeHtml(a.nome)}${a.status !== 'ativo' ? ` <span class="badge ${escapeHtml(a.status)}">${escapeHtml(a.status)}</span>` : ''}</div>
          <div style="font-size:12px;color:#667085">${escapeHtml(a.telefone || a.cpf || '')}</div>
        </div>
      `);
      item.addEventListener('mouseenter', () => { item.style.background = '#f9fafb'; });
      item.addEventListener('mouseleave', () => { item.style.background = ''; });
      item.addEventListener('click', () => selecionarAlunoPagamentoRapido(a));
      caixa.appendChild(item);
    });
    caixa.classList.remove('oculto');
  } catch (err) {
    mostrarToast(err.message, true);
  }
}

async function selecionarAlunoPagamentoRapido(aluno) {
  prAlunoSelecionadoId = aluno.id;
  document.getElementById('pr-busca-nome').value = aluno.nome;
  document.getElementById('pr-sugestoes').classList.add('oculto');
  document.getElementById('pr-aluno-nome').textContent = aluno.nome;
  document.getElementById('pr-resultado').classList.remove('oculto');

  const badgeStatus = document.getElementById('pr-status-acesso');
  badgeStatus.textContent = '...';
  badgeStatus.className = 'badge';
  try {
    const status = await api(`/api/alunos/${aluno.id}/status-acesso`);
    badgeStatus.textContent = status.liberado ? 'Acesso liberado' : `Acesso bloqueado — ${status.motivo}`;
    badgeStatus.className = `badge ${status.liberado ? 'ativo' : 'inadimplente'}`;
  } catch (err) {
    badgeStatus.textContent = '—';
  }

  await carregarContasPagamentoRapido(aluno.id);
}

async function carregarContasPagamentoRapido(alunoId) {
  const tbody = document.getElementById('pr-lista-contas');
  const resumoEl = document.getElementById('pr-contas-total-resumo');
  tbody.innerHTML = '<tr><td colspan="5">Carregando...</td></tr>';
  if (resumoEl) resumoEl.textContent = '';
  try {
    const contas = await api(`/api/pagamentos/cobrancas?aluno_id=${alunoId}`);
    if (!contas.length) {
      tbody.innerHTML = '<tr><td colspan="5">Nenhuma conta encontrada pra este aluno.</td></tr>';
      return;
    }
    // Em aberto primeiro (pendente/atrasado), depois o resto por vencimento decrescente.
    const ordenadas = [...contas].sort((a, b) => {
      const aAberta = a.status === 'pendente' || a.status === 'atrasado';
      const bAberta = b.status === 'pendente' || b.status === 'atrasado';
      if (aAberta !== bAberta) return aAberta ? -1 : 1;
      return (b.vencimento || '').localeCompare(a.vencimento || '');
    });
    tbody.innerHTML = '';
    let totalValor = 0;
    let totalEmAberto = 0;
    ordenadas.forEach((c) => {
      const aberta = c.status === 'pendente' || c.status === 'atrasado';
      totalValor += c.valor_centavos;
      if (aberta) totalEmAberto += c.valor_centavos;
      const tr = el(`
        <tr>
          <td>${escapeHtml(c.descricao) || '—'}</td>
          <td>${formatarMoeda(c.valor_centavos)}</td>
          <td>${c.vencimento ? formatarDataOuDataHora(c.vencimento) : '—'}</td>
          <td><span class="badge ${escapeHtml(c.status)}">${escapeHtml(c.status)}</span></td>
          <td><button class="btn-linha ${aberta ? 'btn-primario' : ''}" data-acao="abrir">${aberta ? 'Pagar' : 'Ver'}</button></td>
        </tr>
      `);
      tr.querySelector('[data-acao="abrir"]').addEventListener('click', () => abrirModalConta(c));
      tbody.appendChild(tr);
    });
    if (resumoEl) {
      resumoEl.textContent = `${contas.length} conta(s) — total ${formatarMoeda(totalValor)}, em aberto ${formatarMoeda(totalEmAberto)}`;
    }
  } catch (err) {
    mostrarToast(err.message, true);
  }
}

// Select de filtro precisa listar TODOS os alunos (não só ativos), senão não dá
// pra buscar contas de alunos inativos/trancados.
async function popularSelectAlunosComTodos(select) {
  try {
    const alunos = await api('/api/alunos');
    const atual = select.value;
    select.innerHTML = '<option value="">Todos os alunos</option>' +
      alunos.map((a) => `<option value="${a.id}">${escapeHtml(a.nome)}</option>`).join('');
    select.value = atual;
  } catch (err) { mostrarToast(err.message, true); }
}

// Estado de ordenação da tabela de Contas a Receber (clique no título da
// coluna) — mesmo padrão usado em Alunos (ver alternarOrdenacaoAlunos acima).
const DIRECAO_INICIAL_COLUNA_CONTAS = {
  aluno: 'asc', descricao: 'asc', valor: 'desc', vencimento: 'asc', status: 'asc', data_pago: 'desc', valor_pago: 'desc',
};
let ordenacaoContas = { campo: null, direcao: 'asc' };

function alternarOrdenacaoContas(campo) {
  if (ordenacaoContas.campo === campo) {
    ordenacaoContas.direcao = ordenacaoContas.direcao === 'asc' ? 'desc' : 'asc';
  } else {
    ordenacaoContas = { campo, direcao: DIRECAO_INICIAL_COLUNA_CONTAS[campo] || 'asc' };
  }
  carregarContas();
}

function ordenarContas(lista) {
  if (!ordenacaoContas.campo) return lista;
  const { campo, direcao } = ordenacaoContas;
  const mult = direcao === 'asc' ? 1 : -1;
  const valorDe = (c) => {
    if (campo === 'aluno') return (c.aluno_nome || '').toLowerCase();
    if (campo === 'descricao') return (c.descricao || '').toLowerCase();
    if (campo === 'valor') return Number(c.valor_centavos || 0);
    if (campo === 'vencimento') return c.vencimento || '';
    if (campo === 'status') return c.status || '';
    if (campo === 'data_pago') return c.data_pago_calc || (c.status === 'pago' ? c.pago_em : '') || '';
    if (campo === 'valor_pago') return Number(c.valor_pago_centavos || 0) || (c.status === 'pago' ? c.valor_centavos : 0);
    return '';
  };
  return [...lista].sort((a, b) => {
    const va = valorDe(a);
    const vb = valorDe(b);
    if (va < vb) return -1 * mult;
    if (va > vb) return 1 * mult;
    return 0;
  });
}

function atualizarSetasOrdenacaoContas() {
  document.querySelectorAll('#secao-pagamentos .seta-ordenacao').forEach((span) => {
    const campo = span.dataset.seta;
    span.textContent = ordenacaoContas.campo !== campo ? '' : (ordenacaoContas.direcao === 'asc' ? '▲' : '▼');
  });
}

document.querySelectorAll('#secao-pagamentos .th-ordenavel').forEach((th) => {
  th.addEventListener('click', () => alternarOrdenacaoContas(th.dataset.sort));
});

// Busca a data do último acesso de cada aluno (via catraca/totem), dentro do período
// selecionado no filtro "Último acesso entre/até" da tela de Contas a Receber. Retorna
// um Map aluno_id -> ultimo_acesso (string do servidor) só com quem tem pelo menos um
// acesso no período; quem não aparece no Map não acessou (ou nunca acessou) nesse período.
// Esse endpoint é restrito a admin — se falhar por permissão (usuário não-admin), retorna
// null pra distinguir "sem permissão de ver a coluna" de "aluno realmente sem acesso".
async function buscarMapaUltimoAcessoParaContas() {
  const de = document.getElementById('conta-acesso-de')?.value;
  const ate = document.getElementById('conta-acesso-ate')?.value;
  const params = new URLSearchParams({ incluir_inativos: 'true' });
  if (de) params.set('data_inicio', de);
  if (ate) params.set('data_fim', ate);
  try {
    const lista = await api(`/api/terminal/acessos/ultimo-por-aluno?${params.toString()}`);
    // Guarda o registro inteiro (não só a data) — agora inclui tentativas
    // negadas também, então quem consome o mapa precisa saber o resultado
    // pra não tratar "foi na academia e foi barrado" como "sumiu".
    return new Map(lista.map((a) => [a.aluno_id, a]));
  } catch (err) {
    // Não trava a listagem de contas se a busca de acessos falhar (ex.: sem permissão) —
    // só fica sem a coluna preenchida.
    return null;
  }
}

async function carregarContas() {
  try {
    const alunoId = document.getElementById('filtro-conta-aluno').value;
    const status = document.getElementById('filtro-conta-status').value;
    const busca = document.getElementById('busca-conta-nome').value.trim();
    const mostrarInativos = document.getElementById('mostrar-inativos-contas').checked;
    const campoData = document.getElementById('conta-filtro-data-campo').value || 'vencimento';
    const periodoDe = document.getElementById('conta-periodo-de').value;
    const periodoAte = document.getElementById('conta-periodo-ate').value;
    const acessoDe = document.getElementById('conta-acesso-de').value;
    const acessoAte = document.getElementById('conta-acesso-ate').value;
    const params = new URLSearchParams();
    if (alunoId) params.set('aluno_id', alunoId);
    if (status) params.set('status', status);
    const tipoPlano = document.getElementById('filtro-conta-tipo').value;
    if (tipoPlano) params.set('tipo_plano', tipoPlano);
    if (busca) params.set('busca', busca);
    if (mostrarInativos) params.set('incluir_inativos', 'true');
    if (periodoDe) params.set(campoData === 'pagamento' ? 'pagamento_de' : 'vencimento_de', periodoDe);
    if (periodoAte) params.set(campoData === 'pagamento' ? 'pagamento_ate' : 'vencimento_ate', periodoAte);

    const [contasBrutas, mapaUltimoAcesso] = await Promise.all([
      api(`/api/pagamentos/cobrancas${params.toString() ? '?' + params.toString() : ''}`),
      buscarMapaUltimoAcessoParaContas(),
    ]);
    const periodoAcessoAtivo = !!(acessoDe || acessoAte);
    const contas = ordenarContas(contasBrutas);
    atualizarSetasOrdenacaoContas();
    const tbody = document.getElementById('lista-contas');
    const resumoEl = document.getElementById('contas-total-resumo');
    tbody.innerHTML = '';

    if (!contas.length) {
      tbody.innerHTML = '<tr><td colspan="9">Nenhuma conta encontrada.</td></tr>';
      resumoEl.textContent = '';
      return;
    }

    // Totais do período/filtro atual (mesmo formato já usado em Relatórios >
    // Financeiro) — soma sempre o que está sendo mostrado na tabela, então
    // acompanha qualquer combinação de filtros (data, status, aluno, busca).
    let totalValor = 0;
    let totalPago = 0;

    contas.forEach((c) => {
      // Fallback pra contas quitadas via webhook do gateway (Mercado Pago/InfinitePay) ou
      // marcadas como pagas na criação manual antiga, que podem não ter linha em
      // pagamentos_cobranca — nesses casos usa o valor/data cheios da própria conta.
      const valorPago = Number(c.valor_pago_centavos || 0) || (c.status === 'pago' ? c.valor_centavos : 0);
      const dataPago = c.data_pago_calc || (c.status === 'pago' ? c.pago_em : null);
      totalValor += c.valor_centavos;
      totalPago += valorPago;

      // Coluna "Último acesso": se não tem NENHUMA tentativa registrada (liberada OU
      // negada) no período escolhido acima, e a conta está atrasada, isso é o sinal de
      // risco de cancelamento que a recepção quer enxergar (parou de vir + tem conta em
      // aberto) — 2026-07-28: uma tentativa NEGADA (ex.: barrado por mensalidade
      // atrasada) conta como "ainda está vindo", só não conseguiu entrar; não é a mesma
      // coisa que ter sumido, e agora é mostrada em vez de escondida. Se mapaUltimoAcesso
      // for null, a busca falhou (ex.: usuário sem permissão de admin) — mostra "—" em
      // vez de dizer "nunca acessou", que seria enganoso.
      const infoAcesso = mapaUltimoAcesso ? mapaUltimoAcesso.get(c.aluno_id) : undefined;
      const semAcessoNoPeriodo = mapaUltimoAcesso !== null && !infoAcesso;
      const riscoCancelamento = c.status === 'atrasado' && semAcessoNoPeriodo;
      let celulaAcesso;
      if (infoAcesso) {
        const negado = infoAcesso.resultado !== 'liberado';
        celulaAcesso = formatarDataOuDataHora(infoAcesso.ultimo_acesso);
        if (negado) celulaAcesso += ' <span class="badge atrasado" style="margin-left:4px">negado</span>';
      } else if (mapaUltimoAcesso === null) {
        celulaAcesso = '—';
      } else if (periodoAcessoAtivo) {
        celulaAcesso = '<span style="color:#c2410c;font-weight:600">Sem acesso no período</span>';
      } else {
        celulaAcesso = '<span style="color:#c2410c;font-weight:600">Nunca acessou</span>';
      }
      if (riscoCancelamento) {
        celulaAcesso += ' ⚠️';
      }

      const tr = el(`
        <tr${riscoCancelamento ? ' style="background:#fff7ed"' : ''}>
          <td><span class="nome-clicavel" style="cursor:pointer;color:#1d4ed8;text-decoration:underline">${escapeHtml(c.aluno_nome)}</span></td>
          <td>${escapeHtml(c.descricao) || '—'}<br>${etiquetaRecorrencia(c.recorrencia)}</td>
          <td>${formatarMoeda(c.valor_centavos)}</td>
          <td>${c.vencimento ? formatarDataOuDataHora(c.vencimento) : '—'}</td>
          <td><span class="badge ${escapeHtml(c.status)}">${escapeHtml(c.status)}</span></td>
          <td>${formatarDataOuDataHora(dataPago)}</td>
          <td>${valorPago > 0 ? formatarMoeda(valorPago) : '—'}</td>
          <td title="${riscoCancelamento ? 'Conta em atraso e sem acesso no período selecionado — possível risco de cancelamento.' : ''}">${celulaAcesso}</td>
          <td>
            <button class="btn-linha" data-acao="editar">Alterar</button>
            <button class="btn-linha" data-acao="parcelar">Parcelar</button>
            <button class="btn-linha perigo" data-acao="excluir">Excluir</button>
          </td>
        </tr>
      `);
      tr.querySelector('.nome-clicavel').addEventListener('click', () => abrirPerfilAluno(c.aluno_id));
      tr.querySelector('[data-acao="editar"]').addEventListener('click', () => abrirModalConta(c));
      tr.querySelector('[data-acao="parcelar"]').addEventListener('click', () => abrirModalParcelamento({ modo: 'existente', conta: c }));
      tr.querySelector('[data-acao="excluir"]').addEventListener('click', async () => {
        if (!confirmar('Excluir esta conta a receber?')) return;
        try {
          await api(`/api/pagamentos/cobrancas/${c.id}`, { method: 'DELETE' });
          mostrarToast('Conta excluída.');
          carregarContas();
      carregarFinanceiroPerfil();
        } catch (err) { mostrarToast(err.message, true); }
      });
      tbody.appendChild(tr);
    });

    resumoEl.textContent = `${contas.length} conta(s) — total ${formatarMoeda(totalValor)}, pago ${formatarMoeda(totalPago)}`;
  } catch (err) { mostrarToast(err.message, true); }
}

// Troca o texto do label "Vencimento de"/"até" conforme o filtro escolhido
// (Vencimento ou Data de pagamento), pra não confundir qual data está sendo filtrada.
function atualizarLabelPeriodoContas() {
  const campoData = document.getElementById('conta-filtro-data-campo').value || 'vencimento';
  document.getElementById('conta-periodo-de-label').textContent =
    campoData === 'pagamento' ? 'Data de pagamento de' : 'Vencimento de';
}

document.getElementById('filtro-conta-aluno').addEventListener('change', carregarContas);
document.getElementById('filtro-conta-status').addEventListener('change', carregarContas);
document.getElementById('filtro-conta-tipo').addEventListener('change', carregarContas);
document.getElementById('mostrar-inativos-contas').addEventListener('change', carregarContas);
document.getElementById('conta-filtro-data-campo').addEventListener('change', (ev) => {
  localStorage.setItem('contaFiltroDataCampo', ev.target.value);
  atualizarLabelPeriodoContas();
  carregarContas();
});
document.getElementById('conta-periodo-de').addEventListener('change', (ev) => {
  localStorage.setItem('contaPeriodoDe', ev.target.value);
  carregarContas();
});
document.getElementById('conta-periodo-ate').addEventListener('change', (ev) => {
  localStorage.setItem('contaPeriodoAte', ev.target.value);
  carregarContas();
});

let buscaContaTimeout = null;
document.getElementById('busca-conta-nome').addEventListener('input', () => {
  clearTimeout(buscaContaTimeout);
  buscaContaTimeout = setTimeout(carregarContas, 300);
});

// Filtro "Último acesso" (identificar quem parou de frequentar) — período manual
// (datas) ou atalho pronto ("sem acesso há mais de N dias", que preenche o campo
// "até" com hoje-N e limpa o "de", pra pegar todo mundo sem acesso desde então).
document.getElementById('conta-acesso-de').addEventListener('change', () => {
  document.getElementById('conta-acesso-atalho').value = '';
  carregarContas();
});
document.getElementById('conta-acesso-ate').addEventListener('change', () => {
  document.getElementById('conta-acesso-atalho').value = '';
  carregarContas();
});
document.getElementById('conta-acesso-atalho').addEventListener('change', (ev) => {
  const dias = ev.target.value;
  const campoDe = document.getElementById('conta-acesso-de');
  const campoAte = document.getElementById('conta-acesso-ate');
  if (!dias) { campoDe.value = ''; campoAte.value = ''; carregarContas(); return; }
  // Janela de hoje até N dias atrás: quem NÃO tiver nenhum acesso dentro dela é
  // quem está "sem acesso há mais de N dias" — não basta olhar só até uma data no
  // passado, senão um aluno que veio ontem apareceria como "sem acesso" também.
  const limite = new Date();
  limite.setDate(limite.getDate() - Number(dias));
  campoDe.value = `${limite.getFullYear()}-${String(limite.getMonth() + 1).padStart(2, '0')}-${String(limite.getDate()).padStart(2, '0')}`;
  campoAte.value = hojeLocalISO();
  carregarContas();
});
document.getElementById('btn-limpar-filtro-acesso').addEventListener('click', () => {
  document.getElementById('conta-acesso-de').value = '';
  document.getElementById('conta-acesso-ate').value = '';
  document.getElementById('conta-acesso-atalho').value = '';
  carregarContas();
});

// Mostrar/ocultar os formulários de "conta manual" e "gerar cobrança" (ficam
// recolhidos por padrão para a tabela de Contas a Receber aparecer primeiro).
document.getElementById('btn-toggle-conta-manual').addEventListener('click', () => {
  document.getElementById('form-conta-manual').classList.toggle('oculto');
  document.getElementById('form-cobranca').classList.add('oculto');
  popularSelectPlanoParaConta(document.getElementById('conta-plano'));
});
document.getElementById('btn-toggle-cobranca').addEventListener('click', () => {
  document.getElementById('form-cobranca').classList.toggle('oculto');
  document.getElementById('form-conta-manual').classList.add('oculto');
});
document.getElementById('btn-cancelar-conta-manual').addEventListener('click', () => {
  document.getElementById('form-conta-manual').classList.add('oculto');
});
document.getElementById('btn-cancelar-cobranca').addEventListener('click', () => {
  document.getElementById('form-cobranca').classList.add('oculto');
});

// ---------------- Modal "Conta" (edição + histórico de pagamentos, estilo Secullum) ----------------

let modalContaAtual = null; // guarda a conta aberta no momento pra saber o id/valor/status atuais
let modalContaTotalPagoCentavos = 0; // soma dos pagamentos já lançados na conta aberta no modal

const ROTULOS_TIPO_PAGAMENTO = {
  dinheiro: 'Dinheiro', pix: 'Pix', cartao_credito: 'Cartão de crédito', cartao_debito: 'Cartão de débito',
  transferencia: 'Transferência bancária', boleto: 'Boleto', manual: 'Manual', outro: 'Outro',
};

async function abrirModalConta(conta) {
  modalContaAtual = conta;
  document.getElementById('mconta-id').value = conta.id;
  document.getElementById('mconta-aluno-nome').textContent = conta.aluno_nome || '—';
  document.getElementById('mconta-descricao').value = conta.descricao || '';
  document.getElementById('mconta-valor').value = (conta.valor_centavos / 100).toFixed(2);
  document.getElementById('mconta-vencimento').value = conta.vencimento || '';
  document.getElementById('mconta-valor-total').textContent = formatarMoeda(conta.valor_centavos);
  atualizarBadgeStatusModal(conta.status);
  document.getElementById('modal-conta').classList.remove('oculto');
  await carregarPagamentosModal();
}

function fecharModalConta() {
  document.getElementById('modal-conta').classList.add('oculto');
  modalContaAtual = null;
  // Se a tela de Pagamento Rápido estiver com um aluno selecionado, atualiza a
  // lista dele também (o modal pode ter sido aberto a partir de lá).
  if (typeof prAlunoSelecionadoId !== 'undefined' && prAlunoSelecionadoId) carregarContasPagamentoRapido(prAlunoSelecionadoId);
}

function atualizarBadgeStatusModal(status) {
  const badge = document.getElementById('mconta-status-badge');
  badge.textContent = status;
  badge.className = `badge ${status}`;
  document.getElementById('btn-remover-quitacao').classList.toggle('oculto', status !== 'pago');
  // Conta já quitada não aceita novo pagamento — precisa remover a quitação
  // primeiro (mesma regra aplicada no backend, POST .../pagamentos).
  document.getElementById('btn-add-pagamento').classList.toggle('oculto', status === 'pago');
  // Forçar pendente<->atrasado sem esperar o vencimento passar — útil pra
  // testar bloqueio de acesso/totem sem precisar recuar a data do sistema.
  // Não aparece se a conta já estiver paga/cancelada/estornada.
  document.getElementById('btn-marcar-atrasada').classList.toggle('oculto', status !== 'pendente');
  document.getElementById('btn-marcar-pendente').classList.toggle('oculto', status !== 'atrasado');
}

async function alterarStatusModalConta(novoStatus) {
  try {
    const resp = await api(`/api/pagamentos/cobrancas/${modalContaAtual.id}`, {
      method: 'PUT',
      body: JSON.stringify({ status: novoStatus }),
    });
    modalContaAtual.status = novoStatus;
    atualizarBadgeStatusModal(novoStatus);
    mostrarToast(novoStatus === 'atrasado' ? 'Conta marcada como atrasada.' : 'Conta marcada como pendente.');
    carregarContas();
    carregarFinanceiroPerfil();
    return resp;
  } catch (err) {
    mostrarToast(err.message, true);
  }
}

document.getElementById('btn-marcar-atrasada').addEventListener('click', () => alterarStatusModalConta('atrasado'));
document.getElementById('btn-marcar-pendente').addEventListener('click', () => alterarStatusModalConta('pendente'));

async function carregarPagamentosModal() {
  try {
    const pagamentos = await api(`/api/pagamentos/cobrancas/${modalContaAtual.id}/pagamentos`);
    const tbody = document.getElementById('mconta-lista-pagamentos');
    tbody.innerHTML = pagamentos.length ? '' : '<tr><td colspan="5">Nenhum pagamento lançado ainda.</td></tr>';
    let totalPago = 0;
    pagamentos.forEach((p) => {
      totalPago += p.valor_centavos;
      const tr = el(`
        <tr>
          <td>${formatarDataOuDataHora(p.data)}</td>
          <td>${formatarMoeda(p.valor_centavos)}</td>
          <td>${escapeHtml(ROTULOS_TIPO_PAGAMENTO[p.tipo] || p.tipo || '—')}</td>
          <td>${escapeHtml(p.conta_corrente) || '—'}</td>
          <td><button type="button" class="btn-linha perigo" data-acao="excluir-pagamento">Excluir</button></td>
        </tr>
      `);
      tr.querySelector('[data-acao="excluir-pagamento"]').addEventListener('click', async () => {
        if (!confirmar('Excluir este pagamento? A conta pode voltar a ficar pendente/atrasada.')) return;
        try {
          const resp = await api(`/api/pagamentos/cobrancas/${modalContaAtual.id}/pagamentos/${p.id}`, { method: 'DELETE' });
          mostrarToast('Pagamento excluído.');
          if (resp.cobranca) atualizarBadgeStatusModal(resp.cobranca.status);
          await carregarPagamentosModal();
          carregarContas();
      carregarFinanceiroPerfil();
        } catch (err) { mostrarToast(err.message, true); }
      });
      tbody.appendChild(tr);
    });
    modalContaTotalPagoCentavos = totalPago;
    document.getElementById('mconta-total-pago').textContent = formatarMoeda(totalPago);
  } catch (err) { mostrarToast(err.message, true); }
}

document.getElementById('btn-fechar-modal-conta').addEventListener('click', fecharModalConta);

// Lê os campos de edição da conta (descrição/valor/vencimento) direto do formulário.
function dadosEdicaoConta() {
  return {
    descricao: document.getElementById('mconta-descricao').value.trim(),
    valor_centavos: Math.round(parseFloat(document.getElementById('mconta-valor').value) * 100),
    vencimento: document.getElementById('mconta-vencimento').value || null,
  };
}

// Verdadeiro se o usuário mudou algo nos campos de edição (ex: valor, pra aplicar um
// desconto manual) mas ainda não clicou em "Salvar alterações" — usado pra não deixar
// a pessoa lançar um pagamento contra o valor ANTIGO por esquecer de salvar antes.
function edicaoContaTemAlteracoesPendentes() {
  if (!modalContaAtual) return false;
  const dados = dadosEdicaoConta();
  return dados.descricao !== (modalContaAtual.descricao || '')
    || dados.valor_centavos !== modalContaAtual.valor_centavos
    || (dados.vencimento || null) !== (modalContaAtual.vencimento || null);
}

// Salva as edições da conta (descrição/valor/vencimento) no backend e atualiza o
// estado local (modalContaAtual) e a UI do modal, sem necessariamente fechar o modal
// nem mostrar toast — usado tanto pelo submit do formulário quanto, silenciosamente,
// antes de abrir o modal de pagamento quando há uma edição de valor não salva.
async function salvarEdicaoConta({ mostrarFeedback = true } = {}) {
  const id = document.getElementById('mconta-id').value;
  const dados = dadosEdicaoConta();
  await api(`/api/pagamentos/cobrancas/${id}`, { method: 'PUT', body: JSON.stringify(dados) });
  Object.assign(modalContaAtual, dados);
  document.getElementById('mconta-valor-total').textContent = formatarMoeda(modalContaAtual.valor_centavos);
  if (mostrarFeedback) mostrarToast('Conta atualizada.');
  carregarContas();
  carregarFinanceiroPerfil();
}

document.getElementById('form-modal-conta').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  try {
    await salvarEdicaoConta();
    fecharModalConta();
  } catch (err) { mostrarToast(err.message, true); }
});

document.getElementById('btn-excluir-conta-modal').addEventListener('click', async () => {
  if (!confirmar('Excluir esta conta a receber?')) return;
  try {
    await api(`/api/pagamentos/cobrancas/${modalContaAtual.id}`, { method: 'DELETE' });
    mostrarToast('Conta excluída.');
    fecharModalConta();
    carregarContas();
      carregarFinanceiroPerfil();
  } catch (err) { mostrarToast(err.message, true); }
});

document.getElementById('btn-remover-quitacao').addEventListener('click', async () => {
  if (!confirmar('Remover a quitação desta conta? Ela volta a ficar pendente/atrasada (o histórico de pagamentos é mantido).')) return;
  try {
    const resp = await api(`/api/pagamentos/cobrancas/${modalContaAtual.id}/remover-quitacao`, { method: 'POST' });
    mostrarToast('Quitação removida.');
    atualizarBadgeStatusModal(resp.cobranca.status);
    carregarContas();
      carregarFinanceiroPerfil();
  } catch (err) { mostrarToast(err.message, true); }
});

// ---------------- Modal "Pagamento" (lançar um recebimento numa conta) ----------------
// Se o plano vinculado à conta tem desconto configurado para uma forma de
// pagamento específica (ex: "5% no dinheiro" — ver aba Planos), esse desconto
// é aplicado automaticamente no campo "Valor" sempre que essa forma é
// selecionada aqui, sem precisar calcular na mão. Some ao trocar de volta pra
// outra forma de pagamento.

let pagamentoSaldoCentavos = 0; // saldo em aberto da conta no momento em que o modal foi aberto

function calcularValorComDesconto(saldoCentavos, plano) {
  if (!plano?.plano_desconto_tipo) return saldoCentavos;
  const desconto = plano.plano_desconto_tipo === 'percentual'
    ? Math.round(saldoCentavos * (plano.plano_desconto_percentual / 100))
    : Math.min(plano.plano_desconto_valor_centavos, saldoCentavos);
  return Math.max(saldoCentavos - desconto, 0);
}

// Calcula, a partir do estado atual da tela (forma de pagamento selecionada + caixinha
// marcada/desmarcada), se o desconto automático vale pra este pagamento e quanto ele
// representa em centavos. Usado tanto pra atualizar o campo "Valor" quanto, no submit,
// pra abater o mesmo desconto do valor OFICIAL da conta (senão o pagamento com desconto
// nunca fecha o valor cheio da conta e ela não sai de "pendente" — o desconto precisa
// valer nos dois lugares, não só no valor digitado do pagamento).
function obterInfoDescontoPagamento() {
  const tipoSelecionado = document.getElementById('pagamento-tipo').value;
  const checkboxEl = document.getElementById('pagamento-aplicar-desconto');
  const plano = modalContaAtual;
  const descontoConfigurado = plano?.plano_desconto_tipo
    && plano.plano_desconto_forma_pagamento === tipoSelecionado;
  const descontoAplicavel = descontoConfigurado && checkboxEl.checked;
  if (!descontoAplicavel) return { descontoConfigurado, descontoAplicavel: false, descontoCentavos: 0, valorComDesconto: pagamentoSaldoCentavos };
  const valorComDesconto = calcularValorComDesconto(pagamentoSaldoCentavos, plano);
  const descontoCentavos = pagamentoSaldoCentavos - valorComDesconto;
  return { descontoConfigurado, descontoAplicavel: true, descontoCentavos, valorComDesconto };
}

function atualizarValorPagamentoComDesconto() {
  const tipoSelecionado = document.getElementById('pagamento-tipo').value;
  const avisoEl = document.getElementById('pagamento-desconto-aviso');
  const campoCheckboxEl = document.getElementById('campo-pagamento-desconto');
  const plano = modalContaAtual;
  const { descontoConfigurado, descontoAplicavel, valorComDesconto } = obterInfoDescontoPagamento();

  // A caixinha só aparece quando existe um desconto configurado (na aba Planos) pra
  // essa forma de pagamento — marcada por padrão (aplica automático, como já era antes),
  // mas dá pra desmarcar na hora se, por algum motivo, esse pagamento específico não
  // deve levar o desconto (ex: aluno já usou o desconto em outro lugar).
  campoCheckboxEl.classList.toggle('oculto', !descontoConfigurado);

  document.getElementById('pagamento-valor').value = (valorComDesconto / 100).toFixed(2);

  if (descontoAplicavel) {
    const rotuloDesconto = plano.plano_desconto_tipo === 'percentual'
      ? `${plano.plano_desconto_percentual}%`
      : formatarMoeda(plano.plano_desconto_valor_centavos);
    avisoEl.textContent = `Desconto de ${rotuloDesconto} aplicado — o valor da conta também será reduzido (pagamento em ${ROTULOS_TIPO_PAGAMENTO[tipoSelecionado] || tipoSelecionado}).`;
    avisoEl.classList.remove('oculto');
  } else {
    avisoEl.classList.add('oculto');
  }
}

// Verdadeiro enquanto o POST de lançar pagamento está em voo — usado pra impedir
// duplo clique, travar o fechamento do modal (X/Cancelar/clique fora) e avisar se a
// pessoa tentar fechar a aba nesse meio tempo. Existe porque um pagamento "lançado"
// que na verdade falhou no meio do caminho (aba fechada, rede caiu) e passou
// despercebido já causou um caso real de mensalidade marcada como atrasada mesmo
// depois de paga (2026-08-17) — o erro não teve nada visível além de um toast que
// some sozinho em poucos segundos.
let pagamentoEmAndamento = false;

function mostrarErroPersistentePagamento(mensagem) {
  document.getElementById('pagamento-erro-persistente-texto').textContent = mensagem;
  document.getElementById('pagamento-erro-persistente').classList.remove('oculto');
}

function esconderErroPersistentePagamento() {
  document.getElementById('pagamento-erro-persistente').classList.add('oculto');
}

document.getElementById('btn-fechar-pagamento-erro').addEventListener('click', esconderErroPersistentePagamento);

// Trava/destrava tudo que poderia fechar ou reenviar o modal enquanto o pagamento
// está sendo salvo — o botão OK mostra "Salvando..." pra ficar óbvio que algo está
// acontecendo, em vez de parecer travado.
function definirPagamentoEmAndamento(emAndamento) {
  pagamentoEmAndamento = emAndamento;
  document.getElementById('btn-salvar-pagamento').disabled = emAndamento;
  document.getElementById('btn-salvar-pagamento').textContent = emAndamento ? 'Salvando...' : 'OK';
  document.getElementById('btn-cancelar-modal-pagamento').disabled = emAndamento;
  document.getElementById('btn-fechar-modal-pagamento').disabled = emAndamento;
}

// Rede de segurança final: se por algum motivo a pessoa tentar fechar/recarregar a
// aba com o POST ainda em voo, o navegador pergunta antes — evita o caso de fechar a
// aba achando que já salvou, quando na verdade a requisição foi abortada no meio.
window.addEventListener('beforeunload', (ev) => {
  if (!pagamentoEmAndamento) return;
  ev.preventDefault();
  ev.returnValue = '';
});

function abrirModalPagamento() {
  pagamentoSaldoCentavos = Math.max(modalContaAtual.valor_centavos - modalContaTotalPagoCentavos, 0);

  document.getElementById('pagamento-data').value = hojeLocalISO();
  document.getElementById('pagamento-tipo').value = 'dinheiro';
  document.getElementById('pagamento-conta-corrente').value = 'Caixa da empresa';
  document.getElementById('pagamento-aplicar-desconto').checked = true;
  esconderErroPersistentePagamento();
  definirPagamentoEmAndamento(false);
  atualizarValorPagamentoComDesconto();
  document.getElementById('modal-pagamento').classList.remove('oculto');
}

function fecharModalPagamento() {
  // Nunca fecha silenciosamente com um envio em andamento — a pessoa precisa ver o
  // resultado (sucesso ou erro) antes de sair da tela.
  if (pagamentoEmAndamento) return;
  document.getElementById('modal-pagamento').classList.add('oculto');
}

document.getElementById('btn-add-pagamento').addEventListener('click', async () => {
  // Se a pessoa mexeu no valor (ex: pra aplicar um desconto manual) mas esqueceu de
  // clicar em "Salvar alterações" antes de lançar o pagamento, salva agora — senão o
  // pagamento seria conferido contra o valor antigo e a conta nunca sairia de "pendente".
  if (edicaoContaTemAlteracoesPendentes()) {
    try {
      await salvarEdicaoConta({ mostrarFeedback: false });
      mostrarToast('O valor da conta foi salvo automaticamente antes de lançar o pagamento.');
    } catch (err) {
      mostrarToast(err.message, true);
      return;
    }
  }
  abrirModalPagamento();
});
document.getElementById('btn-fechar-modal-pagamento').addEventListener('click', fecharModalPagamento);
document.getElementById('btn-cancelar-modal-pagamento').addEventListener('click', fecharModalPagamento);
document.getElementById('pagamento-tipo').addEventListener('change', atualizarValorPagamentoComDesconto);
document.getElementById('pagamento-aplicar-desconto').addEventListener('change', atualizarValorPagamentoComDesconto);

document.getElementById('form-modal-pagamento').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  if (pagamentoEmAndamento) return; // duplo clique/duplo submit — ignora
  const dados = {
    data: document.getElementById('pagamento-data').value,
    valor_centavos: Math.round(parseFloat(document.getElementById('pagamento-valor').value) * 100),
    tipo: document.getElementById('pagamento-tipo').value,
    conta_corrente: document.getElementById('pagamento-conta-corrente').value.trim() || null,
  };
  esconderErroPersistentePagamento();
  definirPagamentoEmAndamento(true);
  try {
    // Quando a caixinha "Aplicar desconto automático" está marcada, o desconto precisa
    // ser abatido do valor OFICIAL da conta também, não só do valor digitado do
    // pagamento — senão o pagamento (já com desconto) nunca fecha o valor cheio da
    // conta no backend e ela nunca sai de "pendente".
    const { descontoAplicavel, descontoCentavos } = obterInfoDescontoPagamento();
    if (descontoAplicavel && descontoCentavos > 0) {
      const novoValorConta = Math.max(modalContaAtual.valor_centavos - descontoCentavos, 0);
      await api(`/api/pagamentos/cobrancas/${modalContaAtual.id}`, {
        method: 'PUT',
        body: JSON.stringify({ valor_centavos: novoValorConta }),
      });
      modalContaAtual.valor_centavos = novoValorConta;
      document.getElementById('mconta-valor').value = (novoValorConta / 100).toFixed(2);
      document.getElementById('mconta-valor-total').textContent = formatarMoeda(novoValorConta);
    }

    const resp = await api(`/api/pagamentos/cobrancas/${modalContaAtual.id}/pagamentos`, { method: 'POST', body: JSON.stringify(dados) });
    if (resp.enfileirado) {
      mostrarToast(resp.aviso);
    } else {
      mostrarToast(resp.cobranca?.status === 'pago' ? 'Pagamento lançado — conta quitada!' : 'Pagamento lançado.');
    }
    if (resp.cobranca) atualizarBadgeStatusModal(resp.cobranca.status);
    definirPagamentoEmAndamento(false);
    fecharModalPagamento();
    await carregarPagamentosModal();
    carregarContas();
      carregarFinanceiroPerfil();
  } catch (err) {
    // Erro persistente (não some sozinho) além do toast — o modal continua aberto e
    // travado até a pessoa ler e decidir se tenta de novo ou fecha por conta própria.
    definirPagamentoEmAndamento(false);
    mostrarErroPersistentePagamento(`Não foi possível salvar o pagamento: ${err.message}`);
    mostrarToast(err.message, true);
  }
});

// ---------------- Modal "Parcelamentos" (Parcelar Conta / Incluir Conta Parcelada) ----------------

let modalParcelamentoModo = null; // 'existente' | 'novo'
let modalParcelamentoConta = null; // conta original, só quando modo === 'existente'

// Mesma lógica do backend (gerarParcelas em pagamentos.routes.js) — replicada aqui só
// pra "Prever parcelamento" responder na hora, sem round-trip. Se mudar uma, muda a outra.
function gerarParcelasPreview({
  valorTotalCentavos, numParcelas, dataPrimeiraParcela, diaVencimento,
  valorPrimeiraEspecialCentavos, taxaJurosPercentual, tipoJuros, arredondar,
}) {
  const temPrimeiraEspecial = valorPrimeiraEspecialCentavos != null;
  const restante = temPrimeiraEspecial ? valorTotalCentavos - valorPrimeiraEspecialCentavos : valorTotalCentavos;
  const qtdRestantes = temPrimeiraEspecial ? numParcelas - 1 : numParcelas;
  const valorBase = qtdRestantes > 0 ? restante / qtdRestantes : restante;
  const taxa = (taxaJurosPercentual || 0) / 100;

  const parcelas = [];
  for (let i = 0; i < numParcelas; i++) {
    let valor;
    if (i === 0 && temPrimeiraEspecial) {
      valor = valorPrimeiraEspecialCentavos;
    } else {
      valor = taxa > 0
        ? (tipoJuros === 'composto' ? valorBase * Math.pow(1 + taxa, i) : valorBase * (1 + taxa * i))
        : valorBase;
    }
    valor = arredondar ? Math.round(valor / 100) * 100 : Math.round(valor);

    const data = new Date(`${dataPrimeiraParcela}T00:00:00`);
    data.setMonth(data.getMonth() + i);
    if (diaVencimento) data.setDate(Math.min(diaVencimento, 28));
    parcelas.push({ data: data.toISOString().slice(0, 10), valor_centavos: valor });
  }

  const soma = parcelas.reduce((acc, p) => acc + p.valor_centavos, 0);
  const diferenca = valorTotalCentavos - soma;
  if (diferenca !== 0) parcelas[parcelas.length - 1].valor_centavos += diferenca;

  return parcelas;
}

async function abrirModalParcelamento({ modo, conta, alunoIdPreselect }) {
  modalParcelamentoModo = modo;
  modalParcelamentoConta = conta || null;

  document.getElementById('mparc-bloco-novo').classList.toggle('oculto', modo !== 'novo');
  document.getElementById('mparc-bloco-existente').classList.toggle('oculto', modo !== 'existente');

  const hoje = hojeLocalISO();
  if (modo === 'novo') {
    const selectAluno = document.getElementById('mparc-aluno');
    await popularSelectAlunos(selectAluno);
    // Aberto a partir da aba Financeiro do perfil: já vem com o aluno certo e travado,
    // já que o contexto (qual aluno) já está definido pela página onde o admin está.
    if (alunoIdPreselect) {
      selectAluno.value = alunoIdPreselect;
      selectAluno.disabled = true;
    } else {
      selectAluno.disabled = false;
    }
    document.getElementById('mparc-descricao').value = 'Mensalidade';
    document.getElementById('mparc-valor-total').value = '';
    document.getElementById('mparc-valor-total').disabled = false;
    document.getElementById('mparc-data-primeira').value = hoje;
  } else {
    document.getElementById('mparc-aluno-nome').textContent = conta.aluno_nome || '—';
    document.getElementById('mparc-descricao-existente').textContent = conta.descricao || 'Mensalidade';
    document.getElementById('mparc-valor-total').value = (conta.valor_centavos / 100).toFixed(2);
    document.getElementById('mparc-valor-total').disabled = true; // parcela sempre soma o valor atual da conta
    document.getElementById('mparc-data-primeira').value = conta.vencimento || hoje;
  }

  document.getElementById('mparc-parcelas').value = 2;
  document.getElementById('mparc-dia-vencimento').value = '';
  document.getElementById('mparc-chk-primeira-especial').checked = false;
  document.getElementById('mparc-valor-primeira-especial').value = '';
  document.getElementById('mparc-valor-primeira-especial').disabled = true;
  document.getElementById('mparc-chk-juros').checked = false;
  document.getElementById('mparc-taxa-juros').value = '';
  document.getElementById('mparc-taxa-juros').disabled = true;
  document.getElementById('mparc-tipo-juros').disabled = true;
  document.getElementById('mparc-chk-arredondar').checked = false;
  document.getElementById('mparc-chk-quitadas').checked = false;
  document.getElementById('mparc-lista-preview').innerHTML = '<tr><td colspan="2">Clique em "Prever parcelamento" pra ver as parcelas.</td></tr>';
  document.getElementById('mparc-total-preview').textContent = 'R$ 0,00';

  document.getElementById('modal-parcelamento').classList.remove('oculto');
}

function fecharModalParcelamento() {
  document.getElementById('modal-parcelamento').classList.add('oculto');
}

document.getElementById('mparc-chk-primeira-especial').addEventListener('change', (ev) => {
  document.getElementById('mparc-valor-primeira-especial').disabled = !ev.target.checked;
});
document.getElementById('mparc-chk-juros').addEventListener('change', (ev) => {
  document.getElementById('mparc-taxa-juros').disabled = !ev.target.checked;
  document.getElementById('mparc-tipo-juros').disabled = !ev.target.checked;
});

// Lê os campos do formulário e devolve o payload usado tanto pra prévia (client) quanto
// pro envio real (servidor) — os nomes de campo já saem no formato que a API espera.
function lerFormParcelamento() {
  const chkPrimeira = document.getElementById('mparc-chk-primeira-especial').checked;
  const chkJuros = document.getElementById('mparc-chk-juros').checked;
  const diaVencimento = document.getElementById('mparc-dia-vencimento').value;
  return {
    valor_centavos: Math.round(parseFloat(document.getElementById('mparc-valor-total').value || '0') * 100),
    parcelas: parseInt(document.getElementById('mparc-parcelas').value, 10),
    data_primeira_parcela: document.getElementById('mparc-data-primeira').value,
    dia_vencimento: diaVencimento ? parseInt(diaVencimento, 10) : null,
    valor_primeira_especial_centavos: chkPrimeira
      ? Math.round(parseFloat(document.getElementById('mparc-valor-primeira-especial').value || '0') * 100)
      : null,
    taxa_juros_percentual: chkJuros ? parseFloat(document.getElementById('mparc-taxa-juros').value || '0') : 0,
    tipo_juros: document.getElementById('mparc-tipo-juros').value,
    arredondar: document.getElementById('mparc-chk-arredondar').checked,
    lancar_quitadas: document.getElementById('mparc-chk-quitadas').checked,
  };
}

document.getElementById('btn-prever-parcelamento').addEventListener('click', () => {
  const dados = lerFormParcelamento();
  if (!dados.valor_centavos || !dados.parcelas || !dados.data_primeira_parcela) {
    mostrarToast('Preencha valor total, parcelas e data da 1ª parcela pra prever.', true);
    return;
  }
  const parcelas = gerarParcelasPreview({
    valorTotalCentavos: dados.valor_centavos,
    numParcelas: dados.parcelas,
    dataPrimeiraParcela: dados.data_primeira_parcela,
    diaVencimento: dados.dia_vencimento,
    valorPrimeiraEspecialCentavos: dados.valor_primeira_especial_centavos,
    taxaJurosPercentual: dados.taxa_juros_percentual,
    tipoJuros: dados.tipo_juros,
    arredondar: dados.arredondar,
  });
  const tbody = document.getElementById('mparc-lista-preview');
  tbody.innerHTML = parcelas.map((p) => `
    <tr><td>${new Date(`${p.data}T00:00:00`).toLocaleDateString('pt-BR')}</td><td>${formatarMoeda(p.valor_centavos)}</td></tr>
  `).join('');
  const total = parcelas.reduce((acc, p) => acc + p.valor_centavos, 0);
  document.getElementById('mparc-total-preview').textContent = formatarMoeda(total);
});

document.getElementById('btn-fechar-modal-parcelamento').addEventListener('click', fecharModalParcelamento);
document.getElementById('btn-cancelar-modal-parcelamento').addEventListener('click', fecharModalParcelamento);

document.getElementById('btn-nova-conta-parcelada').addEventListener('click', () => abrirModalParcelamento({ modo: 'novo' }));

document.getElementById('btn-parcelar-conta-modal').addEventListener('click', () => {
  const conta = modalContaAtual;
  fecharModalConta();
  abrirModalParcelamento({ modo: 'existente', conta });
});

document.getElementById('form-modal-parcelamento').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const dados = lerFormParcelamento();

  // Validação manual (não dá pra confiar em `required` nativo aqui: o campo de aluno
  // fica escondido no modo "existente", e o Chrome bloqueia o submit silenciosamente
  // — sem mostrar nada na tela — quando um campo required não é focável).
  if (!dados.valor_centavos) {
    mostrarToast('Informe o valor total.', true);
    return;
  }
  if (!dados.parcelas || dados.parcelas < 2) {
    mostrarToast('Informe pelo menos 2 parcelas.', true);
    return;
  }
  if (!dados.data_primeira_parcela) {
    mostrarToast('Informe a data da 1ª parcela.', true);
    return;
  }
  const alunoId = modalParcelamentoModo === 'novo' ? document.getElementById('mparc-aluno').value : null;
  if (modalParcelamentoModo === 'novo' && !alunoId) {
    mostrarToast('Selecione um aluno.', true);
    return;
  }

  try {
    if (modalParcelamentoModo === 'existente') {
      await api(`/api/pagamentos/cobrancas/${modalParcelamentoConta.id}/parcelar`, { method: 'POST', body: JSON.stringify(dados) });
    } else {
      const payload = {
        ...dados,
        aluno_id: alunoId,
        descricao: document.getElementById('mparc-descricao').value.trim() || 'Mensalidade',
      };
      await api('/api/pagamentos/cobrancas/parceladas', { method: 'POST', body: JSON.stringify(payload) });
    }
    mostrarToast('Parcelamento criado.');
    fecharModalParcelamento();
    carregarContas();
      carregarFinanceiroPerfil();
  } catch (err) { mostrarToast(err.message, true); }
});

document.getElementById('form-conta-manual').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  try {
    const alunoId = document.getElementById('conta-aluno').value;
    const vendeu = await tentarVenderProdutoServicoNaConta(
      document.getElementById('conta-plano'),
      alunoId,
      document.getElementById('conta-vencimento'),
    );
    if (!vendeu) {
      const dados = {
        aluno_id: alunoId,
        descricao: document.getElementById('conta-descricao').value.trim() || 'Mensalidade',
        valor_centavos: Math.round(parseFloat(document.getElementById('conta-valor').value) * 100),
        vencimento: document.getElementById('conta-vencimento').value || null,
        status: document.getElementById('conta-status').value,
        // Plano escolhido → o servidor liga a conta na matrícula desse plano (traz o
        // desconto no pagamento e evita o gerador criar a mesma mensalidade de novo).
        plano_id: document.getElementById('conta-plano').selectedOptions[0]?.dataset.tipo === 'plano'
          ? document.getElementById('conta-plano').value : null,
      };
      await api('/api/pagamentos/cobrancas', { method: 'POST', body: JSON.stringify(dados) });
    }
    mostrarToast(vendeu ? 'Venda registrada — conta gerada em Contas a Receber.' : 'Conta cadastrada.');
    ev.target.reset();
    document.getElementById('form-conta-manual').classList.add('oculto');
    carregarContas();
      carregarFinanceiroPerfil();
  } catch (err) { mostrarToast(err.message, true); }
});

document.getElementById('form-cobranca').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const dados = {
    aluno_id: document.getElementById('cobranca-aluno').value,
    descricao: document.getElementById('cobranca-descricao').value.trim() || 'Mensalidade',
    valor_centavos: Math.round(parseFloat(document.getElementById('cobranca-valor').value) * 100),
  };
  const resultadoEl = document.getElementById('cobranca-resultado');
  try {
    const resp = await api('/api/pagamentos/cobrar', { method: 'POST', body: JSON.stringify(dados) });
    resultadoEl.classList.remove('oculto');
    resultadoEl.innerHTML = resp.link_pagamento
      ? `Cobrança criada. Link: <a href="${escapeHtml(resp.link_pagamento)}" target="_blank" rel="noopener">${escapeHtml(resp.link_pagamento)}</a>`
      : `Cobrança criada, mas o Mercado Pago não retornou um link (verifique as credenciais no .env).`;
    mostrarToast('Cobrança gerada.');
    carregarContas();
      carregarFinanceiroPerfil();
  } catch (err) {
    resultadoEl.classList.remove('oculto');
    resultadoEl.textContent = `Erro ao gerar cobrança: ${err.message}`;
    mostrarToast(err.message, true);
  }
});

// ---------------- PROVEDOR DO PIX (admin) ----------------
let provedorPixEstado = null;
async function carregarProvedorPix() {
  const estado = document.getElementById('pix-provedor-estado');
  if (!estado) return;
  try {
    const s = await api('/api/pix-provedor');
    provedorPixEstado = s;
    const nome = (p) => (p === 'infinitepay' ? 'InfinitePay' : 'Mercado Pago');
    estado.textContent = `Pix em uso: ${nome(s.ativo)}`;
    const btn = document.getElementById('btn-pix-provedor-alternar');
    btn.textContent = s.ativo === 'infinitepay' ? 'Voltar para o Mercado Pago' : 'Ligar a InfinitePay';
    const aviso = document.getElementById('pix-provedor-aviso');
    aviso.textContent = s.ativo === 'mercadopago' && !s.infinitepay_configurado
      ? 'InfinitePay ainda não configurada no servidor (variável INFINITEPAY_HANDLE).'
      : (s.ativo === 'mercadopago' && !s.app_url_configurada ? 'Falta a variável APP_URL no servidor para ligar a InfinitePay.' : '');
  } catch (err) { estado.textContent = ''; mostrarToast(err.message, true); }
}
document.getElementById('btn-pix-provedor-alternar').addEventListener('click', async () => {
  if (!provedorPixEstado) return;
  const novo = provedorPixEstado.ativo === 'infinitepay' ? 'mercadopago' : 'infinitepay';
  const nomeNovo = novo === 'infinitepay' ? 'InfinitePay' : 'Mercado Pago';
  if (!window.confirm(`Os novos pagamentos por Pix passarão a ser feitos pelo ${nomeNovo}. Continuar?`)) return;
  try {
    await api('/api/pix-provedor', { method: 'PUT', body: JSON.stringify({ provedor: novo }) });
    mostrarToast(`Pix agora usa ${nomeNovo}.`);
  } catch (err) { mostrarToast(err.message, true); }
  carregarProvedorPix();
});

// ---------------- ACESSO DOS ALUNOS AO PORTAL (admin e recepção) ----------------

async function carregarAcessoPortal(ev, inicio = 0) {
  const tbody = document.getElementById('lista-acesso-portal');
  const q = new URLSearchParams();
  const busca = document.getElementById('acesso-portal-busca').value.trim();
  const filtro = document.getElementById('acesso-portal-filtro').value;
  if (busca) q.set('busca', busca);
  if (filtro) q.set('filtro', filtro);
  if (document.getElementById('acesso-portal-inativos').checked) q.set('inativos', '1');
  q.set('inicio', String(inicio));
  try {
    const { total, itens: lista } = await api(`/api/acesso-portal?${q.toString()}`);
    if (inicio === 0) tbody.innerHTML = '';
    document.getElementById('acesso-portal-mais')?.remove();
    if (!total) tbody.innerHTML = '<tr><td colspan="6">Nenhum aluno encontrado.</td></tr>';
    const mostrados = inicio + lista.length;
    document.getElementById('acesso-portal-resumo').textContent = `Mostrando ${mostrados} de ${total} aluno(s).`;
    lista.forEach((a) => {
      const tr = el(`
        <tr>
          <td>${escapeHtml(a.nome)}<div style="font-size:12px;color:#667085">${escapeHtml(a.cpf || '')}</div></td>
          <td>${escapeHtml(a.email) || '<span style="color:#b42318">sem e-mail</span>'}</td>
          <td><span class="badge ${a.ja_acessou ? 'ativo' : 'inadimplente'}">${a.ja_acessou ? 'já acessou' : 'nunca acessou'}</span></td>
          <td>${a.ultimo_acesso ? parseDataHoraServidor(a.ultimo_acesso).toLocaleString('pt-BR') : '—'}</td>
          <td>${a.google ? '<span class="badge ativo">conectado</span>' : '—'}</td>
          <td>
            <button class="btn-linha" data-acao="senha">Ver senha</button>
            ${a.ja_acessou ? '<button class="btn-linha" data-acao="refazer">Refazer 1º acesso</button>' : ''}
            ${a.google ? '<button class="btn-linha perigo" data-acao="desconectar">Desconectar Google</button>' : ''}
            <button class="btn-linha" data-acao="historico">Histórico</button>
            <button class="btn-linha" data-acao="perfil">Abrir cadastro</button>
          </td>
        </tr>`);
      tr.querySelector('[data-acao="senha"]').addEventListener('click', async () => {
        try {
          const r = await api(`/api/acesso-portal/${a.id}/senha`, { method: 'POST' });
          window.alert(`Senha do portal de ${a.nome}:\n\n${r.senha}\n\nO aluno entra com o CPF e esta senha.`);
        } catch (err) { mostrarToast(err.message, true); }
      });
      const refazer = tr.querySelector('[data-acao="refazer"]');
      if (refazer) refazer.addEventListener('click', async () => {
        if (!window.confirm(`Na próxima entrada de ${a.nome}, a senha será mostrada de novo na tela. Continuar?`)) return;
        try { await api(`/api/acesso-portal/${a.id}/refazer-primeiro-acesso`, { method: 'POST' }); mostrarToast('Pronto.'); carregarAcessoPortal(); } catch (err) { mostrarToast(err.message, true); }
      });
      const desconectar = tr.querySelector('[data-acao="desconectar"]');
      if (desconectar) desconectar.addEventListener('click', async () => {
        if (!window.confirm(`Desconectar a conta Google de ${a.nome}? Ele(a) poderá conectar outra no portal.`)) return;
        try { await api(`/api/acesso-portal/${a.id}/google`, { method: 'DELETE' }); mostrarToast('Google desconectado.'); carregarAcessoPortal(); } catch (err) { mostrarToast(err.message, true); }
      });
      tr.querySelector('[data-acao="perfil"]').addEventListener('click', () => abrirPerfilAluno(a.id));
      let linhaHist = null;
      tr.querySelector('[data-acao="historico"]').addEventListener('click', async () => {
        if (linhaHist) { linhaHist.remove(); linhaHist = null; return; }
        try {
          const d = await api(`/api/acesso-portal/${a.id}`);
          const itens = d.historico.length
            ? d.historico.map((h) => `<li>${parseDataHoraServidor(h.criado_em).toLocaleString('pt-BR')} — ${h.usuario_email ? escapeHtml(h.usuario_email) + ' ' : 'o aluno '}${escapeHtml(h.acao)}</li>`).join('')
            : '<li>Nenhuma ação registrada ainda (o registro começou em 10/12/2026).</li>';
          linhaHist = el(`<tr><td colspan="6" style="background:#f8fafc"><b>Últimas ações do aluno no portal e da equipe nesta tela</b><ul style="margin:6px 0 0 18px;font-size:13px">${itens}</ul></td></tr>`);
          tr.after(linhaHist);
        } catch (err) { mostrarToast(err.message, true); }
      });
      tbody.appendChild(tr);
    });
    if (mostrados < total) {
      const mais = el('<tr id="acesso-portal-mais"><td colspan="6" style="text-align:center"><button class="btn-secundario">Carregar mais</button></td></tr>');
      mais.querySelector('button').addEventListener('click', () => carregarAcessoPortal(null, mostrados));
      tbody.appendChild(mais);
    }
  } catch (err) { mostrarToast(err.message, true); }
}
document.getElementById('btn-acesso-portal-buscar').addEventListener('click', carregarAcessoPortal);
document.getElementById('acesso-portal-busca').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); carregarAcessoPortal(); } });
document.getElementById('acesso-portal-filtro').addEventListener('change', carregarAcessoPortal);
document.getElementById('acesso-portal-inativos').addEventListener('change', carregarAcessoPortal);

// ---------------- USUÁRIOS ----------------

async function carregarUsuarios() {
  try {
    const usuarios = await api('/api/usuarios');
    const tbody = document.getElementById('lista-usuarios');
    tbody.innerHTML = '';
    usuarios.forEach((u) => {
      const tr = el(`
        <tr>
          <td>${escapeHtml(u.nome)}</td>
          <td>${escapeHtml(u.usuario) || '—'}</td>
          <td>${escapeHtml(u.email)}</td>
          <td>
            <select class="btn-linha" data-acao="papel" style="padding:5px">
              <option value="admin">admin</option>
              <option value="professor">professor</option>
              <option value="recepcao">recepcao</option>
            </select>
          </td>
          <td>
            <button class="btn-linha" data-acao="redefinir-senha">Redefinir senha</button>
            <button class="btn-linha perigo" data-acao="excluir">Excluir</button>
          </td>
        </tr>
      `);
      tr.querySelector('[data-acao="papel"]').value = u.papel;
      tr.querySelector('[data-acao="papel"]').addEventListener('change', async (ev) => {
        try {
          await api(`/api/usuarios/${u.id}/papel`, { method: 'PATCH', body: JSON.stringify({ papel: ev.target.value }) });
          mostrarToast('Papel atualizado.');
        } catch (err) { mostrarToast(err.message, true); }
      });
      tr.querySelector('[data-acao="redefinir-senha"]').addEventListener('click', async () => {
        const novaSenha = window.prompt(`Nova senha para ${u.nome} (mínimo 6 caracteres):`);
        if (novaSenha === null) return;
        try {
          await api(`/api/usuarios/${u.id}/senha`, { method: 'PUT', body: JSON.stringify({ senha: novaSenha }) });
          mostrarToast(`Senha de ${u.nome} redefinida.`);
        } catch (err) { mostrarToast(err.message, true); }
      });
      tr.querySelector('[data-acao="excluir"]').addEventListener('click', async () => {
        if (!confirmar(`Excluir o usuário "${u.nome}"?`)) return;
        try {
          await api(`/api/usuarios/${u.id}`, { method: 'DELETE' });
          mostrarToast('Usuário excluído.');
          carregarUsuarios();
        } catch (err) { mostrarToast(err.message, true); }
      });
      tbody.appendChild(tr);
    });
  } catch (err) { mostrarToast(err.message, true); }
}

document.getElementById('form-usuario').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const dados = {
    nome: document.getElementById('usuario-nome-novo').value.trim(),
    email: document.getElementById('usuario-email-novo').value.trim(),
    usuario: document.getElementById('usuario-usuario-novo').value.trim(),
    senha: document.getElementById('usuario-senha-novo').value,
    papel: document.getElementById('usuario-papel-novo').value,
  };
  try {
    await api('/api/usuarios', { method: 'POST', body: JSON.stringify(dados) });
    mostrarToast('Usuário criado.');
    ev.target.reset();
    carregarUsuarios();
  } catch (err) { mostrarToast(err.message, true); }
});

// ---------------- Catraca ----------------

function paramsCatraca() {
  const ip = document.getElementById('catraca-ip').value.trim();
  const porta = document.getElementById('catraca-porta').value.trim();
  const params = new URLSearchParams();
  if (ip) params.set('ip', ip);
  if (porta) params.set('port', porta);
  return { ip, porta, query: params.toString() };
}

function rotuloModo(modo) {
  return modo === 'agente' ? 'via agente local' : 'direto (mesma rede do servidor)';
}

document.getElementById('btn-testar-catraca').addEventListener('click', async () => {
  const resultadoEl = document.getElementById('catraca-resultado');
  const { query } = paramsCatraca();
  resultadoEl.textContent = 'Testando...';
  try {
    const resp = await api(`/api/terminal/catraca/testar${query ? '?' + query : ''}`);
    resultadoEl.textContent = resp.ok
      ? `✅ Conectou em ${resp.ip}:${resp.port} (${rotuloModo(resp.modo)}).`
      : `⛔ Não conectou em ${resp.ip}:${resp.port} — ${resp.erro} (${rotuloModo(resp.modo)})`;
  } catch (err) {
    resultadoEl.textContent = `⚠️ ${err.message}`;
  }
});

// ---------------- Status do agente local (nuvem) / modo direto ----------------

async function atualizarStatusAgenteCatraca() {
  const el = document.getElementById('catraca-status-modo');
  try {
    const resp = await api('/api/terminal/catraca/agente/status');
    el.textContent = resp.conectado
      ? 'agente local conectado'
      : 'modo direto (nenhum agente conectado)';
  } catch (err) {
    el.textContent = 'não foi possível checar';
  }
}

// ---------------- Liberação de pânico (status) ----------------

async function atualizarStatusPanico() {
  try {
    const resp = await api('/api/terminal/catraca/panico/status');
    document.getElementById('panico-status-texto').textContent = resp.ativo ? 'ATIVA — catraca liberando continuamente' : 'inativa';
  } catch (err) {
    document.getElementById('panico-status-texto').textContent = 'não foi possível checar';
  }
}

// ---------------- Armar biometria (2026-10-15) ----------------
// Armado = o Leitor 3 (digital) da catraca fica LIGADO independente de horário, tablet,
// bateria ou agendamento. Desarmar volta ao automático. Quem liga/desliga de fato é o
// agente local (agente-local/biometriaAgendada.js); aqui só pedimos e mostramos o estado.

let biometriaArmadoAtual = null; // null = ainda não carregou

function textoBateriaTablet(s) {
  if (!s.totem_conectado) return 'tablet fora do ar';
  if (typeof s.bateria_nivel !== 'number') return 'tablet conectado';
  return `tablet ${Math.round(s.bateria_nivel * 100)}%${s.carregando ? ' (carregando)' : ''}`;
}

async function atualizarStatusBiometria() {
  const statusEl = document.getElementById('biometria-status-texto');
  const botao = document.getElementById('btn-biometria-armar');
  try {
    const s = await api('/api/terminal/catraca/biometria/status');
    biometriaArmadoAtual = Boolean(s.armado_manual);
    const leitor = s.leitor; // { leitorLigado, motivo, ultimaFalha } ou null (agente antigo/offline)
    let texto;
    let classe;
    if (s.armado_manual) {
      classe = 'armado';
      texto = 'ARMADO — leitor de digital ligado';
      if (!s.agente_conectado) texto += ' (agente local offline: liga assim que reconectar)';
      else if (leitor && leitor.leitorLigado !== true) texto += leitor.ultimaFalha ? ' (catraca não respondeu, tentando de novo...)' : ' (ligando...)';
    } else if (leitor && leitor.leitorLigado === true) {
      classe = 'ligado-auto';
      texto = `ligado pelo automático (${leitor.motivo || 'regra automática'})`;
    } else if (leitor && leitor.leitorLigado === false) {
      classe = 'desligado';
      texto = 'desligado (automático)';
    } else {
      classe = 'desligado';
      texto = s.agente_conectado ? 'automático' : 'automático (agente local offline)';
    }
    statusEl.textContent = `${texto} · ${textoBateriaTablet(s)}`;
    statusEl.className = `catraca-biometria-status ${classe}`;
    botao.textContent = s.armado_manual ? 'Desarmar biometria' : 'Armar biometria';
    botao.classList.toggle('armado', Boolean(s.armado_manual));
    botao.disabled = false;
  } catch (err) {
    statusEl.textContent = 'não foi possível checar';
    statusEl.className = 'catraca-biometria-status';
    botao.disabled = biometriaArmadoAtual === null;
  }
}

document.getElementById('btn-biometria-armar').addEventListener('click', async () => {
  const botao = document.getElementById('btn-biometria-armar');
  const resultadoEl = document.getElementById('catraca-resultado');
  const armar = !biometriaArmadoAtual;
  if (armar && !confirmar('Armar a biometria vai deixar o leitor de digital da catraca ligado, independente de horário, tablet ou bateria, até você desarmar. Continuar?')) return;
  botao.disabled = true;
  try {
    await api(`/api/terminal/catraca/biometria/${armar ? 'armar' : 'desarmar'}`, { method: 'POST' });
    resultadoEl.textContent = armar ? '✅ Biometria armada.' : '✅ Biometria desarmada — voltou ao automático.';
    mostrarToast(armar ? 'Biometria armada.' : 'Biometria desarmada.');
    await atualizarStatusBiometria();
    // O agente aplica na catraca em seguida (leva alguns segundos) — reconsulta uma vez para refletir.
    setTimeout(atualizarStatusBiometria, 4000);
  } catch (err) {
    resultadoEl.textContent = `⚠️ ${err.message}`;
    mostrarToast(err.message, true);
    botao.disabled = false;
  }
});

// Enquanto a janela da catraca está aberta, mantém o estado fresco (bateria/leitor mudam sozinhos).
setInterval(() => {
  if (!document.getElementById('janela-catraca').classList.contains('oculto') && document.visibilityState === 'visible') {
    atualizarStatusBiometria();
  }
}, 15000);

// ---------------- "Indicar uma pessoa" habilita/desabilita o select de aluno ----------------

document.getElementById('catraca-chk-indicar-pessoa').addEventListener('change', (ev) => {
  document.getElementById('catraca-liberar-aluno').disabled = !ev.target.checked;
});

// ---------------- Botão único "Liberar" — decide a ação pelo rádio marcado ----------------
// (equivalente ao botão "Liberar" da janela "Liberar Equipamentos" do Secullum: um só botão,
// o modo escolhido acima é que determina se libera um acesso, indica uma pessoa, ativa ou
// cancela a liberação contínua/pânico)

document.getElementById('btn-catraca-liberar').addEventListener('click', async () => {
  const resultadoEl = document.getElementById('catraca-resultado');
  const modo = document.querySelector('input[name="catraca-modo"]:checked').value;
  const { ip, porta } = paramsCatraca();

  try {
    if (modo === 'panico') {
      if (!confirmar('Isso vai manter a catraca liberando continuamente até você cancelar. Use apenas em emergência. Continuar?')) return;
      await api('/api/terminal/catraca/panico/ativar', {
        method: 'POST',
        body: JSON.stringify({ ip: ip || undefined, port: porta ? Number(porta) : undefined }),
      });
      resultadoEl.textContent = '✅ Liberação contínua (pânico) ativada.';
      mostrarToast('Liberação de pânico ativada.');
      atualizarStatusPanico();
      carregarAcessosCatraca();
      return;
    }

    if (modo === 'cancelar-panico') {
      if (!confirmar('Cancelar a liberação de pânico e voltar a catraca ao funcionamento normal?')) return;
      await api('/api/terminal/catraca/panico/cancelar', { method: 'POST' });
      resultadoEl.textContent = '✅ Liberação contínua (pânico) cancelada.';
      mostrarToast('Liberação de pânico cancelada.');
      atualizarStatusPanico();
      carregarAcessosCatraca();
      return;
    }

    // modo === 'unico'
    const indicarPessoa = document.getElementById('catraca-chk-indicar-pessoa').checked;
    const alunoId = document.getElementById('catraca-liberar-aluno').value;
    const lado = document.getElementById('catraca-lado').value;
    const rotuloLado = { ambos: 'Ambos os lados', entrada: 'Entrada', saida: 'Saída' }[lado] || '';
    // Nota: o hardware Henry usado aqui libera sempre nos dois lados por comando — o
    // "lado" escolhido acima fica registrado no histórico, mas não altera o comando físico.
    // Sem confirmação de propósito: liberação manual é uma ação de uso frequente no dia a
    // dia da recepção, e um "Continuar?" a cada clique só atrapalha o fluxo.

    if (indicarPessoa) {
      if (!alunoId) { mostrarToast('Selecione o aluno em "Indicar uma pessoa".', true); return; }
      await api('/api/terminal/catraca/liberar-aluno', {
        method: 'POST',
        body: JSON.stringify({
          aluno_id: alunoId, ip: ip || undefined, port: porta ? Number(porta) : undefined,
          mensagem: `Liberação manual pelo painel (${rotuloLado})`,
        }),
      });
      resultadoEl.textContent = '✅ Catraca liberada para o aluno selecionado.';
    } else {
      await api('/api/terminal/catraca/liberar', {
        method: 'POST',
        body: JSON.stringify({ ip: ip || undefined, port: porta ? Number(porta) : undefined, mensagem: `Liberação manual do painel (${rotuloLado})` }),
      });
      resultadoEl.textContent = '✅ Comando de liberação enviado. Confira se a catraca abriu fisicamente.';
    }
    mostrarToast('Catraca liberada.');
    carregarAcessosCatraca();
  } catch (err) {
    resultadoEl.textContent = `⚠️ ${err.message}`;
    mostrarToast(err.message, true);
  }
});

document.getElementById('btn-fechar-janela-catraca-2').addEventListener('click', fecharJanelaCatraca);

async function carregarSecaoCatraca() {
  await popularSelectAlunos(document.getElementById('catraca-liberar-aluno'));
  await atualizarStatusPanico();
  await atualizarStatusAgenteCatraca();
  atualizarStatusBiometria(); // sem await: pode levar até 3s esperando o agente responder
  await carregarAcessosCatraca();
}

async function carregarAcessosCatraca() {
  try {
    const lista = await api('/api/terminal/acessos');
    const tbody = document.getElementById('lista-acessos-catraca');
    tbody.innerHTML = lista.length ? '' : '<tr><td colspan="3">Nenhuma tentativa registrada ainda.</td></tr>';
    lista.slice(0, 15).forEach((a) => {
      const nomeCel = a.aluno_id
        ? `<span class="nome-clicavel" style="cursor:pointer;color:#1d4ed8;text-decoration:underline">${escapeHtml(a.aluno_nome)}</span>`
        : (escapeHtml(a.aluno_nome) || '—');
      const tr = el(`
        <tr>
          <td>${parseDataHoraServidor(a.criado_em).toLocaleString('pt-BR')}</td>
          <td>${nomeCel}</td>
          <td title="${escapeHtml(a.mensagem || '')}"><span class="badge ${a.resultado === 'liberado' ? 'ativo' : 'inadimplente'}">${escapeHtml(a.resultado)}</span></td>
        </tr>
      `);
      tr.querySelector('.nome-clicavel')?.addEventListener('click', () => abrirPerfilAluno(a.aluno_id));
      tbody.appendChild(tr);
    });
  } catch (err) { mostrarToast(err.message, true); }
}

// ---------------- RELATÓRIOS ----------------
// Relatórios > Financeiro (Contas a Receber com filtros) e Relatórios > Acessos
// (Acesso Diário / Acesso Pessoal / Último Acesso). Cada um tem seu próprio filtro de
// data/período, conforme pedido.

document.querySelectorAll('.relatorio-tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    trocarAbaRelatorio(btn.dataset.relatorio);
    if (btn.dataset.relatorio === 'pessoas') buscarRelatorioPessoas();
    if (btn.dataset.relatorio === 'matriculas') buscarRelatorioMatriculas();
    if (btn.dataset.relatorio === 'risco-cancelamento') buscarRelatorioRiscoCancelamento();
  });
});

// ---- Impressão/exportação de relatórios (via diálogo de impressão do navegador —
// "Salvar como PDF" já é uma opção padrão desse diálogo em qualquer navegador
// moderno, sem precisar de nenhuma biblioteca de geração de PDF no servidor) ----
function imprimirRelatorioTabela({ titulo, subtitulo, colunas, linhas, rodape }) {
  const janela = window.open('', '_blank');
  if (!janela) {
    mostrarToast('Não foi possível abrir a janela de impressão — verifique se o navegador bloqueou pop-ups.', true);
    return;
  }
  const linhasHtml = linhas.length
    ? linhas.map((linha) => `<tr>${linha.map((valor) => `<td>${valor}</td>`).join('')}</tr>`).join('')
    : `<tr><td colspan="${colunas.length}">Nenhum registro encontrado.</td></tr>`;
  janela.document.write(`<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="UTF-8"><title>${escapeHtml(titulo)}</title>
<style>
  body { font-family: Arial, Helvetica, sans-serif; padding: 24px; color: #111; }
  h1 { font-size: 18px; margin: 0 0 4px; }
  .subtitulo { font-size: 12px; color: #555; margin: 0 0 16px; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th, td { border: 1px solid #ccc; padding: 6px 8px; text-align: left; }
  th { background: #f2f2f2; }
  .rodape { margin-top: 16px; font-size: 12px; color: #555; }
  @media print { body { padding: 0; } }
</style></head>
<body>
  <h1>${escapeHtml(titulo)}</h1>
  <p class="subtitulo">${escapeHtml(subtitulo || '')}</p>
  <table><thead><tr>${colunas.map((c) => `<th>${escapeHtml(c)}</th>`).join('')}</tr></thead>
  <tbody>${linhasHtml}</tbody></table>
  ${rodape ? `<p class="rodape">${escapeHtml(rodape)}</p>` : ''}
</body></html>`);
  janela.document.close();
  janela.focus();
  // Pequeno atraso pra garantir que o layout terminou de renderizar antes do
  // diálogo de impressão abrir (abrir print() na mesma tick às vezes imprime
  // uma página em branco em alguns navegadores).
  setTimeout(() => janela.print(), 300);
}

function trocarAbaRelatorio(nome) {
  document.querySelectorAll('.relatorio-tab-btn').forEach((b) => b.classList.toggle('ativo', b.dataset.relatorio === nome));
  document.querySelectorAll('.relatorio-painel').forEach((p) => p.classList.toggle('oculto', p.dataset.relatorioPainel !== nome));
}

async function carregarSecaoRelatorios() {
  await popularSelectAlunosComTodos(document.getElementById('rel-fin-aluno'));
  await popularSelectAlunos(document.getElementById('rel-pessoal-aluno'), { comPlaceholder: true });
  const hoje = hojeLocalISO();
  if (!document.getElementById('rel-diario-data').value) document.getElementById('rel-diario-data').value = hoje;
  await buscarRelatorioFinanceiro();
  await buscarRelatorioAcessoDiario();
}

// ---- Relatório: Financeiro (Contas a Receber) ----
let ultimoRelatorioFinanceiro = []; // cache do último resultado buscado, usado pelo botão "Imprimir/Salvar PDF"
let ultimoRelatorioFinanceiroFiltros = '';

async function buscarRelatorioFinanceiro() {
  try {
    const params = new URLSearchParams();
    const vencDe = document.getElementById('rel-fin-vencimento-de').value;
    const vencAte = document.getElementById('rel-fin-vencimento-ate').value;
    const alunoId = document.getElementById('rel-fin-aluno').value;
    const status = document.getElementById('rel-fin-status').value;
    const tipoPagamento = document.getElementById('rel-fin-tipo-pagamento').value;
    const ordenarPor = document.getElementById('rel-fin-ordenar').value;
    const decrescente = document.getElementById('rel-fin-decrescente').checked;
    const mostrarInativos = document.getElementById('rel-fin-mostrar-inativos').checked;
    if (vencDe) params.set('vencimento_de', vencDe);
    if (vencAte) params.set('vencimento_ate', vencAte);
    if (alunoId) params.set('aluno_id', alunoId);
    if (status) params.set('status', status);
    if (tipoPagamento) params.set('tipo_pagamento', tipoPagamento);
    const tipoPlanoRel = document.getElementById('rel-fin-tipo-plano').value;
    if (tipoPlanoRel) params.set('tipo_plano', tipoPlanoRel);
    if (ordenarPor) params.set('ordenar_por', ordenarPor);
    if (decrescente) params.set('decrescente', 'true');
    if (mostrarInativos) params.set('incluir_inativos', 'true');

    const contas = await api(`/api/pagamentos/cobrancas${params.toString() ? '?' + params.toString() : ''}`);
    ultimoRelatorioFinanceiro = contas;
    const descricaoFiltros = [];
    if (vencDe || vencAte) descricaoFiltros.push(`Vencimento de ${vencDe ? formatarDataOuDataHora(vencDe) : '—'} até ${vencAte ? formatarDataOuDataHora(vencAte) : '—'}`);
    if (alunoId) descricaoFiltros.push(`Aluno: ${document.getElementById('rel-fin-aluno').selectedOptions[0]?.textContent || ''}`);
    if (status) descricaoFiltros.push(`Status: ${status}`);
    if (tipoPagamento) descricaoFiltros.push(`Tipo de pagamento: ${document.getElementById('rel-fin-tipo-pagamento').selectedOptions[0]?.textContent || ''}`);
    if (tipoPlanoRel) descricaoFiltros.push(`Tipo de plano: ${document.getElementById('rel-fin-tipo-plano').selectedOptions[0]?.textContent || ''}`);
    ultimoRelatorioFinanceiroFiltros = descricaoFiltros.join(' | ') || 'Todos os lançamentos';

    const tbody = document.getElementById('rel-fin-lista');
    tbody.innerHTML = contas.length ? '' : '<tr><td colspan="7">Nenhuma conta encontrada.</td></tr>';
    let totalValor = 0;
    let totalPago = 0;
    contas.forEach((c) => {
      const valorPago = Number(c.valor_pago_centavos || 0) || (c.status === 'pago' ? c.valor_centavos : 0);
      const dataPago = c.data_pago_calc || (c.status === 'pago' ? c.pago_em : null);
      totalValor += c.valor_centavos;
      totalPago += valorPago;
      const trFin = el(`
        <tr>
          <td><span class="nome-clicavel" style="cursor:pointer;color:#1d4ed8;text-decoration:underline">${escapeHtml(c.aluno_nome)}</span></td>
          <td>${escapeHtml(c.descricao) || '—'}<br>${etiquetaRecorrencia(c.recorrencia)}</td>
          <td>${formatarMoeda(c.valor_centavos)}</td>
          <td>${c.vencimento ? formatarDataOuDataHora(c.vencimento) : '—'}</td>
          <td><span class="badge ${escapeHtml(c.status)}">${escapeHtml(c.status)}</span></td>
          <td>${formatarDataOuDataHora(dataPago)}</td>
          <td>${valorPago > 0 ? formatarMoeda(valorPago) : '—'}</td>
        </tr>
      `);
      trFin.querySelector('.nome-clicavel').addEventListener('click', () => abrirPerfilAluno(c.aluno_id));
      tbody.appendChild(trFin);
    });
    document.getElementById('rel-fin-total').textContent = contas.length
      ? `${contas.length} conta(s) — total ${formatarMoeda(totalValor)}, pago ${formatarMoeda(totalPago)}`
      : '';
  } catch (err) { mostrarToast(err.message, true); }
}
document.getElementById('btn-rel-fin-buscar').addEventListener('click', buscarRelatorioFinanceiro);
document.getElementById('rel-fin-mostrar-inativos').addEventListener('change', buscarRelatorioFinanceiro);

document.getElementById('btn-rel-fin-imprimir').addEventListener('click', () => {
  const colunas = ['Aluno', 'CPF', 'Descrição', 'Plano', 'Valor', 'Vencimento', 'Status', 'Data Pago', 'Valor Pago', 'Forma Pagamento', 'Tipo de plano'];
  let totalValor = 0;
  let totalPago = 0;
  const linhas = ultimoRelatorioFinanceiro.map((c) => {
    const valorPago = Number(c.valor_pago_centavos || 0) || (c.status === 'pago' ? c.valor_centavos : 0);
    const dataPago = c.data_pago_calc || (c.status === 'pago' ? c.pago_em : null);
    totalValor += c.valor_centavos;
    totalPago += valorPago;
    return [
      escapeHtml(c.aluno_nome), escapeHtml(c.aluno_cpf) || '—', escapeHtml(c.descricao) || '—',
      escapeHtml(c.plano_nome) || '—', formatarMoeda(c.valor_centavos),
      c.vencimento ? formatarDataOuDataHora(c.vencimento) : '—', escapeHtml(c.status),
      formatarDataOuDataHora(dataPago), valorPago > 0 ? formatarMoeda(valorPago) : '—',
      escapeHtml(c.metodo_pagamento) || '—',
      c.recorrencia ? `Recorrência: ${escapeHtml(c.recorrencia.nome)} (${escapeHtml(c.recorrencia.status)})` : 'Normal',
    ];
  });
  imprimirRelatorioTabela({
    titulo: 'Relatório Financeiro — Contas a Receber',
    subtitulo: ultimoRelatorioFinanceiroFiltros,
    colunas,
    linhas,
    rodape: `${ultimoRelatorioFinanceiro.length} conta(s) — total ${formatarMoeda(totalValor)}, pago ${formatarMoeda(totalPago)}. Gerado em ${new Date().toLocaleString('pt-BR')}.`,
  });
});

// ---- Relatório: Matrículas (dados completos, a partir de uma data) ----
let ultimoRelatorioMatriculas = []; // cache do último resultado buscado, usado pelo botão "Imprimir/Salvar PDF"
let ultimoRelatorioMatriculasFiltros = '';

async function buscarRelatorioMatriculas() {
  try {
    const params = new URLSearchParams();
    const de = document.getElementById('rel-matriculas-de').value;
    const ate = document.getElementById('rel-matriculas-ate').value;
    const mostrarInativos = document.getElementById('rel-matriculas-mostrar-inativos').checked;
    if (de) params.set('data_inicio_de', de);
    if (ate) params.set('data_inicio_ate', ate);
    if (mostrarInativos) params.set('incluir_inativos', 'true');

    const matriculas = await api(`/api/planos/matriculas${params.toString() ? '?' + params.toString() : ''}`);
    ultimoRelatorioMatriculas = matriculas;
    ultimoRelatorioMatriculasFiltros = de || ate
      ? `Início de ${de ? formatarDataOuDataHora(de) : '—'} até ${ate ? formatarDataOuDataHora(ate) : '—'}`
      : 'Todas as matrículas';

    const tbody = document.getElementById('rel-matriculas-lista');
    tbody.innerHTML = matriculas.length ? '' : '<tr><td colspan="9">Nenhuma matrícula encontrada.</td></tr>';
    let totalValor = 0;
    matriculas.forEach((m) => {
      totalValor += m.plano_valor_centavos || 0;
      const tr = el(`
        <tr>
          <td><span class="nome-clicavel" style="cursor:pointer;color:#1d4ed8;text-decoration:underline">${escapeHtml(m.aluno_nome)}</span></td>
          <td>${escapeHtml(m.aluno_cpf) || '—'}</td>
          <td>${escapeHtml(m.aluno_telefone) || '—'}</td>
          <td>${escapeHtml(m.aluno_email) || '—'}</td>
          <td>${escapeHtml(m.plano_nome)}</td>
          <td>${formatarMoeda(m.plano_valor_centavos || 0)}</td>
          <td>${formatarDataOuDataHora(m.data_inicio)}</td>
          <td>${m.data_fim ? formatarDataOuDataHora(m.data_fim) : '—'}</td>
          <td><span class="badge ${escapeHtml(m.status)}">${escapeHtml(m.status)}</span></td>
        </tr>
      `);
      tr.querySelector('.nome-clicavel').addEventListener('click', () => abrirPerfilAluno(m.aluno_id));
      tbody.appendChild(tr);
    });
    document.getElementById('rel-matriculas-total').textContent = matriculas.length
      ? `${matriculas.length} matrícula(s) — soma dos valores dos planos ${formatarMoeda(totalValor)}`
      : '';
  } catch (err) { mostrarToast(err.message, true); }
}
document.getElementById('btn-rel-matriculas-buscar').addEventListener('click', buscarRelatorioMatriculas);
document.getElementById('rel-matriculas-mostrar-inativos').addEventListener('change', buscarRelatorioMatriculas);

document.getElementById('btn-rel-matriculas-imprimir').addEventListener('click', () => {
  const colunas = ['Aluno', 'CPF', 'Telefone', 'E-mail', 'Plano', 'Valor', 'Início', 'Fim', 'Status'];
  let totalValor = 0;
  const linhas = ultimoRelatorioMatriculas.map((m) => {
    totalValor += m.plano_valor_centavos || 0;
    return [
      escapeHtml(m.aluno_nome), escapeHtml(m.aluno_cpf) || '—', escapeHtml(m.aluno_telefone) || '—',
      escapeHtml(m.aluno_email) || '—', escapeHtml(m.plano_nome), formatarMoeda(m.plano_valor_centavos || 0),
      formatarDataOuDataHora(m.data_inicio), m.data_fim ? formatarDataOuDataHora(m.data_fim) : '—',
      escapeHtml(m.status),
    ];
  });
  imprimirRelatorioTabela({
    titulo: 'Relatório de Matrículas',
    subtitulo: ultimoRelatorioMatriculasFiltros,
    colunas,
    linhas,
    rodape: `${ultimoRelatorioMatriculas.length} matrícula(s) — soma dos valores dos planos ${formatarMoeda(totalValor)}. Gerado em ${new Date().toLocaleString('pt-BR')}.`,
  });
});

// Classifica um acesso em 'liberado' / 'negado' / 'vencido' (negado por mensalidade em
// atraso) — mesma regra usada no badge da janela "Acessos ao vivo" (ver formatarTipoAcessoVivo),
// só que devolvendo a chave em vez do HTML, pra poder filtrar e contar por tipo.
function tipoDeAcesso(a) {
  if (a.resultado === 'liberado') return 'liberado';
  // 2026-08-24 (bug real: filtro "Só vencidos" do relatório Acesso Diário sempre
  // vazio): o motivo de verdade gravado por mensalidade em atraso é literalmente
  // "Existem mensalidades em atraso." (ver acessoTerminal.service.js) — nunca
  // contém a palavra "venc", então o teste antigo (/venc/i) nunca batia com o caso
  // real, só com um texto que não existe em nenhum caminho do código.
  return a.mensagem && /atraso/i.test(a.mensagem) ? 'vencido' : 'negado';
}

const LABEL_TIPO_ACESSO = { liberado: 'liberado(s)', negado: 'negado(s)', vencido: 'vencido(s)' };

// ---- Relatório: Acesso Diário (todos os acessos de um dia) ----
async function buscarRelatorioAcessoDiario() {
  try {
    const data = document.getElementById('rel-diario-data').value;
    const busca = document.getElementById('rel-diario-busca').value.trim();
    const modo = document.getElementById('rel-diario-modo').value;
    const tipoFiltro = document.getElementById('rel-diario-tipo').value;
    const params = new URLSearchParams();
    if (data) params.set('data', data);
    if (busca) params.set('busca', busca);
    if (modo === 'primeiro') params.set('apenas_primeiro', 'true');

    const listaCompleta = await api(`/api/terminal/acessos${params.toString() ? '?' + params.toString() : ''}`);
    const lista = tipoFiltro ? listaCompleta.filter((a) => tipoDeAcesso(a) === tipoFiltro) : listaCompleta;

    const totalEl = document.getElementById('rel-diario-total');
    if (!listaCompleta.length) {
      totalEl.textContent = '';
    } else if (tipoFiltro) {
      totalEl.textContent = `${lista.length} de ${listaCompleta.length} acesso(s) — mostrando só ${LABEL_TIPO_ACESSO[tipoFiltro]}`;
    } else {
      const porTipo = { liberado: 0, negado: 0, vencido: 0 };
      listaCompleta.forEach((a) => { porTipo[tipoDeAcesso(a)] += 1; });
      totalEl.textContent = `${listaCompleta.length} acesso(s) — ${porTipo.liberado} liberado(s), ${porTipo.negado} negado(s), ${porTipo.vencido} vencido(s)`;
    }

    const tbody = document.getElementById('rel-diario-lista');
    tbody.innerHTML = lista.length ? '' : '<tr><td colspan="5">Nenhum acesso nessa data com esse filtro.</td></tr>';
    lista.forEach((a) => {
      const nomeCel = a.aluno_id
        ? `<span class="nome-clicavel" style="cursor:pointer;color:#1d4ed8;text-decoration:underline">${escapeHtml(a.aluno_nome)}</span>`
        : (escapeHtml(a.aluno_nome) || '—');
      const trDiario = el(`
        <tr>
          <td>${parseDataHoraServidor(a.criado_em).toLocaleTimeString('pt-BR')}</td>
          <td>${nomeCel}</td>
          <td>${escapeHtml(a.metodo)}</td>
          <td><span class="badge ${a.resultado === 'liberado' ? 'ativo' : 'inadimplente'}">${escapeHtml(a.resultado)}</span></td>
          <td>${escapeHtml(a.mensagem) || '—'}</td>
        </tr>
      `);
      trDiario.querySelector('.nome-clicavel')?.addEventListener('click', () => abrirPerfilAluno(a.aluno_id));
      tbody.appendChild(trDiario);
    });
  } catch (err) { mostrarToast(err.message, true); }
}
document.getElementById('btn-rel-diario-buscar').addEventListener('click', buscarRelatorioAcessoDiario);
document.getElementById('rel-diario-tipo').addEventListener('change', buscarRelatorioAcessoDiario);

// ---- Relatório: Acesso Pessoal (histórico de um aluno específico) ----
async function buscarRelatorioAcessoPessoal() {
  const alunoId = document.getElementById('rel-pessoal-aluno').value;
  const tbody = document.getElementById('rel-pessoal-lista');
  if (!alunoId) {
    tbody.innerHTML = '<tr><td colspan="4">Selecione um aluno.</td></tr>';
    return;
  }
  try {
    const params = new URLSearchParams({ aluno_id: alunoId });
    const de = document.getElementById('rel-pessoal-de').value;
    const ate = document.getElementById('rel-pessoal-ate').value;
    if (de) params.set('data_inicio', de);
    if (ate) params.set('data_fim', ate);

    const lista = await api(`/api/terminal/acessos?${params.toString()}`);
    tbody.innerHTML = lista.length ? '' : '<tr><td colspan="4">Nenhum acesso no período.</td></tr>';
    lista.forEach((a) => {
      tbody.appendChild(el(`
        <tr>
          <td>${parseDataHoraServidor(a.criado_em).toLocaleString('pt-BR')}</td>
          <td>${escapeHtml(a.metodo)}</td>
          <td><span class="badge ${a.resultado === 'liberado' ? 'ativo' : 'inadimplente'}">${escapeHtml(a.resultado)}</span></td>
          <td>${escapeHtml(a.mensagem) || '—'}</td>
        </tr>
      `));
    });
  } catch (err) { mostrarToast(err.message, true); }
}
document.getElementById('btn-rel-pessoal-buscar').addEventListener('click', buscarRelatorioAcessoPessoal);
document.getElementById('rel-pessoal-aluno').addEventListener('change', buscarRelatorioAcessoPessoal);
document.getElementById('rel-pessoal-mostrar-inativos').addEventListener('change', async (ev) => {
  const select = document.getElementById('rel-pessoal-aluno');
  await popularSelectAlunos(select, { incluirInativos: ev.target.checked, comPlaceholder: true });
  await buscarRelatorioAcessoPessoal();
});

// ---- Relatório: Último Acesso (um registro por aluno) ----
async function buscarRelatorioUltimoAcesso() {
  try {
    const params = new URLSearchParams();
    const de = document.getElementById('rel-ultimo-de').value;
    const ate = document.getElementById('rel-ultimo-ate').value;
    const busca = document.getElementById('rel-ultimo-busca').value.trim();
    const mostrarInativos = document.getElementById('rel-ultimo-mostrar-inativos').checked;
    if (de) params.set('data_inicio', de);
    if (ate) params.set('data_fim', ate);
    if (busca) params.set('busca', busca);
    if (mostrarInativos) params.set('incluir_inativos', 'true');

    const lista = await api(`/api/terminal/acessos/ultimo-por-aluno${params.toString() ? '?' + params.toString() : ''}`);
    const tbody = document.getElementById('rel-ultimo-lista');
    tbody.innerHTML = lista.length ? '' : '<tr><td colspan="3">Nenhum acesso encontrado.</td></tr>';
    lista.forEach((a) => {
      // 2026-07-28: agora conta tentativa negada também (não só liberada) —
      // ver comentário em GET /acessos/ultimo-por-aluno (terminal.routes.js).
      const trUltimo = el(`
        <tr>
          <td><span class="nome-clicavel" style="cursor:pointer;color:#1d4ed8;text-decoration:underline">${escapeHtml(a.aluno_nome)}</span></td>
          <td>${parseDataHoraServidor(a.ultimo_acesso).toLocaleString('pt-BR')}</td>
          <td><span class="badge ${a.resultado === 'liberado' ? 'ativo' : 'atrasado'}">${escapeHtml(a.resultado)}</span>${a.resultado !== 'liberado' && a.mensagem ? ` <span style="color:#667085;font-size:12px">(${escapeHtml(a.mensagem)})</span>` : ''}</td>
        </tr>
      `);
      trUltimo.querySelector('.nome-clicavel').addEventListener('click', () => abrirPerfilAluno(a.aluno_id));
      tbody.appendChild(trUltimo);
    });
  } catch (err) { mostrarToast(err.message, true); }
}
document.getElementById('btn-rel-ultimo-buscar').addEventListener('click', buscarRelatorioUltimoAcesso);
document.getElementById('rel-ultimo-mostrar-inativos').addEventListener('change', buscarRelatorioUltimoAcesso);

// ---- Relatório: Pessoas (dados cadastrais básicos, pra achar cadastro incompleto) ----
// Não é um relatório financeiro nem de acesso — reaproveita GET /api/alunos (que já
// devolve todas as colunas) só pra dar uma visão rápida de quem está faltando CPF,
// telefone, e-mail ou biometria, sem precisar abrir o perfil de cada aluno um por um.
async function buscarRelatorioPessoas() {
  try {
    const busca = document.getElementById('rel-pessoas-busca').value.trim();
    const mostrarInativos = document.getElementById('rel-pessoas-mostrar-inativos').checked;
    const soIncompletos = document.getElementById('rel-pessoas-so-incompletos').checked;
    const params = new URLSearchParams();
    if (busca) params.set('busca', busca);
    if (mostrarInativos) params.set('incluir_inativos', 'true');

    const alunosBrutos = await api(`/api/alunos${params.toString() ? '?' + params.toString() : ''}`);
    const alunos = [...alunosBrutos].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
    const tbody = document.getElementById('rel-pessoas-lista');
    const resumoEl = document.getElementById('rel-pessoas-total');

    const CAMPOS = [
      { chave: 'biometria_id', rotulo: 'Biometria' },
      { chave: 'cpf', rotulo: 'CPF' },
      { chave: 'telefone', rotulo: 'Telefone' },
      { chave: 'email', rotulo: 'E-mail' },
    ];
    const celulaCampo = (valor) => (valor
      ? escapeHtml(valor)
      : '<span style="color:#c2410c;font-weight:600">— faltando</span>');

    let linhas = alunos.map((a) => {
      const faltando = CAMPOS.filter((c) => !a[c.chave]).map((c) => c.rotulo);
      return { aluno: a, faltando };
    });
    if (soIncompletos) linhas = linhas.filter((l) => l.faltando.length > 0);

    tbody.innerHTML = linhas.length ? '' : '<tr><td colspan="7">Nenhuma pessoa encontrada.</td></tr>';
    let totalIncompletos = 0;
    linhas.forEach(({ aluno: a, faltando }) => {
      if (faltando.length) totalIncompletos += 1;
      const trPessoa = el(`
        <tr>
          <td><span class="nome-clicavel" style="cursor:pointer;color:#1d4ed8;text-decoration:underline">${escapeHtml(a.nome)}</span></td>
          <td>${celulaCampo(a.biometria_id)}</td>
          <td>${celulaCampo(a.cpf)}</td>
          <td>${celulaCampo(a.telefone)}</td>
          <td>${celulaCampo(a.email)}</td>
          <td><span class="badge ${escapeHtml(a.status)}">${escapeHtml(a.status)}</span></td>
          <td>${faltando.length ? `<span style="color:#c2410c;font-weight:600">${faltando.join(', ')}</span>` : '<span style="color:#15803d">Completo</span>'}</td>
        </tr>
      `);
      trPessoa.querySelector('.nome-clicavel').addEventListener('click', () => abrirPerfilAluno(a.id));
      tbody.appendChild(trPessoa);
    });

    resumoEl.textContent = linhas.length
      ? `${linhas.length} pessoa(s) — ${totalIncompletos} com cadastro incompleto`
      : '';
  } catch (err) { mostrarToast(err.message, true); }
}
document.getElementById('btn-rel-pessoas-buscar').addEventListener('click', buscarRelatorioPessoas);
document.getElementById('rel-pessoas-mostrar-inativos').addEventListener('change', buscarRelatorioPessoas);
document.getElementById('rel-pessoas-so-incompletos').addEventListener('change', buscarRelatorioPessoas);

// ---- Relatório: Risco de Cancelamento (em atraso + sem acesso) ----
// Cruza duas fontes já existentes — cobranças em atraso (/api/pagamentos/cobrancas)
// e último acesso por aluno (/api/terminal/acessos/ultimo-por-aluno) — do mesmo
// jeito que a coluna "risco de cancelamento" da tela de Contas a Receber já faz
// (ver carregarContas/buscarMapaUltimoAcessoParaContas acima). Só alunos ATIVOS
// entram aqui (ambos os endpoints já filtram status='ativo' por padrão) — não
// faz sentido "desativar"/cancelar quem já está inativo.
let riscoCancelamentoLista = []; // último resultado buscado: [{aluno_id, aluno_nome, aluno_cpf, aluno_telefone, valor_atraso_centavos, ultimo_acesso}]
const riscoSelecionados = new Set();

async function buscarRelatorioRiscoCancelamento() {
  try {
    let semAcessoDesde = document.getElementById('rel-risco-sem-acesso-desde').value;
    if (!semAcessoDesde) {
      const padrao = new Date();
      padrao.setDate(padrao.getDate() - 30);
      semAcessoDesde = `${padrao.getFullYear()}-${String(padrao.getMonth() + 1).padStart(2, '0')}-${String(padrao.getDate()).padStart(2, '0')}`;
      document.getElementById('rel-risco-sem-acesso-desde').value = semAcessoDesde;
    }

    const [contasAtrasadas, acessos] = await Promise.all([
      api('/api/pagamentos/cobrancas?status=atrasado'),
      api(`/api/terminal/acessos/ultimo-por-aluno?data_inicio=${semAcessoDesde}&data_fim=${hojeLocalISO()}`),
    ]);
    const mapaUltimoAcesso = new Map(acessos.map((a) => [a.aluno_id, a.ultimo_acesso]));

    const porAluno = new Map();
    contasAtrasadas.forEach((c) => {
      if (mapaUltimoAcesso.has(c.aluno_id)) return; // teve acesso no período — não é "sumido"
      const atual = porAluno.get(c.aluno_id) || {
        aluno_id: c.aluno_id, aluno_nome: c.aluno_nome, aluno_cpf: c.aluno_cpf,
        aluno_telefone: c.aluno_telefone, valor_atraso_centavos: 0,
      };
      atual.valor_atraso_centavos += c.valor_centavos;
      porAluno.set(c.aluno_id, atual);
    });
    riscoCancelamentoLista = Array.from(porAluno.values()).sort((a, b) => b.valor_atraso_centavos - a.valor_atraso_centavos);
    riscoSelecionados.clear();
    document.getElementById('rel-risco-selecionar-todos').checked = false;

    const tbody = document.getElementById('rel-risco-lista');
    tbody.innerHTML = riscoCancelamentoLista.length ? '' : '<tr><td colspan="6">Ninguém encontrado com esses critérios.</td></tr>';
    riscoCancelamentoLista.forEach((r) => {
      const tr = el(`
        <tr>
          <td><input type="checkbox" class="rel-risco-check" data-id="${r.aluno_id}" /></td>
          <td><span class="nome-clicavel" style="cursor:pointer;color:#1d4ed8;text-decoration:underline">${escapeHtml(r.aluno_nome)}</span></td>
          <td>${escapeHtml(r.aluno_cpf) || '—'}</td>
          <td>${escapeHtml(r.aluno_telefone) || '—'}</td>
          <td>${formatarMoeda(r.valor_atraso_centavos)}</td>
          <td><span style="color:#c2410c;font-weight:600">Nunca acessou/sem acesso desde ${formatarDataOuDataHora(semAcessoDesde)}</span></td>
        </tr>
      `);
      tr.querySelector('.nome-clicavel').addEventListener('click', () => abrirPerfilAluno(r.aluno_id));
      tr.querySelector('.rel-risco-check').addEventListener('change', (ev) => {
        if (ev.target.checked) riscoSelecionados.add(r.aluno_id); else riscoSelecionados.delete(r.aluno_id);
        atualizarContagemRiscoSelecionados();
      });
      tbody.appendChild(tr);
    });
    document.getElementById('rel-risco-total').textContent = riscoCancelamentoLista.length
      ? `${riscoCancelamentoLista.length} aluno(s) em risco — total em atraso ${formatarMoeda(riscoCancelamentoLista.reduce((s, r) => s + r.valor_atraso_centavos, 0))}`
      : '';
    atualizarContagemRiscoSelecionados();
  } catch (err) { mostrarToast(err.message, true); }
}
document.getElementById('btn-rel-risco-buscar').addEventListener('click', buscarRelatorioRiscoCancelamento);

function atualizarContagemRiscoSelecionados() {
  const n = riscoSelecionados.size;
  document.getElementById('rel-risco-selecionados-contagem').textContent = n ? `${n} selecionado(s)` : '';
  document.getElementById('btn-rel-risco-desativar').disabled = n === 0;
  document.getElementById('btn-rel-risco-cancelar-matriculas').disabled = n === 0;
}

document.getElementById('rel-risco-selecionar-todos').addEventListener('change', (ev) => {
  riscoSelecionados.clear();
  if (ev.target.checked) riscoCancelamentoLista.forEach((r) => riscoSelecionados.add(r.aluno_id));
  document.querySelectorAll('.rel-risco-check').forEach((chk) => { chk.checked = ev.target.checked; });
  atualizarContagemRiscoSelecionados();
});

function nomesParaConfirmacao(ids) {
  const nomes = ids.map((id) => riscoCancelamentoLista.find((r) => r.aluno_id === id)?.aluno_nome || id);
  return nomes.length > 4 ? `${nomes.slice(0, 4).join(', ')} e mais ${nomes.length - 4}` : nomes.join(', ');
}

document.getElementById('btn-rel-risco-desativar').addEventListener('click', async () => {
  const ids = Array.from(riscoSelecionados);
  if (!ids.length) return;
  if (!confirmar(`Isso vai INATIVAR o cadastro de ${ids.length} aluno(s): ${nomesParaConfirmacao(ids)}. Eles deixam de conseguir acessar a academia e somem das listas normais (o cadastro continua salvo — dá pra reativar depois em Alunos > editar > Status). Confirmar?`)) return;
  try {
    const { resultados } = await api('/api/alunos/desativar-em-massa', { method: 'POST', body: JSON.stringify({ aluno_ids: ids }) });
    const erros = resultados.filter((r) => !r.ok);
    mostrarToast(erros.length
      ? `${resultados.length - erros.length} desativado(s), ${erros.length} com erro.`
      : `${resultados.length} aluno(s) desativado(s).`, erros.length > 0);
    buscarRelatorioRiscoCancelamento();
  } catch (err) { mostrarToast(err.message, true); }
});

document.getElementById('btn-rel-risco-cancelar-matriculas').addEventListener('click', async () => {
  const ids = Array.from(riscoSelecionados);
  if (!ids.length) return;
  if (!confirmar(`Isso vai CANCELAR a(s) matrícula(s) ativa(s) de ${ids.length} aluno(s): ${nomesParaConfirmacao(ids)}. Isso interrompe a geração automática das próximas mensalidades (o histórico de cobranças já geradas não é apagado). Confirmar?`)) return;
  try {
    const { resultados } = await api('/api/planos/matriculas/cancelar-em-massa', { method: 'POST', body: JSON.stringify({ aluno_ids: ids }) });
    const erros = resultados.filter((r) => !r.ok);
    const totalCanceladas = resultados.reduce((s, r) => s + (r.matriculas_canceladas || 0), 0);
    mostrarToast(erros.length
      ? `${totalCanceladas} matrícula(s) cancelada(s), ${erros.length} aluno(s) com erro.`
      : `${totalCanceladas} matrícula(s) cancelada(s) em ${resultados.length} aluno(s).`, erros.length > 0);
  } catch (err) { mostrarToast(err.message, true); }
});

// ---------------- Janela flutuante "Acessos ao vivo" (persiste entre abas) ----------------
// 2026-09-08: substitui o antigo "Acompanhamento de acessos", que consultava
// GET /api/terminal/acessos a cada 8s/20s — deixado aberto numa tela de
// recepção (uso real, não incomum), isso martelava o banco sem parar e foi a
// causa raiz de o Turso estourar a cota de leitura (ver comentário do índice
// novo em idx_acessos_catraca_criado_em, schema.sql). Esta versão NUNCA lê o
// banco pra se exibir: escuta por SSE (GET /api/terminal/admin/eventos/stream)
// o mesmo evento que acende a tela do totem, e guarda só os últimos 20 na
// memória do navegador — some quando a janela fecha, de propósito (é um
// "agora", não um histórico). O histórico consultável mora em Relatórios >
// Acesso Diário/Pessoal/Último Acesso, com atualização manual (botão
// "Buscar"), sem nenhum timer.

let acessosVivoFonte = null;
const acessosVivoLista = []; // últimos 20, mais recente primeiro — só em memória

// Quando o acesso não tem aluno (liberação rápida da recepção, pânico, digital
// não vinculada...), mostra de onde veio em vez de um "—" mudo.
function rotuloOrigemAcessoVivo(a) {
  const porMetodo = {
    admin_rapido: 'Liberação rápida (recepção)',
    admin_panico: 'Liberação de pânico',
    biometria_catraca: 'Digital não reconhecida',
    facial: 'Rosto não reconhecido',
    qrcode: 'QR code inválido',
    admin: 'Liberação pela recepção',
  };
  return porMetodo[a.metodo] || (a.mensagem ? String(a.mensagem).slice(0, 40) : '—');
}

function formatarTipoAcessoVivo(a) {
  if (a.resultado === 'liberado') return '<span class="badge ativo">Liberado</span>';
  const rotulo = a.mensagem && /atraso/i.test(a.mensagem) ? 'Vencido' : 'Negado';
  if (a.aluno_id) {
    return `<span class="badge inadimplente negado-liberar" style="cursor:pointer" title="Clique para liberar o acesso manualmente pela recepção">${rotulo} ↻</span>`;
  }
  return `<span class="badge inadimplente">${rotulo}</span>`;
}

// Libera manualmente, pela recepção, um acesso que a catraca/totem acabou de
// negar (2026-08-24, pedido do dono do sistema — mantido na versão "ao vivo").
// Reaproveita a mesma rota admin já usada pelo perfil do aluno
// (/catraca/liberar-aluno), passando o motivo original da negação no campo
// `motivo` — só entra no log do novo acesso liberado, nunca é falado na
// catraca física (ver comentário em terminal.routes.js).
async function liberarAcessoNegadoPelaRecepcao(a) {
  const motivoOriginal = a.mensagem || 'não informado';
  const motivo = window.prompt(
    `Liberar acesso de ${a.aluno_nome} pela recepção?\n\nMotivo original da negação: ${motivoOriginal}\n\nConfirme ou ajuste o motivo que ficará registrado:`,
    motivoOriginal,
  );
  if (motivo === null) return; // cancelou o prompt
  try {
    await api('/api/terminal/catraca/liberar-aluno', {
      method: 'POST',
      body: JSON.stringify({ aluno_id: a.aluno_id, motivo }),
    });
    mostrarToast(`Acesso de ${a.aluno_nome} liberado pela recepção.`);
  } catch (err) { mostrarToast(err.message, true); }
}

// Foto pequena do aluno na janela "Acessos ao vivo": busca uma vez por aluno e guarda na memória do navegador.
const fotosAcessosVivo = new Map(); // aluno_id -> dataURL | '' (sem foto)
function avatarAcessoVivoHtml(a) {
  const inicial = escapeHtml(String(a.aluno_nome || '?').trim().charAt(0).toUpperCase() || '?');
  const base = 'width:34px;height:34px;border-radius:50%;flex:0 0 34px;';
  if (!a.aluno_id) return `<span style="${base}background:#e5e7eb"></span>`;
  const foto = fotosAcessosVivo.get(a.aluno_id);
  if (foto) return `<img src="${escapeHtml(foto)}" alt="" style="${base}object-fit:cover" />`;
  return `<span data-avatar-aluno="${escapeHtml(a.aluno_id)}" style="${base}background:#cbd5e1;color:#334155;display:inline-flex;align-items:center;justify-content:center;font-weight:700;font-size:14px">${inicial}</span>`;
}
async function carregarFotosAcessosVivo() {
  const faltam = [...new Set(acessosVivoLista.map((a) => a.aluno_id).filter((id) => id && !fotosAcessosVivo.has(id)))];
  if (!faltam.length) return;
  faltam.forEach((id) => fotosAcessosVivo.set(id, ''));
  let mudou = false;
  await Promise.all(faltam.map(async (id) => {
    try {
      const r = await api(`/api/alunos/${encodeURIComponent(id)}/foto`);
      if (r && r.foto_url) { fotosAcessosVivo.set(id, r.foto_url); mudou = true; }
    } catch { /* sem foto: fica a inicial */ }
  }));
  if (mudou) renderizarAcessosVivo();
}

function renderizarAcessosVivo() {
  const tbody = document.getElementById('lista-acessos-vivo');
  if (!tbody) return;
  tbody.innerHTML = acessosVivoLista.length ? '' : '<tr><td colspan="3">Nenhum acesso ainda desde que esta janela abriu.</td></tr>';
  acessosVivoLista.forEach((a) => {
    const nomeCel = a.aluno_id
      ? `<span class="nome-clicavel" style="cursor:pointer;color:#1d4ed8;text-decoration:underline">${escapeHtml(a.aluno_nome)}</span>`
      : (escapeHtml(a.aluno_nome) || `<span style="color:#667085">${escapeHtml(rotuloOrigemAcessoVivo(a))}</span>`);
    const tr = el(`
      <tr>
        <td>${new Date(a.em).toLocaleTimeString('pt-BR')}</td>
        <td><span style="display:flex;align-items:center;gap:8px">${avatarAcessoVivoHtml(a)}${nomeCel}</span></td>
        <td>${formatarTipoAcessoVivo(a)}</td>
      </tr>
    `);
    tr.querySelector('.nome-clicavel')?.addEventListener('click', () => abrirPerfilAluno(a.aluno_id));
    tr.querySelector('.negado-liberar')?.addEventListener('click', () => liberarAcessoNegadoPelaRecepcao(a));
    tbody.appendChild(tr);
  });
  carregarFotosAcessosVivo();
}

// 2026-11: a conexão ao vivo NÃO leva mais o token de login na URL (aparecia nos logs do servidor). O painel pede um
// código de uso único (30 s) por POST autenticado e abre o stream com ele. Como o código só vale uma vez, a
// reconexão automática nativa do EventSource (que reusaria a mesma URL) não serve: a cada erro/queda fechamos e
// pedimos um código novo.
let acessosVivoQuer = false;
let acessosVivoTimerReconexao = null;

async function abrirStreamAcessosVivo() {
  if (!acessosVivoQuer || acessosVivoFonte) return;
  let ticket;
  try {
    ticket = (await api('/api/terminal/admin/eventos/ticket', { method: 'POST' })).ticket;
  } catch {
    agendarReconexaoAcessosVivo();
    return;
  }
  if (!acessosVivoQuer || acessosVivoFonte) return; // fechou a janela enquanto o código vinha
  try {
    const fonte = new EventSource(`/api/terminal/admin/eventos/stream?ticket=${encodeURIComponent(ticket)}`);
    acessosVivoFonte = fonte;
    fonte.addEventListener('acesso', (evento) => {
      let dados = {};
      try { dados = JSON.parse(evento.data); } catch { return; }
      acessosVivoLista.unshift({
        em: dados.em || Date.now(),
        resultado: dados.resultado,
        mensagem: dados.mensagem,
        aluno_nome: dados.alunoNome,
        aluno_id: dados.alunoId || null,
        metodo: dados.metodo || null,
      });
      if (acessosVivoLista.length > 20) acessosVivoLista.length = 20;
      renderizarAcessosVivo();
    });
    fonte.addEventListener('error', () => {
      if (acessosVivoFonte !== fonte) return;
      fonte.close();
      acessosVivoFonte = null;
      agendarReconexaoAcessosVivo();
    });
  } catch {
    agendarReconexaoAcessosVivo();
  }
}

function agendarReconexaoAcessosVivo() {
  if (!acessosVivoQuer || acessosVivoTimerReconexao) return;
  acessosVivoTimerReconexao = setTimeout(() => {
    acessosVivoTimerReconexao = null;
    abrirStreamAcessosVivo();
  }, 3000);
}

function iniciarEscutaAcessosVivo() {
  if (acessosVivoQuer || !estado.token) return;
  acessosVivoQuer = true;
  abrirStreamAcessosVivo();
}

function pararEscutaAcessosVivo() {
  acessosVivoQuer = false;
  if (acessosVivoTimerReconexao) { clearTimeout(acessosVivoTimerReconexao); acessosVivoTimerReconexao = null; }
  if (acessosVivoFonte) {
    acessosVivoFonte.close();
    acessosVivoFonte = null;
  }
}

function abrirPainelAcessos() {
  document.getElementById('painel-acessos').classList.remove('oculto');
  restaurarJanela(document.getElementById('painel-acessos'));
  acessosVivoLista.length = 0; // janela reaberta = começa do zero, é um "agora"
  renderizarAcessosVivo();
  iniciarEscutaAcessosVivo();
}

function fecharPainelAcessos() {
  document.getElementById('painel-acessos').classList.add('oculto');
  pararEscutaAcessosVivo();
  reposicionarJanelasMinimizadas();
}

document.getElementById('btn-acessos-recentes').addEventListener('click', () => {
  const painel = document.getElementById('painel-acessos');
  if (!painel.classList.contains('oculto')) fecharPainelAcessos();
  else abrirPainelAcessos();
});
document.getElementById('btn-fechar-acessos').addEventListener('click', fecharPainelAcessos);

// ---------------- "Chamado do aluno" (Web Push pro staff) ----------------
// 2026-09-02: mesmo esquema de Web Push já validado no portal do aluno
// (avisos de vencimento) — VAPID + service worker (já registrado em
// index.html) + PushSubscription salva em push_subscriptions_staff (ver
// src/routes/push.routes.js). Pede permissão só num clique explícito deste
// botão, nunca sozinho no carregamento da página.
function urlBase64ToUint8ArrayStaff(base64) {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const bruto = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...bruto].map((c) => c.charCodeAt(0)));
}
document.getElementById('btn-ativar-notificacoes-staff').addEventListener('click', async () => {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    mostrarToast('Este navegador não suporta notificações push.', true);
    return;
  }
  if (Notification.permission === 'denied') {
    mostrarToast('Notificações estão bloqueadas neste navegador. Ative nas configurações do site.', true);
    return;
  }
  try {
    const { publicKey, habilitado } = await api('/api/portal/push/vapid-public-key');
    if (!habilitado || !publicKey) {
      mostrarToast('Notificações push ainda não configuradas no servidor.', true);
      return;
    }
    if (Notification.permission === 'default') {
      const permissao = await Notification.requestPermission();
      if (permissao !== 'granted') { mostrarToast('Permissão de notificação não concedida.', true); return; }
    }
    const registro = await navigator.serviceWorker.ready;
    let sub = await registro.pushManager.getSubscription();
    const chaveEsperada = urlBase64ToUint8ArrayStaff(publicKey);
    if (sub) {
      const chaveAtual = sub.options && sub.options.applicationServerKey;
      const igual = chaveAtual && new Uint8Array(chaveAtual).length === chaveEsperada.length
        && new Uint8Array(chaveAtual).every((b, i) => b === chaveEsperada[i]);
      if (!igual) { await sub.unsubscribe(); sub = null; }
    }
    if (!sub) sub = await registro.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chaveEsperada });

    await api('/api/push/staff/subscribe', { method: 'POST', body: JSON.stringify(sub.toJSON()) });
    mostrarToast('Notificações ativadas! Você vai receber um aviso aqui quando um aluno chamar.');
  } catch (err) {
    mostrarToast(`Não consegui ativar as notificações: ${err.message}`, true);
  }
});

// ---------------- Ordenação genérica de tabelas (clique no cabeçalho) ----------------
// Mesmo comportamento já usado em Alunos/Pagamentos (ordenacaoAlunos/ordenacaoContas), só que
// reutilizável pra não duplicar o bloco inteiro em cada tabela nova. `tabelaId` é o id do
// elemento <table> — os ".th-ordenavel"/".seta-ordenacao" de dentro dele são ligados
// automaticamente. `direcaoInicial[campo]` define o sentido do primeiro clique naquela coluna
// (padrão 'asc'; colunas de data costumam ficar melhor como 'desc', mais recente primeiro).
// `recarregar` é chamado depois de alternar, pra tabela re-renderizar com a nova ordem.
function criarOrdenacaoTabela(tabelaId, direcaoInicial, recarregar) {
  const estado = { campo: null, direcao: 'asc' };

  function atualizarSetas() {
    document.querySelectorAll(`#${tabelaId} .seta-ordenacao`).forEach((span) => {
      const campo = span.dataset.seta;
      span.textContent = estado.campo !== campo ? '' : (estado.direcao === 'asc' ? '▲' : '▼');
    });
  }

  document.querySelectorAll(`#${tabelaId} .th-ordenavel`).forEach((th) => {
    th.addEventListener('click', () => {
      const campo = th.dataset.sort;
      if (estado.campo === campo) {
        estado.direcao = estado.direcao === 'asc' ? 'desc' : 'asc';
      } else {
        estado.campo = campo;
        estado.direcao = (direcaoInicial && direcaoInicial[campo]) || 'asc';
      }
      atualizarSetas();
      recarregar();
    });
  });

  function ordenar(lista, valorDe) {
    if (!estado.campo) return lista;
    const mult = estado.direcao === 'asc' ? 1 : -1;
    return [...lista].sort((a, b) => {
      const va = valorDe(a, estado.campo);
      const vb = valorDe(b, estado.campo);
      if (va < vb) return -1 * mult;
      if (va > vb) return 1 * mult;
      return 0;
    });
  }

  return { ordenar, atualizarSetas };
}

// ---------------- Recuperação de clientes / prevenção de evasão (2026-07) ----------------
// Ver STATUS-PROJETO.md e src/routes/recuperacao.routes.js. Cobre: lista de
// "dias sem acesso" (quem sumiu), aniversariantes do mês (calendário + lista),
// modelos de mensagem reutilizáveis, envio por e-mail (Gmail SMTP) ou geração
// de link do WhatsApp (SEMPRE manual — o admin clica e manda ele mesmo, nunca
// dispara sozinho) e concessão opcional de acesso especial/gratuito (dias
// grátis) junto do envio.

const recupEstado = {
  diasSelecionados: new Set(),
  diasCache: new Map(), // aluno_id -> linha (evita nova requisição só pra montar a prévia)
  anivSelecionados: new Set(),
  anivCache: new Map(),
  // Todos os ativos / Visitantes (2026-07) — mesmo padrão de cache das abas
  // acima, usado tanto pra montar a prévia do modal de envio quanto pra
  // "Selecionar todos" sem precisar buscar de novo.
  ativosSelecionados: new Set(),
  ativosCache: new Map(),
  visitantesSelecionados: new Set(),
  visitantesCache: new Map(),
  anivMesAtual: new Date().getMonth() + 1,
  anivDiaFiltro: null,
  templates: [],
  enviarContexto: null, // { alunoIds: [...], origem: 'dias' | 'aniversariantes' }
  emailConfigurado: false,
  bannerAlunosSelecionados: new Set(),
};

async function carregarSecaoRecuperacao() {
  trocarAbaRecuperacao('dias-sem-acesso');
  try {
    const status = await api('/api/recuperacao/status');
    recupEstado.emailConfigurado = Boolean(status?.email_configurado);
  } catch (err) { /* não trava a tela — o composer avisa de novo na hora de enviar */ }
  await carregarRecupTemplates();
  await carregarDiasSemAcesso();
  verificarAniversariantesHoje();
  atualizarNotificacaoWhatsappAgendado();
}

document.querySelectorAll('.recup-tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => trocarAbaRecuperacao(btn.dataset.recup));
});

function trocarAbaRecuperacao(nome) {
  document.querySelectorAll('.recup-tab-btn').forEach((b) => b.classList.toggle('ativo', b.dataset.recup === nome));
  document.querySelectorAll('.recup-painel').forEach((p) => p.classList.toggle('oculto', p.dataset.recupPainel !== nome));
  if (nome === 'dias-sem-acesso') carregarDiasSemAcesso();
  if (nome === 'aniversariantes') carregarAniversariantes();
  if (nome === 'todos-ativos') carregarTodosAtivos();
  if (nome === 'visitantes') { carregarVisitantes(); carregarIndicadoresVisitantes(); }
  if (nome === 'templates') carregarRecupTemplates();
  if (nome === 'agendadas') carregarRecupAgendadas();
  if (nome === 'historico') carregarRecupHistorico();
  if (nome === 'banners') { carregarBannerAlunos(); carregarBanners(); }
}

// ---------- Dias sem acesso ----------

const ordenacaoDias = criarOrdenacaoTabela('tabela-recup-dias', { dias: 'desc' }, () => carregarDiasSemAcesso());

async function carregarDiasSemAcesso() {
  try {
    const busca = document.getElementById('recup-dias-busca').value.trim();
    const diasMinimo = document.getElementById('recup-dias-minimo').value;
    const mostrarInativos = document.getElementById('recup-dias-mostrar-inativos').checked;
    const params = new URLSearchParams();
    if (busca) params.set('busca', busca);
    if (diasMinimo) params.set('dias_minimo', diasMinimo);
    if (mostrarInativos) params.set('incluir_inativos', 'true');

    const linhasBrutas = await api(`/api/recuperacao/dias-sem-acesso${params.toString() ? `?${params.toString()}` : ''}`);
    const linhas = ordenacaoDias.ordenar(linhasBrutas, (item, campo) => {
      if (campo === 'nome') return (item.nome || '').toLowerCase();
      if (campo === 'dias') return item.nunca_acessou ? Infinity : (item.dias_sem_acesso ?? -1);
      if (campo === 'status') return `${item.em_atraso ? '0' : '1'}${item.status || ''}`;
      return '';
    });
    ordenacaoDias.atualizarSetas();
    recupEstado.diasCache.clear();
    recupEstado.diasSelecionados.clear();
    atualizarBotaoEnviarSelecionadosDias();
    document.getElementById('recup-dias-selecionar-todos').checked = false;

    const tbody = document.getElementById('recup-dias-lista');
    tbody.innerHTML = '';
    if (!linhas.length) {
      tbody.innerHTML = '<tr><td colspan="5">Nenhum aluno encontrado com esse filtro.</td></tr>';
      document.getElementById('recup-dias-total').textContent = '';
      return;
    }

    linhas.forEach((linha) => {
      recupEstado.diasCache.set(linha.aluno_id, linha);
      const statusTexto = linha.nunca_acessou
        ? 'Nunca acessou'
        : `${linha.dias_sem_acesso} dia${linha.dias_sem_acesso === 1 ? '' : 's'} sem acesso`;
      const risco = linha.em_atraso && (linha.dias_sem_acesso === null || linha.dias_sem_acesso >= 15);
      const tr = el(`
        <tr style="${risco ? 'background:#fff7ed' : ''}">
          <td><input type="checkbox" class="recup-dias-check" style="width:auto" /></td>
          <td>
            <span class="nome-clicavel" style="cursor:pointer;color:#1d4ed8;text-decoration:underline">${escapeHtml(linha.nome)}</span>${risco ? ' ⚠️' : ''}
            ${linha.concessao_ativa ? ' <span class="badge ativo" title="Já tem acesso especial ativo">acesso grátis ativo</span>' : ''}
          </td>
          <td>${statusTexto}</td>
          <td>
            ${linha.em_atraso ? '<span class="badge atrasado">Em atraso</span>' : ''}
            ${linha.status !== 'ativo' ? `<span class="badge ${escapeHtml(linha.status)}">${escapeHtml(linha.status)}</span>` : ''}
          </td>
          <td>
            <button type="button" class="btn-linha" data-acao="enviar">Enviar mensagem</button>
            <button type="button" class="btn-linha" data-acao="conceder">Conceder acesso</button>
          </td>
        </tr>
      `);
      tr.querySelector('.nome-clicavel').addEventListener('click', () => abrirPerfilAluno(linha.aluno_id));
      tr.querySelector('.recup-dias-check').addEventListener('change', (ev) => {
        if (ev.target.checked) recupEstado.diasSelecionados.add(linha.aluno_id);
        else recupEstado.diasSelecionados.delete(linha.aluno_id);
        atualizarBotaoEnviarSelecionadosDias();
      });
      tr.querySelector('[data-acao="enviar"]').addEventListener('click', () => abrirModalRecupEnviar([linha.aluno_id], 'dias'));
      tr.querySelector('[data-acao="conceder"]').addEventListener('click', async () => {
        const diasStr = prompt('Quantos dias de acesso especial conceder?', '5');
        if (diasStr === null) return;
        const dias = Number(diasStr);
        if (!Number.isInteger(dias) || dias < 1 || dias > 90) { mostrarToast('Informe um número inteiro de dias entre 1 e 90.', true); return; }
        const motivo = prompt('Motivo (opcional, aparece no histórico):', 'Recuperação de cliente');
        if (!confirmar(`Conceder ${dias} dia(s) de acesso especial para ${linha.nome}, liberando a catraca mesmo com mensalidade em atraso?`)) return;
        try {
          await api('/api/recuperacao/conceder-acesso', { method: 'POST', body: JSON.stringify({ aluno_id: linha.aluno_id, dias, motivo: motivo || null }) });
          mostrarToast('Acesso especial concedido.');
          carregarDiasSemAcesso();
        } catch (err) { mostrarToast(err.message, true); }
      });
      tbody.appendChild(tr);
    });

    document.getElementById('recup-dias-total').textContent = `${linhas.length} aluno(s) encontrado(s).`;
  } catch (err) { mostrarToast(err.message, true); }
}

function atualizarBotaoEnviarSelecionadosDias() {
  const n = recupEstado.diasSelecionados.size;
  document.getElementById('btn-recup-dias-enviar-selecionados').disabled = n === 0;
  document.getElementById('recup-dias-selecionados-contagem').textContent = n ? `${n} selecionado(s)` : '';
}

document.getElementById('btn-recup-dias-buscar').addEventListener('click', carregarDiasSemAcesso);
document.getElementById('recup-dias-busca').addEventListener('input', () => {
  clearTimeout(carregarDiasSemAcesso._t);
  carregarDiasSemAcesso._t = setTimeout(carregarDiasSemAcesso, 400);
});
document.getElementById('recup-dias-minimo').addEventListener('change', carregarDiasSemAcesso);
document.getElementById('recup-dias-mostrar-inativos').addEventListener('change', carregarDiasSemAcesso);
document.getElementById('recup-dias-selecionar-todos').addEventListener('change', (ev) => {
  document.querySelectorAll('.recup-dias-check').forEach((chk) => {
    chk.checked = ev.target.checked;
    chk.dispatchEvent(new Event('change'));
  });
});
document.getElementById('btn-recup-dias-enviar-selecionados').addEventListener('click', () => {
  abrirModalRecupEnviar([...recupEstado.diasSelecionados], 'dias');
});

// ---------- Todos os ativos (2026-07) ----------
// Audiência pro convite padrão de boas-vindas/portal em massa (ver
// GET /api/recuperacao/todos-ativos) — reaproveita o mesmo modal/composer de
// envio de sempre. Nomes rotulados CATEGORIA_LABEL já existem em outro lugar
// do arquivo (formulário de aluno) — reaproveitados aqui também.

const ordenacaoAtivos = criarOrdenacaoTabela('tabela-recup-ativos', {}, () => carregarTodosAtivos());

async function carregarTodosAtivos() {
  try {
    const busca = document.getElementById('recup-ativos-busca').value.trim();
    const categoria = document.getElementById('recup-ativos-categoria').value;
    const params = new URLSearchParams();
    if (busca) params.set('busca', busca);
    if (categoria) params.set('categoria', categoria);

    const linhasBrutas = await api(`/api/recuperacao/todos-ativos${params.toString() ? `?${params.toString()}` : ''}`);
    const linhas = ordenacaoAtivos.ordenar(linhasBrutas, (item, campo) => {
      if (campo === 'categoria') return (CATEGORIA_LABEL[item.categoria] || item.categoria || '').toLowerCase();
      if (campo === 'rosto') return item.tem_rosto_cadastrado ? 1 : 0;
      return (item[campo] || '').toString().toLowerCase();
    });
    ordenacaoAtivos.atualizarSetas();
    recupEstado.ativosCache.clear();
    recupEstado.ativosSelecionados.clear();
    atualizarBotaoEnviarSelecionadosAtivos();
    document.getElementById('recup-ativos-selecionar-todos').checked = false;

    const tbody = document.getElementById('recup-ativos-lista');
    tbody.innerHTML = '';
    if (!linhas.length) {
      tbody.innerHTML = '<tr><td colspan="6">Nenhum cadastro ativo encontrado com esse filtro.</td></tr>';
      document.getElementById('recup-ativos-total').textContent = '';
      return;
    }

    linhas.forEach((linha) => {
      recupEstado.ativosCache.set(linha.aluno_id, linha);
      const tr = el(`
        <tr>
          <td><input type="checkbox" class="recup-ativos-check" style="width:auto" /></td>
          <td><span class="nome-clicavel" style="cursor:pointer;color:#1d4ed8;text-decoration:underline">${escapeHtml(linha.nome)}</span></td>
          <td>${escapeHtml(CATEGORIA_LABEL[linha.categoria] || linha.categoria || 'Aluno')}</td>
          <td>${escapeHtml(linha.email) || '—'}</td>
          <td>${escapeHtml(linha.telefone) || '—'}</td>
          <td>${linha.tem_rosto_cadastrado ? '<span class="badge ativo">Sim</span>' : '<span class="badge inativo">Não</span>'}</td>
        </tr>
      `);
      tr.querySelector('.nome-clicavel').addEventListener('click', () => abrirPerfilAluno(linha.aluno_id));
      tr.querySelector('.recup-ativos-check').addEventListener('change', (ev) => {
        if (ev.target.checked) recupEstado.ativosSelecionados.add(linha.aluno_id);
        else recupEstado.ativosSelecionados.delete(linha.aluno_id);
        atualizarBotaoEnviarSelecionadosAtivos();
      });
      tbody.appendChild(tr);
    });

    document.getElementById('recup-ativos-total').textContent = `${linhas.length} cadastro(s) encontrado(s).`;
  } catch (err) { mostrarToast(err.message, true); }
}

function atualizarBotaoEnviarSelecionadosAtivos() {
  const n = recupEstado.ativosSelecionados.size;
  document.getElementById('btn-recup-ativos-enviar-selecionados').disabled = n === 0;
  document.getElementById('recup-ativos-selecionados-contagem').textContent = n ? `${n} selecionado(s)` : '';
}

document.getElementById('btn-recup-ativos-buscar').addEventListener('click', carregarTodosAtivos);
document.getElementById('recup-ativos-busca').addEventListener('input', () => {
  clearTimeout(carregarTodosAtivos._t);
  carregarTodosAtivos._t = setTimeout(carregarTodosAtivos, 400);
});
document.getElementById('recup-ativos-categoria').addEventListener('change', carregarTodosAtivos);
document.getElementById('recup-ativos-selecionar-todos').addEventListener('change', (ev) => {
  document.querySelectorAll('.recup-ativos-check').forEach((chk) => {
    chk.checked = ev.target.checked;
    chk.dispatchEvent(new Event('change'));
  });
});
document.getElementById('btn-recup-ativos-enviar-selecionados').addEventListener('click', () => {
  abrirModalRecupEnviar([...recupEstado.ativosSelecionados], 'ativos');
});

// ---------- Banners/avisos do portal do aluno (2026-08-14) ----------

document.getElementById('banner-destinatarios-todos').addEventListener('change', (ev) => {
  document.getElementById('banner-selecao-manual').classList.toggle('oculto', ev.target.checked);
});

async function carregarBannerAlunos() {
  try {
    const busca = document.getElementById('banner-alunos-busca').value.trim();
    const status = document.getElementById('banner-alunos-status').value;
    const params = new URLSearchParams();
    if (busca) params.set('busca', busca);
    if (status) params.set('status', status);

    const linhas = await api(`/api/recuperacao/banners-alunos${params.toString() ? `?${params.toString()}` : ''}`);
    recupEstado.bannerAlunosSelecionados.clear();
    document.getElementById('banner-alunos-selecionar-todos').checked = false;
    atualizarContagemBannerAlunos();

    const tbody = document.getElementById('banner-alunos-lista');
    tbody.innerHTML = '';
    if (!linhas.length) {
      tbody.innerHTML = '<tr><td colspan="3">Nenhum aluno encontrado com esse filtro.</td></tr>';
      return;
    }
    linhas.forEach((linha) => {
      const tr = el(`
        <tr>
          <td><input type="checkbox" class="banner-aluno-check" style="width:auto" /></td>
          <td>${escapeHtml(linha.nome)}</td>
          <td>${linha.inadimplente ? '<span class="badge inadimplente">Inadimplente</span>' : '<span class="badge ativo">Em dia</span>'}</td>
        </tr>
      `);
      tr.querySelector('.banner-aluno-check').addEventListener('change', (ev) => {
        if (ev.target.checked) recupEstado.bannerAlunosSelecionados.add(linha.aluno_id);
        else recupEstado.bannerAlunosSelecionados.delete(linha.aluno_id);
        atualizarContagemBannerAlunos();
      });
      tbody.appendChild(tr);
    });
  } catch (err) { mostrarToast(err.message, true); }
}

function atualizarContagemBannerAlunos() {
  const n = recupEstado.bannerAlunosSelecionados.size;
  document.getElementById('banner-alunos-contagem').textContent = n ? `${n} selecionado(s)` : 'Nenhum selecionado ainda.';
}

document.getElementById('btn-banner-alunos-buscar').addEventListener('click', carregarBannerAlunos);
document.getElementById('banner-alunos-selecionar-todos').addEventListener('change', (ev) => {
  document.querySelectorAll('.banner-aluno-check').forEach((chk) => {
    chk.checked = ev.target.checked;
    chk.dispatchEvent(new Event('change'));
  });
});

async function carregarBanners() {
  try {
    const banners = await api('/api/recuperacao/banners');
    const tbody = document.getElementById('banners-lista');
    tbody.innerHTML = '';
    if (!banners.length) {
      tbody.innerHTML = '<tr><td colspan="6">Nenhum banner criado ainda.</td></tr>';
      return;
    }
    banners.forEach((b) => {
      const tr = el(`
        <tr>
          <td>${escapeHtml(b.titulo)}</td>
          <td>${b.total_destinatarios === null ? 'Todos os alunos' : `${b.total_destinatarios} selecionado(s)`}</td>
          <td>${b.enviar_push ? 'Sim' : 'Não'}</td>
          <td>${b.ativo ? '<span class="badge ativo">Ativo</span>' : '<span class="badge inativo">Desativado</span>'}</td>
          <td>${formatarDataOuDataHora(b.criado_em)}</td>
          <td>${b.ativo ? '<button type="button" class="btn-secundario btn-banner-desativar">Desativar</button>' : ''}</td>
        </tr>
      `);
      const btnDesativar = tr.querySelector('.btn-banner-desativar');
      if (btnDesativar) {
        btnDesativar.addEventListener('click', async () => {
          if (!confirmar(`Encerrar o banner "${b.titulo}" pra todo mundo agora?`)) return;
          try {
            await api(`/api/recuperacao/banners/${b.id}/desativar`, { method: 'PUT' });
            mostrarToast('Banner desativado.');
            carregarBanners();
          } catch (err) { mostrarToast(err.message, true); }
        });
      }
      tbody.appendChild(tr);
    });
  } catch (err) { mostrarToast(err.message, true); }
}

document.getElementById('btn-banner-criar').addEventListener('click', async () => {
  const titulo = document.getElementById('banner-titulo').value.trim();
  const texto = document.getElementById('banner-texto').value.trim();
  const imagemUrl = document.getElementById('banner-imagem-url').value.trim();
  const enviarPush = document.getElementById('banner-enviar-push').checked;
  const todos = document.getElementById('banner-destinatarios-todos').checked;
  const resultadoEl = document.getElementById('banner-criar-resultado');
  resultadoEl.textContent = '';

  if (!titulo || !texto) { mostrarToast('Preencha título e texto.', true); return; }
  if (!todos && !recupEstado.bannerAlunosSelecionados.size) { mostrarToast('Selecione ao menos um aluno, ou marque "Todos os alunos ativos".', true); return; }

  try {
    const resp = await api('/api/recuperacao/banners', {
      method: 'POST',
      body: JSON.stringify({
        titulo,
        texto,
        imagem_url: imagemUrl || undefined,
        aluno_ids: todos ? null : [...recupEstado.bannerAlunosSelecionados],
        enviar_push: enviarPush,
      }),
    });
    mostrarToast('Banner publicado.');
    resultadoEl.textContent = enviarPush ? `Push enviado com sucesso pra ${resp.alunos_notificados_por_push} aluno(s) com notificações ativadas.` : '';
    document.getElementById('banner-titulo').value = '';
    document.getElementById('banner-texto').value = '';
    document.getElementById('banner-imagem-url').value = '';
    document.getElementById('banner-enviar-push').checked = false;
    carregarBanners();
  } catch (err) { mostrarToast(err.message, true); }
});

// ---------- Visitantes (2026-07) ----------
// Relatório de quem entrou como visitante — período de acesso gratuito
// (2026-07-19: dias corridos a partir da primeira liberação, não mais número
// de acessos) e quem indicou (ver GET /api/recuperacao/visitantes) — mesmo
// mecanismo de envio de sempre pra tentar captar matrícula.

const ordenacaoVisitantes = criarOrdenacaoTabela('tabela-recup-visitantes', { cadastrado: 'desc' }, () => carregarVisitantes());

async function carregarVisitantes() {
  try {
    const busca = document.getElementById('recup-visitantes-busca').value.trim();
    const params = new URLSearchParams();
    if (busca) params.set('busca', busca);

    const linhasBrutas = await api(`/api/recuperacao/visitantes${params.toString() ? `?${params.toString()}` : ''}`);
    const linhas = ordenacaoVisitantes.ordenar(linhasBrutas, (item, campo) => {
      if (campo === 'nome') return (item.nome || '').toLowerCase();
      if (campo === 'cadastrado') return item.criado_em || '';
      if (campo === 'indicado') return (item.indicado_por_nome || '').toLowerCase();
      return '';
    });
    ordenacaoVisitantes.atualizarSetas();
    recupEstado.visitantesCache.clear();
    recupEstado.visitantesSelecionados.clear();
    atualizarBotaoEnviarSelecionadosVisitantes();
    document.getElementById('recup-visitantes-selecionar-todos').checked = false;

    const tbody = document.getElementById('recup-visitantes-lista');
    tbody.innerHTML = '';
    if (!linhas.length) {
      tbody.innerHTML = '<tr><td colspan="5">Nenhum visitante encontrado com esse filtro.</td></tr>';
      document.getElementById('recup-visitantes-total').textContent = '';
      return;
    }

    linhas.forEach((linha) => {
      recupEstado.visitantesCache.set(linha.aluno_id, linha);
      const cadastradoEm = formatarDataOuDataHora(linha.criado_em);
      // 2026-07-19: período gratuito em dias corridos, não mais número de
      // acessos — ver comentário em GET /api/recuperacao/visitantes.
      let statusTexto;
      if (!linha.visitante_liberado_em) {
        statusTexto = 'Ainda não entrou';
      } else if (linha.expira_em) {
        statusTexto = `Expira em ${formatarDataOuDataHora(linha.expira_em)}`;
      } else {
        statusTexto = `${linha.limite_dias} dia(s) a partir de ${formatarDataOuDataHora(linha.visitante_liberado_em)}`;
      }
      const tr = el(`
        <tr style="${linha.limite_atingido ? 'background:#fff7ed' : ''}">
          <td><input type="checkbox" class="recup-visitantes-check" style="width:auto" /></td>
          <td><span class="nome-clicavel" style="cursor:pointer;color:#1d4ed8;text-decoration:underline">${escapeHtml(linha.nome)}</span></td>
          <td>${cadastradoEm}</td>
          <td>${escapeHtml(linha.indicado_por_nome) || '—'}</td>
          <td>${statusTexto}${linha.limite_atingido ? ' <span class="badge atrasado">Período encerrado</span>' : ''}</td>
        </tr>
      `);
      tr.querySelector('.nome-clicavel').addEventListener('click', () => abrirPerfilAluno(linha.aluno_id));
      tr.querySelector('.recup-visitantes-check').addEventListener('change', (ev) => {
        if (ev.target.checked) recupEstado.visitantesSelecionados.add(linha.aluno_id);
        else recupEstado.visitantesSelecionados.delete(linha.aluno_id);
        atualizarBotaoEnviarSelecionadosVisitantes();
      });
      tbody.appendChild(tr);
    });

    document.getElementById('recup-visitantes-total').textContent = `${linhas.length} visitante(s) encontrado(s).`;
  } catch (err) { mostrarToast(err.message, true); }
}

function atualizarBotaoEnviarSelecionadosVisitantes() {
  const n = recupEstado.visitantesSelecionados.size;
  document.getElementById('btn-recup-visitantes-enviar-selecionados').disabled = n === 0;
  document.getElementById('recup-visitantes-selecionados-contagem').textContent = n ? `${n} selecionado(s)` : '';
}

document.getElementById('btn-recup-visitantes-buscar').addEventListener('click', carregarVisitantes);
document.getElementById('recup-visitantes-busca').addEventListener('input', () => {
  clearTimeout(carregarVisitantes._t);
  carregarVisitantes._t = setTimeout(carregarVisitantes, 400);
});
document.getElementById('recup-visitantes-selecionar-todos').addEventListener('change', (ev) => {
  document.querySelectorAll('.recup-visitantes-check').forEach((chk) => {
    chk.checked = ev.target.checked;
    chk.dispatchEvent(new Event('change'));
  });
});
document.getElementById('btn-recup-visitantes-enviar-selecionados').addEventListener('click', () => {
  abrirModalRecupEnviar([...recupEstado.visitantesSelecionados], 'visitantes');
});

const ordenacaoIndicadores = criarOrdenacaoTabela('tabela-recup-indicadores', { indicacoes: 'desc' }, () => carregarIndicadoresVisitantes());

async function carregarIndicadoresVisitantes() {
  try {
    const mesInput = document.getElementById('recup-indicadores-mes');
    if (!mesInput.value) mesInput.value = new Date().toISOString().slice(0, 7);
    const params = new URLSearchParams({ mes: mesInput.value });

    const resp = await api(`/api/recuperacao/visitantes/indicadores?${params.toString()}`);
    const indicadores = ordenacaoIndicadores.ordenar(resp.indicadores, (item, campo) => {
      if (campo === 'nome') return (item.aluno_nome || '').toLowerCase();
      if (campo === 'indicacoes') return item.indicacoes_no_mes || 0;
      return '';
    });
    ordenacaoIndicadores.atualizarSetas();
    const tbody = document.getElementById('recup-indicadores-lista');
    tbody.innerHTML = '';
    if (!indicadores.length) {
      tbody.innerHTML = '<tr><td colspan="3">Nenhuma indicação registrada nesse mês.</td></tr>';
      return;
    }
    indicadores.forEach((linha) => {
      const tr = el(`
        <tr style="${linha.limite_atingido ? 'background:#fff7ed' : ''}">
          <td><span class="nome-clicavel" style="cursor:pointer;color:#1d4ed8;text-decoration:underline">${escapeHtml(linha.aluno_nome)}</span></td>
          <td>${linha.indicacoes_no_mes}</td>
          <td>${linha.limite_mensal}${linha.limite_atingido ? ' <span class="badge atrasado">Limite atingido</span>' : ''}</td>
        </tr>
      `);
      tr.querySelector('.nome-clicavel').addEventListener('click', () => abrirPerfilAluno(linha.aluno_id));
      tbody.appendChild(tr);
    });
  } catch (err) { mostrarToast(err.message, true); }
}

document.getElementById('btn-recup-indicadores-buscar').addEventListener('click', carregarIndicadoresVisitantes);

// ---------- Aniversariantes ----------

const NOMES_MESES_RECUP = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

function popularSelectMesAniversario() {
  const select = document.getElementById('recup-aniv-mes');
  if (select.options.length) return;
  select.innerHTML = NOMES_MESES_RECUP.map((nome, idx) => `<option value="${idx + 1}">${nome}</option>`).join('');
  select.value = String(new Date().getMonth() + 1);
}

async function carregarAniversariantes() {
  try {
    popularSelectMesAniversario();
    const mes = document.getElementById('recup-aniv-mes').value || String(new Date().getMonth() + 1);
    const mostrarInativos = document.getElementById('recup-aniv-mostrar-inativos').checked;
    recupEstado.anivMesAtual = Number(mes);
    const params = new URLSearchParams({ mes });
    if (mostrarInativos) params.set('incluir_inativos', 'true');

    const linhas = await api(`/api/recuperacao/aniversariantes?${params.toString()}`);
    recupEstado.anivCache.clear();
    linhas.forEach((l) => recupEstado.anivCache.set(l.aluno_id, l));
    recupEstado.anivSelecionados.clear();
    atualizarBotaoEnviarSelecionadosAniv();

    renderizarCalendarioAniversariantes(linhas);
    renderizarListaAniversariantes(linhas);
  } catch (err) { mostrarToast(err.message, true); }
}

function diasNoMesRecup(mes, ano) {
  return new Date(ano, mes, 0).getDate();
}

function renderizarCalendarioAniversariantes(linhas) {
  const container = document.getElementById('recup-aniv-calendario');
  container.innerHTML = '';
  const ano = new Date().getFullYear();
  const totalDias = diasNoMesRecup(recupEstado.anivMesAtual, ano);
  // Quantas células vazias antes do dia 1, pra alinhar com o dia da semana certo (0=domingo).
  const primeiroDiaSemana = new Date(ano, recupEstado.anivMesAtual - 1, 1).getDay();

  const porDia = new Map();
  linhas.forEach((l) => {
    if (!porDia.has(l.dia_aniversario)) porDia.set(l.dia_aniversario, []);
    porDia.get(l.dia_aniversario).push(l);
  });

  for (let i = 0; i < primeiroDiaSemana; i += 1) {
    container.appendChild(el('<div class="recup-aniv-dia vazio">-</div>'));
  }

  for (let dia = 1; dia <= totalDias; dia += 1) {
    const nomesDoDia = porDia.get(dia) || [];
    const celula = el(`
      <div class="recup-aniv-dia ${nomesDoDia.length ? 'tem-aniversariante' : ''}">
        <span class="recup-aniv-dia-num">${dia}</span>
        <span class="recup-aniv-dia-nomes">${nomesDoDia.slice(0, 2).map((n) => escapeHtml(n.nome.split(' ')[0])).join(', ')}${nomesDoDia.length > 2 ? ` +${nomesDoDia.length - 2}` : ''}</span>
      </div>
    `);
    if (recupEstado.anivDiaFiltro === dia) celula.classList.add('selecionado');
    celula.addEventListener('click', () => {
      recupEstado.anivDiaFiltro = recupEstado.anivDiaFiltro === dia ? null : dia;
      renderizarCalendarioAniversariantes(linhas);
      renderizarListaAniversariantes(linhas);
    });
    container.appendChild(celula);
  }
}

const ordenacaoAniv = criarOrdenacaoTabela('tabela-recup-aniv', {}, () => renderizarListaAniversariantes([...recupEstado.anivCache.values()]));

function renderizarListaAniversariantes(linhas) {
  const tbody = document.getElementById('recup-aniv-lista');
  tbody.innerHTML = '';
  const filtradasPorDia = recupEstado.anivDiaFiltro
    ? linhas.filter((l) => l.dia_aniversario === recupEstado.anivDiaFiltro)
    : linhas;
  const filtradas = ordenacaoAniv.ordenar(filtradasPorDia, (item, campo) => {
    if (campo === 'dia') return item.dia_aniversario;
    if (campo === 'nome') return (item.nome || '').toLowerCase();
    if (campo === 'telefone') return item.telefone || '';
    if (campo === 'email') return item.email || '';
    return '';
  });
  ordenacaoAniv.atualizarSetas();

  document.getElementById('recup-aniv-filtro-dia-label').textContent = recupEstado.anivDiaFiltro
    ? `Mostrando dia ${recupEstado.anivDiaFiltro} (clique de novo no dia pra ver o mês inteiro)`
    : `${linhas.length} aniversariante(s) em ${NOMES_MESES_RECUP[recupEstado.anivMesAtual - 1]}`;

  if (!filtradas.length) {
    tbody.innerHTML = '<tr><td colspan="5">Nenhum aniversariante encontrado.</td></tr>';
    return;
  }

  filtradas.forEach((linha) => {
    const tr = el(`
      <tr>
        <td><input type="checkbox" class="recup-aniv-check" style="width:auto" /></td>
        <td>${linha.dia_aniversario}/${String(recupEstado.anivMesAtual).padStart(2, '0')}</td>
        <td><span class="nome-clicavel" style="cursor:pointer;color:#1d4ed8;text-decoration:underline">${escapeHtml(linha.nome)}</span></td>
        <td>${escapeHtml(linha.telefone) || '—'}</td>
        <td>${escapeHtml(linha.email) || '—'}</td>
      </tr>
    `);
    tr.querySelector('.nome-clicavel').addEventListener('click', () => abrirPerfilAluno(linha.aluno_id));
    tr.querySelector('.recup-aniv-check').addEventListener('change', (ev) => {
      if (ev.target.checked) recupEstado.anivSelecionados.add(linha.aluno_id);
      else recupEstado.anivSelecionados.delete(linha.aluno_id);
      atualizarBotaoEnviarSelecionadosAniv();
    });
    tbody.appendChild(tr);
  });
}

function atualizarBotaoEnviarSelecionadosAniv() {
  document.getElementById('btn-recup-aniv-enviar-selecionados').disabled = recupEstado.anivSelecionados.size === 0;
}

document.getElementById('btn-recup-aniv-buscar').addEventListener('click', () => { recupEstado.anivDiaFiltro = null; carregarAniversariantes(); });
document.getElementById('recup-aniv-mostrar-inativos').addEventListener('change', carregarAniversariantes);
document.getElementById('btn-recup-aniv-enviar-selecionados').addEventListener('click', () => {
  abrirModalRecupEnviar([...recupEstado.anivSelecionados], 'aniversariantes');
});

// Roda logo após o login (ver mostrarApp) — busca só os aniversariantes de
// HOJE (mês + dia) pra mostrar o aviso no topo da seção e, na primeira
// checagem da sessão, um toast — sem precisar abrir a aba Aniversariantes.
async function verificarAniversariantesHoje(mostrarAvisoToast = false) {
  try {
    const hoje = new Date();
    const params = new URLSearchParams({ mes: String(hoje.getMonth() + 1), dia: String(hoje.getDate()) });
    const linhas = await api(`/api/recuperacao/aniversariantes?${params.toString()}`);
    const badge = document.getElementById('recup-aviso-aniversariantes-hoje');
    if (linhas.length) {
      const nomes = linhas.map((l) => l.nome.split(' ')[0]).join(', ');
      badge.textContent = `🎂 ${linhas.length} aniversariante(s) hoje: ${nomes}`;
      badge.classList.remove('oculto');
      if (mostrarAvisoToast) mostrarToast(`🎂 Hoje é aniversário de ${nomes}!`);
    } else {
      badge.classList.add('oculto');
    }
  } catch (err) { /* aviso não pode travar a tela */ }
}

// ---------- Modelos de mensagem ----------

const ordenacaoTemplates = criarOrdenacaoTabela('tabela-recup-templates', {}, () => carregarRecupTemplates());

async function carregarRecupTemplates() {
  try {
    const templatesBrutos = await api('/api/recuperacao/templates');
    const templates = ordenacaoTemplates.ordenar(templatesBrutos, (item, campo) => {
      if (campo === 'nome') return (item.nome || '').toLowerCase();
      if (campo === 'ativo') return item.ativo ? 1 : 0;
      return '';
    });
    ordenacaoTemplates.atualizarSetas();
    recupEstado.templates = templates;

    const tbody = document.getElementById('recup-templates-lista');
    tbody.innerHTML = '';
    if (!templates.length) {
      tbody.innerHTML = '<tr><td colspan="5">Nenhum modelo cadastrado ainda.</td></tr>';
    } else {
      const labelLink = { portal: 'Acesso do aluno', oferta: 'Personalizado', nenhum: 'Sem link' };
      templates.forEach((t) => {
        const tr = el(`
          <tr>
            <td>${escapeHtml(t.nome)}</td>
            <td>${escapeHtml(labelLink[t.link_tipo] || t.link_tipo)}</td>
            <td>${t.conceder_dias_gratis ? `${t.conceder_dias_gratis} dia(s)` : '—'}</td>
            <td><span class="badge ${t.ativo ? 'ativo' : 'inativo'}">${t.ativo ? 'Ativo' : 'Inativo'}</span></td>
            <td><button type="button" class="btn-linha" data-acao="editar">Editar</button></td>
          </tr>
        `);
        tr.querySelector('[data-acao="editar"]').addEventListener('click', () => abrirModalRecupTemplate(t));
        tbody.appendChild(tr);
      });
    }

    // Popula o <select> de modelos usado no composer de envio, preservando a escolha atual.
    const selectEnviar = document.getElementById('recup-enviar-template');
    const atual = selectEnviar.value;
    selectEnviar.innerHTML = `<option value="">Escrever mensagem manualmente</option>${
      templates.filter((t) => t.ativo).map((t) => `<option value="${t.id}">${escapeHtml(t.nome)}</option>`).join('')}`;
    selectEnviar.value = atual;
  } catch (err) { mostrarToast(err.message, true); }
}

function abrirModalRecupTemplate(template) {
  document.getElementById('form-recup-template').reset();
  document.getElementById('rtpl-id').value = template?.id || '';
  document.getElementById('recup-template-titulo').textContent = template ? 'Editar modelo' : 'Novo modelo';
  document.getElementById('rtpl-nome').value = template?.nome || '';
  document.getElementById('rtpl-saudacao').value = template?.saudacao || 'Olá {nome}!';
  document.getElementById('rtpl-corpo').value = template?.corpo || '';
  document.getElementById('rtpl-link-tipo').value = template?.link_tipo || 'portal';
  document.getElementById('rtpl-link-oferta-texto').value = template?.link_oferta_texto || '';
  document.getElementById('rtpl-link-oferta-url').value = template?.link_oferta_url || '';
  document.getElementById('rtpl-oferta-campos').classList.toggle('oculto', (template?.link_tipo || 'portal') !== 'oferta');
  document.getElementById('rtpl-conceder-check').checked = Boolean(template?.conceder_dias_gratis);
  document.getElementById('rtpl-conceder-dias').value = template?.conceder_dias_gratis || 5;
  document.getElementById('rtpl-conceder-campos').classList.toggle('oculto', !template?.conceder_dias_gratis);
  document.getElementById('rtpl-ativo').checked = template ? Boolean(template.ativo) : true;
  document.getElementById('btn-excluir-recup-template').classList.toggle('oculto', !template);
  document.getElementById('modal-recup-template').classList.remove('oculto');
}

document.getElementById('btn-novo-recup-template').addEventListener('click', () => abrirModalRecupTemplate(null));
document.getElementById('btn-fechar-modal-recup-template').addEventListener('click', () => {
  document.getElementById('modal-recup-template').classList.add('oculto');
});
document.getElementById('rtpl-link-tipo').addEventListener('change', (ev) => {
  document.getElementById('rtpl-oferta-campos').classList.toggle('oculto', ev.target.value !== 'oferta');
});
document.getElementById('rtpl-conceder-check').addEventListener('change', (ev) => {
  document.getElementById('rtpl-conceder-campos').classList.toggle('oculto', !ev.target.checked);
});

document.getElementById('form-recup-template').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const id = document.getElementById('rtpl-id').value;
  const payload = {
    nome: document.getElementById('rtpl-nome').value.trim(),
    saudacao: document.getElementById('rtpl-saudacao').value.trim() || 'Olá {nome}!',
    corpo: document.getElementById('rtpl-corpo').value.trim(),
    link_tipo: document.getElementById('rtpl-link-tipo').value,
    link_oferta_texto: document.getElementById('rtpl-link-oferta-texto').value.trim() || null,
    link_oferta_url: document.getElementById('rtpl-link-oferta-url').value.trim() || null,
    conceder_dias_gratis: document.getElementById('rtpl-conceder-check').checked
      ? Number(document.getElementById('rtpl-conceder-dias').value) : null,
    ativo: document.getElementById('rtpl-ativo').checked,
  };
  try {
    if (id) await api(`/api/recuperacao/templates/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
    else await api('/api/recuperacao/templates', { method: 'POST', body: JSON.stringify(payload) });
    mostrarToast('Modelo salvo.');
    document.getElementById('modal-recup-template').classList.add('oculto');
    carregarRecupTemplates();
  } catch (err) { mostrarToast(err.message, true); }
});

document.getElementById('btn-excluir-recup-template').addEventListener('click', async () => {
  const id = document.getElementById('rtpl-id').value;
  if (!id || !confirmar('Excluir este modelo de mensagem?')) return;
  try {
    await api(`/api/recuperacao/templates/${id}`, { method: 'DELETE' });
    mostrarToast('Modelo excluído.');
    document.getElementById('modal-recup-template').classList.add('oculto');
    carregarRecupTemplates();
  } catch (err) { mostrarToast(err.message, true); }
});

// ---------- Envio de mensagens (composer: e-mail real | link do WhatsApp manual) ----------

function primeiroNomeRecup(nomeCompleto) {
  return String(nomeCompleto || '').trim().split(/\s+/)[0] || nomeCompleto;
}

// Réplica simplificada do que o servidor monta de verdade (ver montarMensagem
// em src/routes/recuperacao.routes.js) — só pra dar uma prévia razoável antes
// de enviar. O texto final enviado é sempre montado no backend.
function montarPreviaMensagemRecup({
  nome, saudacao, corpo, linkTipo, linkOfertaUrl, linkOfertaTexto, codigoAcesso,
}) {
  const saudacaoFinal = String(saudacao || 'Olá {nome}!').replace(/\{nome\}/g, primeiroNomeRecup(nome));
  let linkLinha = '';
  if (linkTipo === 'portal') {
    linkLinha = codigoAcesso ? `${window.location.origin}/meu-acesso.html?codigo=${codigoAcesso}` : `${window.location.origin}/portal.html`;
  } else if (linkTipo === 'oferta' && linkOfertaUrl) {
    linkLinha = linkOfertaTexto ? `${linkOfertaTexto}: ${linkOfertaUrl}` : linkOfertaUrl;
  }
  return [saudacaoFinal, corpo || ''].filter(Boolean).concat(linkLinha ? [linkLinha] : []).join('\n\n');
}

function obterAlunoParaPreviaRecup(alunoId) {
  return recupEstado.diasCache.get(alunoId) || recupEstado.anivCache.get(alunoId)
    || recupEstado.ativosCache.get(alunoId) || recupEstado.visitantesCache.get(alunoId) || null;
}

function abrirModalRecupEnviar(alunoIds, origem) {
  if (!alunoIds.length) { mostrarToast('Selecione ao menos um aluno.', true); return; }
  recupEstado.enviarContexto = { alunoIds, origem };

  const nomes = alunoIds.map((id) => obterAlunoParaPreviaRecup(id)?.nome || id);
  document.getElementById('recup-enviar-destinatarios').textContent = alunoIds.length === 1
    ? `Para: ${nomes[0]}`
    : `Para ${alunoIds.length} alunos: ${nomes.slice(0, 4).join(', ')}${nomes.length > 4 ? '...' : ''}`;

  document.querySelector('input[name="recup-enviar-canal"][value="whatsapp"]').checked = true;
  document.getElementById('recup-enviar-template').value = '';
  document.getElementById('recup-enviar-saudacao').value = 'Olá {nome}!';
  document.getElementById('recup-enviar-assunto').value = 'Sentimos sua falta na Academia Superação!';
  document.getElementById('recup-enviar-corpo').value = '';
  document.getElementById('recup-enviar-link-tipo').value = 'portal';
  document.getElementById('recup-enviar-oferta-campos').classList.add('oculto');
  document.getElementById('recup-enviar-link-oferta-texto').value = '';
  document.getElementById('recup-enviar-link-oferta-url').value = '';
  document.getElementById('recup-enviar-conceder-check').checked = false;
  document.getElementById('recup-enviar-conceder-campos').classList.add('oculto');
  document.getElementById('recup-enviar-conceder-dias').value = 5;
  document.getElementById('recup-enviar-resultado').innerHTML = '';
  document.getElementById('recup-enviar-agendar-check').checked = false;
  document.getElementById('recup-enviar-agendar-campos').classList.add('oculto');
  document.getElementById('recup-enviar-agendar-quando').value = '';
  document.getElementById('btn-recup-enviar-confirmar').textContent = 'Enviar agora';

  atualizarDisponibilidadeCanalEmail();
  atualizarPreviaRecupEnviar();
  document.getElementById('modal-recup-enviar').classList.remove('oculto');
}

document.getElementById('recup-enviar-agendar-check').addEventListener('change', (ev) => {
  document.getElementById('recup-enviar-agendar-campos').classList.toggle('oculto', !ev.target.checked);
  document.getElementById('btn-recup-enviar-confirmar').textContent = ev.target.checked ? 'Agendar envio' : 'Enviar agora';
});

document.getElementById('btn-fechar-modal-recup-enviar').addEventListener('click', () => {
  document.getElementById('modal-recup-enviar').classList.add('oculto');
});

function atualizarDisponibilidadeCanalEmail() {
  const radioEmail = document.querySelector('input[name="recup-enviar-canal"][value="email"]');
  const aviso = document.getElementById('recup-enviar-email-indisponivel');
  radioEmail.disabled = !recupEstado.emailConfigurado;
  aviso.classList.toggle('oculto', recupEstado.emailConfigurado);
  if (!recupEstado.emailConfigurado && radioEmail.checked) {
    document.querySelector('input[name="recup-enviar-canal"][value="whatsapp"]').checked = true;
  }
}

document.getElementById('recup-enviar-template').addEventListener('change', (ev) => {
  const template = recupEstado.templates.find((t) => t.id === ev.target.value);
  if (!template) { atualizarPreviaRecupEnviar(); return; }
  document.getElementById('recup-enviar-saudacao').value = template.saudacao || 'Olá {nome}!';
  document.getElementById('recup-enviar-corpo').value = template.corpo || '';
  document.getElementById('recup-enviar-link-tipo').value = template.link_tipo || 'portal';
  document.getElementById('recup-enviar-oferta-campos').classList.toggle('oculto', template.link_tipo !== 'oferta');
  document.getElementById('recup-enviar-link-oferta-texto').value = template.link_oferta_texto || '';
  document.getElementById('recup-enviar-link-oferta-url').value = template.link_oferta_url || '';
  document.getElementById('recup-enviar-conceder-check').checked = Boolean(template.conceder_dias_gratis);
  document.getElementById('recup-enviar-conceder-campos').classList.toggle('oculto', !template.conceder_dias_gratis);
  if (template.conceder_dias_gratis) document.getElementById('recup-enviar-conceder-dias').value = template.conceder_dias_gratis;
  atualizarPreviaRecupEnviar();
});

document.getElementById('recup-enviar-link-tipo').addEventListener('change', (ev) => {
  document.getElementById('recup-enviar-oferta-campos').classList.toggle('oculto', ev.target.value !== 'oferta');
  atualizarPreviaRecupEnviar();
});
document.getElementById('recup-enviar-conceder-check').addEventListener('change', (ev) => {
  document.getElementById('recup-enviar-conceder-campos').classList.toggle('oculto', !ev.target.checked);
});
['recup-enviar-saudacao', 'recup-enviar-corpo', 'recup-enviar-link-oferta-texto', 'recup-enviar-link-oferta-url'].forEach((id) => {
  document.getElementById(id).addEventListener('input', atualizarPreviaRecupEnviar);
});

function atualizarPreviaRecupEnviar() {
  const ctx = recupEstado.enviarContexto;
  if (!ctx || !ctx.alunoIds.length) return;
  const aluno = obterAlunoParaPreviaRecup(ctx.alunoIds[0]);
  const texto = montarPreviaMensagemRecup({
    nome: aluno?.nome || 'Aluno',
    saudacao: document.getElementById('recup-enviar-saudacao').value,
    corpo: document.getElementById('recup-enviar-corpo').value,
    linkTipo: document.getElementById('recup-enviar-link-tipo').value,
    linkOfertaUrl: document.getElementById('recup-enviar-link-oferta-url').value,
    linkOfertaTexto: document.getElementById('recup-enviar-link-oferta-texto').value,
    codigoAcesso: aluno?.codigo_acesso,
  });
  document.getElementById('recup-enviar-preview').textContent = texto;
}

document.getElementById('btn-recup-enviar-confirmar').addEventListener('click', async () => {
  const ctx = recupEstado.enviarContexto;
  if (!ctx) return;
  const canal = document.querySelector('input[name="recup-enviar-canal"]:checked').value;
  const corpo = document.getElementById('recup-enviar-corpo').value.trim();
  if (!corpo && !document.getElementById('recup-enviar-template').value) {
    mostrarToast('Escreva o corpo da mensagem ou escolha um modelo.', true);
    return;
  }
  const concederCheck = document.getElementById('recup-enviar-conceder-check').checked;
  if (concederCheck) {
    const dias = document.getElementById('recup-enviar-conceder-dias').value;
    if (!confirmar(`Isso também vai liberar ${dias} dia(s) de acesso especial para ${ctx.alunoIds.length} aluno(s), mesmo com mensalidade em atraso. Confirmar?`)) return;
  }

  const agendar = document.getElementById('recup-enviar-agendar-check').checked;

  const payload = {
    aluno_ids: ctx.alunoIds,
    canal,
    template_id: document.getElementById('recup-enviar-template').value || null,
    saudacao: document.getElementById('recup-enviar-saudacao').value || null,
    corpo: corpo || null,
    assunto: document.getElementById('recup-enviar-assunto').value || null,
    link_tipo: document.getElementById('recup-enviar-link-tipo').value,
    link_oferta_url: document.getElementById('recup-enviar-link-oferta-url').value || null,
    link_oferta_texto: document.getElementById('recup-enviar-link-oferta-texto').value || null,
    conceder_dias_gratis: concederCheck ? Number(document.getElementById('recup-enviar-conceder-dias').value) : null,
  };

  if (agendar) {
    const quando = document.getElementById('recup-enviar-agendar-quando').value;
    if (!quando) { mostrarToast('Escolha a data e hora do agendamento.', true); return; }
    // new Date(quando) interpreta o valor de <input type="datetime-local">
    // (ex.: "2026-07-25T14:30", sem fuso) no fuso LOCAL DO NAVEGADOR — que é
    // exatamente o que o admin quis dizer. Converte pra ISO (com 'Z') antes
    // de mandar pro servidor: sem isso, o backend reinterpretaria a mesma
    // string "14:30" no fuso do SERVIDOR (Northflank roda em UTC), agendando
    // até 3h adiantado/atrasado em relação ao horário real pedido no Brasil.
    const dataLocal = new Date(quando);
    if (Number.isNaN(dataLocal.getTime())) { mostrarToast('Data/hora de agendamento inválida.', true); return; }
    payload.agendado_para = dataLocal.toISOString();
    try {
      await api('/api/recuperacao/agendar', { method: 'POST', body: JSON.stringify(payload) });
      mostrarToast('Mensagem agendada.');
      document.getElementById('modal-recup-enviar').classList.add('oculto');
      atualizarNotificacaoWhatsappAgendado();
    } catch (err) { mostrarToast(err.message, true); }
    return;
  }

  try {
    const resp = await api('/api/recuperacao/enviar', { method: 'POST', body: JSON.stringify(payload) });
    renderizarResultadoEnvioRecup(resp);
    if (ctx.origem === 'dias') carregarDiasSemAcesso();
    if (ctx.origem === 'aniversariantes') carregarAniversariantes();
  } catch (err) { mostrarToast(err.message, true); }
});

function renderizarResultadoEnvioRecup(resp) {
  const container = document.getElementById('recup-enviar-resultado');
  container.innerHTML = '';
  const sucesso = resp.resultados.filter((r) => r.ok).length;
  const falhas = resp.resultados.length - sucesso;
  container.appendChild(el(`
    <p style="font-weight:600;margin:0 0 10px">
      ${sucesso} de ${resp.resultados.length} processado(s) com sucesso${falhas ? `, ${falhas} com erro` : ''}.
      ${resp.concessoes_criadas.length ? ` ${resp.concessoes_criadas.length} concessão(ões) de acesso especial criada(s).` : ''}
    </p>
  `));

  resp.resultados.forEach((r) => {
    if (r.canal === 'whatsapp' && r.ok && r.link) {
      const linha = el(`
        <div style="display:flex;align-items:center;gap:10px;padding:6px 0;border-bottom:1px solid #f2f4f7">
          <span style="flex:1;font-size:13px">${escapeHtml(r.nome)}</span>
          <button type="button" class="btn-secundario">Abrir WhatsApp</button>
        </div>
      `);
      linha.querySelector('button').addEventListener('click', () => window.open(r.link, '_blank', 'noopener'));
      container.appendChild(linha);
    } else if (!r.ok) {
      container.appendChild(el(`<div style="font-size:13px;color:#d92d20;padding:4px 0">${escapeHtml(r.nome) || r.aluno_id}: ${escapeHtml(r.erro)}</div>`));
    } else {
      container.appendChild(el(`<div style="font-size:13px;color:#067647;padding:4px 0">${escapeHtml(r.nome)}: enviado por e-mail (${escapeHtml(r.destino) || ''})</div>`));
    }
  });
}

// ---------- Mensagens agendadas (2026-07-21) ----------
// E-mail agendado sai sozinho, no horário marcado (job no servidor). WhatsApp
// nunca sai sozinho — quando o horário chega, vira uma notificação aqui (e no
// badge da aba "Recuperação de Clientes" no menu lateral) até o admin abrir e
// confirmar o envio manualmente, aluno por aluno.

function rotuloStatusAgendada(status) {
  return { pendente: 'Pendente', enviado: 'Enviada', cancelado: 'Cancelada', erro: 'Erro' }[status] || status;
}

const ordenacaoAgendadas = criarOrdenacaoTabela('tabela-recup-agendadas', { quando: 'desc' }, () => carregarRecupAgendadas());

async function carregarRecupAgendadas() {
  try {
    const status = document.getElementById('recup-agendadas-filtro-status').value;
    const params = status ? `?status=${encodeURIComponent(status)}` : '';
    const linhasBrutas = await api(`/api/recuperacao/agendadas${params}`);
    const linhas = ordenacaoAgendadas.ordenar(linhasBrutas, (item, campo) => {
      if (campo === 'quando') return item.agendado_para || '';
      if (campo === 'canal') return item.canal || '';
      if (campo === 'alunos') return item.aluno_ids.length;
      if (campo === 'status') return item.status || '';
      return '';
    });
    ordenacaoAgendadas.atualizarSetas();
    const tbody = document.getElementById('recup-agendadas-lista');
    tbody.innerHTML = '';
    if (!linhas.length) {
      tbody.appendChild(el('<tr><td colspan="5" style="color:#667085">Nenhum agendamento encontrado.</td></tr>'));
      return;
    }
    const agora = Date.now();
    linhas.forEach((item) => {
      const dataAgendada = parseDataHoraServidor(item.agendado_para);
      const jaChegouHora = dataAgendada && dataAgendada.getTime() <= agora;
      const tr = el(`
        <tr>
          <td>${dataAgendada ? dataAgendada.toLocaleString('pt-BR') : '—'}</td>
          <td>${item.canal === 'email' ? 'E-mail' : 'WhatsApp'}</td>
          <td>${item.aluno_ids.length}</td>
          <td>${rotuloStatusAgendada(item.status)}</td>
          <td></td>
        </tr>
      `);
      const acoesTd = tr.querySelector('td:last-child');
      if (item.status === 'pendente') {
        if (item.canal === 'whatsapp' && jaChegouHora) {
          const btnFinalizar = el('<button type="button" class="btn-linha">Finalizar envio</button>');
          btnFinalizar.addEventListener('click', () => abrirFinalizarWhatsappAgendado(item.id));
          acoesTd.appendChild(btnFinalizar);
        }
        const btnCancelar = el('<button type="button" class="btn-linha perigo">Cancelar</button>');
        btnCancelar.addEventListener('click', async () => {
          if (!confirmar('Cancelar este agendamento?')) return;
          try {
            await api(`/api/recuperacao/agendadas/${item.id}`, { method: 'DELETE' });
            mostrarToast('Agendamento cancelado.');
            carregarRecupAgendadas();
            atualizarNotificacaoWhatsappAgendado();
          } catch (err) { mostrarToast(err.message, true); }
        });
        acoesTd.appendChild(btnCancelar);
      }
      tbody.appendChild(tr);
    });
  } catch (err) { mostrarToast(err.message, true); }
}

document.getElementById('btn-recup-agendadas-atualizar').addEventListener('click', carregarRecupAgendadas);
document.getElementById('recup-agendadas-filtro-status').addEventListener('change', carregarRecupAgendadas);

// Sininho/badge: quantos WhatsApp agendados já passaram do horário e ainda
// esperam confirmação manual. Chamado ao entrar em Recuperação de Clientes e
// de novo periodicamente (ver setInterval no fim do arquivo), pra avisar
// mesmo quem está em outra tela.
async function atualizarNotificacaoWhatsappAgendado() {
  if (estado.usuario?.papel !== 'admin') return;
  try {
    const pendentes = await api('/api/recuperacao/agendadas/pendentes-whatsapp');
    const contagem = pendentes.length;
    [document.getElementById('recup-notif-badge'), document.getElementById('recup-agendadas-badge')].forEach((badge) => {
      if (!badge) return;
      badge.textContent = String(contagem);
      badge.classList.toggle('oculto', contagem === 0);
    });
  } catch {
    // Silencioso: notificação é best-effort, não deve gerar toast de erro repetido.
  }
}
setInterval(atualizarNotificacaoWhatsappAgendado, 60000);

let whatsappAgendadoAtualId = null;

async function abrirFinalizarWhatsappAgendado(id) {
  whatsappAgendadoAtualId = id;
  const lista = document.getElementById('recup-whatsapp-agendado-lista');
  lista.innerHTML = 'Carregando...';
  document.getElementById('modal-recup-whatsapp-agendado').classList.remove('oculto');
  try {
    const resp = await api(`/api/recuperacao/agendadas/${id}/preparar-whatsapp`);
    lista.innerHTML = '';
    resp.itens.forEach((item, indice) => {
      const linha = el(`
        <div style="display:flex;align-items:center;gap:10px;padding:6px 0;border-bottom:1px solid #f2f4f7">
          <span style="flex:1;font-size:13px">${indice + 1}. ${escapeHtml(item.nome) || item.aluno_id}</span>
        </div>
      `);
      if (item.ok) {
        const btn = el('<button type="button" class="btn-secundario">Abrir WhatsApp</button>');
        btn.addEventListener('click', () => {
          window.open(item.link, '_blank', 'noopener');
          btn.textContent = 'Aberto ✓';
          btn.disabled = true;
        });
        linha.appendChild(btn);
      } else {
        linha.appendChild(el(`<span style="font-size:12px;color:#d92d20">${escapeHtml(item.erro)}</span>`));
      }
      lista.appendChild(linha);
    });
  } catch (err) {
    lista.innerHTML = '';
    lista.appendChild(el(`<p style="color:#d92d20">${escapeHtml(err.message)}</p>`));
  }
}

document.getElementById('btn-fechar-modal-recup-whatsapp-agendado').addEventListener('click', () => {
  document.getElementById('modal-recup-whatsapp-agendado').classList.add('oculto');
  whatsappAgendadoAtualId = null;
});

document.getElementById('btn-recup-whatsapp-agendado-concluir').addEventListener('click', async () => {
  if (!whatsappAgendadoAtualId) return;
  if (!confirmar('Confirma que já abriu e mandou a mensagem de todos os alunos listados? Isso marca o agendamento como concluído.')) return;
  try {
    await api(`/api/recuperacao/agendadas/${whatsappAgendadoAtualId}/concluir-whatsapp`, { method: 'POST' });
    mostrarToast('Agendamento de WhatsApp concluído.');
    document.getElementById('modal-recup-whatsapp-agendado').classList.add('oculto');
    whatsappAgendadoAtualId = null;
    carregarRecupAgendadas();
    atualizarNotificacaoWhatsappAgendado();
  } catch (err) { mostrarToast(err.message, true); }
});

// ---------- Histórico ----------

const ordenacaoHistorico = criarOrdenacaoTabela('tabela-recup-hist', { data: 'desc' }, () => carregarRecupHistorico());

async function carregarRecupHistorico() {
  try {
    const selectAluno = document.getElementById('recup-hist-aluno');
    if (selectAluno.options.length <= 1) await popularSelectAlunosComTodos(selectAluno);

    const alunoId = selectAluno.value;
    const canal = document.getElementById('recup-hist-canal').value;
    const params = new URLSearchParams();
    if (alunoId) params.set('aluno_id', alunoId);
    if (canal) params.set('canal', canal);

    const linhasBrutas = await api(`/api/recuperacao/historico${params.toString() ? `?${params.toString()}` : ''}`);
    const linhas = ordenacaoHistorico.ordenar(linhasBrutas, (item, campo) => {
      if (campo === 'data') return item.criado_em || '';
      if (campo === 'aluno') return (item.aluno_nome || '').toLowerCase();
      if (campo === 'canal') return item.canal || '';
      if (campo === 'status') return item.status || '';
      return '';
    });
    ordenacaoHistorico.atualizarSetas();
    const tbody = document.getElementById('recup-hist-lista');
    tbody.innerHTML = '';
    if (!linhas.length) {
      tbody.innerHTML = '<tr><td colspan="5">Nenhuma mensagem registrada ainda.</td></tr>';
      return;
    }
    const labelStatus = { enviado: 'Enviado', erro: 'Erro', link_gerado: 'Link gerado (WhatsApp)' };
    linhas.forEach((m) => {
      const mensagemCurta = (m.mensagem || '').slice(0, 200) + ((m.mensagem || '').length > 200 ? '…' : '');
      const tr = el(`
        <tr>
          <td>${formatarDataOuDataHora(m.criado_em)}</td>
          <td>${escapeHtml(m.aluno_nome)}</td>
          <td>${m.canal === 'email' ? 'E-mail' : 'WhatsApp'}</td>
          <td><span class="badge ${m.status === 'erro' ? 'atrasado' : 'ativo'}">${escapeHtml(labelStatus[m.status] || m.status)}</span></td>
          <td style="max-width:320px;white-space:pre-wrap;font-size:12.5px">${escapeHtml(mensagemCurta)}</td>
        </tr>
      `);
      tbody.appendChild(tr);
    });
  } catch (err) { mostrarToast(err.message, true); }
}

document.getElementById('btn-recup-hist-buscar').addEventListener('click', carregarRecupHistorico);

// ---------------- Biblioteca de Exercícios + Treinos salvos (port do TreinoPro, 2026-08) ----------------

const GRUPOS_MUSCULARES = ['Peito', 'Costas', 'Ombros', 'Trapézio', 'Bíceps', 'Tríceps', 'Antebraço', 'Pernas', 'Glúteos', 'Panturrilhas', 'Abdômen', 'Cardio'];

// Reconhece link do YouTube em qualquer formato comum (watch?v=, youtu.be/,
// shorts/) e devolve a URL de embed; outros links caem no fallback de botão
// "▶ Ver vídeo" abrindo em nova aba (videoPreviewHtml abaixo).
function youtubeEmbedUrl(url) {
  if (!url) return null;
  const m = url.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/)([A-Za-z0-9_-]{6,})/);
  return m ? `https://www.youtube.com/embed/${m[1]}?cc_load_policy=1&cc_lang_pref=pt&hl=pt&playsinline=1&rel=0` : null;
}

function videoPreviewHtml(url) {
  if (!url) return '';
  const yt = youtubeEmbedUrl(url);
  if (yt) return `<div class="video-embed"><iframe src="${yt}" allowfullscreen loading="lazy"></iframe></div>`;
  return `<div style="margin-top:6px"><a href="${escapeHtml(url)}" target="_blank" rel="noopener" class="btn-secundario" style="display:inline-block;text-decoration:none">▶ Ver vídeo</a></div>`;
}

let bibliotecaCache = [];
let bibliotecaCarregada = false;

async function garantirBibliotecaCarregada(forcarRecarga = false) {
  if (bibliotecaCarregada && !forcarRecarga) return bibliotecaCache;
  bibliotecaCache = await api('/api/biblioteca-exercicios');
  bibliotecaCarregada = true;
  return bibliotecaCache;
}

(function popularSelectGrupoLib() {
  const sel = document.getElementById('lib-grupo');
  sel.innerHTML = GRUPOS_MUSCULARES.map((g) => `<option value="${g}">${g}</option>`).join('');
})();

let libFiltroGrupo = 'todos';
let libBusca = '';
// Sem acento e sem diferença de maiúsculas: "triceps" acha "Tríceps".
function normalizarBuscaLib(t) { return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim(); }
document.getElementById('lib-busca')?.addEventListener('input', (e) => { libBusca = e.target.value; renderizarGridBiblioteca(); });

async function carregarSecaoBiblioteca() {
  await garantirBibliotecaCarregada(true); // recarrega sempre ao abrir a seção — pode ter mudado noutra aba
  renderizarFiltroGruposLib();
  renderizarGridBiblioteca();
}

function renderizarFiltroGruposLib() {
  const box = document.getElementById('lib-filtro-grupos');
  box.innerHTML = '';
  const grupos = ['todos', ...GRUPOS_MUSCULARES];
  grupos.forEach((g) => {
    const chip = el(`<button type="button" class="chip ${libFiltroGrupo === g ? 'ativo' : ''}">${g === 'todos' ? 'Todos' : g}</button>`);
    chip.addEventListener('click', () => { libFiltroGrupo = g; renderizarFiltroGruposLib(); renderizarGridBiblioteca(); });
    box.appendChild(chip);
  });
}

// Miniatura: a imagem cadastrada; se for capa do YouTube de OUTRO vídeo (o antigo) ou não houver imagem, a capa do vídeo atual.
function miniaturaBibliotecaAdmin(ex) {
  const m = String(ex.video_url || '').match(/(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/)([A-Za-z0-9_-]{6,})/);
  const idVideo = m && m[1];
  if (ex.imagem_url) {
    const antiga = String(ex.imagem_url).match(/(?:ytimg\.com|img\.youtube\.com)\/vi(?:_webp)?\/([A-Za-z0-9_-]{6,})\//);
    if (!(antiga && idVideo && antiga[1] !== idVideo)) return ex.imagem_url;
  }
  return idVideo ? `https://i.ytimg.com/vi/${idVideo}/mqdefault.jpg` : '';
}

function libItemHtml(ex) {
  const diffMap = { iniciante: '🟢 Iniciante', intermediario: '🟡 Intermediário', avancado: '🔴 Avançado' };
  let chips = '';
  if (ex.equipamento) chips += `<span class="tag">🏋 ${escapeHtml(ex.equipamento)}</span>`;
  if (ex.dificuldade) chips += `<span class="tag">${escapeHtml(diffMap[ex.dificuldade] || ex.dificuldade)}</span>`;
  const videoTarget = `libVideo_${ex.id}`;
  return `
    <div class="lib-item">
      ${miniaturaBibliotecaAdmin(ex) ? `<div class="lib-thumb"${ex.video_url ? ' data-thumb-video role="button" aria-label="Ver execução"' : ''}><img src="${escapeHtml(miniaturaBibliotecaAdmin(ex))}" alt="" loading="lazy">${ex.video_url ? '<span class="lib-play"><span>&#9654;</span></span>' : ''}</div>` : ''}
      <div class="name">${escapeHtml(ex.nome)}</div>
      <div class="meta">${escapeHtml(gruposDoExercicio(ex).join(' / '))}${chips}</div>
      ${ex.video_url ? `<button type="button" class="btn-secundario btn-lib-video" data-video="${escapeHtml(ex.video_url)}" data-target="${videoTarget}" style="margin-top:6px">▶ Ver execução</button><div id="${videoTarget}"></div>` : ''}
      ${ex.instrucoes ? `<div style="font-size:12.5px;color:#667085;margin-top:6px">${escapeHtml(ex.instrucoes)}</div>` : ''}
      <div class="form-acoes" style="margin-top:8px">
        <button type="button" class="btn-secundario btn-lib-editar" data-id="${ex.id}">Editar</button>
        <button type="button" class="btn-secundario perigo btn-lib-excluir" data-id="${ex.id}">Excluir</button>
      </div>
    </div>
  `;
}

function renderizarGridBiblioteca() {
  const grid = document.getElementById('lib-grid');
  const termos = normalizarBuscaLib(libBusca).split(/\s+/).filter(Boolean);
  const doGrupo = bibliotecaCache.filter((e) => libFiltroGrupo === 'todos' || gruposDoExercicio(e).includes(libFiltroGrupo));
  // Busca tolerante a pronúncia ("tri ceps", "esmite", "lec pres"); sem o arquivo, cai na busca simples por trechos.
  const lista = window.BuscaFonetica
    ? window.BuscaFonetica.filtrar(doGrupo, libBusca, (e) => `${e.nome} ${gruposDoExercicio(e).join(' ')}`)
    : doGrupo.filter((e) => { const alvo = normalizarBuscaLib(`${e.nome} ${gruposDoExercicio(e).join(' ')}`); return termos.every((t) => alvo.includes(t)); });
  const contagem = document.getElementById('lib-contagem');
  if (contagem) contagem.textContent = `${lista.length} de ${bibliotecaCache.length} exercícios`;
  if (!lista.length) { grid.innerHTML = '<p style="color:#667085;font-size:13px">Nenhum exercício encontrado.</p>'; return; }
  grid.innerHTML = lista.map(libItemHtml).join('');

  // Tocar na miniatura abre/fecha o vídeo, usando o mesmo botão "Ver execução" do cartão.
  grid.querySelectorAll('[data-thumb-video]').forEach((th) => th.addEventListener('click', () => th.closest('.lib-item')?.querySelector('.btn-lib-video')?.click()));
  grid.querySelectorAll('.btn-lib-video').forEach((btn) => {
    btn.addEventListener('click', () => {
      const alvo = document.getElementById(btn.dataset.target);
      if (alvo.innerHTML) { alvo.innerHTML = ''; btn.textContent = '▶ Ver execução'; }
      else { alvo.innerHTML = videoPreviewHtml(btn.dataset.video); btn.textContent = '▲ Fechar vídeo'; }
    });
  });
  grid.querySelectorAll('.btn-lib-editar').forEach((btn) => {
    btn.addEventListener('click', () => abrirFormExercicioLib(bibliotecaCache.find((e) => e.id === btn.dataset.id)));
  });
  grid.querySelectorAll('.btn-lib-excluir').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirmar('Excluir este exercício da biblioteca? Treinos que já usam ele continuam funcionando normalmente (guardam sua própria cópia de vídeo/imagem).')) return;
      try {
        await api(`/api/biblioteca-exercicios/${btn.dataset.id}`, { method: 'DELETE' });
        mostrarToast('Exercício excluído.');
        await carregarSecaoBiblioteca();
      } catch (err) { mostrarToast(err.message, true); }
    });
  });
}

// Caixinhas "Também aparece em": o exercício aparece em todos os grupos marcados (além do principal).
function renderizarGruposExtrasLib(marcados) {
  const box = document.getElementById('lib-grupos-extras');
  if (!box) return;
  const principal = document.getElementById('lib-grupo').value;
  box.innerHTML = GRUPOS_MUSCULARES.filter((g) => g !== principal).map((g) =>
    `<label style="display:inline-flex;align-items:center;gap:4px;margin:2px 10px 2px 0;font-weight:normal"><input type="checkbox" class="lib-extra" value="${g}" style="width:auto" ${marcados.includes(g) ? 'checked' : ''}/> ${g}</label>`).join('');
}
function lerGruposExtrasLib() {
  const principal = document.getElementById('lib-grupo').value;
  return Array.from(document.querySelectorAll('#lib-grupos-extras .lib-extra:checked')).map((c) => c.value).filter((g) => g !== principal).join(',');
}
document.getElementById('lib-grupo').addEventListener('change', () => {
  renderizarGruposExtrasLib(lerGruposExtrasLib().split(',').filter(Boolean));
});

function abrirFormExercicioLib(ex) {
  document.getElementById('form-exercicio-lib-titulo').textContent = ex ? 'Editar exercício' : 'Novo exercício';
  document.getElementById('lib-id').value = ex?.id || '';
  document.getElementById('lib-nome').value = ex?.nome || '';
  document.getElementById('lib-grupo').value = ex?.grupo_muscular || GRUPOS_MUSCULARES[0];
  renderizarGruposExtrasLib(ex ? String(ex.outros_grupos || '').split(',').map((g) => g.trim()).filter(Boolean) : []);
  document.getElementById('lib-equipamento').value = ex?.equipamento || '';
  document.getElementById('lib-dificuldade').value = ex?.dificuldade || '';
  document.getElementById('lib-video').value = ex?.video_url || '';
  document.getElementById('lib-imagem').value = ex?.imagem_url || '';
  document.getElementById('lib-musculos-secundarios').value = ex?.musculos_secundarios || '';
  document.getElementById('lib-instrucoes').value = ex?.instrucoes || '';
  document.getElementById('lib-notas').value = ex?.notas || '';
  document.getElementById('lib-video-preview').innerHTML = ex?.video_url ? videoPreviewHtml(ex.video_url) : '';
  const form = document.getElementById('form-exercicio-lib');
  form.classList.remove('oculto');
  // O formulário fica no topo da seção, acima da grade — com a página rolada
  // lá embaixo (clicou em Editar num card do fim da lista) ele abria fora da
  // tela e parecia que "não editava" (2026-10-06).
  form.scrollIntoView({ block: 'start' });
  document.getElementById('lib-nome').focus({ preventScroll: true });
}

document.getElementById('btn-novo-exercicio-lib').addEventListener('click', () => abrirFormExercicioLib(null));

// Exporta a biblioteca inteira (inclui os exercícios criados à mão) num arquivo para importar no Treino pro.
document.getElementById('btn-exportar-treinopro').addEventListener('click', async () => {
  try {
    const lista = await garantirBibliotecaCarregada(true);
    const exercicios = lista.map((e) => ({
      grupo_muscular: e.grupo_muscular, outros_grupos: e.outros_grupos || null, nome: e.nome, video_url: e.video_url || null, imagem_url: e.imagem_url || null,
      equipamento: e.equipamento || null, dificuldade: e.dificuldade || null, musculos_secundarios: e.musculos_secundarios || null, instrucoes: e.instrucoes || null,
    }));
    const blob = new Blob([JSON.stringify({ origem: 'academia', exportado_em: new Date().toISOString(), exercicios })], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'biblioteca-academia.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    mostrarToast(`${exercicios.length} exercícios exportados. Importe o arquivo no Treino pro (Biblioteca > Importar da academia).`);
  } catch (err) { mostrarToast(err.message, true); }
});
document.getElementById('btn-cancelar-exercicio-lib').addEventListener('click', () => {
  document.getElementById('form-exercicio-lib').classList.add('oculto');
});
document.getElementById('lib-video').addEventListener('input', (ev) => {
  document.getElementById('lib-video-preview').innerHTML = videoPreviewHtml(ev.target.value.trim());
});

document.getElementById('form-exercicio-lib').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const id = document.getElementById('lib-id').value;
  const dados = {
    nome: document.getElementById('lib-nome').value.trim(),
    grupo_muscular: document.getElementById('lib-grupo').value,
    outros_grupos: lerGruposExtrasLib() || null,
    equipamento: document.getElementById('lib-equipamento').value || null,
    dificuldade: document.getElementById('lib-dificuldade').value || null,
    video_url: document.getElementById('lib-video').value.trim() || null,
    imagem_url: document.getElementById('lib-imagem').value.trim() || null,
    musculos_secundarios: document.getElementById('lib-musculos-secundarios').value.trim() || null,
    instrucoes: document.getElementById('lib-instrucoes').value.trim() || null,
    notas: document.getElementById('lib-notas').value.trim() || null,
  };
  try {
    if (id) await api(`/api/biblioteca-exercicios/${id}`, { method: 'PUT', body: JSON.stringify(dados) });
    else await api('/api/biblioteca-exercicios', { method: 'POST', body: JSON.stringify(dados) });
    mostrarToast('Exercício salvo.');
    document.getElementById('form-exercicio-lib').classList.add('oculto');
    await carregarSecaoBiblioteca();
  } catch (err) { mostrarToast(err.message, true); }
});

// ---------------- Integração da biblioteca com a Aba Treino (escolher exercício com preview de vídeo) ----------------

async function popularSelectLibTreino() {
  const sel = document.getElementById('exercicio-lib-select');
  await garantirBibliotecaCarregada();
  const grupos = {};
  bibliotecaCache.forEach((ex) => {
    gruposDoExercicio(ex).forEach((g) => { if (!grupos[g]) grupos[g] = []; grupos[g].push(ex); });
  });
  let opts = '<option value="">— digitar nome manualmente —</option>';
  Object.keys(grupos).sort().forEach((g) => {
    opts += `<optgroup label="${escapeHtml(g)}">${grupos[g].map((ex) => `<option value="${ex.id}" data-nome="${escapeHtml(ex.nome)}" data-video="${escapeHtml(ex.video_url || '')}" data-imagem="${escapeHtml(ex.imagem_url || '')}">${escapeHtml(ex.nome)}</option>`).join('')}</optgroup>`;
  });
  sel.innerHTML = opts;
}

document.getElementById('exercicio-lib-select').addEventListener('change', (ev) => {
  const opt = ev.target.options[ev.target.selectedIndex];
  const preview = document.getElementById('exercicio-lib-preview');
  if (!opt || !opt.value) { preview.innerHTML = ''; return; }
  document.getElementById('exercicio-nome').value = opt.dataset.nome || '';
  preview.innerHTML = opt.dataset.video ? videoPreviewHtml(opt.dataset.video) : (opt.dataset.imagem ? `<img src="${escapeHtml(opt.dataset.imagem)}" style="max-width:100%;border-radius:8px;margin-top:6px">` : '');
});

// ---------------- Treinos salvos (modelos) — "salvar como modelo" e "aplicar modelo" ----------------

let treinoTemplatesCache = [];

async function carregarTreinoTemplates() {
  treinoTemplatesCache = await api('/api/treino-templates');
}

function templateExercicioPreviewHtml(ex) {
  const partes = [ex.series, ex.carga, ex.intervalo, ex.metodo].filter(Boolean).join(' · ');
  return `
    <tr>
      <td>${escapeHtml(ex.exercicio)}</td>
      <td>${partes ? escapeHtml(partes) : '—'}</td>
      <td>${ex.observacao ? escapeHtml(ex.observacao) : '—'}</td>
    </tr>
  `;
}

function abrirModalModelosTreino() {
  const lista = document.getElementById('modelos-treino-lista');
  if (!treinoTemplatesCache.length) {
    lista.innerHTML = '<p style="color:#667085;font-size:13px">Nenhum modelo salvo ainda. Monte um treino e use "💾 Salvar como modelo" pra reaproveitar em outros alunos.</p>';
  } else {
    lista.innerHTML = treinoTemplatesCache.map((t, idx) => `
      <div class="form-painel" style="margin-bottom:10px">
        <div class="secao-topo" style="align-items:center">
          <strong>${escapeHtml(t.nome)}</strong>
          <div style="display:flex;gap:8px;align-items:center">
            <span style="font-size:12px;color:#667085">${t.exercicios.length} exercício(s)</span>
            <button type="button" class="btn-secundario btn-ver-modelo" data-idx="${idx}" style="padding:4px 10px">Ver exercícios</button>
            <button type="button" class="btn-primario btn-aplicar-modelo" data-id="${t.id}" style="padding:4px 10px">Aplicar a este aluno</button>
          </div>
        </div>
        <div id="modelo-preview-${idx}" class="oculto" style="margin-top:10px">
          <table class="tabela">
            <thead><tr><th>Exercício</th><th>Metodologia</th><th>Observação</th></tr></thead>
            <tbody>${t.exercicios.map(templateExercicioPreviewHtml).join('') || '<tr><td colspan="3">Sem exercícios.</td></tr>'}</tbody>
          </table>
        </div>
      </div>
    `).join('');

    lista.querySelectorAll('.btn-ver-modelo').forEach((btn) => {
      btn.addEventListener('click', () => {
        const preview = document.getElementById(`modelo-preview-${btn.dataset.idx}`);
        const abrindo = preview.classList.contains('oculto');
        preview.classList.toggle('oculto');
        btn.textContent = abrindo ? 'Ocultar exercícios' : 'Ver exercícios';
      });
    });
    lista.querySelectorAll('.btn-aplicar-modelo').forEach((btn) => {
      btn.addEventListener('click', () => aplicarTreinoTemplate(btn.dataset.id));
    });
  }
  document.getElementById('modal-modelos-treino').classList.remove('oculto');
}

async function aplicarTreinoTemplate(templateId) {
  const alunoId = document.getElementById('perfil-aluno-id').value;
  try {
    const resp = await api(`/api/treino-templates/${templateId}/aplicar`, {
      method: 'POST',
      body: JSON.stringify({ aluno_id: alunoId }),
    });
    treinoAtivoId = resp.id;
    mostrarToast('Modelo aplicado — treino criado a partir do modelo.');
    document.getElementById('modal-modelos-treino').classList.add('oculto');
    await carregarTreinosPerfil();
  } catch (err) { mostrarToast(err.message, true); }
}

document.getElementById('btn-abrir-modelos-treino').addEventListener('click', abrirModalModelosTreino);
document.getElementById('btn-fechar-modal-modelos-treino').addEventListener('click', () => {
  document.getElementById('modal-modelos-treino').classList.add('oculto');
});

document.getElementById('btn-salvar-treino-modelo').addEventListener('click', async () => {
  const treino = treinosCache.find((t) => t.id === treinoAtivoId);
  if (!treino) return;
  if (!treino.exercicios.length) { mostrarToast('Este treino ainda não tem exercícios.', true); return; }
  const nome = prompt('Nome do modelo:', treino.nome);
  if (!nome) return;
  try {
    await api('/api/treino-templates', {
      method: 'POST',
      body: JSON.stringify({
        nome: nome.trim(),
        exercicios: treino.exercicios.map((ex) => ({
          biblioteca_id: ex.biblioteca_id,
          exercicio: ex.exercicio,
          series: ex.series,
          carga: ex.carga,
          intervalo: ex.intervalo,
          metodo: ex.metodo,
          observacao: ex.observacao,
          dica: ex.dica,
          video_url: ex.video_url,
          imagem_url: ex.imagem_url,
        })),
      }),
    });
    mostrarToast('Modelo salvo. Já aparece em "📋 Modelos salvos" em qualquer aluno.');
    await carregarTreinoTemplates();
  } catch (err) { mostrarToast(err.message, true); }
});

// ---------------- Inicialização ----------------

carregarConfigApp();

if (estado.token && estado.usuario) {
  mostrarApp();
} else {
  mostrarLogin();
}
