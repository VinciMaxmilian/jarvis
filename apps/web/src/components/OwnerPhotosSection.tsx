import { useCallback, useEffect, useRef, useState } from 'react';
import { ImagePlus, Trash2, X } from 'lucide-react';
import { getApiBase } from '../config';

/**
 * Fotos de referência do dono, para a câmera da chamada de voz reconhecê-lo
 * (caixa verde "você"). Mora em Ajustes, não no painel de voz: cadastro é
 * coisa que se faz uma vez, com calma, e não no meio de uma conversa.
 *
 * As fotos ficam no servidor (data/owner/) e o reconhecimento roda lá mesmo,
 * com OpenCV — elas não vão para o Gemini.
 */
export function OwnerPhotosSection() {
  const apiBase = getApiBase();
  const url = `${apiBase}/api/voice/owner-photos`;
  const [fotos, setFotos] = useState<string[]>([]);
  const [enviando, setEnviando] = useState<{ feitas: number; total: number } | null>(null);
  const [rejeitadas, setRejeitadas] = useState<string[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const carregar = useCallback(async () => {
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      setFotos((await r.json()).fotos ?? []);
      setErro(null);
    } catch (e: any) {
      setErro(`Não foi possível carregar as fotos (${e?.message || e}).`);
    }
  }, [url]);

  useEffect(() => { void carregar(); }, [carregar]);

  /** Reduz para no máximo 1280 px: foto de celular tem 4000 px e passa do teto do servidor. */
  const paraDataUrl = async (file: File) => {
    const bmp = await createImageBitmap(file);
    const escala = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * escala);
    c.height = Math.round(bmp.height * escala);
    c.getContext('2d')?.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    return c.toDataURL('image/jpeg', 0.9);
  };

  const enviar = async (files: FileList) => {
    const lista = Array.from(files).filter(f => f.type.startsWith('image/'));
    if (!lista.length) return;
    setRejeitadas([]);
    setErro(null);
    setEnviando({ feitas: 0, total: lista.length });
    const semRosto: string[] = [];
    for (const [i, file] of lista.entries()) {
      try {
        const r = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ data: await paraDataUrl(file) }),
        });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const j = await r.json();
        if (!j.ok) semRosto.push(file.name);
        setFotos(j.fotos ?? []);
      } catch {
        semRosto.push(file.name);
      }
      setEnviando({ feitas: i + 1, total: lista.length });
    }
    setRejeitadas(semRosto);
    setEnviando(null);
  };

  const apagar = async (nome: string) => {
    const r = await fetch(`${url}/${encodeURIComponent(nome)}`, { method: 'DELETE' });
    if (r.ok) setFotos((await r.json()).fotos ?? []);
  };

  const apagarTodas = async () => {
    if (!window.confirm('Apagar todas as fotos de referência? O Jarvis deixa de te reconhecer.')) return;
    const r = await fetch(url, { method: 'DELETE' });
    if (r.ok) setFotos([]);
  };

  return (
    <section className="section">
      <div className="section-head">
        <div>
          <h2 className="section-title">Reconhecimento facial</h2>
          <p className="section-desc">
            Fotos suas para a câmera da chamada de voz te reconhecer (caixa verde). Quanto mais
            variadas — de boné, sem boné, de dia, à noite —, melhor. Ficam só no servidor.
          </p>
        </div>
        <span className="muted tnum" style={{ fontSize: 11 }}>{fotos.length} foto(s)</span>
      </div>

      <div className="card card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {fotos.length > 0 ? (
          <div className="owner-photos-grid">
            {fotos.map(nome => (
              <div key={nome} className="owner-photo">
                <img src={`${url}/${encodeURIComponent(nome)}`} alt="Foto de referência" loading="lazy" />
                <button
                  className="owner-photo-del"
                  onClick={() => void apagar(nome)}
                  aria-label="Apagar esta foto"
                  title="Apagar esta foto"
                >
                  <X />
                </button>
              </div>
            ))}
          </div>
        ) : (
          <p className="muted" style={{ fontSize: 13, margin: 0 }}>
            Nenhuma foto ainda. Sem fotos, a câmera marca todo rosto em azul.
          </p>
        )}

        {enviando && (
          <p className="muted" style={{ fontSize: 12, margin: 0 }} aria-live="polite">
            Enviando {enviando.feitas}/{enviando.total}…
          </p>
        )}
        {rejeitadas.length > 0 && (
          <p style={{ fontSize: 12, margin: 0, color: 'var(--warning, #d97706)' }} aria-live="polite">
            Sem rosto reconhecível, ignorada(s): {rejeitadas.join(', ')}
          </p>
        )}
        {erro && <p style={{ fontSize: 12, margin: 0, color: 'var(--danger)' }}>{erro}</p>}

        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          {fotos.length > 0 && (
            <button className="btn" onClick={() => void apagarTodas()} disabled={!!enviando}>
              <Trash2 /> Apagar todas
            </button>
          )}
          <button className="btn btn-primary" onClick={() => inputRef.current?.click()} disabled={!!enviando}>
            <ImagePlus /> Enviar fotos
          </button>
          <input
            ref={inputRef}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={e => {
              if (e.target.files?.length) void enviar(e.target.files);
              e.target.value = '';
            }}
          />
        </div>
      </div>
    </section>
  );
}
