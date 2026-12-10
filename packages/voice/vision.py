"""Visão da chamada de voz: rostos (local) e objetos (Gemini) no quadro da webcam.

O PWA desenha as caixas por cima da prévia da câmera: azul enquanto analisa,
verde quando o rosto é o do dono, e caixas finas com rótulo para objetos.

Duas fontes, cada uma no que faz melhor:

* **Rostos: OpenCV, local, a cada quadro.** YuNet (`FaceDetectorYN`) acha os
  rostos e SFace (`FaceRecognizerSF`) compara cada um com a foto de referência
  do dono por similaridade de cosseno. Os mesmos modelos que o VideoHighlighter
  usa, mas pela API do OpenCV, sem código daquele projeto (AGPL). Roda em
  dezenas de ms na CPU da VPS, então acompanha o quadro de 2 s, e o rosto do
  dono NÃO sai da máquina para isso.
* **Objetos: Gemini, com intervalo maior.** Devolve caixas (`box_2d`, 0..1000)
  com rótulo em português. É chamada de rede com custo, por isso fica espaçada
  e recua quando a API responde 429.

**Limite honesto.** O "é você" é reconhecimento para a INTERFACE, não
autenticação: uma foto sua na frente da câmera também fica verde. Quem autoriza
acesso continua sendo o Cloudflare Access.
"""

from __future__ import annotations

import asyncio
import base64
import json
import time
from pathlib import Path
from typing import Any, Final

import httpx
import structlog

logger = structlog.get_logger(__name__)

GEMINI_BASE_URL: Final = "https://generativelanguage.googleapis.com/v1beta"

#: `data/` é volume persistente em prod: foto do dono e modelos sobrevivem a rebuild.
OWNER_DIR: Final = Path("./data/owner")
#: Teto de fotos de referência. Várias fotos (de boné, sem boné, à noite...)
#: deixam o reconhecimento bem mais estável que uma só.
MAX_FOTOS_DONO: Final = 30
MODELS_DIR: Final = Path("./data/models")

#: Modelos do opencv_zoo (YuNet: MIT; SFace: Apache-2.0). Baixados uma vez.
_YUNET_URL: Final = (
    "https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/"
    "face_detection_yunet_2023mar.onnx"
)
_SFACE_URL: Final = (
    "https://github.com/opencv/opencv_zoo/raw/main/models/face_recognition_sface/"
    "face_recognition_sface_2021dec.onnx"
)

#: Limiar de cosseno recomendado pelo SFace para "mesma pessoa".
SFACE_LIMIAR: Final = 0.363

MAX_OBJETOS: Final = 8

_PROMPT_OBJETOS: Final = """Você é o sistema de visão do assistente Jarvis.
Liste os objetos mais relevantes visíveis nesta imagem da webcam (no máximo {max}).
NÃO inclua pessoas nem partes do corpo.
Para cada objeto devolva "rotulo" (nome curto em português) e "box_2d"
[ymin, xmin, ymax, xmax] normalizado de 0 a 1000.
Responda apenas o JSON: {{"itens": [...]}}"""


def _split_data_url(data_url: str) -> tuple[str, str]:
    """`data:image/jpeg;base64,XXXX` -> (`image/jpeg`, `XXXX`)."""
    cabecalho, _, dados = data_url.partition(",")
    mime = cabecalho.removeprefix("data:").split(";")[0] or "image/jpeg"
    return mime, dados


# --------------------------------------------------------------------------- #
# Rostos (OpenCV)
# --------------------------------------------------------------------------- #


class Rostos:
    """Detector + reconhecedor carregados uma vez, com a assinatura do dono em cache."""

    def __init__(self) -> None:
        import cv2  # import tardio: a API sobe mesmo sem visão em uso

        self._cv2 = cv2
        yunet = _baixar_modelo(_YUNET_URL)
        sface = _baixar_modelo(_SFACE_URL)
        self._det = cv2.FaceDetectorYN.create(str(yunet), "", (320, 320), 0.8, 0.3, 50)
        self._rec = cv2.FaceRecognizerSF.create(str(sface), "")
        self._dono: list[Any] = []
        self._dono_chave: tuple[tuple[str, float], ...] | None = None

    def _decodificar(self, jpeg: bytes) -> Any:
        import numpy as np

        return self._cv2.imdecode(np.frombuffer(jpeg, np.uint8), self._cv2.IMREAD_COLOR)

    def _rostos(self, img: Any) -> Any:
        h, w = img.shape[:2]
        self._det.setInputSize((w, h))
        _, faces = self._det.detect(img)
        return faces if faces is not None else []

    def _assinatura(self, img: Any, face: Any) -> Any:
        alinhado = self._rec.alignCrop(img, face)
        return self._rec.feature(alinhado)

    def _assinaturas_dono(self) -> list[Any]:
        """Assinaturas de todas as fotos de referência, recalculadas se a pasta mudar."""
        fotos = _fotos_dono()
        chave = tuple((f.name, f.stat().st_mtime) for f in fotos)
        if chave != self._dono_chave:
            assinaturas = []
            for foto in fotos:
                img = self._decodificar(foto.read_bytes())
                faces = self._rostos(img) if img is not None else []
                if len(faces):
                    # O maior rosto da foto é o do dono.
                    maior = max(faces, key=lambda f: f[2] * f[3])
                    assinaturas.append(self._assinatura(img, maior))
                else:
                    logger.warning("voice.vision.foto_dono_sem_rosto", foto=foto.name)
            self._dono = assinaturas
            self._dono_chave = chave
        return self._dono

    def analisar(self, jpeg: bytes) -> list[dict[str, Any]]:
        img = self._decodificar(jpeg)
        if img is None:
            return []
        h, w = img.shape[:2]
        dono = self._assinaturas_dono()
        saida = []
        for face in self._rostos(img):
            x, y, fw, fh = (float(v) for v in face[:4])
            score = None
            if dono:
                # Melhor semelhança contra qualquer foto de referência.
                atual = self._assinatura(img, face)
                score = max(
                    float(
                        self._rec.match(ref, atual, self._cv2.FaceRecognizerSF_FR_COSINE)
                    )
                    for ref in dono
                )
            saida.append(
                {
                    "rotulo": "pessoa",
                    "box": [
                        max(0.0, y / h),
                        max(0.0, x / w),
                        min(1.0, (y + fh) / h),
                        min(1.0, (x + fw) / w),
                    ],
                    "pessoa": True,
                    "e_dono": score is not None and score >= SFACE_LIMIAR,
                    "similaridade": None if score is None else round(score, 3),
                }
            )
        return saida

    def tem_rosto(self, jpeg: bytes) -> bool:
        img = self._decodificar(jpeg)
        return img is not None and len(self._rostos(img)) > 0


def _baixar_modelo(url: str) -> Path:
    destino = MODELS_DIR / url.rsplit("/", 1)[-1]
    if destino.is_file() and destino.stat().st_size > 0:
        return destino
    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    logger.info("voice.vision.baixando_modelo", modelo=destino.name)
    with httpx.Client(follow_redirects=True, timeout=120) as http:
        resp = http.get(url)
        resp.raise_for_status()
    tmp = destino.with_suffix(".part")
    tmp.write_bytes(resp.content)
    tmp.replace(destino)
    return destino


_rostos_singleton: Rostos | None = None
_rostos_lock = asyncio.Lock()


async def rostos() -> Rostos:
    """Carrega o detector na primeira vez (baixa os modelos se preciso), fora do loop."""
    global _rostos_singleton
    async with _rostos_lock:
        if _rostos_singleton is None:
            _rostos_singleton = await asyncio.to_thread(Rostos)
        return _rostos_singleton


async def analisar_rostos(quadro_data_url: str) -> list[dict[str, Any]]:
    _mime, dados = _split_data_url(quadro_data_url)
    det = await rostos()
    return await asyncio.to_thread(det.analisar, base64.b64decode(dados))


def _fotos_dono() -> list[Path]:
    if not OWNER_DIR.is_dir():
        return []
    return sorted(OWNER_DIR.glob("*.jpg"))


async def salvar_foto_dono(data_url: str) -> bool:
    """Acrescenta uma foto de referência do dono. False se não houver rosto nela.

    Passando do teto, a mais antiga sai: o rosto muda (barba, cabelo) e as
    fotos novas representam melhor o dono de hoje.
    """
    _mime, dados = _split_data_url(data_url)
    jpeg = base64.b64decode(dados)
    det = await rostos()
    if not await asyncio.to_thread(det.tem_rosto, jpeg):
        return False
    OWNER_DIR.mkdir(parents=True, exist_ok=True)
    (OWNER_DIR / f"ref_{time.time_ns()}.jpg").write_bytes(jpeg)
    for antiga in _fotos_dono()[:-MAX_FOTOS_DONO]:
        antiga.unlink(missing_ok=True)
    logger.info("voice.vision.foto_dono_salva", bytes=len(jpeg), total=total_fotos_dono())
    return True


def total_fotos_dono() -> int:
    return len(_fotos_dono())


def tem_foto_dono() -> bool:
    return total_fotos_dono() > 0


# --------------------------------------------------------------------------- #
# Objetos (Gemini)
# --------------------------------------------------------------------------- #


def _normalizar_objetos(itens: Any) -> list[dict[str, Any]]:
    """Valida a resposta: caixa com 4 números em 0..1000, convertida para 0..1."""
    saida: list[dict[str, Any]] = []
    if not isinstance(itens, list):
        return saida
    for item in itens[:MAX_OBJETOS]:
        if not isinstance(item, dict):
            continue
        box = item.get("box_2d")
        if (
            not isinstance(box, list)
            or len(box) != 4
            or not all(isinstance(v, (int, float)) for v in box)
        ):
            continue
        ymin, xmin, ymax, xmax = (max(0.0, min(1000.0, float(v))) for v in box)
        if ymax <= ymin or xmax <= xmin:
            continue
        saida.append(
            {
                "rotulo": str(item.get("rotulo") or "objeto")[:40],
                "box": [ymin / 1000, xmin / 1000, ymax / 1000, xmax / 1000],
                "pessoa": False,
                "e_dono": False,
            }
        )
    return saida


async def detectar_objetos(
    quadro_data_url: str,
    *,
    api_key: str,
    model: str,
    timeout: float = 20.0,
) -> list[dict[str, Any]]:
    """Pergunta ao Gemini quais objetos há no quadro e onde. Levanta em erro HTTP."""
    mime, dados = _split_data_url(quadro_data_url)
    corpo = {
        "contents": [
            {
                "role": "user",
                "parts": [
                    {"inlineData": {"mimeType": mime, "data": dados}},
                    {"text": _PROMPT_OBJETOS.format(max=MAX_OBJETOS)},
                ],
            }
        ],
        "generationConfig": {"responseMimeType": "application/json", "temperature": 0.1},
    }
    async with httpx.AsyncClient(timeout=timeout) as http:
        resp = await http.post(
            f"{GEMINI_BASE_URL}/models/{model}:generateContent",
            json=corpo,
            headers={"x-goog-api-key": api_key},
        )
        resp.raise_for_status()
        body = resp.json()
    try:
        texto = body["candidates"][0]["content"]["parts"][0]["text"]
        dados_json = json.loads(texto)
    except (KeyError, IndexError, TypeError, json.JSONDecodeError):
        logger.warning("voice.vision.resposta_invalida")
        return []
    itens = dados_json.get("itens") if isinstance(dados_json, dict) else dados_json
    return _normalizar_objetos(itens)
