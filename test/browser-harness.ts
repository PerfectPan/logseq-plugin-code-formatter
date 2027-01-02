import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm"
};

export interface BrowserScenarioReport {
  mode: "og" | "v2";
  ok: boolean;
  error?: string;
  consoleErrors: string[];
  registeredCommands: string[];
  updates: Array<{ uuid: string; content: string }>;
  toasts: Array<{ message: string; status: string }>;
  requestedPaths: string[];
}

export function findChromeBinary(): string | undefined {
  const candidates = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser"
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

function buildHostHtml(mode: "og" | "v2"): string {
  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Logseq Host Harness (${mode})</title></head>
<body>
<script>
(() => {
  const MODE = ${JSON.stringify(mode)};
  const MESSAGE_TYPE = "application/x-postmate-v1+json";
  const PLUGIN_ID = "logseq-code-formatter";

  const appInfo = MODE === "v2"
    ? { version: "2.0.4", supportDb: true }
    : { version: "0.10.15" };

  const blocks = MODE === "v2"
    ? {
        "v2-js": {
          uuid: "v2-js",
          title: "const x=1",
          ":logseq.property.node/display-type": ":code",
          ":logseq.property.code/lang": "JavaScript",
        },
        "v2-py": {
          uuid: "v2-py",
          title: "def f( a,b ):\\n return a+b",
          ":logseq.property.node/display-type": ":code",
          ":logseq.property.code/lang": "Python",
        },
        "v2-clj": {
          uuid: "v2-clj",
          title: "[:find ?b :where [?b :block/title ?t]]",
          ":logseq.property.node/display-type": ":code",
          ":logseq.property.code/lang": "Clojure",
        },
        "v2-broken": {
          uuid: "v2-broken",
          title: "[:find ?b",
          ":logseq.property.node/display-type": ":code",
          ":logseq.property.code/lang": "Clojure",
        },
        "v2-sql": {
          uuid: "v2-sql",
          title: "SELECT [a+b] FROM [Order Items]",
          ":logseq.property.node/display-type": ":code",
          ":logseq.property.code/lang": "MS SQL",
        },
        "v2-toml-bad": {
          uuid: "v2-toml-bad",
          title: "[a]\\nx=1\\ny=",
          ":logseq.property.node/display-type": ":code",
          ":logseq.property.code/lang": "TOML",
        },
        "v2-yaml-unsafe": {
          uuid: "v2-yaml-unsafe",
          title: "name:    |\\n  hello\\n",
          ":logseq.property.node/display-type": ":code",
          ":logseq.property.code/lang": "YAML",
        },
        "v2-edit": {
          uuid: "v2-edit",
          title: "const old=0",
          ":logseq.property.node/display-type": ":code",
          ":logseq.property.code/lang": "JavaScript",
        },
        "v2-batch": {
          uuid: "v2-batch",
          title: "const b=2",
          page: { id: 42, uuid: "page-demo" },
          ":logseq.property.node/display-type": ":code",
          ":logseq.property.code/lang": "JavaScript",
        },
      }
    : {
        "og-js": {
          uuid: "og-js",
          content: "\`\`\`js\\nconst a=1\\n\`\`\`",
        },
      };

  const consoleErrors = [];
  const registeredCommands = [];
  const updates = [];
  const toasts = [];
  let nextBlockContextHook = null;
  let pageMenuHook = null;
  let editingUuid = false;
  let editingContent = "";
  let handshakeDone = false;
  let handshakeTimer = null;
  let scenarioStarted = false;
  let settled = false;

  const finish = async (ok, error) => {
    if (settled) return;
    settled = true;
    clearInterval(handshakeTimer);
    await fetch("/__report", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: MODE,
        ok,
        error: error ? String(error) : undefined,
        consoleErrors,
        registeredCommands,
        updates,
        toasts,
      }),
    });
  };

  window.addEventListener("error", (ev) => consoleErrors.push(ev.message || String(ev.error)));
  window.addEventListener("unhandledrejection", (ev) => consoleErrors.push(String(ev.reason)));

  const iframe = document.createElement("iframe");
  iframe.id = "plugin";
  iframe.src = "/dist/index.html";
  document.body.appendChild(iframe);

  const sendToChild = (msg) => {
    if (iframe.contentWindow) {
      iframe.contentWindow.postMessage(msg, "*");
    }
  };

  const replySync = (_sync, result) => {
    if (_sync === undefined) return;
    sendToChild({
      postmate: "call",
      type: MESSAGE_TYPE,
      property: "#lspmsg#reply#",
      data: { _sync, result },
    });
  };

  const waitForNextUpdateCount = (targetCount, timeoutMs = 15000) =>
    new Promise((resolve, reject) => {
      const start = Date.now();
      const timer = setInterval(() => {
        if (updates.length >= targetCount) {
          clearInterval(timer);
          resolve();
        } else if (Date.now() - start > timeoutMs) {
          clearInterval(timer);
          reject(new Error("Timed out waiting for updateBlock count " + targetCount + " (got " + updates.length + ")"));
        }
      }, 25);
    });

  const waitForCondition = (predicate, label, timeoutMs = 15000) =>
    new Promise((resolve, reject) => {
      const start = Date.now();
      const timer = setInterval(() => {
        if (predicate()) {
          clearInterval(timer);
          resolve();
        } else if (Date.now() - start > timeoutMs) {
          clearInterval(timer);
          reject(new Error("Timed out waiting for " + label));
        }
      }, 25);
    });

  const invokeHook = (hookKey, payload) => {
    const parts = hookKey.split(":");
    const type = parts.pop();
    const ns = parts.join(":");
    sendToChild({
      postmate: "call",
      type: MESSAGE_TYPE,
      property: "#lspmsg#",
      data: { ns, type, payload },
    });
  };

  const runScenario = async () => {
    if (scenarioStarted) return;
    scenarioStarted = true;
    try {
      await waitForCondition(() => Boolean(nextBlockContextHook), "block context menu hook");
      if (MODE === "og") {
        invokeHook(nextBlockContextHook, { uuid: "og-js" });
        await waitForNextUpdateCount(2);
      } else {
        // Give remaining registration calls a moment to arrive.
        await waitForCondition(() => Boolean(pageMenuHook), "v2 page menu hook");
        invokeHook(nextBlockContextHook, { uuid: "v2-js" });
        await waitForNextUpdateCount(1);
        invokeHook(nextBlockContextHook, { uuid: "v2-py" });
        await waitForNextUpdateCount(2);
        invokeHook(nextBlockContextHook, { uuid: "v2-clj" });
        await waitForNextUpdateCount(3);
        invokeHook(nextBlockContextHook, { uuid: "v2-sql" });
        await waitForNextUpdateCount(4);
        invokeHook(nextBlockContextHook, { uuid: "v2-broken" });
        await waitForCondition(() => toasts.some((t) => t.status === "error" && t.message.includes("clojure")), "broken clojure toast");
        invokeHook(nextBlockContextHook, { uuid: "v2-toml-bad" });
        await waitForCondition(() => toasts.some((t) => t.status === "error" && t.message.includes("toml")), "broken toml toast");
        invokeHook(nextBlockContextHook, { uuid: "v2-yaml-unsafe" });
        await waitForCondition(() => toasts.some((t) => t.status === "warning" && t.message.includes("whitespace")), "unsafe yaml toast");
        // Editor live-buffer formatting.
        editingUuid = "v2-edit";
        editingContent = "const e=1";
        invokeHook(nextBlockContextHook, { uuid: "v2-edit" });
        await waitForNextUpdateCount(5);
        editingUuid = false;
        // Page-menu batch formatting with host shape ({ id } in tree vs { id, uuid } in getBlock).
        invokeHook(pageMenuHook, { page: "demo" });
        await waitForNextUpdateCount(6);
      }
      await finish(true);
    } catch (err) {
      await finish(false, err && err.stack ? err.stack : err);
    }
  };

  window.addEventListener("message", (event) => {
    const msg = event.data;
    if (msg && msg.__harnessError) {
      consoleErrors.push(msg.__harnessError);
      return;
    }
    if (!msg || msg.type !== MESSAGE_TYPE) return;

    if (msg.postmate === "handshake-reply") {
      if (handshakeDone) return;
      handshakeDone = true;
      clearInterval(handshakeTimer);
      sendToChild({
        postmate: "call",
        type: MESSAGE_TYPE,
        property: "#lspmsg#ready#",
        data: { id: PLUGIN_ID, pid: PLUGIN_ID },
      });
      return;
    }

    if (msg.postmate !== "emit" || !msg.value || !msg.value.data) return;
    const { type, payload } = msg.value.data;
    if (type !== "api:call" || !payload) return;

    const { method, args = [], _sync } = payload;

    if (method === "get-app-info") {
      replySync(_sync, appInfo);
      return;
    }

    if (method === "register-plugin-simple-command") {
      const spec = args[1] && args[1][0];
      const cmdType = spec && spec.type;
      const label = spec && spec.label;
      const key = spec && spec.key;
      registeredCommands.push(cmdType + ":" + (label || key));
      replySync(_sync, null);
      return;
    }

    if (method === "register-plugin-slash-command") {
      const entry = args[1];
      registeredCommands.push("slash:" + (entry && entry[0]));
      replySync(_sync, null);
      return;
    }

    if (method === "_installPluginHook" || method === "install-plugin-hook") {
      const hookKey = args[1];
      if (typeof hookKey === "string" && hookKey.startsWith("hook:editor:")) {
        if (!nextBlockContextHook) {
          nextBlockContextHook = hookKey;
          setTimeout(runScenario, 50);
        } else if (hookKey.includes("format_all_code_blocks")) {
          pageMenuHook = hookKey;
        }
      }
      replySync(_sync, null);
      return;
    }

    if (method === "checkEditing") {
      replySync(_sync, editingUuid);
      return;
    }

    if (method === "getEditingBlockContent") {
      replySync(_sync, editingContent);
      return;
    }

    if (method === "getCurrentPage") {
      replySync(_sync, { name: "demo", uuid: "page-demo" });
      return;
    }

    if (method === "getPageBlocksTree") {
      replySync(_sync, [
        {
          uuid: "v2-batch",
          title: "const b=2",
          page: { id: 42 },
          ":logseq.property.node/display-type": ":code",
          ":logseq.property.code/lang": "JavaScript",
        },
      ]);
      return;
    }

    if (method === "getBlock") {
      replySync(_sync, blocks[args[0]] || null);
      return;
    }

    if (method === "updateBlock") {
      updates.push({ uuid: args[0], content: args[1] });
      replySync(_sync, null);
      return;
    }

    if (method === "ui_showMsg" || method === "showMsg") {
      toasts.push({ message: args[0], status: args[1] });
      replySync(_sync, null);
      return;
    }

    if (method === "set-plugin-settings" || method === "write-plugin-storage-file") {
      replySync(_sync, null);
      return;
    }

    replySync(_sync, null);
  });

  iframe.addEventListener("load", () => {
    const sendHandshake = () => {
      if (handshakeDone) return;
      sendToChild({
        postmate: "handshake",
        type: MESSAGE_TYPE,
        model: {
          baseInfo: {
            id: PLUGIN_ID,
            pid: PLUGIN_ID,
            settings: {},
            mode: "iframe",
          },
        },
      });
    };
    sendHandshake();
    handshakeTimer = setInterval(sendHandshake, 100);
  });

  setTimeout(() => {
    finish(false, "Global host harness timeout");
  }, 25000);
})();
</script>
</body>
</html>`;
}

export async function runBrowserScenario(
  chromeBin: string,
  distDir: string,
  mode: "og" | "v2"
): Promise<BrowserScenarioReport> {
  const requestedPaths: string[] = [];
  let reportResolve!: (report: BrowserScenarioReport) => void;
  let reportReject!: (err: Error) => void;
  const reportPromise = new Promise<BrowserScenarioReport>((resolve, reject) => {
    reportResolve = resolve;
    reportReject = reject;
  });

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = reqUrl.pathname;

    if (pathname === "/host") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(buildHostHtml(mode));
      return;
    }

    if (pathname === "/__report" && req.method === "POST") {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end('{"ok":true}');
        try {
          const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Omit<
            BrowserScenarioReport,
            "requestedPaths"
          >;
          reportResolve({ ...parsed, requestedPaths });
        } catch (err) {
          reportReject(err instanceof Error ? err : new Error(String(err)));
        }
      });
      return;
    }

    if (pathname.startsWith("/dist/")) {
      requestedPaths.push(pathname);
      const rel = path.normalize(pathname.slice("/dist/".length));
      if (rel.startsWith("..") || path.isAbsolute(rel)) {
        res.writeHead(403);
        res.end("Forbidden");
        return;
      }
      const target = path.join(distDir, rel);
      if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
        res.writeHead(404);
        res.end("Not Found");
        return;
      }
      const ext = path.extname(target).toLowerCase();
      if (rel === "index.html") {
        const html = fs.readFileSync(target, "utf8").replace(
          "<head>",
          `<head><script>
            const origErr = console.error.bind(console);
            console.error = (...a) => { window.parent.postMessage({ __harnessError: a.map(x => x && x.stack ? x.stack : String(x)).join(" ") }, "*"); origErr(...a); };
            window.addEventListener("error", (e) => window.parent.postMessage({ __harnessError: String(e.error || e.message) }, "*"));
            window.addEventListener("unhandledrejection", (e) => window.parent.postMessage({ __harnessError: String(e.reason) }, "*"));
          </script>`
        );
        res.writeHead(200, { "Content-Type": MIME_TYPES[ext] });
        res.end(html);
        return;
      }
      res.writeHead(200, { "Content-Type": MIME_TYPES[ext] ?? "application/octet-stream" });
      fs.createReadStream(target).pipe(res);
      return;
    }

    res.writeHead(404);
    res.end("Not Found");
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") {
    server.close();
    throw new Error("Failed to bind ephemeral HTTP server");
  }

  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "logseq-chrome-e2e-"));
  const hostUrl = `http://127.0.0.1:${address.port}/host`;
  let chromeStderr = "";

  const chrome = spawn(
    chromeBin,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      "--disable-sync",
      "--disable-extensions",
      `--user-data-dir=${userDataDir}`,
      hostUrl
    ],
    { stdio: ["ignore", "ignore", "pipe"] }
  );

  chrome.stderr.on("data", (chunk: Buffer) => {
    chromeStderr += chunk.toString("utf8");
  });

  const timeout = setTimeout(() => {
    reportReject(new Error(`Timed out waiting for Chrome E2E report (${mode}). stderr=${chromeStderr}`));
  }, 30_000);

  try {
    return await reportPromise;
  } finally {
    clearTimeout(timeout);
    if (chrome.exitCode === null && chrome.signalCode === null) {
      await new Promise<void>((resolve) => {
        const killTimer = setTimeout(resolve, 1000);
        chrome.once("exit", () => {
          clearTimeout(killTimer);
          resolve();
        });
        chrome.kill("SIGKILL");
      });
    }
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}
