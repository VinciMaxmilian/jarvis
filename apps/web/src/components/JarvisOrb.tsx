import { useEffect, useRef } from 'react';

/**
 * Orbe holográfico da chamada de voz, inspirado no núcleo do J.A.R.V.I.S. dos
 * filmes: uma esfera feita de estilhaços de luz em órbitas inclinadas, com um
 * núcleo brilhante no centro. Em azul, no lugar do laranja do original.
 *
 * Por que canvas e não SVG: são ~700 traços se movendo em pseudo-3D com rastro.
 * Em SVG isso seriam 700 nós de DOM recalculados a cada quadro; no canvas é um
 * laço de desenho, e o rastro sai de graça apagando o quadro anterior só em
 * parte (`destination-out`), sem perder a transparência do painel.
 *
 * O estado da chamada muda só o RITMO e a ENERGIA, nunca a forma: ouvindo, as
 * órbitas giram devagar e o núcleo respira; falando, tudo acelera, brilha mais
 * e o núcleo pulsa rápido. Com `prefers-reduced-motion` desenha um quadro
 * parado, legível, e não anima.
 */

type Particula = {
  anel: number; // índice do plano orbital
  r: number; // raio relativo (0..1)
  fase: number; // ângulo na órbita
  vel: number; // rad/s base
  tam: number; // espessura do traço
  matiz: number; // 190..220
};

type Plano = { ux: number; uy: number; uz: number; vx: number; vy: number; vz: number };

const N_PARTICULAS = 700;
const N_PLANOS = 9;

function criarPlanos(): Plano[] {
  // Planos espalhados em inclinações diferentes, como as "cascas" do orbe do
  // filme. A base (u, v) de cada plano vem de duas rotações de um círculo
  // no plano XY.
  return Array.from({ length: N_PLANOS }, (_, i) => {
    const inc = (i / N_PLANOS) * Math.PI + (Math.random() - 0.5) * 0.4;
    const nodo = Math.random() * Math.PI * 2;
    const cI = Math.cos(inc), sI = Math.sin(inc);
    const cN = Math.cos(nodo), sN = Math.sin(nodo);
    return {
      ux: cN, uy: sN, uz: 0,
      vx: -sN * cI, vy: cN * cI, vz: sI,
    };
  });
}

function criarParticulas(): Particula[] {
  return Array.from({ length: N_PARTICULAS }, () => {
    // 70% nas cascas externas (é o que dá a silhueta de esfera), o resto
    // espalhado por dentro, mais denso perto do núcleo.
    const externa = Math.random() < 0.7;
    // Cascas externas em três raios fixos (com pouca variação): é isso que
    // desenha os anéis nítidos do orbe, em vez de uma nuvem uniforme.
    const cascas = [0.78, 0.9, 1.0];
    const r = externa
      ? cascas[Math.floor(Math.random() * cascas.length)] + (Math.random() - 0.5) * 0.04
      : 0.18 + Math.pow(Math.random(), 1.6) * 0.55;
    return {
      anel: Math.floor(Math.random() * N_PLANOS),
      r,
      fase: Math.random() * Math.PI * 2,
      vel: (0.25 + Math.random() * 0.9) * (Math.random() < 0.5 ? 1 : -1) / (0.6 + r),
      tam: 0.6 + Math.random() * 1.6,
      matiz: 190 + Math.random() * 30,
    };
  });
}

export function JarvisOrb({ falando }: { falando: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const falandoRef = useRef(falando);
  falandoRef.current = falando;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const planos = criarPlanos();
    const particulas = criarParticulas();
    const reduzido = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

    let largura = 0;
    let dpr = 1;
    const ajustar = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      largura = canvas.clientWidth;
      canvas.width = Math.round(largura * dpr);
      canvas.height = Math.round(largura * dpr);
    };
    ajustar();
    const ro = new ResizeObserver(ajustar);
    ro.observe(canvas);

    let energia = falandoRef.current ? 1 : 0; // suavizada entre os estados
    let giroGlobal = 0;
    let t = 0;
    let ultimo = performance.now();
    let raf = 0;

    const desenhar = (agora: number) => {
      const dt = Math.min((agora - ultimo) / 1000, 0.05);
      ultimo = agora;
      t += dt;

      const alvo = falandoRef.current ? 1 : 0;
      energia += (alvo - energia) * Math.min(dt * 3, 1);
      const ritmo = 0.55 + energia * 1.6;

      const W = canvas.width;
      const cx = W / 2;
      const R = W * 0.36;

      // Rastro: apaga o quadro anterior só em parte. `destination-out` mantém o
      // fundo transparente (o painel aparece por trás) em vez de pintar preto.
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = `rgba(0,0,0,${reduzido ? 1 : 0.28})`;
      ctx.fillRect(0, 0, W, W);
      ctx.globalCompositeOperation = 'lighter';

      giroGlobal += dt * 0.18 * ritmo;
      const cG = Math.cos(giroGlobal), sG = Math.sin(giroGlobal);
      const incl = 0.35; // leve inclinação de câmera, para ver o volume
      const cT = Math.cos(incl), sT = Math.sin(incl);

      const projetar = (x: number, y: number, z: number) => {
        // giro em Y, depois inclinação em X, depois perspectiva fraca
        const x1 = x * cG + z * sG;
        const z1 = -x * sG + z * cG;
        const y2 = y * cT - z1 * sT;
        const z2 = y * sT + z1 * cT;
        const f = 1 / (1 + z2 / (R * 4));
        return { x: cx + x1 * f, y: cx + y2 * f, z: z2, f };
      };

      const pos = (p: Particula, fase: number) => {
        const pl = planos[p.anel];
        const c = Math.cos(fase), s = Math.sin(fase);
        const rr = p.r * R;
        return projetar(
          rr * (c * pl.ux + s * pl.vx),
          rr * (c * pl.uy + s * pl.vy),
          rr * (c * pl.uz + s * pl.vz),
        );
      };

      // Halo de fundo
      const halo = ctx.createRadialGradient(cx, cx, R * 0.1, cx, cx, R * 1.35);
      halo.addColorStop(0, `rgba(56,189,248,${0.10 + energia * 0.08})`);
      halo.addColorStop(1, 'rgba(56,189,248,0)');
      ctx.fillStyle = halo;
      ctx.fillRect(0, 0, W, W);

      // Estilhaços em órbita
      ctx.lineCap = 'round';
      for (const p of particulas) {
        const passo = p.vel * ritmo * dt;
        if (!reduzido) p.fase += passo;
        // traço do ponto atual até um pouco atrás: estilhaço com rastro próprio
        const rastro = Math.max(Math.abs(passo) * 6, 0.05) * Math.sign(p.vel || 1);
        const a = pos(p, p.fase - rastro);
        const b = pos(p, p.fase);
        const frente = (1 - b.z / R) / 2; // 0 atrás, 1 na frente
        const cintila = 0.75 + 0.25 * Math.sin(t * 9 + p.fase * 7);
        const alpha = (0.15 + frente * 0.6) * cintila * (0.65 + energia * 0.25);
        const luz = 50 + frente * 18 + energia * 4;
        ctx.strokeStyle = `hsla(${p.matiz},100%,${luz}%,${Math.min(alpha, 1)})`;
        ctx.lineWidth = p.tam * b.f * dpr * (0.8 + frente * 0.6);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }

      // Núcleo: respira ouvindo, pulsa falando
      const pulso = falandoRef.current
        ? 0.75 + 0.25 * Math.sin(t * 11) * Math.sin(t * 3.7)
        : 0.8 + 0.2 * Math.sin(t * 2.2);
      const rn = R * (0.2 + energia * 0.06) * pulso;
      const nucleo = ctx.createRadialGradient(cx, cx, 0, cx, cx, rn * 2.2);
      nucleo.addColorStop(0, 'rgba(255,255,255,0.95)');
      nucleo.addColorStop(0.18, 'rgba(186,230,253,0.9)');
      nucleo.addColorStop(0.45, `rgba(56,189,248,${0.45 + energia * 0.25})`);
      nucleo.addColorStop(1, 'rgba(14,165,233,0)');
      ctx.fillStyle = nucleo;
      ctx.beginPath();
      ctx.arc(cx, cx, rn * 2.2, 0, Math.PI * 2);
      ctx.fill();

      // Moldura de HUD: arcos finos girando em 2D ao redor do orbe
      ctx.lineWidth = 1 * dpr;
      const moldura = [
        { r: 1.22, de: 0, ate: 1.1, v: 0.25, a: 0.55 },
        { r: 1.22, de: 2.2, ate: 2.9, v: 0.25, a: 0.35 },
        { r: 1.3, de: 3.6, ate: 5.4, v: -0.15, a: 0.3 },
        { r: 1.14, de: 1.4, ate: 1.9, v: 0.6, a: 0.7 },
      ];
      for (const m of moldura) {
        const off = reduzido ? 0 : t * m.v * ritmo;
        ctx.strokeStyle = `rgba(125,211,252,${m.a})`;
        ctx.beginPath();
        ctx.arc(cx, cx, R * m.r, m.de + off, m.ate + off);
        ctx.stroke();
      }

      if (!reduzido) raf = requestAnimationFrame(desenhar);
    };

    raf = requestAnimationFrame(desenhar);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={falando ? 'Jarvis falando' : 'Jarvis ouvindo'}
      style={{ display: 'block', width: '100%', maxWidth: 200, aspectRatio: '1' }}
    />
  );
}
