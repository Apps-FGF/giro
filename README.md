# G+iro (Giro)

App de finanças pessoais da família **G./LAB**. Marca: ouro `#D4A537` só nos acentos, fundo preto/grafite, fonte Jost (em `fonts/`), ícone da moeda em `icons/`.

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

## Funcionalidades (V1)

- **Contas**: banco, agência, conta e apelido.
- **Cartões**: 4 últimos dígitos, bandeira, dia de vencimento e apelido. O app nunca pede o número inteiro nem o código de segurança.
- **Categorias**: já vêm prontas (10 de despesa e 5 de receita) e podem ser editadas, apagadas ou criadas.
- **Lançamentos**: despesas e receitas com valor, data, descrição, categoria, conta ou cartão usado e observação.
- **Início**: saldo do mês, receitas e despesas, botões de lançar e os últimos lançamentos.
- **Lançamentos**: lista por mês (com filtro Todos, Despesas e Receitas), saldo de cada dia e despesas por categoria.

## Estrutura da planilha

Definida em `TABELAS` no `app.js`. O app cria as abas que faltam sozinho na próxima sincronização.

| Aba | Colunas |
| --- | --- |
| `Contas` | id, apelido, banco, agencia, conta, registrado_em |
| `Cartoes` | id, apelido, bandeira, final, vencimento, registrado_em |
| `Categorias` | id, nome, tipo (`despesa` ou `receita`), registrado_em |
| `Lancamentos` | id, dia, tipo, descricao, valor, categoria_id, categoria, meio (`conta` ou `cartao`), conta_id, cartao_id, meio_nome, obs, registrado_em |
| `Preferencias` | id, chave, valor, registrado_em |

`categoria` e `meio_nome` guardam o nome usado na época, então renomear ou apagar um cadastro não muda os lançamentos antigos.

## Arquivos

| Arquivo | O que é |
| --- | --- |
| `index.html` | Telas (entrar, boas-vindas, Início, Lançamentos, Cadastros, Perfil) e ícones |
| `app.js` | Toda a lógica: login, sincronização com o Drive, cadastros e lançamentos |
| `styles.css` | Tema escuro do G/inga com o ouro do G+iro |
| `config.js` | ID do cliente Google |
| `sw.js` | Service worker (funciona offline). **Troque o nome do `CACHE` a cada versão publicada**: é isso que mostra o aviso "Nova versão disponível" |
| `manifest.webmanifest`, `icons/`, `fonts/` | Instalação na tela de início, ícone e fonte Jost |

## Cuidados

- O G/inga e o G+iro moram no mesmo endereço (`apps-fgf.github.io`), então dividem o mesmo `localStorage`. Todas as chaves deste app começam com `giro-`.
- No Google Cloud, `https://apps-fgf.github.io/giro/` precisa estar nas **URIs de redirecionamento autorizadas** do cliente OAuth.

## Histórico

Veja o [CHANGELOG.md](CHANGELOG.md).
