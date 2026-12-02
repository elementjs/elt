/*
Composite chrome (Layer 2), shared by Object / Array / Set / Map / Table widgets: the type label,
warning and import/export add-ons the shell puts on the column's single header line and in its menu,
and the toolbar holding the add button and the row filter. The header menu itself (type change,
import/export, Delete) is the shell's: it knows the column's slot and parent.
*/

import { $bind, $click, o, type Renderable } from "elt"
import { theme } from "elt/ui/theme"
import { type ErrorCounts, error_details, error_summary } from "./errors"
import { Plus } from "./icons"
import type { CommonNodeOptions, Factory, WidgetHeader } from "./schema"

const neutral_tint = theme.colors.neutral.class_as_tint

/** Per-mount row filter state — lives in the composite render() closure. */
export interface FilterState {
  o_query: o.Observable<string>
  o_case_sensitive: o.Observable<boolean>
  /** The query is a regular expression. */
  o_regex: o.Observable<boolean>
  /** Whether a row (its key and value texts) passes the filter; `null`: no filtering (empty or invalid query). Compiled once per change of the query or its options, not once per row. */
  o_matcher: o.ReadonlyObservable<RowMatcher | null>
  /** The query is a regular expression that doesn't compile. */
  o_invalid: o.ReadonlyObservable<boolean>
}

export type RowMatcher = (parts: string[]) => boolean

/** Compile the search field: a substring or a regular expression test of the rows' texts. */
function compile_filter(
  query: string,
  case_sensitive: boolean,
  regex: boolean,
): { matcher: RowMatcher | null; invalid: boolean } {
  const trimmed = query.trim()
  if (!trimmed) return { matcher: null, invalid: false }
  if (regex) {
    try {
      const re = new RegExp(trimmed, case_sensitive ? "" : "i")
      return { matcher: (parts) => parts.some((part) => re.test(part)), invalid: false }
    } catch {
      // Typing a pattern passes through invalid ones ("(a"): keep every row until it compiles.
      return { matcher: null, invalid: true }
    }
  }
  const norm = (s: string) => (case_sensitive ? s : s.toLowerCase())
  const q = norm(trimmed)
  return { matcher: (parts) => parts.some((part) => norm(part).includes(q)), invalid: false }
}

export function create_filter_state(): FilterState {
  const o_query = o("")
  const o_case_sensitive = o(false)
  const o_regex = o(false)
  const oo_compiled = o.expression((get) => compile_filter(get(o_query), get(o_case_sensitive), get(o_regex)))
  return {
    o_query,
    o_case_sensitive,
    o_regex,
    o_matcher: oo_compiled.tf((c) => c.matcher),
    o_invalid: oo_compiled.tf((c) => c.invalid),
  }
}

/** Match a row against the search field (keys + value previews, Layer 2). */
export function row_matches_search(query: string, case_sensitive: boolean, parts: string[], regex = false): boolean {
  return compile_filter(query, case_sensitive, regex).matcher?.(parts) ?? true
}

/**
 * What a composite's preview shows between its delimiters: its first two members, then `…` when there
 * are more; `(n)` for a Map or Set; empty for an empty one. The drill-in button shows it after the
 * type's icon (the icon says what the delimiters would); `value_preview_text` wraps it in them.
 */
export function composite_preview_inner(value: object): string {
  if (value instanceof Map || value instanceof Set) return `(${value.size})`
  // Only the members shown are turned to text.
  const entries = Array.isArray(value) ? value : Object.entries(value)
  const shown = entries
    .slice(0, 2)
    .map((m) => (Array.isArray(value) ? value_preview_text(m) : `${m[0]}: ${value_preview_text(m[1])}`))
  return entries.length > 2 ? `${shown.join(", ")}, …` : shown.join(", ")
}

/** Shallow preview text for search / display (not the drill-in preview button). */
export function value_preview_text(value: unknown): string {
  if (value === null) return "null"
  if (value === undefined) return "undefined"
  if (typeof value === "string") return value
  if (typeof value === "number" || typeof value === "boolean") return String(value)
  if (Array.isArray(value)) return `[${composite_preview_inner(value)}]`
  if (value instanceof Map) return `Map {${value.size}}`
  if (value instanceof Set) return `Set {${value.size}}`
  if (value instanceof Date) return value.toISOString()
  if (typeof value === "object") return `{${composite_preview_inner(value)}}`
  return String(value)
}

function cardinality_hint(value: unknown): string | null {
  if (Array.isArray(value)) return `(${value.length})`
  if (value instanceof Map || value instanceof Set) return `(${value.size})`
  if (typeof value === "object" && value !== null && !(value instanceof Date)) {
    return `(${Object.keys(value).length})`
  }
  return null
}

function default_type_name(value: unknown, kind: string): string {
  if (value === null) return "null"
  if (Array.isArray(value)) return "Array"
  if (value instanceof Map) return "Map"
  if (value instanceof Set) return "Set"
  if (kind === "object" && typeof value === "object" && value !== null) {
    const ctor = (value as object).constructor?.name
    return ctor && ctor !== "Object" ? ctor : "Object"
  }
  return kind.charAt(0).toUpperCase() + kind.slice(1)
}

/**
 * The presentation settings of a composite, resolved. `packed` draws the column frame, the header line,
 * the toolbar and the rows as one touching group with seams; unpacked, they are plain
 * rows. The `show_*` flags choose which parts of the chrome appear. Each is a value or an observable of
 * one (`o.RO`): the editor follows it, and a plain value costs no observable.
 */
export interface EditorSettings {
  packed: o.RO<boolean>
  /** The label on the header line (the key it was opened from and the type). */
  show_title: o.RO<boolean>
  /** The row filter of the toolbar. */
  show_filter: o.RO<boolean>
  /** The "Add" button of the header line. */
  show_add: o.RO<boolean>
  /** The `…` button and menus: change type, import/export, delete. */
  show_menu: o.RO<boolean>
  /** Nothing can change the value: controls don't edit, no Add, Undo/Redo, type change or remove. */
  readonly: o.RO<boolean>
  /**
   * What a composite's error warning covers: the values it shows now (false), or every value it holds,
   * the ones not on the page included (true). The second runs the schema's `check` functions over the
   * whole collection, so it costs more on a large one. Only a node's own option replaces it, it is not inherited.
   */
  check_all: o.RO<boolean>
}

/** The editor-wide defaults, before any attribute or node option. */
export const default_settings: EditorSettings = {
  packed: false,
  show_title: true,
  show_filter: true,
  show_add: true,
  show_menu: true,
  readonly: false,
  check_all: false,
}

/**
 * True when `own` (a node's or a control's own option) or `readonly` is: a node can make itself read-only,
 * never undo the editor's read-only. An observable only when one of them is.
 */
export function or_readonly(own: o.RO<unknown>, readonly: o.RO<boolean>): o.RO<boolean> {
  if (!o.is_observable(own) && !o.is_observable(readonly)) return is_on(own) || readonly
  return o.expression((get) => is_on(get(own)) || get(readonly))
}

/** A boolean attribute's value is on: `true`, or `""` as HTML writes it (`readonly: ""`). */
function is_on(value: unknown): boolean {
  return value === "" || !!value
}

/** True when `show` is and `readonly` isn't: a part that changes the value. An observable only when one of them is. */
function unless_readonly(show: o.RO<boolean>, readonly: o.RO<boolean>): o.RO<boolean> {
  if (!o.is_observable(show) && !o.is_observable(readonly)) return show && !readonly
  return o.expression((get) => get(show) && !get(readonly))
}

/**
 * A composite's own settings: its node options (`CommonNodeOptions`) over `defaults` -- the editor
 * attributes, with `packed` and `readonly` inherited from the value it was opened from.
 */
export function resolve_settings(options: CommonNodeOptions | undefined, defaults: EditorSettings): EditorSettings {
  return {
    packed: options?.packed ?? defaults.packed,
    show_title: options?.show_title ?? defaults.show_title,
    show_filter: options?.show_filter ?? defaults.show_filter,
    show_add: options?.show_add ?? defaults.show_add,
    show_menu: options?.show_menu ?? defaults.show_menu,
    readonly: or_readonly(options?.readonly, defaults.readonly),
    check_all: options?.check_all ?? defaults.check_all,
  }
}

export interface CompositeToolbarProps {
  factory: Factory<CommonNodeOptions>
  o_value: o.Observable<unknown>
  filter: FilterState
  /** Factory kind tag for titling when value is ambiguous. */
  kind: string
  /** Import/export add-ons registered for this editor instance (v1: usually empty). */
  import_export_addons?: { id: string; label: string }[]
  /** Header-line warning (Table's "extra keys"). */
  warning?: Renderable
  /** The errors of the composite's values (see errors.ts): a ⚠ with the codes as its tooltip, while there are any. */
  errors?: o.ReadonlyObservable<ErrorCounts>
  /** The toolbar's add button ("+ Add key", …), when the composite allows adding. */
  add?: { label: string; on_add: () => void } | null
  /** The settings in force where this composite is shown (editor attributes, inherited `packed`). */
  settings: EditorSettings
}

/**
 * A composite's chrome (Layer 2): its part of the header line (type label, warning, import/export
 * add-ons for the header menu), hoisted into the column's single header line by the shell, and its
 * toolbar (add button, filter). The toolbar is `null` when it would be empty.
 */
export function render_composite_chrome(props: CompositeToolbarProps): {
  header: WidgetHeader
  toolbar: Renderable | null
} {
  const { factory, o_value, filter, kind, import_export_addons = [] } = props
  const settings = resolve_settings(factory.options, props.settings)
  const oo_label = o_value.tf((value) => {
    const label = factory.options.chrome_label
    if (label === false) return null
    if (typeof label === "string") return label
    const hint = cardinality_hint(value)
    const name = default_type_name(value, kind)
    return hint ? `${name} ${hint}` : name
  })

  const add = props.add
  // The "Add" button is the last thing on the header line (the shell places it); its full name is its tooltip.
  // Built once, shown while `show_add` holds and the value is editable.
  const add_button =
    add &&
    o.tf(unless_readonly(settings.show_add, settings.readonly), (show) =>
      show ? (
        <button type="button" title={add.label} aria-label={add.label}>
          {$click(add.on_add)}
          {Plus()} Add
        </button>
      ) : null,
    )
  // Packed: a band of touching widgets in the column's frame. Unpacked: a plain row of spaced widgets.
  const toolbar = o.tf(settings.show_filter, (show) =>
    show ? (
      <e-row
        surface={o.tf(settings.packed, (packed) => (packed ? "neutral-1" : undefined))}
        packed={o.tf(settings.packed, (packed) => (packed ? "widget" : undefined))}
        align={o.tf(settings.packed, (packed) => (packed ? "stretch" : "baseline"))}
      >
        <input
          type="search"
          e-ellipsis
          placeholder="Filter rows…"
          aria-invalid={filter.o_invalid.tf((v) => (v ? "true" : undefined))}
        >
          {$bind.string(filter.o_query)}
        </input>
        {/* The options are not about the type: neutral, like the input, whatever the column's color. */}
        <label e-widget="toggle" title="Match case" class={neutral_tint}>
          <input type="checkbox">{$bind.boolean(filter.o_case_sensitive)}</input>
          Aa
        </label>
        <label e-widget="toggle" title="Regular expression" class={neutral_tint}>
          <input type="checkbox">{$bind.boolean(filter.o_regex)}</input>
          .*
        </label>
      </e-row>
    ) : null,
  )

  return {
    header: {
      o_label: oo_label,
      actions: [
        props.warning ?? null,
        props.errors?.tf((counts) =>
          counts.size === 0 ? null : <span title={error_details(counts)}>⚠ {error_summary(counts)}</span>,
        ),
      ],
      add: add_button,
      import_export: factory.options.show_import_export === false ? [] : import_export_addons,
    },
    toolbar,
  }
}
