// Pré-carrega os modelos 3D enquanto nada se mexe na tela (calibração, mesa vazia), um por vez e com
// pausa entre eles. Processar um modelo (glTF) é trabalho do thread principal: feito no quadro em que a
// carta é reconhecida, a animação engasga; feito antes, ninguém vê.

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Modo "economizar dados" do navegador (Chromium): não baixa nada que ninguém pediu ainda. */
export function preloadAllowed() {
  return typeof navigator === 'undefined' || !navigator.connection?.saveData;
}

/**
 * ids: modelos na ordem de importância; load(id) → Promise (o resultado vai para onModel(id, resultado)
 * se não for nulo); canRun(): false pausa a fila (tela ocupada). Retorna a função que para tudo.
 */
export function startModelWarmup({ ids, load, canRun = () => true, onModel, gap = 250, wait = 500 }) {
  let stopped = false;
  (async () => {
    for (const id of ids) {
      while (!stopped && !canRun()) await sleep(wait);
      if (stopped) return;
      let loaded = null;
      try {
        loaded = await load(id);
      } catch {
        // modelo ruim ou sem rede: segue para o próximo, ele carrega quando for preciso
      }
      if (stopped) return;
      if (loaded) onModel?.(id, loaded);
      await sleep(gap);
    }
  })();
  return () => { stopped = true; };
}
