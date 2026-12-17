import { checkSidebar } from "./sidebar.mjs";
import { start, workspaceConfig } from "../../scripts/start.mjs";
import { connectPanel } from "./installed-panel.mjs";
import { chromium } from "playwright-core";
import {
  writeFile,
  mkdtemp,
  symlink,
  readFile,
  copyFile,
  chmod,
  rm,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";

const base = await mkdtemp(resolve(".dsh/session-test-"));
await symlink(resolve(".dsh/node_modules"), join(base, "node_modules"));
await copyFile("tests/fixtures/idle-codex.cjs", join(base, "codex"));
await chmod(join(base, "codex"), 0o700);
delete process.env.DSH_MODEL_PROVIDER;
delete process.env.DEEPSEEK_API_KEY;
delete process.env.CODEX_HOME;
process.env.HOME = base;
process.env.PATH = base + ":" + process.env.PATH;
const settings = await workspaceConfig();
const [first, second] = settings.workspace.pins;
assert(second);
const catalog = join(base, "workspace.json");
const pins = settings.workspace.pins;
const runs = pins.map((_, i) => i + ".json");
for (const [i, pin] of pins.entries())
  await writeFile(
    join(base, runs[i]),
    JSON.stringify({ ...settings.project, pin }),
  );
const save = (items) =>
  writeFile(
    catalog,
    JSON.stringify({ name: settings.workspace.name, runs: items }),
  );
await save(runs.slice(0, 1));
settings.workspace = { ...settings.workspace, file: catalog, pins: [first] };
const file = process.argv[2];
const release = file
  ? {
      file,
      sha256: (await readFile("releases/" + file + ".sha256", "utf8")).slice(
        0,
        64,
      ),
    }
  : undefined;
let app = await start({ base, ...settings, release, stdio: "pipe" });
let data = "",
  browser;
const waitFor = async (fn, n = 120) => {
  for (let i = 0; i < n; i++) {
    const value = await fn();
    if (value) return value;
    await wait(100);
  }
  throw Error("timeout " + fn.toString().slice(0, 70));
};
try {
  for (const s of [app.child.stdout, app.child.stderr])
    s.on("data", (c) => (data += c));
  const url = await waitFor(() => {
    if (app.child.exitCode !== null) throw Error("web exit");
    return data.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[\w-]+/)?.[0];
  }, 600);
  await waitFor(async () => {
    const info = JSON.parse(
      await readFile(join(base, "application/home/storages/workspace.json")),
    );
    return Object.values(info.tables.workspaces).some(
      (x) =>
        x.title === settings.workspace.name &&
        x.sessionIds.length >= settings.workspace.pins.length,
    );
  }, 180);
  const info = JSON.parse(
    await readFile(join(base, "application/home/storages/workspace.json")),
  );
  const w = Object.values(info.tables.workspaces).find(
    (x) => x.title === settings.workspace.name,
  );
  assert.equal(w.sessionIds.length, 1);
  await save(runs);
  await waitFor(
    async () =>
      Object.values(
        JSON.parse(
          await readFile(
            join(base, "application/home/storages/workspace.json"),
          ),
        ).tables.workspaces,
      ).some(
        (x) =>
          x.title === settings.workspace.name &&
          x.sessionIds.length === pins.length,
      ),
    150,
  );
  console.log("hot added", pins.length - 1);
  console.log("provisioned", w.sessionIds.length);
  browser = await chromium.launch({ channel: "chrome" });
  const calls = async () =>
    (await readFile(join(base, "calls"), "utf8").catch(() => ""))
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((s) => JSON.parse(s));
  const live = (pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  const bindings = (items) =>
    items.map(({ id, run, session }) => [id, run, session]).sort();
  let original;
  async function run(pin) {
    const page = await connectPanel(
      browser,
      url,
      app.key,
      true,
      pin.run,
      (tasks) => {
        assert.equal(tasks.length, pins.length);
        assert.equal(new Set(tasks.map((t) => t.session)).size, pins.length);
        original ??= bindings(tasks);
        assert.deepEqual(bindings(tasks), original);
      },
    );
    await page.locator(".drawingPilot").waitFor();
    const count = (await calls()).length;
    const editor = page.locator("[contenteditable=true]:visible").first();
    await editor.fill("offline cancellation test");
    await editor.press("Enter");
    const pids = await waitFor(async () => (await calls())[count], 300);
    return { page, pids };
  }
  const a = await run(first),
    b = await run(second);
  await a.page.getByRole("button", { name: "停止生成", exact: true }).click();
  await waitFor(() => a.pids.every((pid) => !live(pid)), 50);
  assert(b.pids.every(live));
  console.log("stopped only first");
  await b.page.close();
  await waitFor(() => b.pids.every((pid) => !live(pid)), 50);
  await wait(800);
  assert.equal(app.child.exitCode, null);
  assert.equal((await fetch(url, { redirect: "manual" })).status < 400, true);
  assert((await a.page.locator(".drawingPilot").count()) > 0);
  console.log("stopped second, web live");
  await a.page.close();
  const before = JSON.parse(
    await readFile(join(base, "application/home/storages/workspace.json")),
  );
  const ids = Object.values(before.tables.workspaces).find(
    (x) => x.title === settings.workspace.name,
  ).sessionIds;
  assert(original);
  for (const [, , session] of original) assert(ids.includes(session));
  await app.close();
  data = "";
  app = await start({
    base,
    ...settings,
    workspace: { ...settings.workspace, pins },
    release,
    stdio: "pipe",
  });
  for (const stream of [app.child.stdout, app.child.stderr])
    stream.on("data", (c) => (data += c));
  const resumed = await waitFor(
    () => data.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[\w-]+/)?.[0],
    600,
  );
  const boot = JSON.parse(
    await readFile(join(base, "application/home/storages/workspace.json")),
  );
  const bootIds = Object.values(boot.tables.workspaces).find(
    (x) => x.title === settings.workspace.name,
  ).sessionIds;
  assert.deepEqual([...bootIds].sort(), [...ids].sort());
  let reopened;
  const restored = await connectPanel(
    browser,
    resumed,
    app.key,
    true,
    first.run,
    (tasks) => {
      reopened = bindings(tasks);
    },
  );
  await restored.locator(".drawingPilot").waitFor();
  const after = JSON.parse(
    await readFile(join(base, "application/home/storages/workspace.json")),
  );
  const saved = Object.values(after.tables.workspaces).find(
    (x) => x.title === settings.workspace.name,
  ).sessionIds;
  // A fresh browser may open its own unbound DSH chat.
  assert.deepEqual(reopened, original);
  for (const [, , session] of original) assert(saved.includes(session));
  assert.equal((await calls()).length, 2);
  console.log("restart reused sessions without replay");
  if (process.argv.includes("--sidebar")) {
    await checkSidebar(restored, pins, original);
    assert.equal((await calls()).length, 2);
  }
  if (process.argv.includes("--switch-provider")) {
    await restored.close();
    await app.close();
    data = "";
    app = await start({
      base,
      ...settings,
      workspace: { ...settings.workspace, pins },
      release,
      stdio: "pipe",
      provider: "deepseek",
    });
    for (const stream of [app.child.stdout, app.child.stderr])
      stream.on("data", (c) => (data += c));
    const next = await waitFor(
      () => data.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[\w-]+/)?.[0],
      600,
    );
    let alternate;
    const panel = await connectPanel(
      browser,
      next,
      app.key,
      false, // Dismiss the optional DeepSeek API key dialog.
      first.run,
      (tasks) => {
        alternate = bindings(tasks);
      },
    );
    await panel.locator(".drawingPilot").waitFor();
    assert.deepEqual(
      alternate.map(([id, run]) => [id, run]),
      original.map(([id, run]) => [id, run]),
    );
    for (const [, , session] of alternate)
      assert(session && !saved.includes(session));
    assert.equal((await calls()).length, 2);
    console.log("DeepSeek opened isolated sessions without replay");
  }
} catch (e) {
  console.log(data.slice(-1300).replace(/token=[\w-]+/g, "token=***"));
  throw e;
} finally {
  await browser?.close();
  await app.close();
  await rm(base, { force: true, recursive: true });
}
