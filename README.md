# G+iro (Giro)

App de finanças pessoais da família **G./LAB**. Marca: ouro `#D4A537` só nos acentos, fundo preto/grafite, fonte Jost (em `fonts/`), ícone em `icons/` (G branco com a moeda de ouro com "+").

Endereço do app: **https://apps-fgf.github.io/giro/**

O G+iro usa a mesma base do G/inga ([apps-fgf/ginga](https://github.com/apps-fgf/ginga), branch `gh-pages`): mesma stack, mesmo jeito de salvar dados e mesmo deploy. Só mudam a cor e as funcionalidades.

## Como funciona

- App instalável (PWA) em HTML/CSS/JS puro, sem build, publicado pelo GitHub Pages a partir do branch `gh-pages`.
- **Sem servidor e sem banco central.** Duas formas de entrar:
  - **Google**: os dados ficam numa planilha "Giro - dados" no Google Drive da pessoa. Permissão pedida: só `drive.file` (o app só enxerga os arquivos que ele mesmo criou).
  - **Sem conta**: nome + PIN, dados só no navegador do aparelho (`localStorage`, chave `giro-local-<id>`), com backup e restauração em `.json`.
- Dá para trocar a forma de acesso a qualquer momento (Perfil › Mudar a forma de acesso).
- Funciona sem internet: salva no aparelho e sincroniza com a planilha quando houver conexão.
- Páginas `privacidade.html` e `termos.html` (para a tela de consentimento do Google).
- `config.js` guarda o `googleClientId` (o mesmo cliente do G/inga). Vazio = só a opção sem conta.

## Funcionalidades

- **Contas**: banco, agência, conta, apelido, data de corte ("Acompanhar a partir de") e o saldo no início desse dia. O saldo de cada conta = esse saldo + o que entrou − o que saiu a partir da data de corte, incluindo as faturas pagas (que aparecem na conta como "Fatura cartão •••• 1234"). O que é mais antigo fica só no histórico.
- **Cartões**: 4 últimos dígitos, bandeira, dia de vencimento, conta onde a fatura é debitada e apelido. O app nunca pede o número inteiro nem o código de segurança.
- **Categorias**: já vêm prontas (10 de despesa e 5 de receita) e podem ser editadas, apagadas ou criadas.
- **Despesa em 4 tipos**: Débito (pix, pagamento, transferência ou saque), Cartão de crédito, Investimento (da conta corrente para a conta de investimento, ou resgate) e Empréstimos e financiamentos (saldo devedor e parcelas para validar).
- **Despesas e receitas**: já pagas ou previstas (a pagar / a receber). Uma previsão (ex.: conta de luz) tem vencimento e valor previsto, pode se repetir nos próximos meses e só entra no saldo quando você confirma o valor, a data e a conta do débito.
- **Compra no cartão**: data, descrição, categoria, parcela atual e total (ex.: 3 de 4), valor da parcela ou total e a fatura da parcela atual. As parcelas anteriores vão para as faturas passadas (confirmadas) e as seguintes ficam previstas.
- **Faturas**: cada fatura é o mês do vencimento. Aberta → **Fechar** (compara com o total do app do banco; previstos não confirmados passam para a próxima) → **Confirmar pagamento** (valor, data e conta do débito; se pagar só uma parte, o restante vai para a próxima fatura ou é parcelado, e só os juros contam como gasto). A fatura em aberto é a seguinte à última fechada; sem nenhuma fechada, a próxima a vencer.
- **Início**: botões − Despesa e + Receita, empréstimos e financiamentos com o saldo devedor, a pagar / a receber / faturas para conferir (vencidos e próximos 10 dias), saldo nas contas, fatura em aberto de cada cartão e o resumo do mês.
- **Importar fatura (PDF)**: na tela Faturas. O PDF é lido no próprio aparelho (pdf.js), sem enviar nada para fora. Leitores para Inter e Bradesco e um leitor genérico. A tela de revisão confere a soma com o total do PDF, marca o que já está no app (duplicados), confirma parcelas previstas e deixa editar descrição, valor, categoria e tags antes de salvar. Veja [docs/importar-fatura.md](docs/importar-fatura.md).
- **Tags**: além da categoria, palavras livres (espaço separa) com filtro e resumo por tag.
- **Lançamentos**: lista por mês (no cartão, conta o mês da fatura), filtro Todos / Despesas / Receitas, filtro por conta e despesas por categoria.

## Estrutura da planilha

Definida em `TABELAS` no `app.js`. O app cria as abas e colunas que faltam sozinho na próxima sincronização.

| Aba | Colunas |
| --- | --- |
| `Contas` | id, apelido, banco, agencia, conta, registrado_em, saldo_inicial, saldo_desde, tipo (`investimento` ou vazio) |
| `Cartoes` | id, apelido, bandeira, final, vencimento, registrado_em, conta_id |
| `Categorias` | id, nome, tipo (`despesa` ou `receita`), registrado_em |
| `Lancamentos` | id, dia, tipo, descricao, valor, categoria_id, categoria, meio (`conta` ou `cartao`), conta_id, cartao_id, meio_nome, obs, registrado_em, status (`pago`, `confirmado` ou `previsto`), pago_em, valor_previsto, fatura (AAAA-MM), compra_id, parcela, parcelas, serie_id, natureza (`investimento`, `financiamento`, `saldo_fatura` ou vazio), destino_id, financiamento_id, tags (separadas por espaço), descricao_banco (texto original da fatura importada), juros (parte que é gasto num saldo de fatura; natureza `saldo_fatura`) |
| `Financiamentos` | id, nome, tipo, credor, saldo_inicial (saldo devedor), saldo_desde, parcela_inicial, parcelas, valor_parcela, vencimento, conta_id, registrado_em |
| `Faturas` | id (`fat-<cartão>-<mês>`), cartao_id, mes, status (`fechada` ou `paga`), valor_fechado, valor_banco, fechada_em, valor_pago, conta_id, pago_em, registrado_em, restante (o que ficou para as próximas faturas num pagamento parcial), modo_restante (`rotativo` ou `parcelado`) |
| `Preferencias` | id, chave, valor, registrado_em |

`categoria` e `meio_nome` guardam o nome usado na época, então renomear ou apagar um cadastro não muda os lançamentos antigos. Fatura sem linha na aba `Faturas` está aberta.

## Atalho do iPhone

O Giro aceita o lançamento pronto no endereço (`?lancar=despesa&valor=35,90&cat=Alimentação`). Veja [docs/atalho-iphone.md](docs/atalho-iphone.md).

## Arquivos

| Arquivo | O que é |
| --- | --- |
| `index.html` | Telas (entrar, boas-vindas, Início, Lançamentos, Faturas, Cadastros, Perfil) e ícones |
| `app.js` | Toda a lógica: login, sincronização com o Drive, cadastros, lançamentos, faturas, importação e saldos |
| `importar.js` | Leitura das faturas em PDF: junta o texto em linhas e tem um leitor por banco (Inter, Bradesco, genérico) |
| `vendor/pdfjs/` | pdf.js da Mozilla (Apache-2.0), sem alterações, carregado só quando você importa um PDF |
| `styles.css` | Tema escuro do G/inga com o ouro do G+iro |
| `config.js` | ID do cliente Google |
| `sw.js` | Service worker (funciona offline). **Troque o nome do `CACHE` a cada versão publicada**: é isso que mostra o aviso "Nova versão disponível" |
| `manifest.webmanifest`, `icons/`, `fonts/` | Instalação na tela de início, ícone e fonte Jost |

## Cuidados

- O G/inga e o G+iro moram no mesmo endereço (`apps-fgf.github.io`), então dividem o mesmo `localStorage`. Todas as chaves deste app começam com `giro-`.
- No Google Cloud, `https://apps-fgf.github.io/giro/` precisa estar nas **URIs de redirecionamento autorizadas** do cliente OAuth.

## Histórico

Veja o [CHANGELOG.md](CHANGELOG.md).
