# Como configurar o Cloudflare R2 (Armazenamento de Fotos e Vídeos)

Com o **Cloudflare R2**, você ganha **10 GB gratuitos** e **egress (tráfego de saída/downloads) ilimitado e gratuito**.  
Nosso projeto gera automaticamente:
- `thumb/...webp` (**600px**, ~50 KB) → usado nos **Cards**
- `display/...webp` (**1600px**, ~200 KB) → usado no **Carrossel** e **Modal**
- `img/...` (**original**) → usado apenas quando alguém clica em **Baixar**
- `video/...` → vídeos dos convidados

---

## 1. Criar o bucket no Cloudflare R2
1. Acesse o painel da Cloudflare ([dash.cloudflare.com](https://dash.cloudflare.com/)).
2. No menu lateral, clique em **R2 Object Storage → Create bucket**.
3. Dê um nome (ex.: `formatura-thamila`) e clique em **Create bucket**.

## 2. Ativar acesso público de leitura
1. Dentro do bucket criado, vá na aba **Settings**.
2. Em **Public Access → R2.dev subdomain**, clique em **Allow Access** (ou conecte um domínio customizado, ex.: `midia.formatura.thamilaoliveiradasilva.med.br`).
3. Copie a URL pública gerada (ex.: `https://pub-xxxxxxxxxxxxxxxx.r2.dev`).

## 3. Criar o API Token do R2
1. Volte em **R2 Object Storage** e clique em **Manage R2 API Tokens → Create API Token**.
2. Configure:
   - **Token name:** `formatura-thamila-sync`
   - **Permissions:** **Object Read & Write**
   - **Specify bucket(s):** selecione `formatura-thamila`
3. Clique em **Create API Token** e copie:
   - **Access Key ID**
   - **Secret Access Key**
   - **Account ID** (aparece na lateral direita da página de R2 / URL do painel)

## 4. Preencher o arquivo `.env`
Adicione estas linhas ao seu `.env` na raiz do projeto (ele já está no `.gitignore`):

```env
# Frontend — URL pública do bucket (faz o site carregar tudo direto do R2)
VITE_MEDIA_BASE_URL=https://pub-xxxxxxxxxxxxxxxx.r2.dev

# Backend + script de sincronização
R2_ACCOUNT_ID=SEU_ACCOUNT_ID
R2_ACCESS_KEY_ID=SEU_ACCESS_KEY_ID
R2_SECRET_ACCESS_KEY=SEU_SECRET_ACCESS_KEY
R2_BUCKET_NAME=formatura-thamila
R2_PUBLIC_URL=https://pub-xxxxxxxxxxxxxxxx.r2.dev
```

## 5. Subir todas as fotos e gerar miniaturas WebP
Rode no terminal:
```bash
npm run sync-r2
```
- O script cria e envia automaticamente as versões `thumb/` (600px WebP), `display/` (1600px WebP) e os arquivos originais.
- Também configura o **CORS** do bucket para permitir download direto com nome original.
- É **incremental**: se você rodar de novo depois de adicionar fotos em `public/img/colacao`, ele sobe **só as novas**! (Use `npm run sync-r2 -- --force` para reenviar tudo.)

## 6. Testar e publicar no GitHub Pages
1. Reinicie `npm run dev` e `npm run server` — o app já passa a carregar todas as imagens direto do R2 (e novos uploads aprovados de convidados também sobem automaticamente para o R2).
2. Quando rodar `npm run deploy`:
   - Como `VITE_MEDIA_BASE_URL` está definido, o Vite **não copia** `public/img/` (1,61 GB) para `dist/`.
   - O `dist/` final fica com **menos de 1 MB** e publica tranquilamente no GitHub Pages!
