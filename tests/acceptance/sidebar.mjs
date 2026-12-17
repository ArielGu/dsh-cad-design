import assert from 'node:assert/strict'

export async function checkSidebar(page, pins, bindings) {
  const panel = page.locator('.drawingPilot')
  async function verify(pin) {
    const id = bindings.find(([, run]) => run === pin.run)[2]
    await page.locator('.drawingPilot[data-session="' + id + '"]').waitFor()
    assert.equal(await panel.getAttribute('data-run'), pin.run)
    assert.equal(await panel.getAttribute('data-version'), pin.version)
    assert.equal(await panel.count(), 1)
    return id
  }
  async function select(pin) {
    await panel.getByText('切换任务', { exact: true }).click()
    await page
      .getByRole('button', {
        name: '打开 · ' + pin.task + ' / ' + pin.run,
        exact: true,
      })
      .click()
    const toggle = page.getByRole('button', { name: '打开右侧边栏' })
    const expected = page.locator('.drawingPilot[data-run="' + pin.run + '"]')
    await toggle.or(expected).first().waitFor()
    if (await toggle.isVisible()) {
      await toggle.click()
      await page.getByText('绘图工作区', { exact: true }).first().click()
    }
    return verify(pin)
  }
  const first = await verify(pins[0])
  const other = await select(pins[1])
  assert.notEqual(first, other)
  // Use a finite SSE response, then reset the next request. Chromium offline
  // emulation can leave an established loopback stream open.
  let attempts = 0
  const pattern = '**/drawing/events?**'
  const handle = async (route) => {
    const url = new URL(route.request().url())
    if (url.searchParams.get('session') !== first) return route.continue()
    attempts++
    if (attempts === 1) {
      return route.fulfill({
        contentType: 'text/event-stream',
        body: ': heartbeat\n\n',
      })
    }
    if (attempts === 2) return route.abort('connectionreset')
    await route.continue()
  }
  await page.route(pattern, handle)
  await page.evaluate(() => {
    window.sidebarStates = []
    // Keep native transport and capture its first live frame for progress fixtures.
    window.EventSource = class extends EventSource {
      constructor(url, opts) {
        super(url, opts)
        if (new URL(this.url).pathname === '/drawing/events')
          this.addEventListener('message', (e) => {
            if (e.isTrusted)
              window.drawingStream = {
                events: this,
                snapshot: JSON.parse(e.data),
              }
          })
      }
    }
    new MutationObserver(() => {
      const state = document.querySelector(
        '.drawingProgress,[data-connection=offline]',
      )
      if (state) window.sidebarStates.push(state.textContent)
    }).observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    })
  })
  const online = page.waitForResponse(
    (r) =>
      attempts >= 3 &&
      new URL(r.url()).pathname === '/drawing/events' &&
      r.status() === 200,
  )
  const [, response] = await Promise.all([select(pins[0]), online])
  assert.equal(new URL(response.url()).searchParams.get('session'), first)
  await verify(pins[0])
  await page.unroute(pattern, handle)
  assert(
    (await page.evaluate(() => window.sidebarStates)).some((s) =>
      s.includes('正在重连'),
    ),
  )
  const send = (session, elapsed) =>
    page.evaluate(
      ({ session, elapsed }) => {
        const { events, snapshot } = window.drawingStream
        const progress =
          elapsed == null
            ? null
            : {
                stage: 'analyze_target_ceiling',
                checkpoint: 'view_plans',
                elapsed,
              }
        events.dispatchEvent(
          new MessageEvent('message', {
            data: JSON.stringify({ ...snapshot, session, progress }),
          }),
        )
      },
      { session, elapsed },
    )
  const progress = panel.locator('.drawingProgress')
  await send(first, 17)
  await progress.filter({ hasText: '正在查看完整图纸 · 17 秒' }).waitFor()
  await send(other, 999)
  await page.evaluate(
    () =>
      new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done)),
      ),
  )
  assert.match(await progress.innerText(), /17 秒/)
  await send(first, 18)
  await progress.filter({ hasText: '18 秒' }).waitFor()
  await send(first, null)
  await progress.waitFor({ state: 'detached' })
  console.log(
    'Switched A → B → A, filtered foreign progress, recovered real SSE after EOF and reset',
  )
}
