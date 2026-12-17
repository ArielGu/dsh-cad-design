import assert from "node:assert/strict";
async function openPanel(page) {
  await page
    .getByRole("button", { name: "打开右侧边栏" })
    .click({ timeout: 90000 });
  await page.getByText("绘图工作区", { exact: true }).first().click();
}
export async function connectPanel(browser, url, key, mode, run, onTasks) {
  const page = await browser.newPage({
    locale: "zh-CN",
    viewport: { width: 1500, height: 970 },
  });
  page.setDefaultTimeout(22000);
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.addLocatorHandler(
    page.getByText("继续", { exact: true }),
    (b) => b.click(),
    { times: 1 },
  );
  if (!mode)
    await page.addLocatorHandler(
      page
        .locator('[role="presentation"]')
        .getByRole("button", { name: "关闭", exact: true })
        .last(),
      (b) => b.click(),
      { times: 1 },
    );
  await openPanel(page);
  const form = page.getByLabel("审阅码", { exact: true });
  const toggle = page.getByRole("button", { name: "打开右侧边栏" });
  await form.or(toggle).first().waitFor({ timeout: 45000 });
  if (await toggle.isVisible()) await openPanel(page);
  await form.waitFor({ timeout: 45000 });
  await page.getByLabel("审阅码", { exact: true }).fill(key);
  const response = page.waitForResponse(
    (r) => new URL(r.url()).pathname === "/drawing/bind",
  );
  const before = await page
    .locator("form[data-session]")
    .getAttribute("data-session");
  await page.getByText(/^连接(只读|绘图)项目$/).click();
  const result = await response;
  assert.equal(result.status(), 200);
  let saved = await result.json();
  if (saved.tasks) {
    onTasks?.(saved.tasks);
    const match = saved.tasks.filter((task) => task.run === run);
    assert.equal(match.length, 1, "Select one declared business Run");
    const target = match[0];
    const binding = page.waitForResponse(
      (r) => new URL(r.url()).searchParams.get("task") === target.id,
    );
    await page
      .getByRole("button", {
        name:
          (target.session ? "打开" : "新建") +
          " · " +
          target.task +
          " / " +
          run,
        exact: true,
      })
      .click();
    const bound = await binding;
    assert.equal(bound.status(), 200);
    saved = await bound.json();
    if (target.session) assert.equal(saved.session, target.session);
  }
  if (saved.session !== before) {
    console.log("Opening saved session");
    await page.locator("form[data-session]").waitFor({ state: "detached" });
    const toggle = page.getByRole("button", { name: "打开右侧边栏" });
    await toggle.or(page.locator(".drawingPilot")).first().waitFor();
    if (await toggle.isVisible()) await openPanel(page);
  }

  return page;
}
