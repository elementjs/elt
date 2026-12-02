---
title: Object Editor
order: 110
section: UI Recipes
---

# Object Editor

`<ObjectEditor model={o_value} />` (`elt/editor`) renders a generic tree/table editor over an `Observable` holding any JSON-like value: objects, arrays (list or table layout), `Set`s, `Map`s, and free-form "unknown mode" documents. Every example below is live, using the actual `elt/editor` package.

**Unstable:** `elt/editor` is under active development and its API may change without notice: it does not follow semantic versioning, and a minor release of elt can break it. Do not build on it in code that must keep working across elt upgrades.

## Using the component

`<ObjectEditor model={o_value} />` edits the value held by `o_value` in place: edits write into the observable, and writes made elsewhere show up in the editor. Its attributes:

| Attribute | Type | Does |
| --------- | ---- | ---- |
| `model` | `Observable<T>` | The edited value (required). Any observable works, whatever the type of its value: the editor handles it as `unknown`, and before a value is written back into the model the schema's `canHandle` must accept it (otherwise the write throws). Declare the model `o<unknown>(…)` when its value can change to something its type doesn't describe. With `readonly` set to `true`, `o.RO<T>`: a `ReadonlyObservable` or a plain value works too ([Read-only](#read-only)) |
| `schema` | a schema (`object(...)`, `array(...)`, `either(...)`, …) | What the value may hold. Without it, the editor works in unknown mode: any JSON-like value, with its type changeable |
| `prefer_popups` | `o.RO<boolean>` | Open nested values in a popup instead of a new column to the right (a schema can still choose per value) |
| `packed` | `o.RO<boolean>` (default `false`) | Draw each column as one framed group whose header line, toolbar and rows touch and share lines. Without it, a column has no frame: its rows are spaced by the usual elt/ui spacing. See [Packed or not](#packed-or-not) |
| `show_title`, `show_filter`, `show_add`, `show_menu` | `o.RO<boolean>` (default `true`) | Which parts of a column appear. See [Showing and hiding parts](#showing-and-hiding-parts) |
| `readonly` | `o.RO<boolean>` (default `false`) | Show the value without letting the editor change it. `true`, not an observable, also lets the model be read-only and turns the history off. See [Read-only](#read-only) |
| `check_all` | `o.RO<boolean>` (default `false`) | What the ⚠ of values in error covers: the values on the page, or the whole collection. See [Checking values](#checking-values) |
| `show_undo_redo` | `o.RO<boolean>` (default `true`) | The *Undo*/*Redo* buttons of the root column's header line (icons, shown only when there is something to undo or redo) |
| `out_breadcrumb` | `o.Out<string[]>` | Written with the titles of the opened columns after the root (`[]` when only the root is open), when the editor is built, then on every change while it is on screen. You create the observable and read it; the editor only writes it. See [Components § Reactive attributes](./components.md#reactive-attributes) |
| `undo` | `{ depth?, import_undo_depth? } \| false` | Size of the *Undo*/*Redo* history. `false` turns the history off: no buttons, no shortcut |

`class` and `style` apply to the editor's outer row, like on any element.

The attributes typed `o.RO<boolean>` take a boolean or an observable of one, and the editor follows the observable: flipping `packed` re-styles the open columns, flipping a `show_*` shows or hides the part, flipping `readonly` locks or unlocks the open columns. `prefer_popups` is read each time a value opens, so a change applies to the next one. `schema`, `undo` and `breadcrumb` are read once, when the editor is built. The same options on a schema node (`object({ packed: true })`) are plain booleans.

*Undo* and *Redo* are also on Ctrl+Z and Ctrl+Shift+Z (Cmd on macOS) while focus is inside the editor, whether or not their buttons are shown, unless it is [read-only](#read-only). In a text field, the keys are left to the browser, which undoes the typing in that field.

## Packed or not

The editor can be packed. By default it is not: a column has no frame and no background, and its header line, toolbar and rows are plain elt/ui rows and columns, each widget keeping its own border. The fields, the header line and the toolbar of a column are spaced as widgets are (`component` step), and the columns are spaced from one another as components are (`section` step). A row's key and its input are aligned on the baseline of their first line. This is the form look: use it to edit the fields of a record.

`packed` gives each column a frame in which the header line, the toolbar and the rows touch and are separated by thin lines. This is the look of the examples below, unless they say otherwise.

`packed` is also an option of every schema node (`object({ packed: true, … })`), and then replaces the attribute for that node. Unlike the other settings, it carries on to what the node opens: the columns and popups opened from a packed node are packed, and those opened from an unpacked one are not, until a node sets it again. A popup is always a framed panel; packed, its content is one group; unpacked, it is rows. It opens below the cell (above when there is no room), flush with the cell's left edge when the cell is in the left half of the page and with its right edge otherwise, so it grows towards the room there is.

The grid of a table (an array of objects shown with a column per key) is always packed, whatever `packed` says: it is a spreadsheet-like control whose cells need their lines. The frame, header line and toolbar around it follow the setting.

## Showing and hiding parts

Each of these is an attribute of `<ObjectEditor>`, which sets it for every column, and an option of a schema node, which replaces it for that node only (what the node opens is not affected).

| Setting | Shows |
| ------- | ----- |
| `show_title` | The label of the header line, with the type icon: the key the column was opened from and the type (`address · Object (3)`). *Undo*/*Redo*, × and `…` stay |
| `show_filter` | The filter of the toolbar |
| `show_add` | The *Add* button of the header line |
| `show_menu` | The `…` button and the right-click menus: change type, import/export, remove. Without them, the browser's own menu shows |

A part that would be empty goes away: the toolbar without its filter, and the root's header line with no label, `…`, *Add*, or *Undo*/*Redo* to offer. A schema node also has `show_import_export`, for the import/export entries of its `…` menu only.

## Read-only

`readonly` shows the value without letting the editor change it; writes made to the model elsewhere still show up.

`readonly` set to `true` (`<ObjectEditor readonly model={…} />`) is read-only for good: the model may then be a `ReadonlyObservable` (an `o.expression`, a `.tf()` without a revert) or a plain value, and the editor keeps no *Undo* history (`undo` can only be `false`). An observable `readonly`, or a variable typed `boolean`, may turn editing back on, so the model must be an `Observable`; TypeScript refuses a read-only model there.

While `readonly` holds:

- The fields can't be edited: text and number fields are read-only (their text can still be selected and copied), switches and selects are disabled, a date field is read-only and loses its buttons.
- There is no *Add* button, no *Undo*/*Redo* button and no Ctrl+Z, and a `null` or `undefined` value is plain text instead of a button opening the type list.
- The menus have nothing left to offer, so the browser's own menu shows and the `…` button goes away. In a text field, the menu keeps its Edit section, where only Copy and Select all are available.
- Opening a nested value (in a column or a popup), the filter, scrolling and resizing table columns work as usual. What opens is read-only too.
- As a last guard, the `readonly` attribute makes the editor refuse any write to the model, so a custom widget that ignores the setting changes nothing either (its control may still show what was typed). The schema option below has no such guard.

`readonly` is also an option of every composite schema node (`object({ readonly: true, … })`). Unlike the other options, it only adds: a node with `readonly: true` and everything it opens are read-only, and `readonly: false` doesn't make a node editable in a read-only editor, or under a read-only node. The value's parent can still remove it or change its type through its row's menu.

Switches and selects take the disabled look. Text, number and date fields keep their usual look: elt/ui draws no read-only state, so they look editable.

With an observable `readonly`, the *Undo* history still records the writes made to the model elsewhere, for when editing comes back. For a viewer whose value is large and often replaced, set `readonly` to `true`, or also set `undo={false}`.

## Type colors and icons

Each value type has a color and an icon. A column takes the color of the type it shows: its frame, the lines inside it, the text of its header line, a table's header and the buttons of its toolbar. A nested value's button and the simple values that write text (`null`, numbers, dates) have their text in the same color; a boolean's switch follows the column's color, mixed into the text color so it stays readable. Strings (and the colors and selects, which hold strings) keep the plain text color.

| Type | Color |
| ---- | ----- |
| `null`, `undefined`, booleans | magenta (a boolean's switch itself keeps the column's color) |
| numbers | purple |
| objects | cyan |
| maps | cyan green |
| arrays | green |
| sets | yellow green |
| class instances (any object that is not a plain one), dates | orange |

The icon of a type shows before the title of a column's header line and in the *Change type…* menu, where each item has the color of the type it turns the value into. The right-click menus also have an icon on each of their items.

## Layout

The editor is a row of columns (each in its own frame when [packed](#packed-or-not)): the root value, then one column per value opened from it (a click on a nested object or array opens it to the right; a schema can open it in a popup instead).

- **Header line.** Every column and popup starts with one line (unless `show_title` and the others leave it empty): the icon of the value's type, the key it was opened from and the value's type with its number of entries in parentheses (`address · Object (3)`), then its `…` button opening the column's menu (see [Menus](#menus)), then, on the root column, *Undo* and *Redo* (two icon buttons, packed together, each shown only when there is something to undo or redo) or × on the others, and last the *Add* button of a composite that allows adding (its tooltip names what it adds: *Add key*, *Add item*…).
- **Rows are a grid.** Each entry is a row of cells: the key (or index) and the value's widget, each in its own column, aligned from one row to the next. A nested object, array, set or map is a cell showing its type's icon and a preview of its content (its first members, or `empty`); click it to open it. A `null` or `undefined` value is a button showing that word: click it to pick another type from the list *Change type…* gives, with no menu in between. When the schema offers no other type there, it is plain text. Removing a row or changing a value's type goes through the row's menu.
- **Toolbar.** Right under the header line, on a neutral background: a filter that keeps the rows whose key or value contains the text. Two toggles beside it, neutral whatever the column's color: *Aa* makes it case-sensitive and *.\** reads the text as a regular expression (case follows *Aa*; a pattern that doesn't compile filters nothing and marks the field invalid). It stays in place while the filter shortens the rows.
- **Column widths** come from the first rows shown, then stay put while you scroll; a longer key further down is truncated with `…`. Table columns, the index column (`#`) included, can then be resized by dragging a header's right edge; the index column is never narrower than four digits.

### Menus

Actions on a value are in menus rather than buttons on every row. A row's menu opens with a right click anywhere in the row, a long press on a touch screen, Ctrl+click on macOS, or the keyboard's Menu key or Shift+F10 from inside the row. A column's menu opens the same way on its header line, or with its `…` button. Opened with the pointer, a menu sits against the border of the cell that was clicked, on the side the pointer is nearest to (above or below), with its arrow under the pointer, and the cell is drawn one surface level above while the menu is open. From the keyboard or from a button, it opens above or below the focused cell or button, with its arrow at the middle.

A menu lists what applies to where it was opened, in sections separated by a line:

| Section | In | Holds |
| ------- | -- | ----- |
| *Edit* | A menu opened from a text field | Cut, Copy, Paste, Select all — standing in for the browser's own menu, which the editor's replaces there |
| *Key* | Map rows (unless the schema sets `allow_key_type_change: false`) | *Change type…* for the key |
| *Value* (a Table: the column's name) | Every row, and a column's header | *Change type…* for the value. In a Table, the value of the cell the menu was opened from |
| (none) | Rows and columns that can be removed | *Remove key* (object), *Remove pair* (map) or *Remove row* (array, set, table), in red, with a trash icon. From a column's header, it removes the value from its parent and closes the column |

A section's title is a label, not an item: the arrow keys skip it. Items have room for an icon on the left (*Change type…* has two arrows chasing each other, the *Remove* items the trash) and, on items that open a second menu, a caret on the right. The text of all the items lines up, whichever of them has an icon; a menu where none has one starts its text at the left edge. A menu is at least 20 characters wide, and a long label widens it. Every menu has an arrow pointing at where it opened from. A second menu opens beside the item it came from (on its left when there is no room on the right), never over the first.

*Change type…* opens a second menu listing the types the value may take: the ones its schema declares for it (the branches of an `either()`; a single declared type offers none), or, in unknown mode, null, string, number, boolean, object, array — plus Set and Map for an array, and so on. The value's current type is not listed. A type the value converts to is listed by name (`number`); one it can't is listed as a reset to that type's empty value (`number (reset)`). Changes that may lose structure ask first. Removing doesn't: *Undo* brings the value back.

When there is nothing to offer (a declared key, outside a text field), the browser's own menu shows.

## Schema-mode object

A `schema` describes known properties up front: scalars, a multiline string, a bounded number, a nullable date, a string array in list mode, and a nested object with its own filter opted out (`show_filter: false`). This one is not packed, as a form is.

```tsx
//@inline-example
import { o, $bind } from "elt"
import { ObjectEditor, array, boolean, date, number, object, string } from "elt/editor"

const o_packed = o(false)
const profile_schema = object({
  chrome_label: "Author profile",
  properties: [
    { name: "name", type: string() },
    { name: "bio", type: string({ multiline: true }) },
    { name: "age", type: number({ min: 0, max: 130, step: 1 }) },
    { name: "active", type: boolean() },
    { name: "birthday", type: date({ date: true, nullable: true }) },
    { name: "tags", type: array({ values: string(), chrome_label: "Tags (list mode)" }) },
    {
      name: "address",
      type: object({
        chrome_label: "Postal address",
        show_filter: false,
        properties: [
          { name: "street", type: string() },
          { name: "city", type: string() },
          { name: "country", type: string() },
        ],
      }),
    },
  ],
})

const o_profile = o({
  name: "Ada Lovelace",
  bio: "Wrote the first published algorithm meant to be run on a machine.",
  age: 36,
  active: true,
  birthday: new Date(1815, 11, 10) as Date | null,
  tags: ["analytical-engine", "algorithm", "notes"],
  address: { street: "12 Analytical Engine Ave", city: "London", country: "UK" },
})
return <><label><input type="checkbox">{$bind.boolean(o_packed)}</input> Packed</label><ObjectEditor packed={o_packed} model={o_profile} schema={profile_schema} /></>
```

## Table — auto-detect

An array of uniform objects switches to table layout on its own (`mode: "auto"`). Edit cells inline; use *Add item* (header line) for a new row.

```tsx
//@inline-example
import { o } from "elt"
import { ObjectEditor, anything, array } from "elt/editor"

const roster_schema = array({
  chrome_label: "Team roster",
  mode: "auto",
  values: anything,
  item_default: () => ({ name: "", role: "", active: true }),
})

const o_roster = o([
  { name: "Ada Lovelace", role: "Author", active: true },
  { name: "Charles Babbage", role: "Reviewer", active: false },
  { name: "Grace Hopper", role: "Editor", active: true },
])
return <ObjectEditor model={o_roster} schema={roster_schema} packed />
```

## Table — manual columns

`mode: "table"` with an explicit `columns` list. The first row still carries a `warehouse` key in its underlying data — look for the **⚠** on the header line ("Some rows have keys not shown as columns"); hidden column data stays on the object, it is not discarded.

```tsx
//@inline-example
import { o } from "elt"
import { ObjectEditor, anything, array } from "elt/editor"

const ledger_schema = array({
  chrome_label: "Inventory ledger",
  mode: "table",
  columns: ["sku", "qty", "unit"],
  values: anything,
  item_default: () => ({ sku: "", qty: 0, unit: "ea" }),
})

const o_ledger = o([
  { sku: "BOOK-001", qty: 12, unit: "ea", warehouse: "A" }, // `warehouse` is not a column
  { sku: "BOOK-002", qty: 3, unit: "ea" },
  { sku: "PART-9", qty: 140, unit: "mm" },
])
return <ObjectEditor model={o_ledger} schema={ledger_schema} packed />
```

## Table — typed columns

A table's `values` says what its rows are, and so what its columns are. With `values: object({ properties })`, a column shows the type its property declares (a name given as a `RegExp` matches every column it fits), and the column's menu offers the types of that property. A cell whose value the column's type can't handle shows the generic widget instead. With `free_keys: false`, a column the properties don't declare shows as unsupported. With `values: anything`, the columns come from `columns` or from the data and every cell is in unknown mode.

A table needs predictable columns, so `values` must be one of those two. `array({ mode: "table", values: either(…) })` throws when the schema is built, and `mode: "auto"` lays such an array out as a list, where each row resolves its own type.

```tsx
//@inline-example
import { o } from "elt"
import { ObjectEditor, array, boolean, object, select, string } from "elt/editor"

const team_schema = array({
  chrome_label: "Team",
  mode: "table",
  values: object({
    properties: [
      { name: "name", type: string() },
      { name: "role", type: select({ options: ["author", "editor", "reviewer"] }) },
      { name: "active", type: boolean() },
    ],
  }),
  item_default: () => ({ name: "", role: "author", active: true }),
})

const o_team = o([
  { name: "Ada Lovelace", role: "author", active: true },
  { name: "Charles Babbage", role: "reviewer", active: false },
])
return <ObjectEditor model={o_team} schema={team_schema} packed />
```

## Checking values

A schema node takes a `check` option: a function from a value to the code of its error, or `null` when it is fine (`number({ check: (n) => (n < 0 ? "negative" : null) })`). It is on every kind of node, `object()`, `array()` and the others included, where it checks the whole value (an object whose `from` is after its `to`). The code is shown as it is, so it is yours to translate if you need to.

A composite whose schema has a `check` somewhere under it shows a ⚠ on its header line, with the number of values in error (`2 errors`) and, as its tooltip, one line per code with its count (`negative (×2)`). A composite whose schema has none does no checking: nothing is tracked, and its `o_error` is the shared "no error" observable. The browser's own errors on a field (a `min`, a `pattern`) are not counted unless a `check` covers them.

By default, the warning covers the values currently on the page: a row scrolled out of a virtual table is not counted, and the values inside a nested value are not counted (its own `check` is, and once it is open, its column shows its own warning). `check_all` (an editor attribute, or an option of a node, which replaces it for that node only) makes it cover every value the composite holds, nested ones included, without opening them. It runs the `check` functions over the whole collection, so it costs more on a large one; a later edit only checks again the values it changed (edits replace objects, never change one in place, which this relies on). In a table, a row's own `check` is only run with `check_all`.

A `check` result on a scalar is the composite's to show: a column opened on a scalar doesn't draw it.

## Large table — virtual scrolling

Large tables (thousands of rows) are virtual grids (`RepeatVirtual` in an `e-grid`): only the rows near the visible part are rendered. Columns take the width of the first rows shown, then keep it while you scroll; drag a header's right edge to resize one. Here, 10,000 rows generated when the example runs:

```tsx
//@inline-example
import { o } from "elt"
import { ObjectEditor, anything, array } from "elt/editor"

const names = ["Ada", "Charles", "Grace", "Alan", "Edsger", "Barbara", "Donald", "Margaret"]
const statuses = ["pending", "shipped", "delivered", "returned"]

const orders_schema = array({
  chrome_label: "Orders",
  mode: "auto",
  values: anything,
  item_default: () => ({ id: 0, customer: "", status: "pending", qty: 1, paid: false }),
})

const o_orders = o(
  Array.from({ length: 10_000 }, (_, i) => ({
    id: i + 1,
    customer: `${names[i % names.length]} #${Math.floor(i / names.length) + 1}`,
    status: statuses[(i * 7) % statuses.length],
    qty: ((i * 37) % 50) + 1,
    paid: i % 3 !== 0,
  })),
)
return <ObjectEditor model={o_orders} schema={orders_schema} packed />
```

## Set — unique members

Set membership list — duplicates are rejected on commit. *Add member* starts a transient row defaulting to `item_default`.

```tsx
//@inline-example
import { o } from "elt"
import { ObjectEditor, set, string } from "elt/editor"

const tags_set_schema = set({
  chrome_label: "Unique tags",
  values: string(),
  item_default: "",
})

const o_tags = o(new Set(["algorithm", "math", "notes"]))
return <ObjectEditor model={o_tags} schema={tags_set_schema} packed />
```

## Map — key/value rows

Key/value rows with separate key and value widgets; the row's menu changes the key's type or the value's ([Menus](#menus)).

```tsx
//@inline-example
import { o } from "elt"
import { ObjectEditor, boolean, map, string } from "elt/editor"

const flags_map_schema = map({
  chrome_label: "Feature flags",
  keys: string(),
  values: boolean(),
})

const o_flags = o(
  new Map([
    ["search", true],
    ["editor", true],
    ["beta_ui", false],
  ]),
)
return <ObjectEditor model={o_flags} schema={flags_map_schema} />
```

## Unknown mode — no schema

Without a `schema`, the editor infers structure from the value itself: free keys, a row filter, and nested composites. This is the mode to reach for when editing arbitrary/untrusted documents.

```tsx
//@inline-example
import { o } from "elt"
import { ObjectEditor } from "elt/editor"

const o_document = o({
  title: "Notes on the Analytical Engine",
  tags: ["algorithm", "math", "history"],
  meta: { revision: 3, published: true },
  stats: { views: 1284, likes: 97 },
  links: ["https://example.com/ada", "https://example.com/babbage"],
})
return <ObjectEditor model={o_document} packed />
```

## RegExp catch-all keys

A schema-mode object can declare a `RegExp` property name to accept any key matching a pattern — here, `theme`/`debug` are named explicitly and anything matching `/^feature_/` is accepted too.

```tsx
//@inline-example
import { o } from "elt"
import { ObjectEditor, boolean, object, string } from "elt/editor"

const config_schema = object({
  chrome_label: "Runtime config",
  free_keys: true,
  properties: [
    { name: "theme", type: string() },
    { name: "debug", type: boolean() },
    { name: /^feature_/, type: boolean() },
  ],
})

const o_config = o({
  theme: "dark",
  debug: false,
  feature_search: true,
  feature_editor: true,
})
return <ObjectEditor model={o_config} schema={config_schema} packed />
```

## Writing a widget

A schema node is a `Factory`: its `render(o_value)` returns a `RenderableWidget`, whose `render()` builds the widget. The editor relies on two rules for it:

- **`render()` returns one element, and that element is the cell.** The parent places it directly in a grid row, with no wrapper, so an `<input>` reads as a flat cell framed by the grid's lines. Don't wrap your control in a container of your own.
- **A control that can't fill a cell wraps itself in one element that does.** A cell that doesn't fill its row's height and its column's width lets the grid's line color show around it ([Layout § Grids](./ui-layout.md#grids)). A checkbox keeps its own size, so the built-in `boolean()` returns `<label><input type="checkbox"></label>`: the label fills the cell, and clicking anywhere in it toggles the checkbox.

The editor only re-renders a value's widget when the value's JavaScript type changes, not on each edit: your control keeps its element (and focus) while the user types.

`render(o_value, settings)` gets the settings in force where the widget is shown as its second argument. A widget that can change its value follows `settings.readonly` (`o.RO<boolean>`), for its control not to edit while it holds ([Read-only](#read-only)).
