// IAGROK UPL+ :: Cliente WebAssembly L1/L2 (cache-aware, 1,039 bytes)
// Ejecuta validacion de rutas, hash FNV-1a 64-bit y clasificacion de intencion
// localmente en WebAssembly antes de consultar el backend nativo iagrok_core.exe.
(function (global) {
  const INTENT_NAMES = [
    "chat",
    "list_dir",
    "read_file",
    "uplc_check",
    "uplc_audit",
    "search_wisdom",
    "exec_code"
  ];
  const encoder = new TextEncoder();
  let instance = null;
  let readyPromise = null;

  async function init(wasmUrl = "./wasm/iagrok_hot_core.wasm") {
    if (instance) return instance;
    if (readyPromise) return readyPromise;
    readyPromise = (async () => {
      const resp = await fetch(wasmUrl, { cache: "force-cache" });
      if (!resp.ok) throw new Error(`HTTP ${resp.status} loading ${wasmUrl}`);
      const bytes = await resp.arrayBuffer();
      const res = await WebAssembly.instantiate(bytes, {});
      instance = res.instance;
      return instance;
    })();
    return readyPromise;
  }

  function writeStr(str) {
    const bytes = encoder.encode(String(str ?? ""));
    const mem = new Uint8Array(instance.exports.memory.buffer);
    const maxLen = Math.min(bytes.length, 4096);
    mem.set(bytes.subarray(0, maxLen), 0);
    return maxLen;
  }

  function fnv1a64(str) {
    if (!instance) throw new Error("IagrokWasm not initialized");
    const len = writeStr(str);
    const h = BigInt.asUintN(64, instance.exports.iagrok_hot_fnv1a64(0, len));
    return h.toString(16).padStart(16, "0");
  }

  function isPathSafe(pathStr) {
    if (!instance) throw new Error("IagrokWasm not initialized");
    const len = writeStr(pathStr);
    return instance.exports.iagrok_hot_path_safe(0, len) === 1;
  }

  function classifyIntent(query) {
    if (!instance) throw new Error("IagrokWasm not initialized");
    const len = writeStr(query);
    const code = instance.exports.iagrok_hot_classify_intent(0, len);
    return { code, name: INTENT_NAMES[code] || "chat" };
  }

  async function queryHybrid(message, endpoint = "/api/agent/chat") {
    await init();
    const intent = classifyIntent(message);
    const hash = fnv1a64(message);
    if (intent.name === "read_file" || intent.name === "uplc_check" || intent.name === "uplc_audit") {
      const sp = String(message).indexOf(" ");
      const arg = sp >= 0 ? String(message).slice(sp + 1).trim() : "";
      if (!isPathSafe(arg)) {
        return {
          ok: false,
          mode: "wasm-local-guard",
          intent: intent.name,
          hash,
          error: "Ruta bloqueada localmente en WebAssembly antes de contactar el servidor"
        };
      }
    }
    try {
      const r = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message, client_intent: intent.name, client_hash: hash })
      });
      const data = await r.json();
      return { ...data, mode: "hybrid-wasm+native", client_intent: intent.name, client_hash: hash };
    } catch (err) {
      return {
        ok: true,
        mode: "wasm-offline-fallback",
        intent: intent.name,
        hash,
        response: `[WASM L1/L2 local] intencion=${intent.name} hash=${hash} (backend nativo offline)`
      };
    }
  }

  global.IagrokWasm = { init, fnv1a64, isPathSafe, classifyIntent, queryHybrid, INTENT_NAMES };
  if (typeof window !== "undefined") {
    init().catch(() => {});
  }
})(typeof globalThis !== "undefined" ? globalThis : window);

