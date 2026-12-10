# Plano: Jarvis na VPS Hostinger (Gemini + Cloudflare Access)

Objetivo: tirar o Jarvis do PC (Windows + túnel `JARVIS_TUNNEL`) e rodar na VPS
KVM 2 (2 vCPU, 8 GB, Ubuntu 24.04, Docker), **migrando os dados**, com o
`ia.atmosintelli.com.br` atrás do mesmo Cloudflare Access de hoje.

Arquivos desta entrega:

| Arquivo | Para quê |
|---|---|
| `infrastructure/docker/docker-compose.prod.yml` | postgres (pgvector), redis, data-init, migrate, api, orchestrator, web-prod (nginx), cloudflared. Sem bind mount, sem `--reload`, sem porta publicada. |
| `.env.prod.example` | Contrato de variáveis da VPS, sem valor real. Vira `.env.prod` **só na VPS**. |
| `plano_vps.md` | Este passo a passo. |

Fora do escopo: Hermes (fica em `plano_hermes.md`, só estudo), computer use
(controla o Windows do dono, não existe na VPS), LM Studio/Ollama.

---

## Regras que valem em todos os passos

- **Nenhum segredo em chat**, ticket, commit ou print: senha do Postgres, chave
  do Gemini, chave da Tavily, token do túnel, token do GitHub. Segredo se digita
  direto no terminal da VPS (`nano .env.prod`) ou no dashboard.
- **Nada publicado na VPS**: o firewall fica só com a 22. Quem entra é o
  `cloudflared`, que abre a conexão de dentro para fora.
- **Túnel novo** para a VPS. Não reaproveitar o `JARVIS_TUNNEL` (id `55b4b4ee-…`):
  dois conectores no mesmo túnel viram réplicas e a Cloudflare escolhe entre eles
  sem garantia (`infrastructure/README.md` §8.6).
- O PC continua servindo `ia.atmosintelli.com.br` até o passo 8. Até lá, a VPS
  é testada num hostname separado.

---

## Passo 0: antes de tudo

1. **Trocar a senha de root no hPanel.** A antiga apareceu em chat e tem de ser
   tratada como pública. hPanel → VPS → Settings/Configurações → Root password.
   Use uma senha longa e única (gerenciador de senhas). Depois do passo 9 ela
   não serve mais para SSH, mas continua valendo no console web da Hostinger.
2. Conferir que a chave SSH entra: `ssh root@189.12.120.80`.

## Passo 1: preparar a VPS

Na VPS, como root:

```bash
# usuário de deploy, sem senha de login, com a mesma chave do root
adduser --disabled-password --gecos "" deploy
usermod -aG docker deploy
install -d -m 700 -o deploy -g deploy /home/deploy/.ssh
install -m 600 -o deploy -g deploy /root/.ssh/authorized_keys /home/deploy/.ssh/authorized_keys

# atualizações de segurança automáticas
apt update && apt -y upgrade && apt -y install unattended-upgrades ufw git
dpkg-reconfigure -plow unattended-upgrades

# firewall: só SSH (o firewall do hPanel também fica só com a 22)
ufw default deny incoming && ufw default allow outgoing
ufw allow 22/tcp && ufw --force enable

# swap de 4 GB: a VPS vem sem swap, e o primeiro build (pip + npm + postgres)
# pode estourar a RAM e levar OOM-kill em vez de só ficar lento
fallocate -l 4G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab
echo 'vm.swappiness=10' > /etc/sysctl.d/99-swappiness.conf && sysctl -p /etc/sysctl.d/99-swappiness.conf
docker compose version
```

Abra **outra** janela e confirme `ssh deploy@189.12.120.80` antes de seguir.
Daqui em diante, tudo como `deploy`.

> O Docker publica portas passando por cima do ufw. Por isso o compose de
> produção não tem nenhum `ports:`, e é isso que garante que nada escuta de fora.

## Passo 2: clonar o repositório com token read-only

No GitHub: Settings → Developer settings → Personal access tokens →
**Fine-grained tokens** → Generate:

- Repository access: **Only select repositories** → `VinciMaxmilian/jarvis`
- Permissions: **Contents: Read-only** (Metadata: read-only vem junto). Nada mais.
- Expiration: 30 dias (dá para renovar; token de deploy eterno é risco eterno).

Na VPS (o token é colado **no prompt de senha do git**, nunca na URL nem no chat):

```bash
cd ~
git -c credential.helper= clone https://github.com/VinciMaxmilian/jarvis.git
# Username: VinciMaxmilian
# Password: <cole o token aqui; não aparece na tela>
cd jarvis
git checkout <branch combinada para o deploy>   # ver "Branch" no fim
```

`credential.helper=` vazio impede que o token fique salvo em disco. Para cada
`git pull` futuro o git pede de novo. Alternativa sem token que expira: uma
**deploy key** read-only (Settings do repo → Deploy keys, sem "Allow write access").

## Passo 3: `.env.prod`

```bash
cp .env.prod.example .env.prod
chmod 600 .env.prod
nano .env.prod
```

Preencher: `POSTGRES_PASSWORD` (gere com o comando do próprio arquivo),
`GEMINI_API_KEY`, `TAVILY_API_KEY`, `CF_ACCESS_TEAM_DOMAIN`, `CF_ACCESS_AUD`,
`CF_ACCESS_EMAILS` (plural; os **dois** e-mails da policy, separados por vírgula). O
`CLOUDFLARE_TUNNEL_TOKEN` entra no passo 5.

Os três `CF_ACCESS_*` são os mesmos de hoje (mesma aplicação Access "ia").
Confira os valores no `.env` do PC ou no dashboard, mas digite-os na VPS: não
copie o `.env` do PC inteiro (ele tem `ENVIRONMENT=dev`, IPs de LAN e variáveis
do Windows).

Validar a interpolação sem subir nada:

```bash
docker compose -f infrastructure/docker/docker-compose.prod.yml --env-file .env.prod config --quiet && echo OK
```

## Passo 4: migrar os dados do PC

Decisão: **migrar**, não começar limpo. São duas coisas:

| O quê | Onde está no PC | Para onde vai na VPS |
|---|---|---|
| Postgres (conversas, goals, settings, capabilities…) | Postgres 16 do `C:\Users\PC\jarvis-local`, porta 5433, banco `jarvis` | volume `jarvis-prod_pgdata` |
| Arquivos de memória (`data/`) | `C:\Users\PC\Documents\tony\jarvis\data` | volume `jarvis-prod_jarvisdata` (= `/app/data`) |

Sobre `data/`: hoje **não existe** `data/lancedb` no PC; os vetores estão em
`data/vector/*.json` (índice JSON) e o resto em `data/memory`,
`data/memory_corpus`, `data/knowledge`, `data/skills`, `data/voice-samples`.
Copiar `data/` inteiro cobre os dois casos (se um `data/lancedb` aparecer até o
corte, vai junto). Ficam de fora `data/backups` (backups antigos) e
`data/desktop_audit` (screenshots do computer use do Windows).

Faça isto **duas vezes**: um ensaio agora (passos 4.1 a 4.4) para validar a VPS, e
a cópia final no corte (passo 8), com o Jarvis do PC parado, para não perder o
que entrou no meio.

### 4.1 Dump do Postgres (no PC, PowerShell)

```powershell
cd $env:USERPROFILE\Documents\tony
& C:\Users\PC\jarvis-local\pgsql\bin\pg_dump.exe --version
& C:\Users\PC\jarvis-local\pgsql\bin\pg_dump.exe -h 127.0.0.1 -p 5433 -U jarvis -d jarvis -Fc --no-owner --no-acl -W -f jarvis.dump
```

O `--version` tem de dizer **16.x**, igual ao servidor da VPS (`pgvector:pg16`).
`-W` pede a senha no prompt.

### 4.2 Pacote de `data/` (no PC)

```powershell
cd $env:USERPROFILE\Documents\tony\jarvis
tar -czf ..\jarvis-data.tgz --exclude=data/backups --exclude=data/desktop_audit data
```

### 4.3 Enviar para a VPS

```powershell
scp $env:USERPROFILE\Documents\tony\jarvis.dump $env:USERPROFILE\Documents\tony\jarvis-data.tgz deploy@189.12.120.80:~/
```

### 4.4 Restaurar na VPS

```bash
cd ~/jarvis
DC="docker compose -f infrastructure/docker/docker-compose.prod.yml --env-file .env.prod"

# 1) só o banco
$DC up -d postgres
$DC exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --no-acl --clean --if-exists' < ~/jarvis.dump

# 2) schema no head (o dump já traz alembic_version; isto aplica só o que faltar)
$DC run --rm migrate

# 3) conferir extensões e contagens (comparar com o mesmo SELECT no PC)
$DC exec postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "\dx" -c "select version_num from alembic_version"'

# 4) arquivos: cria o volume com o dono certo e extrai por cima
$DC run --rm data-init
docker run --rm -v jarvis-prod_jarvisdata:/data -v ~/:/src:ro busybox:1.36 \
  sh -c 'tar -xzf /src/jarvis-data.tgz -C /tmp && cp -a /tmp/data/. /data/ && chown -R 10001:10001 /data && ls -la /data'
```

Pontos de atenção:

- O Postgres do `jarvis-local` **não tem pgvector**. Se o dump falhar ao criar
  algo que dependa de `vector`, ou se `\dx` não listar `vector` depois do
  `migrate`, rode `CREATE EXTENSION IF NOT EXISTS vector;` e depois `migrate` de novo.
- O restore é por dump lógico, então a troca de collation (Windows → glibc)
  não pede `REINDEX`.
- Se alguma linha do `pg_restore` falhar por papel/dono, o `--no-owner --no-acl`
  deve ter evitado; qualquer erro diferente disso: pare e investigue antes de seguir.

## Passo 5: criar o túnel NOVO da VPS

No dashboard (Zero Trust → Networks → Tunnels → **Create a tunnel** →
Cloudflared):

1. Nome: `JARVIS_VPS` (qualquer nome diferente de `JARVIS_TUNNEL`).
2. Ambiente: **Docker**. O dashboard mostra `docker run ... --token <TOKEN>`.
   Copie só o token e cole **direto na VPS**, em `CLOUDFLARE_TUNNEL_TOKEN` do
   `.env.prod`. Não rode o comando que o dashboard mostra: quem roda o conector
   é o serviço `cloudflared` do compose.
3. Public hostname **de teste** (o `ia.` continua no PC por enquanto):
   - Subdomain `ia-vps`, domain `atmosintelli.com.br`, path vazio
   - Service: `HTTP` → `web-prod:5173`

   Uma rota só, porque o nginx do `web-prod` já faz proxy de `/api/`, do
   WebSocket `/api/chat/ws` e de `/health` para a api.
4. **Access**: Zero Trust → Access → Applications → aplicação **"ia"** →
   adicione `ia-vps.atmosintelli.com.br` como domínio extra da mesma aplicação.
   Mesma aplicação = mesmo AUD = mesmo `CF_ACCESS_AUD` e mesma policy dos dois
   e-mails. **Confira que o Access está ativo no `ia-vps` antes de subir a
   stack**: sem ele, o hostname de teste fica aberto (a api ainda recusa sem
   JWT, mas o PWA carregaria).

Se o plugin Cloudflare do Claude for usado para isso, ele precisa ser autorizado
antes via `/mcp`.

## Passo 6: subir a stack

```bash
cd ~/jarvis
DC="docker compose -f infrastructure/docker/docker-compose.prod.yml --env-file .env.prod"
$DC up -d --build
$DC ps
$DC logs -f --tail=100 api cloudflared
```

O primeiro build demora (pip de faster-whisper, `npm run build` com `tsc`). Erro
de tipo no front reprova o build: isso é de propósito.

Esperado em `ps`: `postgres`, `redis`, `api`, `web-prod` em `healthy`;
`orchestrator` e `cloudflared` em `running`; `data-init` e `migrate` em
`exited (0)`. No log do cloudflared: `Registered tunnel connection` (4 vezes).

## Passo 7: validar no hostname de teste

Todos estes têm de passar antes do corte:

1. **Access bloqueia anônimo**: numa aba anônima, `https://ia-vps.atmosintelli.com.br`
   redireciona para o login do Access. Do terminal:
   `curl -sI https://ia-vps.atmosintelli.com.br | head -3` → `302` para `cloudflareaccess.com`.
2. **Login do Access** com cada um dos dois e-mails: entra e o PWA carrega.
3. **A origem valida o JWT** (defesa em profundidade): de dentro da rede, sem JWT,
   a API tem de recusar:
   ```bash
   $DC exec web-prod wget -S -O /dev/null http://api:8000/api/qualquer-coisa 2>&1 | head -1
   ```
   Esperado: `401` ou `403` (o gate de `apps/api/cf_access.py` nega tudo sem JWT,
   exceto `/health`, antes mesmo do roteamento). Se vier `200`, o gate da api está desligado: pare.
4. **Health**: `https://ia-vps.atmosintelli.com.br/health` (logado) → JSON da api,
   não o `index.html`.
5. **WebSocket**: abra o chat, DevTools → Network → WS: `/api/chat/ws` com
   `101 Switching Protocols`. A resposta chega aos pedaços (streaming). Deixe o
   chat aberto parado 2 min e mande outra mensagem: tem de funcionar sem reconectar.
6. **Gemini responde**: uma pergunta simples no chat; no log da api aparece o
   provider `gemini` e nenhum 4xx/429 do Google.
7. **Dados migrados**: o histórico de conversas e a memória do PC aparecem.
8. **Reboot**: `sudo reboot`; depois de subir, tudo volta sozinho (`restart:
   unless-stopped`) e o item 5 passa de novo.

## Passo 8: o corte (`ia.atmosintelli.com.br` → VPS)

Só depois do passo 7 inteiro verde.

1. **Parar o Jarvis do PC** (api/web locais), para ninguém escrever durante a
   cópia final. O `cloudflared` do Windows pode ficar ligado mais um pouco.
2. Refazer **4.1 → 4.4** (dump e `data/` frescos). O `--clean --if-exists` do
   `pg_restore` substitui o ensaio. Depois: `$DC restart api orchestrator`.
3. No dashboard: em `JARVIS_TUNNEL`, **remover** o public hostname
   `ia.atmosintelli.com.br`. Em `JARVIS_VPS`, **adicionar**
   `ia.atmosintelli.com.br` → `HTTP` → `web-prod:5173`. O CNAME do DNS passa a
   apontar para o túnel novo (confira em DNS → Records).
4. Repetir os itens 1, 2, 5 e 6 do passo 7 em `https://ia.atmosintelli.com.br`.
5. **Desligar o cloudflared do Windows** (PowerShell como admin):
   ```powershell
   Stop-Service cloudflared
   Set-Service cloudflared -StartupType Disabled
   ```
   Deixe desativado (não desinstalado) por uma semana: é o rollback.
   Depois de estável: `cloudflared.exe service uninstall` e apague o
   `JARVIS_TUNNEL` no dashboard.
6. Remover `ia-vps` do túnel e da aplicação Access (ou manter como acesso
   alternativo, sempre com Access).

**Rollback** (se algo quebrar depois do corte): devolver o public hostname `ia.`
ao `JARVIS_TUNNEL`, `Start-Service cloudflared` e religar o Jarvis do PC. O que
foi escrito na VPS nesse meio tempo fica só na VPS.

## Passo 9: endurecer

### SSH

Só depois de confirmar `ssh deploy@...` com chave **numa segunda janela aberta**:

```bash
sudo tee /etc/ssh/sshd_config.d/99-hardening.conf >/dev/null <<'EOF'
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
EOF
sudo sshd -t && sudo systemctl reload ssh
```

Teste numa janela nova antes de fechar a antiga. Se travar, o console web do
hPanel entra com a senha de root (por isso o passo 0). Opcional: `fail2ban`.

### Backups para FORA da VPS

Backup na mesma VPS não protege de perder a VPS. Mínimo:

1. **Dump diário** na VPS (`crontab -e` do `deploy`), 03:30:
   ```bash
   30 3 * * * cd ~/jarvis && mkdir -p ~/backups && docker compose -f infrastructure/docker/docker-compose.prod.yml --env-file .env.prod exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > ~/backups/jarvis-$(date +\%F).dump && docker run --rm -v jarvis-prod_jarvisdata:/data:ro busybox:1.36 tar -czf - -C / data > ~/backups/jarvis-data-$(date +\%F).tgz && find ~/backups -mtime +7 -delete
   ```
2. **Cópia para fora**, uma das duas:
   - **Puxar para o PC** (mais simples, nenhuma credencial na VPS): tarefa
     agendada no Windows com `scp deploy@189.12.120.80:~/backups/* D:\backups\jarvis\`.
   - **Empurrar para storage** (Backblaze B2, Google Drive) com `rclone`, usando
     uma credencial que só escreve naquele bucket/pasta.
3. **Teste de restore** uma vez por mês: subir o dump num Postgres descartável e
   ver se as tabelas e contagens batem. Backup não testado não é backup.
4. Opcional: snapshot semanal pelo hPanel (fica na Hostinger, então não substitui o item 2).

## Limite de gasto do Gemini

Hoje: **free tier** (chave de um projeto **sem billing**). Sem billing não há
cobrança: estourar a cota dá HTTP 429 e o Jarvis cai no fallback (`edge` para
voz; para o chat, erro visível). Para manter assim, a chave da VPS deve vir de
um projeto sem conta de faturamento vinculada.

Quando ligar o billing (meta ~US$ 300/mês), sugestão:

1. **Projeto dedicado** ao Jarvis no Google Cloud, com chave só para a VPS.
   Restrinja a chave à **Generative Language API** (APIs & Services → Credentials).
2. **Budget** em Billing → Budgets & alerts: US$ 300/mês, alertas em 50 %
   (US$ 150), 80 % (US$ 240) e 100 %. **Budget só avisa, não corta.**
3. **Teto efetivo**: em APIs & Services → Generative Language API → Quotas,
   baixe "requests per day" e "requests per minute" para um valor que, no
   preço do modelo em uso, não passe de ~US$ 10/dia. Isso, sim, bloqueia.
4. Opcional, corte automático: budget → tópico Pub/Sub → Cloud Function que
   desvincula o billing ao bater 100 %. Corta tudo do projeto, por isso o
   projeto dedicado.
5. Comece com um teto menor (ex.: US$ 100/mês) no primeiro mês e suba depois
   de ver o consumo real.

## Atualizar a aplicação depois

```bash
cd ~/jarvis && git pull
docker compose -f infrastructure/docker/docker-compose.prod.yml --env-file .env.prod up -d --build
docker image prune -f
```

Migration nova roda sozinha (serviço `migrate`). Não existe hot reload em produção.

## Branch

A definir com o dono antes do commit. O redesign web está na `main`
(commit 7f22045). Se estes arquivos forem para outra branch, a VPS tem de fazer
checkout dessa branch, ou ela precisa ser mergeada na `main` antes do passo 2.
