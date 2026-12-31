// ZSTD decompression for KTX2 supercompression.
// Provides a WASM-based ZSTD decoder that can decompress KTX2 level data.

export interface ZstdInitOptions {
  /** Factory function that returns the ZSTD module (e.g. from a WASM import). */
  factory?: (moduleOverrides: unknown) => Promise<any>;
  /** Explicit wasm bytes. */
  wasmBinary?: Uint8Array;
  /** Explicit module/wasm URLs; overrides built-in candidates. */
  jsPath?: string;
  wasmPath?: string;
}

const errText = (e: unknown) => (typeof e === 'string' ? e : (e as any)?.message ?? String(e));

let zstdSingleton: any = null;

function loadClassicScript(url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (typeof document === 'undefined') {
      reject(new Error('loadClassicScript requires a DOM'));
      return;
    }
    const existing = document.querySelector(`script[src="${url}"]`);
    if (existing) {
      resolve();
      return;
    }
    const script = document.createElement('script');
    script.src = url;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`Failed to load script: ${url}`));
    document.head.appendChild(script);
  });
}

/** True when a ZSTD decompressor module has been initialized. */
export function isZstdReady(): boolean {
  return zstdSingleton !== null;
}

/** Drops the singleton (tests). */
export function resetZstd(): void {
  zstdSingleton = null;
}

/**
 * Decompress a ZSTD-compressed Uint8Array.
 * Returns the decompressed data as a new Uint8Array.
 */
export async function decompressZstd(compressed: Uint8Array): Promise<Uint8Array> {
  const module = await initZstd();
  if (!module) {
    throw new Error('ZSTD module not initialized');
  }
  
  // Try common ZSTD WASM module APIs
  // Some modules expose decompress(input: Uint8Array, maxOutputSize?: number): Uint8Array
  // Others expose ZSTD_decompress(src: Uint8Array, dst: Uint8Array): number
  // Others expose ZSTD_decompressDCtx with a decompression context
  try {
    // Try the simple decompress function first (modern ZSTD WASM modules)
    if (typeof module.decompress === 'function') {
      const result = module.decompress(compressed);
      if (result instanceof Uint8Array) return result;
      if (ArrayBuffer.isView(result)) return new Uint8Array(result.buffer, result.byteOffset, result.byteLength);
    }
    
    // Try ZSTD_decompress style (needs output buffer) - use ZSTD_getFrameContentSize for correct size
    if (typeof module.ZSTD_decompress === 'function') {
      // Get the exact decompressed frame size from the frame header
      const frameSize = module.ZSTD_getFrameContentSize?.(compressed);
      if (!frameSize || frameSize === 0) {
        throw new Error('Could not determine decompressed frame size from ZSTD header');
      }
      
      const output = new Uint8Array(frameSize);
      const written = module.ZSTD_decompress(output, output.length, compressed, compressed.length);
      if (written < 0) throw new Error(`ZSTD_decompress error: ${written}`);
      if (written !== frameSize) {
        throw new Error(`ZSTD decompression size mismatch: expected ${frameSize}, got ${written}`);
      }
      return output;
    }
    
    // Try ZSTD_decompressDCtx style with proper frame size
    if (typeof module.ZSTD_createDCtx === 'function' && typeof module.ZSTD_decompressDCtx === 'function') {
      const frameSize = module.ZSTD_getFrameContentSize?.(compressed);
      if (!frameSize || frameSize === 0) {
        throw new Error('Could not determine decompressed frame size from ZSTD header');
      }
      
      const dctx = module.ZSTD_createDCtx();
      const output = new Uint8Array(frameSize);
      const written = module.ZSTD_decompressDCtx(dctx, output, output.length, compressed, compressed.length);
      module.ZSTD_freeDCtx(dctx);
      if (written < 0) throw new Error(`ZSTD_decompressDCtx error: ${written}`);
      if (written !== frameSize) {
        throw new Error(`ZSTD decompression size mismatch: expected ${frameSize}, got ${written}`);
      }
      return output;
    }
    
    throw new Error('ZSTD module API not recognized (expected decompress, ZSTD_decompress, or ZSTD_createDCtx/ZSTD_decompressDCtx with ZSTD_getFrameContentSize)');
  } catch (e) {
    throw new Error(`ZSTD decompression failed: ${errText(e)}`);
  }
}

/**
 * Loads and initializes the ZSTD decompressor WASM module.
 * 
 * Browser: dynamically imports zstddec.js or zstd.js next to the engine.
 * Node (tests): pass `factory` and `wasmBinary`.
 */
export async function initZstd(options: ZstdInitOptions = {}): Promise<any> {
  if (zstdSingleton) return zstdSingleton;
  let factory = options.factory;
  let wasmBinary = options.wasmBinary;

  const jsCandidates = options.jsPath
    ? [options.jsPath]
    : ['../wasm/zstd/zstddec.js', '../assets/wasm/zstd/zstddec.js', '../wasm/zstd/zstd.js', '../assets/wasm/zstd/zstd.js']
        .map((rel) => new URL(rel, import.meta.url).toString());
  const wasmCandidates = options.wasmPath
    ? [options.wasmPath]
    : ['../wasm/zstd/zstddec.wasm', '../assets/wasm/zstd/zstddec.wasm', '../wasm/zstd/zstd.wasm', '../assets/wasm/zstd/zstd.wasm']
        .map((rel) => new URL(rel, import.meta.url).toString());

  if (!factory) {
    if (typeof document === 'undefined') {
      throw new Error(
        'ZSTD decompressor: no DOM to load a script from and no factory passed. ' +
        'In Node, pass { factory, wasmBinary } (the UMD module export plus the wasm bytes).'
      );
    }
    for (const js of jsCandidates) {
      try {
        await loadClassicScript(js);
        const candidate = (globalThis as any).ZSTD || (globalThis as any).Zstd;
        if (typeof candidate === 'function' || typeof candidate?.decompress === 'function') {
          factory = () => Promise.resolve(candidate);
          break;
        }
      } catch {
        // try next candidate
      }
    }
    if (!factory) {
      throw new Error(
        `ZSTD decompressor module not found. Tried: ${jsCandidates.join(', ')}. ` +
        'Ship zstddec.js/.wasm next to the engine or pass factory/wasmBinary explicitly.'
      );
    }
  }

  if (!factory) throw new Error('ZSTD factory resolution failed unexpectedly');
  const module = await factory({});

  if (wasmBinary && typeof module.instantiate === 'function') {
    await module.instantiate(wasmBinary);
  } else if (typeof module.instantiate === 'function') {
    for (const wasm of wasmCandidates) {
      try {
        const response = await fetch(wasm);
        if (response.ok) {
          const wasmBytes = await response.arrayBuffer();
          await module.instantiate(new Uint8Array(wasmBytes));
          break;
        }
      } catch { /* try next */ }
    }
  } else if (typeof module.initialize === 'function') {
    await module.initialize();
  }

  // Some modules need explicit initialization
  if (typeof module.init === 'function') await module.init();
  if (typeof module.startup === 'function') await module.startup();

  zstdSingleton = module;
  return module;
}