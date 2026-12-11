// Login com Google no portal do aluno (2026-12-09). Depende de portal.js (api, cpfHubAtual, senhaHubAtual).
// Só aparece se o servidor tiver GOOGLE_CLIENT_ID configurado.
(function () {
  let clientId = null;
  let gsiPromessa = null;

  function carregarGsi() {
    if (window.google && window.google.accounts && window.google.accounts.id) return Promise.resolve();
    if (!gsiPromessa) {
      gsiPromessa = new Promise((ok, falha) => {
        const s = document.createElement('script');
        s.src = 'https://accounts.google.com/gsi/client';
        s.async = true;
        s.onload = ok;
        s.onerror = () => falha(new Error('gsi'));
        document.head.appendChild(s);
      });
    }
    return gsiPromessa;
  }

  let inicializado = false;
  function desenhar(alvoId, texto) {
    // initialize é global e o callback não diz qual botão foi tocado: decide pela tela (dashboard aberto = conectar).
    if (!inicializado) {
      inicializado = true;
      window.google.accounts.id.initialize({
        client_id: clientId,
        callback: (r) => {
          const dash = document.getElementById('painel-hub-dashboard');
          return dash && !dash.classList.contains('oculto') ? vincular(r.credential) : entrarComGoogle(r.credential);
        },
      });
    }
    const alvo = document.getElementById(alvoId);
    alvo.innerHTML = '';
    window.google.accounts.id.renderButton(alvo, { theme: 'filled_black', size: 'large', text: texto, shape: 'pill', locale: 'pt-BR', width: 260 });
  }

  async function entrarComGoogle(credential) {
    const erroEl = document.getElementById('hub-cpf-erro');
    erroEl.textContent = '';
    try {
      const r = await api('/api/portal/google', { method: 'POST', body: JSON.stringify({ credential }) });
      document.getElementById('input-cpf-hub').value = r.cpf;
      const campoSenha = document.getElementById('input-senha-hub');
      if (r.senha) { campoSenha.classList.remove('oculto'); campoSenha.value = r.senha; }
      document.getElementById('btn-buscar-hub').click();
    } catch (err) {
      erroEl.textContent = err.message;
    }
  }

  async function vincular(credential) {
    const msg = document.getElementById('google-vincular-msg');
    msg.textContent = '';
    try {
      const r = await api(`/api/portal/google/vincular?cpf=${encodeURIComponent(cpfHubAtual)}&senha=${encodeURIComponent(senhaHubAtual)}`, { method: 'POST', body: JSON.stringify({ credential }) });
      msg.style.color = '#10b981';
      msg.textContent = `Conta Google conectada (${r.email}). Da próxima vez é só tocar em "Entrar com Google".`;
      window.googleVinculadoHub = true;
      document.getElementById('google-vincular-btn').innerHTML = '';
    } catch (err) {
      msg.style.color = '#f87171';
      msg.textContent = err.message;
    }
  }

  async function iniciar() {
    try {
      const cfg = await api('/api/portal/google-config');
      if (!cfg.ativo) return;
      clientId = cfg.clientId;
      await carregarGsi();
      document.getElementById('google-entrar-box').classList.remove('oculto');
      desenhar('google-entrar-btn', 'signin_with');
      // Botão "conectar" aparece no dashboard quando o aluno entra (painel deixa de ter .oculto).
      const dash = document.getElementById('painel-hub-dashboard');
      const observar = () => {
        const box = document.getElementById('google-vincular-box');
        if (!dash.classList.contains('oculto') && cpfHubAtual && senhaHubAtual && !window.googleVinculadoHub) {
          if (box.classList.contains('oculto')) {
            box.classList.remove('oculto');
            desenhar('google-vincular-btn', 'continue_with');
          }
        } else {
          box.classList.add('oculto');
        }
      };
      window.atualizarBotaoGoogleHub = observar;
      new MutationObserver(observar).observe(dash, { attributes: true, attributeFilter: ['class'] });
    } catch (e) { /* sem Google: portal segue só com CPF e senha */ }
  }
  iniciar();
})();
