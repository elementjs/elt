import { expect, type Page, test } from "../fixture"

// `check` (docs/md/object-editor.md, "Checking values"): a composite counts the values its schema's
// `check` functions reject and shows them as a ⚠ on its header line.

type W = Window & { o_root: { get(): any; set(v: any): void } }

/** Mount a shell on `value` (source, with `E` in scope) with `schema` and the editor-wide `options`. */
async function mount(page: Page, value: string, schema: string, options = "{}") {
  await page.evaluate(
    ({ value, schema, options }) => {
      const { o, node_append } = window.__ELT__
      const E = window.__ELT__.Editor
      const make = (src: string) => new Function("E", `return ${src}`)(E)
      const o_root = o<unknown>(make(value))
      ;(window as unknown as W).o_root = o_root
      const shell = new E.ObjectEditorShell(o_root, { packed: true, schema: make(schema), ...make(options) })
      shell.node.id = "shell"
      node_append(document.body, shell.node)
    },
    { value, schema, options },
  )
  await page.evaluate(() => window.__ELT__.frames(3))
}

const NEGATIVE = `E.number({ check: (v) => (v < 0 ? "negative" : null) })`
const table = (extra = "") =>
  `E.array({ mode: "table", ${extra} values: E.object({ properties: [{ name: "n", type: ${NEGATIVE} }] }) })`
/** The text of the error warning(s) on the headers, "" when there is none. */
const warnings = (page: Page) =>
  page
    .locator("#shell")
    .evaluate((el) =>
      [...el.querySelectorAll("span[title]")]
        .filter((s) => /errors?$/.test(s.textContent ?? ""))
        .map((s) => `${s.textContent!.replace("⚠ ", "")} | ${s.getAttribute("title")}`),
    )

test("a table counts the cells its column's check rejects, and follows the edits", async ({ page }) => {
  await mount(page, `[{ n: -1 }, { n: 2 }, { n: -5 }]`, table())
  expect(await warnings(page)).toEqual(["2 errors | negative (×2)"])
  // Fixing a cell drops it from the count; fixing the last one removes the warning.
  const inputs = page.locator("#shell input[type=number]")
  await inputs.nth(0).fill("1")
  await expect.poll(() => warnings(page)).toEqual(["1 error | negative"])
  await inputs.nth(2).fill("3")
  await expect.poll(() => warnings(page)).toEqual([])
})

test("a list, a set, a map and an object count theirs too, and a check applies to the value it is on", async ({
  page,
}) => {
  await mount(
    page,
    `{ list: [-1, 1], set: new Set([-1, -2]), map: new Map([["a", -1]]), box: { lo: 5, hi: 1 } }`,
    `E.object({ properties: [
      { name: "list", type: E.array({ values: ${NEGATIVE} }) },
      { name: "set", type: E.set({ values: ${NEGATIVE} }) },
      { name: "map", type: E.map({ keys: E.string(), values: ${NEGATIVE} }) },
      { name: "box", type: E.object({ check: (v) => (v.lo > v.hi ? "inverted" : null), properties: [{ name: "lo", type: E.number() }, { name: "hi", type: E.number() }] }) },
    ] })`,
  )
  // A cell that is a composite preview only reports its own check: the root counts the box's, not what the list, set and map hold (they are not open).
  expect(await warnings(page)).toEqual(["1 error | inverted"])
  for (const [name, expected] of [
    ["list", ["1 error | negative"]],
    ["set", ["2 errors | negative (×2)"]],
    ["map", ["1 error | negative"]],
  ] as const) {
    await page.evaluate(() => document.querySelector("#shell")!.remove())
    await mount(
      page,
      { list: `[-1, 1]`, set: `new Set([-1, -2])`, map: `new Map([["a", -1]])` }[name],
      {
        list: `E.array({ values: ${NEGATIVE} })`,
        set: `E.set({ values: ${NEGATIVE} })`,
        map: `E.map({ keys: E.string(), values: ${NEGATIVE} })`,
      }[name],
    )
    expect(await warnings(page)).toEqual(expected)
  }
})

test("only the rows on the page are counted, unless check_all asks for the whole collection", async ({ page }) => {
  const rows = `Array.from({ length: 5000 }, (_, i) => ({ n: i === 4999 ? -1 : 1 }))`
  await mount(page, rows, table())
  expect(await warnings(page)).toEqual([])
  await page.evaluate(() => document.querySelector("#shell")!.remove())
  // As a node option...
  await mount(page, rows, table("check_all: true,"))
  expect(await warnings(page)).toEqual(["1 error | negative"])
  await page.evaluate(() => document.querySelector("#shell")!.remove())
  // ...or editor-wide, which a node option replaces.
  await mount(page, rows, table(), `{ check_all: true }`)
  expect(await warnings(page)).toEqual(["1 error | negative"])
  await page.evaluate(() => document.querySelector("#shell")!.remove())
  await mount(page, rows, table("check_all: false,"), `{ check_all: true }`)
  expect(await warnings(page)).toEqual([])
})

test("check_all counts what a nested composite holds, without opening it", async ({ page }) => {
  const schema = `E.object({ check_all: true, properties: [{ name: "runs", type: E.array({ values: ${NEGATIVE} }) }] })`
  await mount(page, `{ runs: [1, -1, -2] }`, schema)
  expect(await warnings(page)).toEqual(["2 errors | negative (×2)"])
})

test("with check_all, an edit checks again only the rows it changed", async ({ page }) => {
  await mount(
    page,
    `Array.from({ length: 50 }, () => ({ n: 1 }))`,
    `E.array({ mode: "table", check_all: true, values: E.object({ properties: [{ name: "n", type: E.number({ check: (v) => { (window.__calls ??= []).push(v); return v < 0 ? "negative" : null } }) }] }) })`,
  )
  const calls = () => page.evaluate(() => ((window as any).__calls as unknown[]).length)
  const first = await calls()
  expect(first).toBeGreaterThanOrEqual(50)
  await page.locator("#shell input[type=number]").first().fill("-2")
  await expect.poll(() => warnings(page)).toEqual(["1 error | negative"])
  // The 49 other rows keep their objects: one new row checked, perhaps twice (the widget's own check).
  expect((await calls()) - first).toBeLessThanOrEqual(3)
})

test("a schema with no check does no checking: no warning, and the composite reports no error", async ({ page }) => {
  const result = await page.evaluate(() => {
    const E = window.__ELT__.Editor
    const { o } = window.__ELT__
    const plain = E.array({ values: E.number() })
    const checked = E.array({ values: E.number({ check: () => null }) })
    return {
      plain: plain.render(o<unknown>([1])).o_error === plain.render(o<unknown>([2])).o_error,
      checked: checked.render(o<unknown>([1])).o_error === checked.render(o<unknown>([2])).o_error,
    }
  })
  // The plain one hands out the shared "nothing to report" observable, the checked one its own.
  expect(result).toEqual({ plain: true, checked: false })
})

test("`check` is a validation function, not an attribute of the control", async ({ page }) => {
  await mount(page, `[1]`, `E.array({ values: ${NEGATIVE} })`)
  expect(await page.locator("#shell input[check]").count()).toBe(0)
})
