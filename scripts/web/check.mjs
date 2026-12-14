import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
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

test("inline cards keep their state across streaming frames and canvases open in the sidebar", async () => {
  const cwd = await mkdtemp(join(import.meta.dirname, "workspace-"));
  const home = join(cwd, "home");
  const profile = join(home, "profiles/web");
  const canvases = join(cwd, ".dsh/ui4a/canvases");
  await mkdir(canvases, { recursive: true });
  await writeFile(join(canvases, "Example.ui4a.tsx"), "export default function Example(){return <strong>Canvas ready</strong>}");
  await mkdir(join(profile, "node_modules"), { recursive: true });
  await symlink(process.cwd(), join(profile, "node_modules/dsh-generative-ui"));
  await writeFile(join(profile, "package.json"), JSON.stringify({ private: true, dsh: { profile: { bundles: ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "dsh-generative-ui"] } } }));
  const patch = [
    ...["session-title-llm", "llm-deepseek", "llm-deepseek-account", "llm-pi-ai"].map((id) => ({ id, disabled: true })),
    { id: "directory-picker", name: "@deepseek-ai/dsh-host-directory-picker-browse" },
    { id: "workspace-controller", config: { documentsDirectory: cwd } },
    { id: "agent-default-model", config: { provider: "card-fixture", model: "counter" } },
    { id: "ui-settings-general", config: { welcomeNoticeVersion: "2026-09-28.1" } },
    { insert: [{ id: "card-fixture", name: join(import.meta.dirname, "adapter.mjs") }] },
  ];
  await writeFile(join(profile, "cordis.patch.yml"), JSON.stringify(patch));
  const host = spawn(process.execPath, [join(import.meta.dirname, "node_modules/@deepseek-ai/dsh/lib/bin.js"), "web", "--no-open", "--host", "127.0.0.1", "--port", "0"], {
    cwd,
    env: { ...process.env, DSH_HOME: home, AGENTS_HOME: join(cwd, "agents") },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const exited = once(host, "exit");
  let browser;
  try {
    const url = await launchUrl(host);
    browser = await chromium.launch();
    const page = await browser.newPage({ locale: "en-US", viewport: { width: 1350, height: 950 } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(url);
    const input = page.locator('[data-composer-input][contenteditable="true"]').first();
    await input.fill("Show a counter");
    await input.press("Enter");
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
    await browser?.close();
    host.kill();
    const timeout = setTimeout(() => host.kill("SIGKILL"), 5000).unref();
    await exited;
    clearTimeout(timeout);
    await rm(cwd, { recursive: true, force: true });
  }
});
