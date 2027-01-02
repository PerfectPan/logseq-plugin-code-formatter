import { describe, expect, it, vi } from "vite-plus/test";
import { detectHost } from "./host";

describe("detectHost", () => {
  it("detects Logseq 2.0 via supportDb flag", async () => {
    const result = await detectHost({
      getInfo: vi.fn<() => Promise<unknown>>().mockResolvedValue({ version: "2.0.4", supportDb: true })
    });
    expect(result).toEqual({ isV2: true, version: "2.0.4" });
  });

  it("detects Logseq 2.0 via supportDb even on pre-2.0 nightly version string", async () => {
    const result = await detectHost({
      getInfo: vi.fn<() => Promise<unknown>>().mockResolvedValue({ version: "0.11.0", supportDb: true })
    });
    expect(result).toEqual({ isV2: true, version: "0.11.0" });
  });

  it("detects Logseq 2.0 via major version >= 2 when supportDb is omitted", async () => {
    const result = await detectHost({
      getInfo: vi.fn<() => Promise<unknown>>().mockResolvedValue({ version: "2.0.1" })
    });
    expect(result).toEqual({ isV2: true, version: "2.0.1" });
  });

  it("routes Logseq OG 0.10.x and 1.0.x to legacy", async () => {
    expect(
      await detectHost({ getInfo: vi.fn<() => Promise<unknown>>().mockResolvedValue({ version: "0.10.15" }) })
    ).toEqual({
      isV2: false,
      version: "0.10.15"
    });
    expect(
      await detectHost({ getInfo: vi.fn<() => Promise<unknown>>().mockResolvedValue({ version: "1.0.1" }) })
    ).toEqual({
      isV2: false,
      version: "1.0.1"
    });
  });

  it("passes explicit undefined to dodge @logseq/libs proxy appending 'app' as key", async () => {
    const info: Record<string, unknown> = { version: "2.0.4", supportDb: true };
    const getInfo = vi.fn<(...args: unknown[]) => Promise<unknown>>(async (...args: unknown[]) => {
      const forwarded = [...args, "app"];
      return typeof forwarded[0] === "string" ? info[forwarded[0]] : info;
    });
    expect(await detectHost({ getInfo })).toEqual({ isV2: true, version: "2.0.4" });
    expect(getInfo).toHaveBeenCalledWith(undefined);
  });

  it("falls back to legacy when getInfo is missing, throws, or returns garbage", async () => {
    expect(await detectHost({})).toEqual({ isV2: false, version: undefined });
    expect(await detectHost({ getInfo: vi.fn<() => Promise<unknown>>().mockRejectedValue(new Error("boom")) })).toEqual(
      {
        isV2: false,
        version: undefined
      }
    );
    expect(await detectHost({ getInfo: vi.fn<() => Promise<unknown>>().mockResolvedValue(null) })).toEqual({
      isV2: false,
      version: undefined
    });
    expect(
      await detectHost({ getInfo: vi.fn<() => Promise<unknown>>().mockResolvedValue({ supportDb: "true" }) })
    ).toEqual({
      isV2: false,
      version: undefined
    });
  });
});
