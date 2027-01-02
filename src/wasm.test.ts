import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { loadWasmBytes } from "./wasm";

const HOST_PAGE = "lsp://logseq.com/logseq/#/page/one";
const DEV_SERVER = "http://localhost:5173/logseq-plugin-code-formatter/";
const ASSET_URL = "/node_modules/.vite/deps/taplo_fmt_bg.wasm?url";

type FetchResult = { ok: boolean; arrayBuffer: () => Promise<ArrayBuffer> };

function stubFetch(byteLength: number) {
  const fetchMock = vi.fn<() => Promise<FetchResult>>(async () => ({
    ok: true,
    arrayBuffer: async () => new ArrayBuffer(byteLength)
  }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function stubBrowser(env: { baseURI?: string }) {
  vi.stubGlobal("window", { location: { href: HOST_PAGE } });
  vi.stubGlobal("document", env.baseURI === undefined ? undefined : { baseURI: env.baseURI });
}

describe("loadWasmBytes in the plugin iframe", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("resolves relative WASM URLs against <base> instead of the host page location", async () => {
    stubBrowser({ baseURI: DEV_SERVER });
    const fetchMock = stubFetch(8);

    const bytes = await loadWasmBytes(ASSET_URL);

    expect(fetchMock).toHaveBeenCalledWith(`http://localhost:5173${ASSET_URL}`);
    expect(bytes.byteLength).toBe(8);
  });

  it("falls back to the page location when no document base is available", async () => {
    stubBrowser({});
    const fetchMock = stubFetch(4);

    await loadWasmBytes("./assets/web_fmt_bg.wasm");

    expect(fetchMock).toHaveBeenCalledWith("lsp://logseq.com/logseq/assets/web_fmt_bg.wasm");
  });
});
