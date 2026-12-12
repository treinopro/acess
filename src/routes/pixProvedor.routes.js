// Botão "Provedor do Pix" (Configurações): alterna entre Mercado Pago (padrão) e InfinitePay. Só admin.
const express = require('express');
const { z } = require('zod');
const { autenticar, apenasAdmin } = require('../middleware/auth');
const pixProvedor = require('../services/payment/pixProvedor.service');
const infinitepay = require('../services/payment/infinitepay.service');

const router = express.Router();
router.use(autenticar, apenasAdmin);

router.get('/', async (req, res, next) => {
  try {
    res.json({
      escolhido: await pixProvedor.provedorSalvo(),
      ativo: await pixProvedor.provedorAtivo(), // pode diferir do escolhido se a InfinitePay estiver sem configuração
      infinitepay_configurado: infinitepay.configurado(),
      app_url_configurada: Boolean((process.env.APP_URL || '').trim()),
    });
  } catch (err) { next(err); }
});

router.put('/', async (req, res, next) => {
  try {
    const { provedor } = z.object({ provedor: z.enum(['mercadopago', 'infinitepay']) }).parse(req.body);
    if (provedor === 'infinitepay' && !(process.env.APP_URL || '').trim()) {
      return res.status(409).json({ erro: 'Configure APP_URL (endereço do sistema) no servidor antes de ligar a InfinitePay.' });
    }
    await pixProvedor.definirProvedor(provedor);
    res.json({ ok: true, ativo: await pixProvedor.provedorAtivo() });
  } catch (err) { next(err); }
});

module.exports = router;
