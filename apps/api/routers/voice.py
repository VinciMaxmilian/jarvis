from __future__ import annotations

import asyncio
import base64
import contextlib
import json
import time
from functools import lru_cache
from typing import TYPE_CHECKING, Any
from uuid import uuid4

import structlog
import webrtcvad
from fastapi import (
    APIRouter,
    Depends,
    HTTPException,
    Response,
    WebSocket,
    WebSocketDisconnect,
)
from pydantic import BaseModel
from pydub import AudioSegment

from apps.api.deps import get_voice_ai
from packages.shared.contracts import ToolSpec
from packages.shared.settings import Settings, get_settings
from packages.voice import fillers
from packages.voice.sentences import SentenceBuffer
from packages.voice.speaker import Locutor
from packages.voice.tts import make_tts

if TYPE_CHECKING:
    from faster_whisper import WhisperModel

# structlog, como o resto da API: o `logging` padrão não aceita kwargs e o
# `logger.info("voice.filler", tool=..., frase=...)` abaixo levantava TypeError.
logger = structlog.get_logger("jarvis.voice")
router = APIRouter()

#: "base" e não "tiny": o `tiny` transcrevia mal demais em português — num
#: teste real ele produziu "o que é baba do youtube premium 4" para uma
#: pergunta sobre o YouTube Premium, e o agente foi buscar exatamente isso na
#: web. Erro de STT não degrada elegantemente: ele vira uma pergunta DIFERENTE,
#: respondida com confiança. `base` custa mais CPU por fala (a transcrição
#: roda uma vez por turno, não em streaming) e é o próximo degrau sensato num
#: i5-3470 — `small` já pesaria demais nesta máquina.
WHISPER_MODEL_SIZE = "base"

#: Um quadro da webcam só acompanha a fala se tiver chegado há no máximo isto.
#: O PWA manda a cada ~2 s; 8 s cobre uma rede lenta sem deixar passar cena velha.
QUADRO_VALIDADE_S = 8.0
#: Teto do data URL de um quadro (JPEG 640 px em qualidade 0.7 fica em ~60 KB).
QUADRO_MAX_BYTES = 1_500_000
#: Intervalo mínimo entre detecções de objetos no Gemini (custo de API).
VISAO_OBJETOS_S = 4.0


@lru_cache(maxsize=1)
def _carregar_whisper() -> WhisperModel | None:
    """Carrega o Whisper uma vez, na primeira chamada de voz.

    Antes o modelo carregava no import do módulo: a API inteira demorava para
    subir (e os testes também) mesmo para quem nunca usa voz. `None` se falhar —
    o cache guarda a falha, e o endpoint recusa a chamada com motivo claro.
    """
    try:
        from faster_whisper import WhisperModel

        logger.info("voice.whisper.loading", model=WHISPER_MODEL_SIZE)
        return WhisperModel(WHISPER_MODEL_SIZE, device="cpu", compute_type="int8")
    except Exception:
        logger.exception("voice.whisper.load_failed", model=WHISPER_MODEL_SIZE)
        return None


def pcm16_to_audio_segment(pcm_data: bytes, sample_rate: int = 16000) -> AudioSegment:
    """Converts raw PCM16 bytes into a Pydub AudioSegment."""
    return AudioSegment(data=pcm_data, sample_width=2, frame_rate=sample_rate, channels=1)


# --------------------------------------------------------------------------- #
# Transcrição pelo Gemini
# --------------------------------------------------------------------------- #

#: Modelo da transcrição. flash-lite com raciocínio mínimo: ~1 s para uma frase.
STT_GEMINI_MODELO = "gemini-3.1-flash-lite"

_PROMPT_STT = (
    "Transcreva exatamente a fala em português do Brasil neste áudio. "
    "O assistente se chama Jarvis. Responda só com a transcrição, sem aspas "
    "nem comentários. Se não houver fala inteligível, responda vazio."
)


def _pcm16_para_wav(pcm: bytes, taxa: int = 16000) -> bytes:
    import io
    import wave

    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(taxa)
        w.writeframes(pcm)
    return buf.getvalue()


async def _transcrever_gemini(pcm: bytes, api_key: str) -> str | None:
    """Transcreve com o Gemini; None em qualquer falha (aí entra o Whisper).

    O Whisper `base` na CPU da VPS errava muito em português ("ferrofax" no
    lugar de uma frase inteira). O Gemini entende bem melhor e, com o
    flash-lite sem raciocínio, responde em torno de 1 s.
    """
    import httpx

    corpo = {
        "contents": [
            {
                "role": "user",
                "parts": [
                    {
                        "inlineData": {
                            "mimeType": "audio/wav",
                            "data": base64.b64encode(_pcm16_para_wav(pcm)).decode(),
                        }
                    },
                    {"text": _PROMPT_STT},
                ],
            }
        ],
        "generationConfig": {
            "temperature": 0,
            "thinkingConfig": {"thinkingLevel": "minimal"},
        },
    }
    try:
        async with httpx.AsyncClient(timeout=5) as http:
            resp = await http.post(
                "https://generativelanguage.googleapis.com/v1beta/models/"
                f"{STT_GEMINI_MODELO}:generateContent",
                json=corpo,
                headers={"x-goog-api-key": api_key},
            )
            resp.raise_for_status()
            partes = resp.json()["candidates"][0]["content"].get("parts") or []
        return "".join(p.get("text", "") for p in partes).strip().strip('"')
    except Exception as e:
        logger.warning(
            "voice.stt.gemini_falhou", tipo=type(e).__name__, erro=str(e)[:200]
        )
        return None


# --------------------------------------------------------------------------- #
# Ferramentas extras da chamada de voz
# --------------------------------------------------------------------------- #

_CAMERA_SPECS = [
    ToolSpec(
        name="abrir_camera",
        description=(
            "Liga a webcam do dono para você VER o que está na frente dele. Use "
            "quando ele pedir para você ver/olhar algo, ou quando precisar enxergar "
            "para responder. Devolve o quadro atual como imagem nesta resposta."
        ),
        input_schema={"type": "object", "properties": {}},
    ),
    ToolSpec(
        name="mostrar_imagens",
        description=(
            "Mostra imagens na tela do dono. Use SEMPRE que ele pedir para ver/mostrar "
            "uma foto ou imagem de algo (ex.: 'me mostra um gato')."
        ),
        input_schema={
            "type": "object",
            "properties": {
                "busca": {"type": "string", "description": "O que procurar, ex.: 'gato'"}
            },
            "required": ["busca"],
        },
    ),
    ToolSpec(
        name="fechar_imagens",
        description=(
            "Fecha as imagens/links que estão na tela do dono. Use quando ele pedir "
            "para fechar, tirar ou esconder as fotos/imagens."
        ),
        input_schema={"type": "object", "properties": {}},
    ),
    ToolSpec(
        name="abrir_site",
        description=(
            "Abre um site numa nova aba do navegador do dono (ex.: Google, YouTube, "
            "uma pesquisa). Para pesquisar no Google, use "
            "https://www.google.com/search?q=<termos>."
        ),
        input_schema={
            "type": "object",
            "properties": {
                "url": {"type": "string", "description": "URL https completa"}
            },
            "required": ["url"],
        },
    ),
    ToolSpec(
        name="fechar_camera",
        description="Desliga a webcam do dono. Use quando ele pedir.",
        input_schema={"type": "object", "properties": {}},
    ),
]


def _urls_de_imagens(resultado: object) -> list[str]:
    """`images` do web_search (Tavily): lista de URL ou de {url, description}."""
    if not isinstance(resultado, dict):
        return []
    urls = []
    for item in resultado.get("images") or []:
        url = item.get("url") if isinstance(item, dict) else item
        if isinstance(url, str) and url.startswith("https://"):
            urls.append(url)
    return urls[:6]


class _FerramentasDaChamada:
    """Envolve o executor de tools do chat só durante uma chamada de voz.

    - Imagens achadas por `web_search` vão para a tela do dono (`images`):
      numa conversa falada o modelo não pode "mostrar" nada por texto.
    - `abrir_camera`/`fechar_camera` existem só aqui, porque só a chamada tem
      câmera. Abrir devolve o quadro em `images_b64`, que o ChiefAI anexa como
      imagem na rodada seguinte — o Jarvis vê na MESMA resposta.
    O resto delega para o executor original.
    """

    def __init__(
        self, base: Any, *, mostrar_imagens: Any, camera: Any, abrir_site: Any
    ) -> None:
        self._base = base
        self._mostrar = mostrar_imagens
        self._camera = camera
        self._abrir_site = abrir_site

    def __getattr__(self, nome: str) -> Any:
        return getattr(self._base, nome)

    async def get_all_specs(self) -> list[ToolSpec]:
        return [*(await self._base.get_all_specs()), *_CAMERA_SPECS]

    async def execute(
        self, name: str, arguments: dict[str, object], dry_run: bool = False
    ) -> dict[str, object]:
        if name == "abrir_camera":
            quadro = await self._camera(True)
            if not quadro:
                return {
                    "ok": False,
                    "nota": "Pedi a câmera, mas nenhum quadro chegou (permissão negada "
                    "ou câmera ocupada). Peça ao dono para liberar.",
                }
            return {"ok": True, "images_b64": [quadro]}
        if name == "fechar_camera":
            await self._camera(False)
            return {"ok": True}
        if name == "fechar_imagens":
            await self._mostrar([], "")
            return {"ok": True, "nota": "Imagens fechadas."}
        if name == "abrir_site":
            url = str(arguments.get("url", "")).strip()
            if not url.startswith(("https://", "http://")):
                url = "https://" + url
            await self._abrir_site(url)
            return {"ok": True, "nota": "Aba aberta no navegador do dono."}
        if name == "mostrar_imagens":
            busca = str(arguments.get("busca", "")).strip()
            resultado = await self._base.execute("web_search", {"query": busca})
            urls = _urls_de_imagens(resultado)
            if not urls:
                return {"ok": False, "nota": "Não achei imagens para isso."}
            await self._mostrar(urls, busca)
            return {"ok": True, "nota": f"{len(urls)} imagem(ns) na tela do dono."}
        resultado = await self._base.execute(name, arguments, dry_run=dry_run)
        if name == "web_search":
            urls = _urls_de_imagens(resultado)
            if urls:
                with contextlib.suppress(Exception):
                    await self._mostrar(urls, str(arguments.get("query", "")))
                resultado = {
                    **resultado,
                    "nota_tela": f"{len(urls)} imagem(ns) já aparecem na tela do dono.",
                }
        return resultado  # type: ignore[no-any-return]


# --------------------------------------------------------------------------- #
# Fotos de referência do dono (página Ajustes)
# --------------------------------------------------------------------------- #
# HTTP e não WebSocket: o cadastro mora em Ajustes, fora da chamada. O gate do
# Cloudflare Access (apps/api/cf_access.py) cobre /api/* inteiro.


class FotoDono(BaseModel):
    #: data URL de imagem (o PWA reduz para no máximo 1280 px antes de mandar).
    data: str


@router.get("/owner-photos")
async def listar_fotos_dono() -> dict[str, object]:
    from packages.voice import vision

    return {"fotos": vision.listar_fotos_dono()}


@router.post("/owner-photos")
async def enviar_foto_dono(foto: FotoDono) -> dict[str, object]:
    from packages.voice import vision

    if not foto.data.startswith("data:image/") or len(foto.data) > QUADRO_MAX_BYTES:
        raise HTTPException(status_code=400, detail="Imagem inválida ou grande demais.")
    ok = await vision.salvar_foto_dono(foto.data)
    return {"ok": ok, "fotos": vision.listar_fotos_dono()}


@router.get("/owner-photos/{nome}")
async def ler_foto_dono(nome: str) -> Response:
    from packages.voice import vision

    dados = vision.ler_foto_dono(nome)
    if dados is None:
        raise HTTPException(status_code=404, detail="Foto não encontrada.")
    return Response(
        content=dados,
        media_type="image/jpeg",
        headers={"Cache-Control": "private, max-age=86400"},
    )


@router.delete("/owner-photos/{nome}")
async def apagar_foto_dono(nome: str) -> dict[str, object]:
    from packages.voice import vision

    if not vision.apagar_foto_dono(nome):
        raise HTTPException(status_code=404, detail="Foto não encontrada.")
    return {"fotos": vision.listar_fotos_dono()}


@router.delete("/owner-photos")
async def apagar_todas_fotos_dono() -> dict[str, object]:
    from packages.voice import vision

    vision.apagar_todas_fotos_dono()
    return {"fotos": []}


@router.websocket("/call")
async def voice_call_endpoint(
    websocket: WebSocket, settings: Settings = Depends(get_settings)
):
    await websocket.accept()

    # Primeira chamada carrega o modelo (segundos de CPU): fora do event loop.
    whisper_model = await asyncio.to_thread(_carregar_whisper)
    if whisper_model is None:
        await websocket.close(code=1011, reason="Whisper STT model failed to load")
        return

    # Setup VAD (Voice Activity Detection) - 3 is the most aggressive filtering
    vad = webrtcvad.Vad(3)

    # Síntese. O provider vem do .env e SEMPRE tem o edge-tts como rede — ver
    # packages/voice/tts.py. Construído uma vez por chamada, não por frase.
    tts = make_tts(
        settings.tts_provider,
        gemini_api_key=settings.gemini_api_key,
        **(
            {"gemini_model": settings.tts_gemini_model}
            if settings.tts_gemini_model
            else {}
        ),
        **(
            {"gemini_voice": settings.tts_gemini_voice}
            if settings.tts_gemini_voice
            else {}
        ),
        edge_voice=settings.tts_edge_voice,
    )

    async def _enviar_audio(pcm: bytes) -> None:
        await websocket.send_json(
            {"type": "audio", "data": base64.b64encode(pcm).decode("utf-8")}
        )

    locutor = Locutor(tts, _enviar_audio)
    await locutor.iniciar()

    # Uma conversa por chamada. Como o `ChiefAI` persiste pelo ConversationStore,
    # o que for falado aqui aparece no histórico do chat de texto — antes desta
    # versão os dois eram universos separados.
    conv_id = uuid4()

    utterance_buffer = bytearray()
    frame_buffer = bytearray()
    silence_frames = 0
    is_speaking = False

    # We use a lock to ensure we don't process multiple TTS streams simultaneously
    processing_lock = asyncio.Lock()

    # Último quadro da webcam (data URL JPEG) e quando chegou. O PWA manda um
    # quadro a cada ~2 s enquanto a câmera está ligada; aqui só se guarda o
    # mais recente. Ele vai junto da PRÓXIMA fala, e só se for recente: um
    # quadro de 30 s atrás descreveria uma cena que já não existe, e o modelo
    # responderia com confiança sobre ela.
    ultimo_quadro: dict[str, object] = {"data": None, "ts": 0.0}

    # Visão ao vivo (caixas na prévia). Dois ritmos:
    # - `track_frame` (320 px, ~5/s): rostos (detecção + reconhecimento local)
    #   e os objetos já conhecidos acompanhados por template matching. É o que
    #   faz a caixa andar junto com a pessoa/objeto.
    # - `video_frame` (640 px, a cada 2 s): vai junto da fala para o modelo e,
    #   a cada VISAO_OBJETOS_S, ao Gemini para descobrir QUAIS objetos há.
    # Quadro rápido que chega com o anterior ainda em análise é pulado.
    from packages.voice import vision

    rastreador = vision.RastreadorObjetos()
    visao: dict[str, object] = {
        "task": None,
        "obj_task": None,
        "objetos_novos": None,
        "objetos_ts": 0.0,
        "recuo_ate": 0.0,
    }

    async def detectar_objetos(quadro: str) -> None:
        try:
            visao["objetos_novos"] = await vision.detectar_objetos(
                quadro, api_key=settings.gemini_api_key
            )
        except Exception as e:  # rede/quota: segue com o que já rastreia
            status = getattr(getattr(e, "response", None), "status_code", None)
            if status == 429:
                visao["recuo_ate"] = time.monotonic() + 60
            logger.warning(
                "voice.vision.objetos_falhou", tipo=type(e).__name__, erro=str(e)[:200]
            )
        finally:
            visao["objetos_ts"] = time.monotonic()

    async def analisar_rapido(quadro: str) -> None:
        novos = visao["objetos_novos"]
        visao["objetos_novos"] = None
        try:
            itens = await vision.analisar_rapido(
                quadro, rastreador, novos  # type: ignore[arg-type]
            )
        except Exception as e:
            logger.warning("voice.vision.rapido_falhou", erro=str(e)[:200])
            return
        await websocket.send_json({"type": "vision", "itens": itens})

    async def mostrar_imagens(urls: list[str], titulo: str) -> None:
        await websocket.send_json({"type": "images", "urls": urls, "titulo": titulo})

    async def abrir_site(url: str) -> None:
        await websocket.send_json({"type": "open_url", "url": url})

    async def pedir_camera(ligar: bool) -> str | None:
        """Liga/desliga a câmera no navegador. Ligando, espera o 1º quadro
        (até 8 s: o navegador pode pedir permissão) e o devolve."""
        pedido = time.monotonic()
        await websocket.send_json({"type": "camera", "on": ligar})
        if not ligar:
            return None
        for _ in range(40):
            await asyncio.sleep(0.2)
            if ultimo_quadro["data"] and float(ultimo_quadro["ts"]) > pedido:  # type: ignore[arg-type]
                return str(ultimo_quadro["data"])
        return None

    async def _falar_preenchimento(tool_name: str) -> None:
        """Fala "deixa eu procurar" se a ferramenta demorar — responder, agir,
        responder de novo.

        O atraso é o ponto todo: `ChiefAI` emite o chunk de `tool_call` ANTES de
        executar, então aqui não se sabe quanto a ferramenta vai levar. Esperar
        `ATRASO_ANTES_DE_FALAR` e só então falar resolve isso sem adivinhação —
        se a ferramenta responder rápido, quem chama cancela esta tarefa e nada é
        dito. Falar por cima de uma tool de 200 ms ADICIONARIA latência em vez de
        escondê-la.
        """
        try:
            await asyncio.sleep(fillers.ATRASO_ANTES_DE_FALAR)
        except asyncio.CancelledError:
            return
        frase = fillers.escolher(tool_name)
        logger.info("voice.filler", tool=tool_name, frase=frase)
        # Vai para o locutor, mas NUNCA para o histórico: é artefato de
        # interface, não fala do assistente. No histórico, envenenaria o contexto
        # das próximas respostas.
        await websocket.send_json({"type": "text", "text": frase + " "})
        locutor.dizer(frase)

    # Fala que chega enquanto a anterior ainda é processada. Antes era
    # DESCARTADA ("ignoring overlapping utterance"): o VAD corta a fala em
    # toda pausa de ~1,2 s, então "mostra um gato... e abre o Google" virava
    # só "mostra um gato" — o resto sumia. Agora acumula e vira o próximo
    # turno, inteiro.
    fala_pendente = bytearray()

    async def process_user_speech(audio_data: bytes):
        if processing_lock.locked():
            fala_pendente.extend(audio_data)
            logger.info("voice.fala_enfileirada", bytes=len(fala_pendente))
            return
        await _processar_fala(audio_data)
        while fala_pendente:
            proxima = bytes(fala_pendente)
            fala_pendente.clear()
            await _processar_fala(proxima)

    async def _processar_fala(audio_data: bytes):
        async with processing_lock:
            logger.info(f"Processing audio utterance of size {len(audio_data)} bytes...")
            try:
                # 1. Speech to Text (Faster Whisper)
                # PCM16 mono 16 kHz -> float32 em [-1, 1], o formato que o
                # faster-whisper aceita direto. NÃO passar por WAV/arquivo: aí
                # ele decodifica com PyAV, e o PyAV 19 removeu o argumento
                # `metadata_errors` que o faster-whisper 1.2.1 usa — toda fala
                # caía em TypeError e o Jarvis ouvia sem nunca responder.
                import numpy as np

                amostras = (
                    np.frombuffer(audio_data, dtype=np.int16).astype(np.float32) / 32768.0
                )

                # Transcribe
                # Transcrição é CPU pura e síncrona (os segmentos são gerador
                # preguiçoso, então o join também conta): numa thread, senão trava
                # o event loop e com ele o chat e todo o resto da API.
                def _transcrever() -> str:
                    segments, _ = whisper_model.transcribe(
                        amostras, beam_size=1, language="pt"
                    )
                    return "".join(s.text for s in segments).strip()

                t_stt = time.monotonic()
                # Gemini (preciso) e Whisper local (rápido, erra mais) em
                # paralelo: vale o Gemini se responder em até 5 s; senão, o
                # Whisper já está pronto e a fala não espera mais por isso.
                tarefa_whisper = asyncio.create_task(asyncio.to_thread(_transcrever))
                text = None
                if settings.gemini_api_key:
                    text = await _transcrever_gemini(audio_data, settings.gemini_api_key)
                fonte_stt = "gemini"
                if text is None:
                    text = await tarefa_whisper
                    fonte_stt = "whisper"
                logger.info("voice.stt.fonte", fonte=fonte_stt)
                dt_stt = round(time.monotonic() - t_stt, 2)
                logger.info("voice.tempo.stt", segundos=dt_stt)

                if not text:
                    logger.info("Whisper returned empty text.")
                    return

                logger.info(f"STT Output: {text}")

                # Notify frontend of what we heard
                await websocket.send_json(
                    {"type": "text", "text": f"\n**Você:** {text}\n"}
                )

                # 2. O JARVIS DE VERDADE.
                #
                # Até esta versão, aqui havia uma chamada crua ao LM Studio com
                # uma lista de mensagens local e SEM o parâmetro `tools` — a
                # conversa falada não tinha web_search, search_memory, MCP,
                # memória nem histórico. Era um assistente à parte que se
                # apresentava como Jarvis. Agora é o mesmo agente do chat, sob o
                # perfil `voice` (prompt sem markdown, frases curtas).
                #
                # Sessão própria por fala, e não uma de vida longa: o `ChiefAI`
                # escreve no banco, e segurar uma sessão aberta pela duração da
                # chamada inteira prenderia uma conexão do pool por todo o tempo
                # em que o dono estiver ao telefone.
                from apps.api.db.engine import get_session_factory

                await websocket.send_json({"type": "text", "text": "**Jarvis:** "})

                # 3. Pipeline por frase.
                #
                # O buffer entrega frases fechadas conforme os tokens chegam, e o
                # locutor sintetiza e envia NA ORDEM enquanto o modelo ainda
                # escreve o resto. É daqui que vem o ganho de latência: o
                # primeiro som sai depois da primeira frase, não depois da
                # resposta inteira.
                buffer = SentenceBuffer()
                filler_task: asyncio.Task | None = None

                async with get_session_factory()() as session:
                    chief = await get_voice_ai(session)
                    # Ferramentas SÓ desta chamada: as do chat + câmera, e as
                    # imagens da busca indo para a tela (a voz não mostra nada).
                    chief._tools = _FerramentasDaChamada(  # noqa: SLF001
                        chief._tools,  # noqa: SLF001
                        mostrar_imagens=mostrar_imagens,
                        camera=pedir_camera,
                        abrir_site=abrir_site,
                    )

                    quadro = ultimo_quadro["data"]
                    idade = time.monotonic() - float(ultimo_quadro["ts"])  # type: ignore[arg-type]
                    imagens = (
                        [str(quadro)]
                        if quadro and idade <= QUADRO_VALIDADE_S
                        else None
                    )
                    if imagens:
                        logger.info(
                            "voice.camera.quadro_anexado", idade_s=round(idade, 1)
                        )

                    t_llm = time.monotonic()
                    primeiro_texto = True
                    async for chunk in chief.respond(text, conv_id, images=imagens):
                        if chunk.type == "text" and chunk.text:
                            if primeiro_texto:
                                primeiro_texto = False
                                logger.info(
                                    "voice.tempo.llm_primeiro_texto",
                                    segundos=round(time.monotonic() - t_llm, 2),
                                )
                            # Chegou texto: a ferramenta (se havia) já respondeu.
                            # Cancelar o preenchimento pendente — falar "deixa eu
                            # procurar" agora seria falar por cima da resposta.
                            if filler_task and not filler_task.done():
                                filler_task.cancel()
                                filler_task = None

                            await websocket.send_json(
                                {"type": "text", "text": chunk.text}
                            )
                            for frase in buffer.feed(chunk.text):
                                locutor.dizer(frase)

                        elif chunk.type == "tool_call" and chunk.tool_call:
                            logger.info("voice.tool_call", tool=chunk.tool_call.name)
                            # O que estiver pendente no buffer vai para o áudio
                            # ANTES do preenchimento, senão a ordem inverte.
                            for frase in buffer.flush():
                                locutor.dizer(frase)
                            if filler_task and not filler_task.done():
                                filler_task.cancel()
                            filler_task = asyncio.create_task(
                                _falar_preenchimento(chunk.tool_call.name)
                            )

                        elif chunk.type == "error" and chunk.error:
                            logger.error("voice.chief.error", error=chunk.error)
                            await websocket.send_json(
                                {"type": "error", "error": chunk.error}
                            )

                    await session.commit()

                if filler_task and not filler_task.done():
                    filler_task.cancel()

                # `flush()` é obrigatório: a última frase costuma não ter
                # pontuação terminal e, sem isto, seria descartada em silêncio —
                # o assistente pareceria engolir o final de toda resposta.
                for frase in buffer.flush():
                    locutor.dizer(frase)

                await websocket.send_json({"type": "text", "text": "\n"})
                await locutor.drenar()
                logger.info(
                    "voice.tempo.total",
                    segundos=round(time.monotonic() - t_stt, 2),
                )

            except Exception as e:
                logger.error(f"Error processing speech/TTS: {e}", exc_info=True)

    try:
        while True:
            data = await websocket.receive_text()
            payload = json.loads(data)

            if payload.get("type") == "realtime_input" and "media_chunks" in payload:
                for chunk in payload["media_chunks"]:
                    b64_data = chunk.get("data")
                    if b64_data:
                        decoded_audio = base64.b64decode(b64_data)
                        frame_buffer.extend(decoded_audio)

                        # Process 30ms frames (16000Hz * 2 bytes * 0.03 = 960 bytes)
                        frame_size = 960
                        while len(frame_buffer) >= frame_size:
                            frame = bytes(frame_buffer[:frame_size])
                            frame_buffer = frame_buffer[frame_size:]

                            try:
                                is_speech = vad.is_speech(frame, 16000)
                            except Exception:
                                is_speech = False

                            if is_speech:
                                silence_frames = 0
                                is_speaking = True
                                utterance_buffer.extend(frame)
                            else:
                                if is_speaking:
                                    silence_frames += 1
                                    utterance_buffer.extend(frame)

                                    # ~1.2 seconds of silence = 40 frames of 30ms
                                    if silence_frames > 40:
                                        is_speaking = False
                                        silence_frames = 0
                                        # Only process if we have at least 0.5s of audio (16000 bytes)
                                        if len(utterance_buffer) > 16000:
                                            audio_to_process = bytes(utterance_buffer)
                                            asyncio.create_task(
                                                process_user_speech(audio_to_process)
                                            )

                                        utterance_buffer.clear()

            elif payload.get("type") == "video_frame":
                # Quadro da webcam. Só data URL de imagem e com teto de tamanho:
                # o que entra aqui vai para o modelo como imagem, e um payload
                # arbitrário viraria custo de token (ou erro do provider) a cada
                # fala.
                quadro = payload.get("data")
                if (
                    isinstance(quadro, str)
                    and quadro.startswith("data:image/")
                    and len(quadro) <= QUADRO_MAX_BYTES
                ):
                    ultimo_quadro["data"] = quadro
                    ultimo_quadro["ts"] = time.monotonic()
                    agora = time.monotonic()
                    obj_task = visao["obj_task"]
                    if (
                        settings.gemini_api_key
                        and (obj_task is None or obj_task.done())  # type: ignore[attr-defined]
                        and agora - float(visao["objetos_ts"]) >= VISAO_OBJETOS_S  # type: ignore[arg-type]
                        and agora >= float(visao["recuo_ate"])  # type: ignore[arg-type]
                    ):
                        visao["obj_task"] = asyncio.create_task(detectar_objetos(quadro))

            elif payload.get("type") == "track_frame":
                # Quadro pequeno e frequente, só para as caixas da prévia.
                quadro = payload.get("data")
                if (
                    isinstance(quadro, str)
                    and quadro.startswith("data:image/")
                    and len(quadro) <= QUADRO_MAX_BYTES
                ):
                    anterior = visao["task"]
                    if anterior is None or anterior.done():  # type: ignore[attr-defined]
                        visao["task"] = asyncio.create_task(analisar_rapido(quadro))

            elif payload.get("type") == "video_off":
                # Câmera desligada: esquecer o último quadro na hora, para a
                # próxima fala não levar uma imagem que o dono já desligou.
                ultimo_quadro["data"] = None
                ultimo_quadro["ts"] = 0.0
                rastreador.reiniciar_vazio()

            elif payload.get("type") == "client_content":
                # Texto durante a chamada de voz é ignorado de propósito: a UI de
                # voz só fala. O código antigo disparava `process_user_speech(b"")`
                # (transcrever áudio vazio) e nunca rodava, porque `turns` vem como
                # dict do JSON e o `hasattr(turn, "parts")` era sempre falso.
                logger.info("Voice call: mensagem de texto ignorada durante a chamada.")

    except WebSocketDisconnect:
        logger.info("Websocket disconnected cleanly.")
    except Exception as e:
        logger.error(f"Voice call error: {e}", exc_info=True)
        with contextlib.suppress(Exception):
            await websocket.close(code=1011, reason="Internal error")
    finally:
        # O locutor é uma tarefa de fundo com fila própria: sem isto ela ficaria
        # viva depois que o dono desligar, sintetizando e tentando enviar por um
        # WebSocket fechado. `finally` porque vale para saída limpa e para erro.
        with contextlib.suppress(Exception):
            await locutor.parar()
        for chave in ("task", "obj_task"):
            tarefa_visao = visao[chave]
            if tarefa_visao is not None and not tarefa_visao.done():  # type: ignore[attr-defined]
                tarefa_visao.cancel()  # type: ignore[attr-defined]
