/**
 * GET /api/anamnese-portal/:alunoId — para a equipe ver, no perfil do aluno, o que ele respondeu na anamnese do
 * portal (dado sensível: só usuário logado do painel) e, se for o caso, o histórico de fase/dor do ciclo.
 */
const express = require('express');
const { z } = require('zod');
const { autenticar } = require('../middleware/auth');
const anamnese = require('../services/anamnese.service');

const router = express.Router();
router.use(autenticar);

// GET /api/anamnese-portal/pendentes — alunos ativos com avaliação que ainda não responderam a anamnese.
router.get('/pendentes', async (req, res, next) => {
  try {
    const alunos = await anamnese.listarPendentes();
    const templateId = await anamnese.garantirTemplateAnamnese().catch(() => null);
    res.set('Cache-Control', 'no-store');
    res.json({ total: alunos.length, com_push: alunos.filter((a) => a.tem_push).length, template_id: templateId, alunos });
  } catch (err) { next(err); }
});

// POST /api/anamnese-portal/avisar { aluno_ids? } — notificação no celular para os pendentes (sem reenviar a quem foi avisado há menos de 3 dias).
router.post('/avisar', async (req, res, next) => {
  try {
    const { aluno_ids: alunoIds } = z.object({ aluno_ids: z.array(z.string()).max(2000).optional() }).parse(req.body || {});
    res.json(await anamnese.avisarPendentesPorPush({ alunoIds: alunoIds || null }));
  } catch (err) { next(err); }
});

router.get('/:alunoId', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await anamnese.resumoParaPainel(req.params.alunoId));
  } catch (err) { next(err); }
});

module.exports = router;
