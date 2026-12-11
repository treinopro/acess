# Adaptadores de pessoa avaliada

Todo o resto do AvaliaPro fala com **uma** interface para descobrir quem
é a pessoa sendo avaliada. Quem implementa essa interface é um adaptador,
escolhido por `MODO_ALUNOS` no `.env`.

Isso existe por causa do item 4 do pedido: *"possibilidade de incluir ele
no app de gestão de academia já existente"*. O academia-gestao já tem uma
tabela `alunos` com cadastro completo, matrícula, plano e financeiro.
Duplicar esse cadastro dentro do AvaliaPro seria criar dois cadastros da
mesma pessoa que divergem na primeira semana.

Então: em modo integrado o AvaliaPro **não tem cadastro próprio** — ele
lê o do academia-gestao e guarda só as avaliações, ligadas por
`avaliandos.externo_id`.

## A interface

```js
{
  async listar({ busca, incluirArquivados }) -> [Avaliando]
  async buscar(id)                            -> Avaliando | null
  async criar(dados)                          -> Avaliando   // pode lançar ModoSomenteLeitura
  async atualizar(id, dados)                  -> Avaliando   // idem
  async arquivar(id)                          -> void        // idem
  readonly somenteLeitura: boolean
  readonly nome: string
}
```

`Avaliando` é sempre `{ id, nome, email, telefone, nascimento, sexo,
objetivo, observacoes, origem, externo_id, arquivado }` — o formato que o
resto do app espera, independente de onde os dados vieram.

## Os dois modos

| Modo | Arquivo | Cadastro | Quando usar |
|---|---|---|---|
| `standalone` | `alunos.standalone.js` | Tabela `avaliandos` do próprio AvaliaPro | Rodando sozinho no notebook (padrão) |
| `academia` | `alunos.academia.js` | Tabela `alunos` do academia-gestao | Montado dentro do academia-gestao |

No modo `academia` o cadastro é somente leitura pelo AvaliaPro: aluno
novo se cadastra no academia-gestao, como já é hoje. O AvaliaPro
espelha uma linha em `avaliandos` na primeira avaliação apenas para ter
uma chave estrangeira estável, e mantém `nome`/`sexo`/`nascimento`
sincronizados a cada leitura.

## Trocar de modo depois

A troca é segura nos dois sentidos porque `avaliandos.externo_id` guarda
o vínculo: ao ligar o modo `academia`, avaliandos criados à mão que
casarem por nome+nascimento com um aluno existente podem ser vinculados
(`scripts/vincular-alunos.js`), e os que não casarem continuam
funcionando como cadastro local.
