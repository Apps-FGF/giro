# Atalho do iPhone: registro rápido de gastos

O Atalho pergunta o valor e a categoria e abre o Giro com o lançamento já preenchido. Você só confere e toca em **Lançar**.

## Antes de começar

O app Atalhos abre endereços no **Safari**, e não no Giro instalado na tela de início. No iPhone, cada um guarda os dados separados. Por isso:

- **Use o Giro com a conta Google.** Entre uma vez no Giro **pelo Safari** (apps-fgf.github.io/giro/) com a mesma conta Google. O que você lançar pelo Atalho vai para a planilha do Drive e aparece no Giro da tela de início na próxima sincronização.
- No modo **sem conta**, o lançamento feito pelo Atalho fica só no Safari e não aparece no Giro da tela de início.

## O endereço

```
https://apps-fgf.github.io/giro/?lancar=despesa&valor=35,90&cat=Alimentação&desc=Mercado
```

| Parâmetro | O que é | Exemplo |
| --- | --- | --- |
| `lancar` | `despesa` (débito), `receita` ou `cartao` (compra no cartão) | `despesa` |
| `valor` | valor, com vírgula ou ponto | `35,90` |
| `cat` | categoria (pode ser o começo do nome, sem acento) | `Alimentação` |
| `desc` | descrição (opcional) | `Mercado` |
| `conta` | conta, pelo apelido ou banco (opcional; sem ela, vale a última usada) | `Itaú` |
| `cartao` | cartão, pelos 4 últimos dígitos ou apelido (opcional, com `lancar=cartao`) | `4321` |
| `tags` | tags separadas por espaço (opcional; na URL o espaço vira `%20`) | `viagem%20praia` |

Se a categoria não for encontrada, o texto vai para a descrição.

## Montar o Atalho (app Atalhos)

1. Abra o app **Atalhos** e toque em **+** para criar um atalho novo. Dê o nome **Gasto no Giro**.
2. Adicione a ação **Pedir Entrada**. Em tipo, escolha **Número**. Na pergunta, escreva *Quanto?*.
3. Adicione a ação **Escolher da Lista**. Toque em *Lista* e escreva as suas categorias, uma por linha, com os mesmos nomes do Giro (ex.: Alimentação, Transporte, Lazer, Compras, Saúde, Moradia). Se preferir, use **Lista** antes e **Escolher da Lista** depois.
4. Adicione a ação **Codificar URL** e escolha como entrada o **Item Escolhido**.
5. Adicione a ação **Texto** e escreva:
   `https://apps-fgf.github.io/giro/?lancar=despesa&valor=` + a variável **Entrada Fornecida** + `&cat=` + a variável **Texto Codificado em URL**
   (as variáveis entram tocando no campo e escolhendo na barra acima do teclado).
6. Adicione a ação **Abrir URLs** com o **Texto** do passo anterior.
7. Toque em **Concluído**.

Para usar no cartão, troque `lancar=despesa` por `lancar=cartao` (e, se quiser, acrescente `&cartao=4321`). Dá para fazer um atalho para cada tipo.

## Onde disparar

- **Tela de início:** no atalho, toque em **Compartilhar** › **Adicionar à Tela de Início**.
- **Botão de Ação** (iPhone 15 Pro ou mais novo): Ajustes › Botão de Ação › **Atalho** › Gasto no Giro.
- **Siri:** diga o nome do atalho ("E aí Siri, gasto no Giro").
- **Tocar duas vezes atrás do iPhone:** Ajustes › Acessibilidade › Toque › Tocar Atrás.
