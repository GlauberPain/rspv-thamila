# Como configurar o Login Social com Google (Painel Admin)

O painel de moderação usa **Google Identity Services** no frontend e validação real do **ID Token** via `google-auth-library` no servidor (`server/index.mjs`). Apenas os e-mails listados em `ADMIN_EMAILS` conseguem visualizar, aprovar ou rejeitar mídias pendentes.

## 1. Criar ou selecionar um projeto no Google Cloud Console
1. Acesse [https://console.cloud.google.com/](https://console.cloud.google.com/).
2. Crie um novo projeto (ex.: `formatura-thamila`) ou selecione um projeto existente.

## 2. Configurar a Tela de Consentimento OAuth
1. No menu lateral, vá em **APIs e serviços → Tela de permissão OAuth** (*Google Auth Platform → Branding / Audience*).
2. Escolha o tipo **Externo** (*External*).
3. Preencha:
   - **Nome do app:** `Galeria Formatura Thamila`
   - **E-mail de suporte:** seu e-mail Google
   - **E-mail de contato do desenvolvedor:** seu e-mail Google
4. Em **Público-alvo / Usuários de teste**, adicione os e-mails Google dos administradores (você e a Thamila). Enquanto o app estiver em modo *Teste*, apenas esses e-mails conseguem fazer login.

## 3. Criar o Client ID OAuth 2.0 (Aplicativo da Web)
1. Vá em **APIs e serviços → Credenciais → Criar credenciais → ID do cliente OAuth**.
2. Em **Tipo de aplicativo**, selecione **Aplicativo da Web**.
3. Dê um nome (ex.: `Galeria Formatura Web`).
4. Em **Origens JavaScript autorizadas**, adicione:
   - `http://localhost:5173` (para testes locais)
   - `https://formatura.thamilaoliveiradasilva.med.br` (seu domínio em produção)
5. Clique em **Criar** e copie o **ID do cliente** (termina com `.apps.googleusercontent.com`).

## 4. Configurar o arquivo `.env`
Na raiz do projeto, crie/edite o arquivo `.env` (ele já está no `.gitignore`, então nunca vai para o Git):

```env
# Frontend (Vite)
VITE_GOOGLE_CLIENT_ID=SEU_CLIENT_ID.apps.googleusercontent.com
VITE_API_BASE_URL=

# Backend (server/index.mjs)
GOOGLE_CLIENT_ID=SEU_CLIENT_ID.apps.googleusercontent.com
ADMIN_EMAILS=seuemail@gmail.com,thamila@gmail.com

# Janela de horário da festa (ISO com fuso horário)
PARTY_START_ISO=2026-11-20T18:00:00-03:00
PARTY_END_ISO=2026-11-21T07:00:00-03:00

PORT=3001
```

## 5. Rodar localmente
Em dois terminais:
```bash
# Terminal 1: API de uploads, visão computacional e moderação
npm run server

# Terminal 2: Site (Vite com proxy automático /api -> localhost:3001)
npm run dev
```

Clique em **Admin** no topo da galeria para fazer login com sua conta Google e revisar a fila de análise.

## Nota sobre produção
O GitHub Pages serve apenas arquivos estáticos (não executa Node.js nem guarda uploads). Quando for publicar os uploads em produção, o caminho ideal é:
- **Backend (`server/index.mjs`):** subir no **Google Cloud Run** (faixa gratuita generosa) com `GOOGLE_CLIENT_ID`, `ADMIN_EMAILS` e `ALLOWED_ORIGINS`.
- **Arquivos (`img/festa`, `img/festa-convidados`, `video/festa-convidados`):** armazenar em um **Google Cloud Storage** (`us-central1`, 5 GB grátis) ou **Cloudflare R2** (10 GB + egress ilimitado grátis).
- **Frontend:** configurar `VITE_API_BASE_URL=https://sua-api.run.app` no build do GitHub Pages.
