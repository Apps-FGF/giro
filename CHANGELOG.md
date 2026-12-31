# Changelog

Todas as mudanças do G+iro, por versão. A versão aparece no Perfil e no nome do cache do `sw.js`.

## 0.6.1 · 31/12/2026

Correções para não perder registros. Nenhuma tela ou coluna muda.

- **Sincronização da planilha:** a aba `Lancamentos` passou de 26 colunas na 0.6.0 e o app pedia ao Google um intervalo inválido. Agora ele calcula a coluna certa (AA) e abre espaço na aba quando falta.
- **Mexer durante o envio:** marcar, editar ou apagar enquanto o app envia para o Drive não apaga mais outro registro da fila nem traz de volta o que foi desfeito.
- **Conexão que cai no meio do envio:** o app confere se a linha já chegou antes de enviar de novo. Apagar um item apaga todas as cópias dele.
- **Espaço do navegador cheio:** o app avisa que não salvou, em vez de mostrar "✓ Salvo".
- **Acesso ao Google vencido com um formulário aberto:** o app espera salvar ou fechar antes de renovar, para não perder o que foi digitado.
- **Sem internet:** atualizar este app não apaga mais a cópia offline dos outros apps da família.

## 0.6.0 · 20/12/2026

- **Fatura na conta**: ao filtrar Lançamentos por uma conta, a fatura paga aparece como uma saída só, "Fatura cartão •••• 1234", e entra no resumo da conta. Tocar nela abre a fatura.
- **Pagamento parcial da fatura**: se o valor pago for menor que a fatura, o restante vai para a **próxima fatura** (rotativo, como "Saldo da fatura de …") ou é **parcelado** (número de parcelas e valor de cada; a diferença para o restante são os juros). As parcelas ficam previstas para conferir em cada fatura. Desfazer o pagamento apaga esse restante.
- O restante não conta de novo como gasto (as compras já contaram); só os **juros e encargos** contam, e aparecem em "Despesas por categoria".
- **Data de corte da conta**: o cadastro da conta agora diz "Saldo no início do dia" e "Acompanhar a partir de". Só o que acontece a partir dessa data mexe no saldo; faturas e lançamentos retroativos ficam no histórico. Ao pagar uma fatura com data antes do corte, o app avisa que ela não muda o saldo.
- Planilha: coluna `juros` em `Lancamentos` e colunas `restante` e `modo_restante` em `Faturas`.

## 0.5.0 · 19/12/2026

- **Importar fatura (PDF)**, na tela Faturas. O PDF é lido no próprio aparelho com o pdf.js (pasta `vendor/pdfjs`) e não sai do celular. Se o PDF tiver senha, o app pede.
- Leitores para as faturas do **Inter** e do **Bradesco**, e um leitor genérico (linhas com data e valor) para os outros bancos.
- Tela de **revisão** antes de salvar: escolhe o cartão pelo final e a fatura pelo vencimento (ou pela data das compras, se o PDF não mostrar), confere a soma dos itens com o total do PDF, marca o que **já está no app** (não entra de novo), **confirma parcelas previstas** e ignora o pagamento da fatura anterior. Cada item pode ser editado (descrição, valor, categoria, tags, estorno) e dá para aplicar tags a todos. Nada é salvo até tocar em **Validar e salvar**.
- Compras parceladas importadas (ex.: 2/6) entram como no lançamento manual: parcelas anteriores nas faturas passadas e as próximas previstas.
- A categoria é sugerida pela última vez que você usou a mesma descrição do banco.
- Depois de salvar, o app abre a fatura, e **Fechar fatura** já vem com o total do PDF para comparar.
- Planilha: coluna nova `descricao_banco` em `Lancamentos`.

## 0.4.0 · 19/12/2026

- **Tags** no lugar de Observação, nas despesas, receitas e compras no cartão. Ao digitar espaço (ou vírgula, ou Enter) a palavra vira tag; toque no × para tirar. As tags que você já usou aparecem como sugestão.
- Na compra parcelada, as tags valem para todas as parcelas.
- **Lançamentos**: as tags do mês aparecem abaixo do filtro; tocar numa mostra só os lançamentos com ela, e o resumo do mês passa a somar só eles. Novo bloco **Despesas por tag** (um lançamento com duas tags conta nas duas).
- Atalho do iPhone aceita `tags=` (ex.: `&tags=viagem%20praia`).
- Planilha: coluna nova `tags` em `Lancamentos`. A coluna `obs` continua guardando as observações antigas, que aparecem no formulário ao editar.

## 0.3.0 · 19/12/2026

- Início e Lançamentos com só dois botões: **− Despesa** e **+ Receita**.
- **Despesa** abre 4 opções: **Débito** (pix, pagamento, transferência ou saque, sai do saldo da conta), **Cartão de crédito** (como antes), **Investimento** e **Empréstimos e financiamentos**.
- **Contas de investimento**: a conta ganha o tipo *Investimento*. Aplicar tira da conta corrente e põe na de investimento; resgatar faz o caminho de volta. Não conta como gasto nem como ganho no mês. O Início mostra o total nas contas e o total investido.
- **Empréstimos e financiamentos**: cadastro com saldo devedor de hoje, próxima parcela e total (ex.: 6 de 10), valor e dia de vencimento e conta do débito. As parcelas anteriores entram como histórico, e as próximas ficam a pagar. Validar uma parcela permite mudar o valor e a conta, e só as validadas descontam do saldo devedor e da conta. Dá para corrigir o saldo devedor quando quiser.
- **Atalho do iPhone**: o endereço `?lancar=despesa&valor=35,90&cat=Alimentação` abre o Giro com o lançamento preenchido. Passo a passo em [docs/atalho-iphone.md](docs/atalho-iphone.md).
- Planilha: coluna `tipo` em `Contas`, colunas `natureza`, `destino_id` e `financiamento_id` em `Lancamentos` e a aba nova `Financiamentos`.

## 0.2.2 · 19/12/2026

- Ícone da tela de início do iPhone com um nome de arquivo novo (`icons/apple-touch-icon-v2.png`) e cópia em `apple-touch-icon.png`, para o iPhone não usar um ícone antigo guardado.

## 0.2.1 · 19/12/2026

- Ícone novo (opção B): G branco do mesmo tamanho dos outros apps da família, com uma moeda de ouro com "+" ao lado.

## 0.2.0 · 19/12/2026

- **Compra no cartão** com parcelas: informe a parcela atual e o total (ex.: 3 de 4) e o valor da parcela ou o total. A parcela atual vai para a fatura escolhida (a em aberto, por padrão), as anteriores para as faturas passadas e as seguintes ficam previstas nas próximas faturas.
- **Faturas** (nova tela no menu): itens de cada fatura, total confirmado e previsto, botão Veio para confirmar parcelas previstas, Fechar fatura comparando com o total do app do banco (os previstos não marcados passam para a próxima fatura) e Confirmar pagamento no vencimento (valor, data e conta do débito).
- Cartão agora tem a **conta onde a fatura é debitada**.
- **Despesas e receitas previstas** (a pagar / a receber), com vencimento e valor previsto, e opção de repetir nos próximos meses. Ao confirmar, você ajusta o valor e a conta, e só então ele entra no saldo.
- **Saldo de cada conta**: saldo inicial (num dia escolhido) + o que entrou − o que saiu, incluindo as faturas pagas.
- Início com saldo nas contas, a pagar / a receber / faturas para conferir, cartões com a fatura em aberto e o resumo do mês com o previsto.
- Lançamentos por mês: compras do cartão contam no mês da fatura; filtro por conta (tocando na conta no Início).
- Planilha: colunas novas em `Contas`, `Cartoes` e `Lancamentos` e a aba nova `Faturas` (criadas sozinhas na próxima sincronização).

## 0.1.0 · 15/12/2026

Primeira versão, com a base do G/inga.

- Base copiada do G/inga: PWA sem build, entrar com Google (planilha "Giro - dados" no Drive, só `drive.file`) ou sem conta (nome + PIN no aparelho), troca da forma de acesso, funcionamento offline com fila de sincronização, backup (.csv no Google, .json sem conta), aviso de nova versão.
- Marca G+iro: ouro `#D4A537`, ícone da moeda, wordmark G+iro.
- Cadastro de contas (banco, agência, conta, apelido).
- Cadastro de cartões (4 últimos dígitos, bandeira, dia de vencimento, apelido).
- Categorias prontas de despesa e receita, editáveis.
- Lançamentos de despesas e receitas, com categoria e conta ou cartão.
- Início com saldo do mês e últimos lançamentos; tela de lançamentos por mês com filtro e despesas por categoria.
- Política de privacidade e termos de uso do G+iro.
