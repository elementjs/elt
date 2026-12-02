import { expect, type Page, test } from "../fixture"

// A table's cells use the type their column declares in the row schema (docs/md/object-editor.md,
// "Table"), and a table only lays out rows it can predict the columns of.

type W = Window & { o_root: { get(): any }; o_ro: { set(v: boolean): void } }

/** A custom factory for numbers, shown as `<span data-dur>` ("1h05m" for 3900 seconds). */
const DURATION = `class Duration extends E.Factory {
  kind = "duration"
  canHandle(v) { return typeof v === "number" }
  render(o_value) {
    const span = document.createElement("span")
    span.dataset.dur = ""
    const sync = () => { const s = o_value.get(); span.textContent = Math.floor(s / 3600) + "h" + String(Math.floor(s % 3600 / 60)).padStart(2, "0") + "m" }
    return { render: () => { sync(); return span }, o_error: window.__ELT__.o(null) }
  }
}
const duration = new Duration({})`

/** Mount a shell on `value` with `schema` (both sources evaluated in the page, with `E` and `duration` in scope). */
async function mount(page: Page, value: string, schema: string) {
  await page.evaluate(
    ({ value, schema, duration }) => {
      const { o, node_append } = window.__ELT__
      const E = window.__ELT__.Editor
      const w = window as unknown as W
      const make = (src: string) => new Function("E", `${duration}; return ${src}`)(E)
      const o_root = o<unknown>(make(value))
      const o_ro = o(false)
      w.o_root = o_root
      w.o_ro = o_ro
      const shell = new E.ObjectEditorShell(o_root, { packed: true, readonly: o_ro, schema: make(schema) })
      shell.node.id = "shell"
      node_append(document.body, shell.node)
    },
    { value, schema, duration: DURATION },
  )
  await page.evaluate(() => window.__ELT__.frames(3))
}

const durations = (page: Page) => page.locator("#shell [data-dur]").allTextContents()

const ROWS = `[{ name: "a", d: 3900 }, { name: "b", d: 60 }]`
const ROW_SCHEMA = `E.object({ properties: [{ name: "name", type: E.string() }, { name: "d", type: duration }] })`

test("each row's cell in a column uses the type the schema declares for it", async ({ page }) => {
  await mount(page, ROWS, `E.array({ mode: "table", values: ${ROW_SCHEMA} })`)
  expect(await durations(page)).toEqual(["1h05m", "0h01m"])
  // The other column, declared as a string, is still its own widget: the types are per column.
  expect(
    await page.locator("#shell input[type=text]").evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value)),
  ).toEqual(["a", "b"])
})

test("auto mode picks the table for uniform rows and still types the columns", async ({ page }) => {
  await mount(page, ROWS, `E.array({ values: ${ROW_SCHEMA} })`)
  expect(await page.locator("#shell e-grid-row[sticky]").count()).toBe(1)
  expect(await durations(page)).toEqual(["1h05m", "0h01m"])
})

test("a column named by a RegExp property takes that property's type", async ({ page }) => {
  await mount(
    page,
    `[{ t_a: 3900, t_b: 60 }]`,
    `E.array({ mode: "table", values: E.object({ properties: [{ name: /^t_/, type: duration }] }) })`,
  )
  expect(await durations(page)).toEqual(["1h05m", "0h01m"])
})

test("a custom column stays in effect in a read-only editor", async ({ page }) => {
  await mount(page, ROWS, `E.array({ mode: "table", values: ${ROW_SCHEMA} })`)
  await page.evaluate(() => (window as unknown as W).o_ro.set(true))
  await page.evaluate(() => window.__ELT__.frames(2))
  expect(await durations(page)).toEqual(["1h05m", "0h01m"])
})

test("a value the column's type rejects shows the generic widget, the other rows keep the column's", async ({
  page,
}) => {
  await mount(
    page,
    `[{ name: "a", d: 3900 }, { name: "b", d: "n/a" }]`,
    `E.array({ mode: "table", values: ${ROW_SCHEMA} })`,
  )
  expect(await durations(page)).toEqual(["1h05m"])
  expect(
    await page.locator("#shell input[type=text]").evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value)),
  ).toEqual(["a", "b", "n/a"])
})

test("with free_keys: false, a column the schema doesn't declare is unsupported, not generic", async ({ page }) => {
  await mount(
    page,
    `[{ d: 3900, extra: 1 }]`,
    `E.array({ mode: "table", columns: ["d", "extra"], values: E.object({ free_keys: false, properties: [{ name: "d", type: duration }] }) })`,
  )
  expect(await durations(page)).toEqual(["1h05m"])
  expect(await page.locator("#shell em", { hasText: "Unsupported value here" }).count()).toBe(1)
})

test("a table nested in an object property types its own columns when opened", async ({ page }) => {
  await mount(
    page,
    `{ runs: [{ name: "a", d: 3900 }] }`,
    `E.object({ properties: [{ name: "runs", type: E.array({ mode: "table", values: ${ROW_SCHEMA} }) }] })`,
  )
  await page.locator("#shell button[title='Open runs']").click()
  await page.evaluate(() => window.__ELT__.frames(3))
  expect(await durations(page)).toEqual(["1h05m"])
})

test("a column's menu and its cell agree: the menu offers the types of the column's slot", async ({ page }) => {
  await mount(
    page,
    `[{ d: 3900 }]`,
    `E.array({ mode: "table", values: E.object({ properties: [{ name: "d", type: E.either(duration, E.string()) }] }) })`,
  )
  await page.locator("#shell [data-dur]").first().click({ button: "right" })
  const menu = page.locator('[popover].open [role="menu"]')
  await expect(menu.getByText("Change type…")).toHaveCount(1)
})

test.describe("rows a table can't predict the columns of", () => {
  const EITHER = `E.either(${ROW_SCHEMA}, E.object({ properties: [{ name: "url", type: E.string() }] }))`

  test('mode: "table" refuses them when the schema is built', async ({ page }) => {
    const message = await page.evaluate(() => {
      const E = window.__ELT__.Editor
      try {
        E.array({ mode: "table", values: E.either(E.object(), E.string()) })
        return null
      } catch (e) {
        return String(e)
      }
    })
    expect(message).toContain('mode: "table"')
  })

  test("auto mode lays them out as a list, whatever the data looks like", async ({ page }) => {
    await mount(page, ROWS, `E.array({ values: ${EITHER} })`)
    expect(await page.locator("#shell e-grid-row[sticky]").count()).toBe(0)
  })
})
