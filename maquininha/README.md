# Maquininha Simulator

Terminal de pagamento simulado. Aplicacao independente, preparada para ser
transferida inteira para o repositorio `pdv-luanguilherme/maquininha-simulator`.

Nenhum pagamento real e feito. Nenhum dado real de cartao e lido ou guardado.

## O que a maquininha faz

- Tela inicial com o nome do supermercado e da maquininha.
- Entrada de valor com teclado numerico grande.
- Credito e debito.
- Simulacao de aproximacao (contactless) e de insercao (chip).
- Senha ficticia de 4 digitos.
- Processamento com espera.
- Aprovacao e recusa simuladas.
- Cancelamento em qualquer etapa antes do processamento.
- Comprovante na tela, com impressao.
- Historico das ultimas cobrancas daquele aparelho.

## Estrutura

```
maquininha/
  api/terminal.js        uma unica funcao serverless (todas as acoes)
  lib/db.js              conexao com o Supabase (chave secreta, so no servidor)
  lib/http.js            resposta JSON e leitura do corpo
  lib/terminals.js       credencial do aparelho, vinculacao e revogacao
  lib/payments.js        cobrancas simuladas e historico
  public/index.html      tela do terminal
  public/app.js          fluxo das telas
  public/style.css       identidade visual propria
  public/favicon.svg     icone
  sql/010_maquininha.sql tabelas e funcoes no Supabase
  server.js              servidor local de desenvolvimento
  package.json           dependencias e script de verificacao
  vercel.json            configuracao da Vercel
  .env.example           modelo das variaveis de ambiente
```

Nada aqui importa arquivos de `public/`, `lib/` ou `api/` do Supermercado
Simulator. A unica coisa compartilhada e o projeto Supabase.

## Como rodar local

1. Aplique o SQL no mesmo projeto Supabase do supermercado:

   ```
   Supabase > SQL Editor > cole maquininha/sql/010_maquininha.sql > Run
   ```

2. Crie o `.env.local` a partir do `.env.example`:

   ```
   SUPABASE_URL=https://SEU-PROJETO.supabase.co
   SUPABASE_SECRET_KEY=sb_secret_SUA_CHAVE_SECRETA
   ```

3. Instale e rode:

   ```
   cd maquininha
   npm install
   npm run dev
   ```

   Abra `http://127.0.0.1:3100`.

4. Gere um codigo de vinculacao no SQL Editor:

   ```sql
   select public.create_terminal_code(
     (select id from public.supermarkets where status = 'active' limit 1),
     null,
     10
   );
   ```

   Digite o codigo de 6 digitos na tela "Conectar maquininha".

## Vinculacao e credencial

- O supermercado gera um **codigo temporario de 6 digitos** (10 minutos, uso unico).
- A maquininha troca o codigo por um **token proprio** (32 bytes aleatorios).
- O banco guarda somente o hash SHA-256 do codigo e do token.
- Cada pedido leva `Authorization: Bearer <token>`. A partida vem do token,
  nunca do corpo do pedido.
- **O id da partida nao e credencial.** Sem token valido, nada e aceito.
- Revogar: `select public.revoke_terminal('<id da maquininha>');` ou o botao
  "Desconectar" no proprio aparelho. O token para de funcionar na hora.
- Um QR Code pode abrir a tela ja com o codigo preenchido:
  `https://SEU-DOMINIO/?pair=123456`. A geracao do QR no PDV fica para a etapa 08C.

## Regras da simulacao

O servidor decide o resultado. O navegador nao aprova nada.

| Situacao | Resultado |
| --- | --- |
| Senha `0000` | Recusado: senha incorreta |
| Valor acima de R$ 3.000,00 | Recusado: limite do cartao |
| Valor com centavos `13` (ex.: R$ 10,13) | Recusado: regra fixa de teste |
| Demais casos | 8% de recusa aleatoria do emissor |
| Resto | Aprovado, com codigo de autorizacao de 6 digitos |

Marca e final do cartao sao sorteados. Nada e lido de um cartao real.

## API

Uma unica funcao serverless: `api/terminal.js`.

| Metodo | Rota | Corpo | Resposta |
| --- | --- | --- | --- |
| GET | `/api/terminal?action=health` | - | `{ ok: true }` |
| POST | `/api/terminal?action=pair` | `{ code, label }` | `{ token, terminal }` |
| GET | `/api/terminal?action=session` | - | `{ terminal, store }` |
| POST | `/api/terminal?action=charge` | `{ requestId, amount, method, entry, installments, pin }` | `{ payment }` |
| GET | `/api/terminal?action=charge&requestId=<uuid>` | - | `{ payment }` ou `{ payment: null }` |
| GET | `/api/terminal?action=history&limit=20` | - | `{ payments: [...] }` |
| POST | `/api/terminal?action=revoke` | `{}` | `{ ok: true, revoked }` |

Todas as acoes, menos `health` e `pair`, exigem `Authorization: Bearer <token>`.

`requestId` e a chave de reenvio: o mesmo pedido devolve o mesmo resultado e
nunca duplica a cobranca.

## Preparacao para a integracao futura com o PDV

A estrutura ja preve o caminho, sem ligar o Frente de Caixa nesta etapa:

1. O PDV gera o codigo com `public.create_terminal_code(...)` e mostra o codigo
   ou o QR Code. A maquininha se conecta.
2. O PDV envia o valor da venda para a maquininha (etapa 08C).
3. A maquininha devolve o resultado. O PDV consulta
   `GET /api/terminal?action=charge&requestId=<uuid>` e recebe
   `{ payment: { status, authCode, amount, method, ... } }`.
4. `terminal_payments.sale_id` e `terminal_payments.origin` (`terminal` ou `pdv`)
   ficam reservados para amarrar a cobranca a venda. O resultado da cobranca e
   imutavel: so esses dois campos podem ser preenchidos depois.

Nada disso esta ligado ao PDV agora. O Supermercado Simulator nao foi alterado.

## Banco de dados

Mesmo projeto Supabase e mesmo banco PostgreSQL do Supermercado Simulator.
Nenhum banco novo, nenhum projeto novo.

Tabelas criadas por `sql/010_maquininha.sql`:

- `public.terminals` - credencial de cada maquininha.
- `public.terminal_pairing_codes` - codigos temporarios de vinculacao.
- `public.terminal_payments` - cobrancas simuladas (historico).

Funcoes: `create_terminal_code`, `revoke_terminal`, `list_terminals`.

Todas as tabelas tem RLS ligado e acesso somente pela chave secreta
(`service_role`). `anon` e `authenticated` nao leem nem gravam nada.

## Vercel

- Uma funcao serverless (`api/terminal.js`). Bem abaixo do limite do plano gratuito.
- `vercel.json` com `framework: null`: a pasta `public/` e servida como esta.
- Variaveis de ambiente: `SUPABASE_URL` e `SUPABASE_SECRET_KEY`.
- `server.js` e o `sql/` ficam fora do deploy pelo `.vercelignore`.

## Transferir para o repositorio independente

O conteudo de `maquininha/` vira a raiz de `pdv-luanguilherme/maquininha-simulator`:

```
git subtree split --prefix=maquininha -b maquininha-only
```

Depois, no repositorio novo, `git push` dessa branch para `main`. Os caminhos
relativos (`api/`, `lib/`, `public/`, `sql/`) continuam validos.

Enquanto a maquininha mora dentro do repositorio do supermercado, a pasta
`maquininha/` esta no `.vercelignore` da raiz. Assim o deploy do supermercado
nao serve `api/` nem `lib/` da maquininha como arquivo estatico, e a contagem
de funcoes serverless do supermercado continua em 7.

## Limitacoes desta etapa

- Sem integracao com o PDV (etapa 08C).
- Sem leitura de cartao real, sem operadora, sem rede de adquirencia.
- Sem limite de tentativas de codigo por IP no banco: o codigo vale 10 minutos,
  serve uma vez e o servidor registra as falhas no log.
- Sem parcelamento na tela: `installments` fica em 1 e a coluna ja existe.
