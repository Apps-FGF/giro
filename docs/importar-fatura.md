# Importar fatura do cartão (PDF)

A partir da versão 0.5.0, o G+iro lê o PDF da fatura e prepara os lançamentos para você revisar. O arquivo é lido **no próprio celular** (pdf.js) e não é enviado para lugar nenhum.

## Passo a passo

1. Baixe o PDF da fatura no app do banco (no iPhone, salve em **Arquivos**).
2. No Giro, abra **Faturas** e toque em **Importar fatura (PDF)**. Escolha o arquivo. Se o PDF tiver senha, o app pede.
3. Na revisão, confira:
   - **Cartão**: escolhido pelo final do cartão no PDF. Se não houver cartão com esse final, escolha o certo.
   - **Fatura**: o mês do vencimento. Se o PDF não mostrar o vencimento, o app escolhe pela data das compras e avisa.
   - **Total**: a soma dos itens lidos é comparada com o total do PDF. Se não bater, pode ter faltado algum item.
4. Cada item vem marcado:
   - **novo**: vai entrar.
   - **confirma previsto**: já existia como previsto (ex.: parcela 3/4 lançada antes) e vai ser confirmado com o valor do PDF.
   - **já está no app**: parecido com algo já lançado (mesmo cartão, valor e data próxima, ou a mesma parcela). Não entra de novo. Se não for o mesmo, toque no item e escolha **Lançar como novo**.
   - **pagamento**: o pagamento da fatura anterior. Não entra, porque o pagamento é confirmado na tela Faturas.
5. Toque num item para mudar descrição, valor, categoria, tags ou marcar como estorno. Use **Tags para todos** para marcar a fatura inteira (ex.: `viagem`).
6. Toque em **Validar e salvar**. O app abre a fatura; toque em **Fechar fatura**: o total do PDF já vem preenchido para comparar.

## Bancos

| Banco | O que o leitor usa |
| --- | --- |
| Inter | Data "28 de nov. 2025", descrição, "(Parcela 02 de 06)", valor; `+ R$` = crédito. Final do cartão e vencimento no topo. Total em "Total CARTÃO". |
| Bradesco | Data "21/12" (o ano vem da fatura), descrição, parcela "01/03", valor; `-` no fim = crédito. Final em "Número do Cartão". Total em "Total da fatura em real". |
| Outros | Leitura genérica: linhas que começam com data e terminam com valor. Confira com atenção. |

Para um banco novo, mande um PDF de exemplo: o leitor é um bloco em `importar.js`.

## Prints

Por enquanto só PDF. Ler prints (fotos da tela) exige reconhecimento de texto (OCR) e fica para uma próxima versão.
