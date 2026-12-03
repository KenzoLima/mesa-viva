// Medidor de desempenho do modo Mesa (só em desenvolvimento, ligado com ?perf na URL).
//
// Serve para responder, com número, "o que trava a animação?" antes de separar a câmera em duas
// camadas (exibição × processamento). Mede quatro coisas:
//   1. a câmera: resolução e fps pedidos (track.getSettings) × os que chegam de fato ao <video>;
//   2. o ritmo do laço de desenho (tempo entre quadros): quadro > 50 ms é animação travando;
//   3. tarefas longas do thread principal (PerformanceObserver 'longtask', só Chromium);
//   4. o custo de cada etapa nomeada (vigia de giro, assinatura dos blocos, OCR…).
//
// A parte de estatística é pura (sem DOM) para rodar nos testes do Node. Desligado
// (enabled: false), todos os métodos só repassam a chamada: custo zero no uso normal.

export const SLOW_FRAME_MS = 50; // quadro mais lento que isso = o usuário vê a animação travar

/** p-ésimo percentil (0..1) de uma lista já ordenada. */
export function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[i];
}

/** Janela deslizante de amostras (média e percentis da janela; contagem e máximo desde o início). */
export class Rolling {
  constructor(size = 240) {
    this.size = size;
    this.reset();
  }

  reset() {
    this.buf = [];
    this.count = 0;
    this.max = 0;
  }

  push(v) {
    this.buf.push(v);
    if (this.buf.length > this.size) this.buf.shift();
    this.count++;
    if (v > this.max) this.max = v;
  }

  stats() {
    const s = [...this.buf].sort((a, b) => a - b);
    const mean = s.length ? s.reduce((a, b) => a + b, 0) / s.length : 0;
    return { n: this.count, mean, p50: percentile(s, 0.5), p95: percentile(s, 0.95), max: this.max, last: this.buf.at(-1) ?? 0 };
  }
}

export class PerfProbe {
  constructor({ enabled = true, now = () => performance.now() } = {}) {
    this.enabled = enabled;
    this.now = now;
    this.camera = null; // preenchido por describeCamera
    this.extra = null; // () => string[]: linhas a mais no painel (o que o OCR leu, resolução na carta)
    this.longTasksSupported = null;
    this.videoFpsSupported = null;
    this.reset();
  }

  /** Zera as medições (a câmera descrita é mantida): para comparar "lendo" × "parado". */
  reset() {
    this.startedAt = this.now();
    this.series = new Map();
    this.frames = new Rolling(300);
    this.slowFrames = 0;
    this.longTasks = { count: 0, total: 0, max: 0 };
    this.videoFpsSeries = new Rolling(60);
    this.videoWin = { t0: null, n0: 0, count: 0 };
  }

  record(name, ms) {
    if (!this.enabled) return;
    let r = this.series.get(name);
    if (!r) this.series.set(name, (r = new Rolling()));
    r.push(ms);
  }

  /** Mede uma função síncrona (custo no thread principal). */
  time(name, fn) {
    if (!this.enabled) return fn();
    const t = this.now();
    try {
      return fn();
    } finally {
      this.record(name, this.now() - t);
    }
  }

  /** Mede uma função assíncrona: tempo de parede (inclui a espera por workers), não bloqueio. */
  async timeAsync(name, fn) {
    if (!this.enabled) return fn();
    const t = this.now();
    try {
      return await fn();
    } finally {
      this.record(name, this.now() - t);
    }
  }

  /** Um quadro do laço de desenho, em ms desde o anterior (sem limitar: o travamento é o que se quer ver). */
  frame(ms) {
    if (!this.enabled) return;
    this.frames.push(ms);
    if (ms > SLOW_FRAME_MS) this.slowFrames++;
  }

  longTask(ms) {
    if (!this.enabled) return;
    this.longTasks.count++;
    this.longTasks.total += ms;
    if (ms > this.longTasks.max) this.longTasks.max = ms;
  }

  /**
   * Um quadro entregue pelo <video> (requestVideoFrameCallback). presented: contador do navegador
   * (metadata.presentedFrames); sem ele conta as chamadas. O fps sai a cada janela de 2 s.
   */
  videoFrame(nowMs, presented) {
    if (!this.enabled) return;
    const w = this.videoWin;
    if (w.t0 === null) {
      Object.assign(w, { t0: nowMs, n0: presented ?? 0, count: 0 });
      return;
    }
    w.count++;
    if (nowMs - w.t0 >= 2000) {
      const frames = typeof presented === 'number' ? presented - w.n0 : w.count;
      this.videoFpsSeries.push((frames * 1000) / (nowMs - w.t0));
      Object.assign(w, { t0: nowMs, n0: presented ?? 0, count: 0 });
    }
  }

  snapshot() {
    const f = this.frames.stats();
    const timings = {};
    for (const [name, r] of [...this.series].sort(([a], [b]) => a.localeCompare(b))) timings[name] = r.stats();
    return {
      seconds: (this.now() - this.startedAt) / 1000,
      camera: this.camera,
      videoFps: this.videoFpsSeries.count ? this.videoFpsSeries.stats() : null,
      videoFpsSupported: this.videoFpsSupported,
      frame: { ...f, fps: f.mean ? 1000 / f.mean : 0, slow: this.slowFrames, slowPct: f.n ? (100 * this.slowFrames) / f.n : 0 },
      longTasks: { ...this.longTasks, supported: this.longTasksSupported },
      timings,
    };
  }

  /** Texto para a tela (uma linha por item). */
  lines() {
    const s = this.snapshot();
    const n1 = (v) => v.toFixed(1);
    const out = [];
    const c = s.camera;
    if (c) {
      out.push(`câmera: pediu ${c.track.width}×${c.track.height} @${c.track.frameRate ?? '?'} · vídeo ${c.video.w}×${c.video.h}`);
    }
    out.push(s.videoFps
      ? `vídeo entrega: ${n1(s.videoFps.last)} fps (média ${n1(s.videoFps.mean)}, mín ${n1(Math.min(...this.videoFpsSeries.buf))})`
      : `vídeo entrega: ${s.videoFpsSupported === false ? 'sem suporte neste navegador' : 'medindo…'}`);
    out.push(`desenho: ${n1(s.frame.fps)} fps · quadro méd ${n1(s.frame.mean)} p95 ${n1(s.frame.p95)} máx ${n1(s.frame.max)} ms`);
    out.push(`travadas (> ${SLOW_FRAME_MS} ms): ${s.frame.slow} de ${s.frame.n} quadros (${n1(s.frame.slowPct)}%)`);
    out.push(s.longTasks.supported === false
      ? 'tarefas longas: sem suporte (use as travadas acima)'
      : `tarefas longas: ${s.longTasks.count} · total ${Math.round(s.longTasks.total)} ms · máx ${Math.round(s.longTasks.max)} ms`);
    for (const [name, t] of Object.entries(s.timings)) {
      out.push(`${name}: ×${t.n} méd ${n1(t.mean)} p95 ${n1(t.p95)} máx ${n1(t.max)} ms`);
    }
    if (this.extra) {
      try {
        out.push(...this.extra());
      } catch (err) {
        out.push(`(linhas extras falharam: ${err?.message ?? err})`); // o painel nunca derruba o app
      }
    }
    out.push(`(${Math.round(s.seconds)} s de medição · toque aqui para zerar)`);
    return out;
  }
}

// ---------------------------------------------------------------- navegador

/**
 * Ligado só com ?perf na URL (no `npm run dev` e também no build publicado: sem o parâmetro o painel
 * não existe e cada chamada do medidor só repassa a função).
 */
export function perfEnabled() {
  if (typeof location === 'undefined') return false;
  return new URLSearchParams(location.search).has('perf');
}

/** Resolução e fps que a câmera entregou à trilha × o tamanho real do vídeo. */
export function describeCamera(stream, video) {
  const track = stream.getVideoTracks()[0];
  const st = track?.getSettings?.() ?? {};
  return {
    label: track?.label ?? '',
    track: { width: st.width ?? 0, height: st.height ?? 0, frameRate: st.frameRate ?? null },
    video: { w: video.videoWidth, h: video.videoHeight },
  };
}

/** Tarefas longas do thread principal (Chromium). Retorna a função que desliga. */
export function observeLongTasks(probe) {
  try {
    const po = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) probe.longTask(e.duration);
    });
    po.observe({ entryTypes: ['longtask'] });
    probe.longTasksSupported = true;
    return () => po.disconnect();
  } catch {
    probe.longTasksSupported = false;
    return () => {};
  }
}

/** Quadros que o <video> realmente entrega (requestVideoFrameCallback). Retorna a função que desliga. */
export function observeVideoFrames(probe, video) {
  if (!('requestVideoFrameCallback' in video)) {
    probe.videoFpsSupported = false;
    return () => {};
  }
  probe.videoFpsSupported = true;
  let on = true;
  let id = 0;
  const cb = (now, meta) => {
    if (!on) return;
    probe.videoFrame(now, meta?.presentedFrames);
    id = video.requestVideoFrameCallback(cb);
  };
  id = video.requestVideoFrameCallback(cb);
  return () => {
    on = false;
    video.cancelVideoFrameCallback?.(id);
  };
}

/** Painel de texto no canto da tela; tocar nele zera as medições. Retorna a função que remove. */
export function mountOverlay(probe, every = 500) {
  const el = document.createElement('pre');
  el.style.cssText = 'position:fixed;left:6px;top:6px;z-index:99999;margin:0;padding:6px 8px;max-width:calc(100vw - 12px);max-height:75vh;overflow:hidden;'
    + 'font:11px/1.35 ui-monospace,Menlo,Consolas,monospace;color:#9fe;background:#000c;border:1px solid #9fe5;'
    + 'border-radius:6px;white-space:pre-wrap;user-select:none;touch-action:manipulation';
  el.addEventListener('click', () => probe.reset());
  document.body.append(el);
  const timer = setInterval(() => { el.textContent = probe.lines().join('\n'); }, every);
  return () => {
    clearInterval(timer);
    el.remove();
  };
}
