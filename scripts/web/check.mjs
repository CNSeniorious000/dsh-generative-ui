import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { chromium } from "playwright";

async function launchUrl(host) {
  const lines = createInterface({ input: host.stdout, signal: AbortSignal.timeout(30000) });
  for await (const line of lines) {
    const url = line.match(/^dsh web: (http:\/\/127\.0\.0\.1:\d+\S*)/);
    if (url) return url[1];
  }
  throw new Error("DSH did not announce its Web URL");
}

// Prime Chromium's real HTTP cache before DSH takes over the same origin. Playwright routing disables caching.
async function cachePreviousCompiler(page) {
  const path = "/dsh-generative-ui/assets/tsx_bg.wasm";
  const wasm = await readFile(join(import.meta.dirname, "node_modules/tsx-previous/pkg/tsx_bg.wasm"));
  let hits = 0;
  const server = createServer((req, res) => {
    if (req.url !== path) return res.writeHead(200, { "content-type": "text/html" }).end("<!doctype html>");
    hits++;
    res.writeHead(200, { "content-type": "application/wasm", "cache-control": "public, max-age=31536000, immutable" }).end(wasm);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const port = server.address().port;
    await page.goto(`http://127.0.0.1:${port}`);
    await page.evaluate(async (path) => {
      for (let i = 0; i < 2; i++) await (await fetch(path)).arrayBuffer();
    }, path);
    assert.equal(hits, 1, "the second request must reuse the cached 1.5.3 binary");
    return port;
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("after a compiler upgrade, inline cards keep state across frames and canvases open in the sidebar", async (t) => {
  const cwd = await mkdtemp(join(import.meta.dirname, "workspace-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const home = join(cwd, "home");
  const env = { ...process.env, DSH_HOME: home, AGENTS_HOME: join(cwd, "agents") };
  const cli = join(import.meta.dirname, "node_modules/@deepseek-ai/dsh/lib/bin.js");
  // A link would use the build's locked dependencies and hide compiler JS/WASM mismatches.
  execFileSync(process.execPath, [cli, "plugin", "--profile", "web", "add", join(import.meta.dirname, "plugin.tgz"), "--ignore-scripts"], { cwd, env, stdio: "inherit" });
  const profile = join(home, "profiles/web");
  const canvases = join(cwd, ".dsh/ui4a/canvases");
  await mkdir(canvases, { recursive: true });
  await writeFile(join(canvases, "Example.ui4a.tsx"), "export default function Example(){return <strong>Canvas ready</strong>}");
  const patch = [
    ...["session-title-llm", "llm-deepseek", "llm-deepseek-account", "llm-pi-ai"].map((id) => ({ id, disabled: true })),
    { id: "directory-picker", name: "@deepseek-ai/dsh-host-directory-picker-browse" },
    { id: "workspace-controller", config: { documentsDirectory: cwd } },
    { id: "agent-default-model", config: { provider: "card-fixture", model: "counter" } },
    { id: "ui-settings-general", config: { welcomeNoticeVersion: "2026-09-28.1" } },
    { insert: [{ id: "card-fixture", name: join(import.meta.dirname, "adapter.mjs") }] },
  ];
  await writeFile(join(profile, "cordis.patch.yml"), JSON.stringify(patch));
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: "en-US", viewport: { width: 1350, height: 950 } });
  const port = await cachePreviousCompiler(page);
  const host = spawn(process.execPath, [cli, "web", "--no-open", "--host", "127.0.0.1", "--port", String(port)], {
    cwd,
    env,
    stdio: ["ignore", "pipe", "inherit"],
  });
  const exited = once(host, "exit");
  try {
    const url = await launchUrl(host);
    assert.equal(new URL(url).origin, new URL(page.url()).origin);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const compiler = page.waitForResponse((res) => res.url().includes("/dsh-generative-ui/assets/tsx_bg"));
    await page.goto(url);
    const input = page.locator('[data-composer-input][contenteditable="true"]').first();
    await input.fill("Show a counter");
    await input.press("Enter");
    const wasm = await compiler;
    const hash = createHash("sha256")
      .update(await wasm.body())
      .digest("hex");
    assert.equal(new URL(wasm.url()).pathname, `/dsh-generative-ui/assets/tsx_bg.${hash}.wasm`);
    assert.match(wasm.headers()["cache-control"], /immutable/);
    const counter = page.getByRole("button", { name: /^Clicks / });
    await counter.click();
    await counter.filter({ hasText: "Clicks 1" }).waitFor();
    for (const [file, text] of [
      ["update", "Second frame"],
      ["finish", "Last frame"],
    ]) {
      await writeFile(join(cwd, file), "");
      await page.getByText(text, { exact: true }).waitFor();
      assert.equal(await counter.innerText(), "Clicks 1");
    }
    await page.getByRole("button", { name: "Open right sidebar", exact: true }).click();
    await page.getByText("Canvases", { exact: true }).first().click();
    await page.getByText("Example", { exact: true }).first().click();
    await page.getByText("Canvas ready", { exact: true }).waitFor();
    assert.deepEqual(errors, []);
  } finally {
    host.kill();
    const timeout = setTimeout(() => host.kill("SIGKILL"), 5000).unref();
    await exited;
    clearTimeout(timeout);
  }
});
