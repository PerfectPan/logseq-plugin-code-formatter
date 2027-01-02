import * as z from "zod/mini";

export interface HostInfo {
  readonly isV2: boolean;
  readonly version: string | undefined;
}

interface AppInfoProvider {
  getInfo?: (key?: undefined) => Promise<unknown>;
}

const rawHostInfoSchema = z.object({
  version: z.catch(z.optional(z.string()), undefined),
  supportDb: z.catch(z.optional(z.boolean()), undefined)
});

function parseHostInfo(raw: unknown): HostInfo {
  const parsed = rawHostInfoSchema.safeParse(raw);
  if (!parsed.success) {
    return { isV2: false, version: undefined };
  }

  const { version, supportDb } = parsed.data;
  const majorMatch = version?.match(/^v?(\d+)/);
  const major = majorMatch?.[1] ? Number.parseInt(majorMatch[1], 10) : 0;

  return {
    isV2: supportDb === true || major >= 2,
    version
  };
}

/**
 * Detects whether the plugin is running inside Logseq 2.0 (DB architecture) or
 * Logseq OG (legacy file-based architecture). Fails closed to OG on any error
 * so legacy hosts never load v2 code paths.
 */
export async function detectHost(app: AppInfoProvider): Promise<HostInfo> {
  if (typeof app.getInfo !== "function") {
    return { isV2: false, version: undefined };
  }
  try {
    // Why: @logseq/libs _makeUserProxy appends the namespace ("app") to argv, so
    // calling getInfo() with no args passes "app" as `key` and returns info["app"].
    return parseHostInfo(await app.getInfo(undefined));
  } catch {
    return { isV2: false, version: undefined };
  }
}
