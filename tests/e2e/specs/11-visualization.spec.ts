/**
 * Visualization (Perses): open the seeded dashboard, then one create → edit → delete round trip.
 *
 * The round trip works on `e2e-crud-*`, created and removed by the test itself, so the shared
 * `e2e-dashboard` is never touched. Server state is verified through the dashboards HTTP API, not
 * only through what the UI shows.
 */
import { expect, test } from '../fixtures'
import { E2E_DASHBOARD } from '../env'
import { deleteDashboard, listDashboards, readDashboard } from '../data/http'
import { visit, visitCreate } from '../helpers'

const CRUD = 'e2e-crud-dashboard'
const PANEL = 'e2e-crud-panel'

const names = async () => (await listDashboards()).map((entry) => entry.name)
const sidebarItem = (page: Parameters<typeof visit>[0], name: string) =>
  page.locator('.gpt-sidebar-menu-row', {
    has: page.locator('.gpt-sidebar-menu-text', { hasText: new RegExp(`^${name}$`) }),
  })
const editButton = (page: Parameters<typeof visit>[0]) =>
  page.frameLocator('iframe').getByRole('button', { name: 'Edit', exact: true }).first()

test.describe('visualization', () => {
  test('seeded dashboard opens in the viewer', async ({ app }) => {
    await visit(app, `/dashboard/perses?dashboard=${encodeURIComponent(E2E_DASHBOARD)}`)
    await expect(sidebarItem(app, E2E_DASHBOARD)).toBeVisible()
    await expect(app.locator('iframe')).toHaveAttribute('src', new RegExp(`name=${E2E_DASHBOARD}\\.json`))
    await expect(editButton(app)).toBeVisible({ timeout: 20_000 })
  })

  test('switching dashboards keeps the current document visible until the next one is ready', async ({ app }) => {
    const first = 'e2e-switch-first'
    const second = 'e2e-switch-second'
    const dashboardsUrl = (url: URL) => url.pathname === '/v1/dashboards'
    const iframeDocumentUrl = (url: URL) => url.pathname === '/dashboard.html'
    let delayIframeDocument = false

    await app.route(dashboardsUrl, (route) =>
      route.fulfill({ json: { dashboards: [{ name: first }, { name: second }] } })
    )
    await app.route(iframeDocumentUrl, async (route) => {
      if (!delayIframeDocument || route.request().resourceType() !== 'document') return route.continue()
      await new Promise((resolve) => {
        setTimeout(resolve, 1000)
      })
      return route.continue()
    })

    try {
      await visit(app, `/dashboard/perses?dashboard=${first}`)
      const iframe = app.locator('iframe.perses-dashboard-iframe')
      const viewer = app.frameLocator('iframe.perses-dashboard-iframe')
      await expect(iframe).toHaveAttribute('src', new RegExp(`name=${first}\\.json`))
      await expect(iframe).toHaveAttribute('src', /[?&]session=/)
      await expect(editButton(app)).toBeVisible()

      delayIframeDocument = true
      await sidebarItem(app, second).click()
      await expect(iframe).toHaveAttribute('src', new RegExp(`name=${second}\\.json`))

      // The next document is intentionally delayed: keep showing the old dashboard and do not
      // render the next one into the old document while the iframe navigates.
      await app.waitForTimeout(500)
      await expect(viewer.getByRole('heading', { name: first, exact: true })).toBeVisible()
      await expect(viewer.getByRole('heading', { name: second, exact: true })).toHaveCount(0)

      await expect(viewer.getByRole('heading', { name: second, exact: true })).toBeVisible({ timeout: 10_000 })
    } finally {
      delayIframeDocument = false
      await app.unroute(dashboardsUrl)
      await app.unroute(iframeDocumentUrl)
    }
  })

  test('dashboards with the same name use distinct iframe sessions', async ({ app }) => {
    const duplicate = 'e2e-switch-same'
    const dashboardsUrl = (url: URL) => url.pathname === '/v1/dashboards'
    await app.route(dashboardsUrl, (route) =>
      route.fulfill({ json: { dashboards: [{ name: duplicate }, { name: duplicate }] } })
    )

    try {
      await visit(app, `/dashboard/perses?dashboard=${duplicate}`)
      const iframe = app.locator('iframe.perses-dashboard-iframe')
      await expect(iframe).toHaveAttribute('src', new RegExp(`name=${duplicate}\\.json`))
      await expect(iframe).toHaveAttribute('src', /[?&]session=remote-0-e2e-switch-same/)
      await expect(editButton(app)).toBeVisible()

      await sidebarItem(app, duplicate).nth(1).click()
      await expect(iframe).toHaveAttribute('src', /[?&]session=remote-1-e2e-switch-same/)
    } finally {
      await app.unroute(dashboardsUrl)
    }
  })

  test('rename keeps the resource key and the draft survives a failed save', async ({ app }) => {
    const key = 'prod.v2'
    const title = 'Production DB'
    const listUrl = (url: URL) => url.pathname === '/v1/dashboards'
    const writeUrl = (url: URL) => url.pathname.startsWith('/v1/dashboards/')
    const writes: Array<{ path: string; key: string; title: string }> = []
    await app.route(listUrl, (route) => route.fulfill({ json: { dashboards: [{ name: key }, { name: 'other' }] } }))
    await app.route(writeUrl, (route) => {
      const request = route.request()
      const data = JSON.parse(request.postDataJSON().content)
      writes.push({ path: new URL(request.url()).pathname, key: data.metadata.name, title: data.spec.display.name })
      return writes.length === 1
        ? route.fulfill({ status: 500, json: { error: 'Simulated failure' } })
        : route.fulfill({ json: {} })
    })
    try {
      await visit(app, `/dashboard/perses?dashboard=${key}`)
      const viewer = app.frameLocator('iframe.perses-dashboard-iframe')
      const toolbar = viewer.locator('.gpt-dashboard-title-toolbar')
      await editButton(app).click()
      await expect(toolbar.locator('.gpt-dashboard-toolbar-actions')).toHaveCount(0)
      await toolbar.getByRole('button').click()
      await toolbar.getByRole('textbox').fill(title)
      await toolbar.getByRole('textbox').press('Enter')
      const save = viewer.getByRole('button', { name: 'Save', exact: true })
      await save.click()
      await expect.poll(() => writes.length).toBe(1)
      await expect(save).toBeEnabled()
      await expect(toolbar).toHaveText(title)
      await save.click()
      await expect(sidebarItem(app, title)).toBeVisible()
      await expect(editButton(app)).toBeVisible()
      await expect(toolbar).toContainText(title)
      expect(writes).toEqual(Array(2).fill({ path: `/v1/dashboards/${key}`, key, title }))
      expect(app.url()).toContain(`dashboard=${key}`)
    } finally {
      await app.unroute(listUrl)
      await app.unroute(writeUrl)
    }
  })

  test('create a dashboard, add a panel, then delete it', async ({ app }) => {
    test.setTimeout(60_000)
    await deleteDashboard(CRUD)
    try {
      await test.step('create a blank dashboard from the modal', async () => {
        await visitCreate(app, '/dashboard/perses')
        const modal = app.locator('.arco-modal:visible')
        await expect(modal).toContainText('New Dashboard')
        await modal.locator('input[placeholder="dashboard-name"]').fill(CRUD)
        await modal.getByRole('button', { name: 'Create', exact: true }).click()

        await expect(sidebarItem(app, CRUD)).toBeVisible()
        await expect(modal).toBeHidden()
        const stored = await readDashboard(CRUD)
        expect(stored.kind).toBe('Dashboard')
        expect(stored.spec.panels).toEqual({})
        await expect(editButton(app)).toBeVisible({ timeout: 20_000 })
      })

      await test.step('add a panel and save: the change reaches the server', async () => {
        // Open it by URL: the sidebar re-selects after the list refreshes, so do not rely on the
        // selection left behind by the create step.
        await visit(app, `/dashboard/perses?dashboard=${encodeURIComponent(CRUD)}`)
        await expect(app.locator('iframe')).toHaveAttribute('src', new RegExp(`name=${CRUD}\\.json`))
        const viewer = app.frameLocator('iframe')
        await editButton(app).click({ timeout: 20_000 })
        await viewer.getByRole('button', { name: 'Add Panel' }).first().click()
        await viewer.getByRole('textbox', { name: 'Name', exact: true }).fill(PANEL)
        await viewer.getByRole('button', { name: 'Add', exact: true }).click()

        const saved = app.waitForResponse(
          (response) => response.url().includes(`/v1/dashboards/${CRUD}`) && response.request().method() === 'POST'
        )
        await viewer.getByRole('button', { name: 'Save', exact: true }).click()
        expect((await saved).ok()).toBe(true)

        const stored = await readDashboard(CRUD)
        const panels = Object.values(stored.spec.panels) as { spec: { display: { name: string } } }[]
        expect(panels.map((panel) => panel.spec.display.name)).toEqual([PANEL])
        // Back in view mode the panel title is rendered by the viewer.
        await expect(viewer.getByText(PANEL).first()).toBeVisible()
      })

      await test.step('delete it from the sidebar menu', async () => {
        const item = sidebarItem(app, CRUD)
        await item.hover()
        await item.locator('.menu-button').click()
        await app.locator('.dashboard-sidebar-menu .arco-dropdown-option', { hasText: /^Delete$/ }).click()

        const deleted = app.waitForResponse(
          (response) => response.url().includes(`/v1/dashboards/${CRUD}`) && response.request().method() === 'DELETE'
        )
        await app.locator('.arco-popconfirm-footer').getByRole('button', { name: 'Confirm' }).click()
        expect((await deleted).ok()).toBe(true)

        await expect(sidebarItem(app, CRUD)).toHaveCount(0)
        const remaining = await names()
        expect(remaining).not.toContain(CRUD)
        // The list after cleanup is thin evidence on its own; keep the server state in the report.
        await test.info().attach('verified.txt', {
          body: `dashboards after delete: ${remaining.join(', ') || '(none)'}`,
          contentType: 'text/plain',
        })
      })
    } finally {
      await deleteDashboard(CRUD)
    }
  })
})
