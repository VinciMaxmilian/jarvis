# Plano — Hermes Agent como ferramenta do Jarvis

*Escrito em 2026-12-10. Nada aqui está implementado. Itens marcados **[VERIFICAR]**
dependem da documentação oficial do Hermes e não foram confirmados contra a versão
instalada.*

## 1. Objetivo

O Jarvis continua sendo o **cérebro**: recebe o objetivo, decompõe em tarefas
persistentes, guarda memória e decide. O Hermes Agent entra como **executor
delegável**: uma ferramenta que o Chief AI chama para tarefas abertas (pesquisa
longa, trabalho em shell isolado, canais como Telegram), recebendo de volta um
resultado em texto.

Regra de desenho: **um só dono da decisão**. O Hermes não cria objetivos no
Jarvis nem escreve na memória dele; só devolve resultado.

## 2. Arquitetura

```
Você → Cloudflare Access → Tunnel → web-prod → api ──┐
                                                      ├─ Chief AI (Gemini)
                      orchestrator ───────────────────┘      │ tool call
                                                             ▼
                                   mcp/hermes_bridge (MCP stdio, novo)
                                                             │ HTTP + chave
                                                             ▼
                                         Hermes Agent (container, rede interna)
                                                             │
                                                        API do Gemini
```

Tudo na mesma VPS (KVM 2, 8 GB) numa rede Docker interna. **O Hermes não publica
porta no host nem passa pelo Tunnel.** Só o `hermes_bridge` o alcança.

## 3. O que já existe no Jarvis (reaproveitar)

- Cliente MCP multi-servidor: `packages/mcp/client_manager.py` (stdio e SSE).
- Servidores MCP caseiros em `mcp/<nome>/main.py`, descobertos por `iterdir()`.
- Política por perfil: `packages/agents/tool_guard.py` recusa antes de executar.
- `plano_mcp_externos.md` já descreve persistência e cache de specs; **o cache com
  TTL é pré-requisito** (cada `list_tools()` em série a cada mensagem não escala).

Portanto a integração mais barata é um servidor MCP caseiro novo, sem tocar no
núcleo.

## 4. Como o Jarvis fala com o Hermes

Duas superfícies do Hermes, pelo que a documentação indica **[VERIFICAR]**:

| Via | Uso | Decisão |
|---|---|---|
| **API server** (HTTP, porta 8642 no exemplo oficial, exige `API_SERVER_ENABLED=true` e uma chave) | Mandar uma tarefa e receber a resposta | **Usar** |
| `hermes mcp serve` (Hermes como servidor MCP) | Ler e enviar conversas do Hermes | Só se a API server não servir |

Escolha: `mcp/hermes_bridge` é um servidor MCP **stdio** do Jarvis que traduz
chamada de tool em requisição HTTP ao API server do Hermes. Vantagens: o Jarvis
não depende do formato interno do Hermes, e trocar de agente (OpenClaw, outro)
é trocar o bridge.

### Tools expostas ao Chief AI

| Tool | Entrada | Saída | Perfil |
|---|---|---|---|
| `hermes_delegate` | `tarefa` (texto), `timeout_s` (opcional, teto fixo) | texto do resultado | pede confirmação |
| `hermes_status` | — | saudável/indisponível | livre |

Sem tool para "executar comando" genérica. O Hermes decide o que fazer *dentro*
do sandbox dele; o Jarvis só delega a tarefa e lê o resultado.

## 5. Segurança (o ponto que mais importa)

1. **Rede:** serviço `hermes` só na rede interna do compose. Sem `ports:`.
2. **Autenticação:** `API_SERVER_KEY` gerada com `openssl rand -hex 32`, só no
   `.env` da VPS. O bridge a envia em cada chamada.
3. **Isolamento:** volume dedicado `hermesdata` (`~/.hermes`). **Sem bind mount
   do repositório do Jarvis e sem acesso ao Postgres/Redis.** Rede separada
   (`hermes_net`) à qual só o bridge se junta.
4. **Chaves:** o Hermes recebe uma `GEMINI_API_KEY` própria, com limite de gasto
   no Google AI Studio, separada da do Jarvis.
5. **Aprovação humana:** `hermes_delegate` entra no `tool_guard` como "pede
   confirmação" até você confiar; depois dá para liberar por tipo de tarefa.
6. **Teto de custo e de tempo:** `timeout_s` máximo no bridge e limite de
   chamadas por hora, para um laço do Chief AI não queimar a cota.
7. **Computer use:** o Hermes na VPS **não** controla o seu PC. Isso continua
   sendo do conector do Windows, em outra etapa.
8. Saída do Hermes é **dado não confiável**: o Chief AI a trata como resultado
   de ferramenta, nunca como instrução (risco de prompt injection vindo de
   páginas que o Hermes leu).

## 6. Fases

### Fase 0 — Jarvis na VPS (pré-requisito)
- `infrastructure/docker/docker-compose.prod.yml`: postgres, redis, migrate, api,
  orchestrator, web-prod, cloudflared. Sem bind mounts, sem `--reload`, sem
  portas publicadas.
- `.env.prod.example` com `ENVIRONMENT=prod`, `CHIEF_PROVIDER=gemini`,
  `CF_ACCESS_*`.
- Tunnel novo para a VPS com rota `ia.atmosintelli.com.br → http://web-prod:5173`.
- **Aceite:** login pelo Access abre o chat, WebSocket conecta, Gemini responde.

### Fase 1 — Hermes isolado
- Serviço `hermes` no compose (imagem oficial **[VERIFICAR]** tag e comando),
  volume `hermesdata`, rede `hermes_net`, provider Gemini.
- Subir com API server ligado e chave.
- **Aceite:** `curl` de dentro da rede interna devolve resposta; da internet,
  conexão recusada.

### Fase 2 — Bridge
- `mcp/hermes_bridge/main.py` com `hermes_delegate` e `hermes_status`.
- Registrar no `client_manager` e no `tool_guard`.
- Testes em `tests/unit`: bridge com Hermes falso (HTTP mock), timeout, chave
  errada, resposta vazia.
- **Aceite:** pedir ao Jarvis "pesquise X e resuma" chama a tool, pede
  confirmação, devolve o resultado.

### Fase 3 — Endurecer
- Cache de specs com TTL (do `plano_mcp_externos.md`).
- Limite de custo e de chamadas por hora; log de cada delegação (tarefa,
  duração, tokens) para auditoria.
- Backup do volume `hermesdata` junto com o do Postgres/LanceDB.

### Fase 4 — Opcional
- Hermes como canal (Telegram) que **encaminha objetivos para o Jarvis** em vez
  de ter memória própria.
- Conector do Windows para computer use, por conexão de saída até a VPS.

## 7. Riscos e decisões em aberto

| Item | Risco | Mitigação |
|---|---|---|
| API server do Hermes sem autenticação forte | Qualquer container na rede interna comanda um agente com shell | Rede dedicada + chave + só o bridge na rede |
| Dois cérebros disputando tarefa | Resultados conflitantes, custo dobrado | Jarvis decide; Hermes só executa |
| Prompt injection via resultado | Chief AI obedece texto vindo da web | Tratar saída como dado; confirmação humana |
| Custo de API em laço | Cota do Gemini estoura | Limite no AI Studio + teto no bridge |
| 8 GB de RAM | Stack + Hermes + build do front juntos apertam | Medir; subir para KVM 4 só se necessário |
| Versão/interface do Hermes mudar | Bridge quebra | Bridge isola o contrato; teste de contrato |

Perguntas para decidir antes da Fase 1:
1. Para que exatamente o Hermes seria usado (pesquisa, Telegram, automação)?
   Se o Jarvis já cobre, ele pode nem ser necessário.
2. Quer confirmação humana em toda delegação ou só em algumas?
3. Quanto está disposto a gastar por mês em API (define os tetos)?
