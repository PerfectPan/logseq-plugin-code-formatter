function isNodeRuntime(): boolean {
  return (
    typeof window === "undefined" &&
    typeof process !== "undefined" &&
    typeof process.versions === "object" &&
    typeof process.versions.node === "string"
  );
}

function loadWithXhr(url: string): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("GET", url, true);
    xhr.responseType = "arraybuffer";
    xhr.onload = () => {
      if (((xhr.status >= 200 && xhr.status < 300) || xhr.status === 0) && xhr.response instanceof ArrayBuffer) {
        resolve(xhr.response);
      } else {
        reject(new Error(`Failed to load WASM asset (${xhr.status}): ${url}`));
      }
    };
    xhr.onerror = () => reject(new Error(`Network error loading WASM asset: ${url}`));
    xhr.send();
  });
}

async function readNodeFileBytes(assetUrl: string): Promise<ArrayBuffer> {
  const fs = await import(/* @vite-ignore */ "node:fs/promises");
  const nodePath = await import(/* @vite-ignore */ "node:path");
  const nodeUrl = await import(/* @vite-ignore */ "node:url");

  let filePath = assetUrl;
  if (assetUrl.startsWith("file://")) {
    filePath = nodeUrl.fileURLToPath(assetUrl);
  } else if (assetUrl.startsWith("/@fs/")) {
    filePath = assetUrl.slice("/@fs".length);
  } else if (assetUrl.startsWith("/node_modules/")) {
    filePath = nodePath.join(process.cwd(), assetUrl);
  }

  const buf = await fs.readFile(filePath);
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
}

// Why: `vite-plugin-logseq` injects a `<base>` element in dev, so root-relative asset URLs have
// to resolve against it. Resolving against `location.href` (`lsp://` or `file://`) would request
// the file from the app instead of the dev server.
function resolveAssetUrl(assetUrl: string): string {
  if (typeof window === "undefined") {
    return assetUrl;
  }
  const base = typeof document !== "undefined" && document.baseURI ? document.baseURI : window.location.href;
  return new URL(assetUrl, base).href;
}

/**
 * Loads a local WASM binary across all supported runtimes:
 * - Node / Vitest (direct filesystem read)
 * - Electron lsp:// / http(s):// iframe (fetch)
 * - Electron file:// unpacked plugin fallback (XMLHttpRequest)
 */
export async function loadWasmBytes(assetUrl: string): Promise<ArrayBuffer> {
  if (
    isNodeRuntime() &&
    !assetUrl.startsWith("http://") &&
    !assetUrl.startsWith("https://") &&
    !assetUrl.startsWith("lsp://") &&
    !assetUrl.startsWith("data:")
  ) {
    return readNodeFileBytes(assetUrl);
  }

  const resolvedUrl = resolveAssetUrl(assetUrl);

  if (resolvedUrl.startsWith("file://") && typeof XMLHttpRequest === "function") {
    return loadWithXhr(resolvedUrl);
  }

  try {
    const response = await fetch(resolvedUrl);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} while loading ${resolvedUrl}`);
    }
    return await response.arrayBuffer();
  } catch (err) {
    if (typeof XMLHttpRequest === "function") {
      return loadWithXhr(resolvedUrl);
    }
    throw err;
  }
}
