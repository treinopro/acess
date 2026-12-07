/**
 * GET /api/anamnese-portal/:alunoId — para a equipe ver, no perfil do aluno, o que ele respondeu na anamnese do
 * portal (dado sensível: só usuário logado do painel) e, se for o caso, o histórico de fase/dor do ciclo.
 */
const express = require('express');
const { autenticar } = require('../middleware/auth');
const anamnese = require('../services/anamnese.service');

const router = express.Router();
router.use(autenticar);

router.get('/:alunoId', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await anamnese.resumoParaPainel(req.params.alunoId));
  } catch (err) { next(err); }
});

module.exports = router;
