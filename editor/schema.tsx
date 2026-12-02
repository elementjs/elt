/*
Schema-authoring API: schema nodes ARE widget configs ARE the widget constructor,
collapsed into one `Factory` instance per Layer 4's "Schema vs widget definition"
direction. A `Factory` is plain-ish data (its `options`) plus behavior; the
registry is implicit (class identity), not a `kind: string` switch -- `kind` is
kept as a stable tag for introspection / custom-widget registration / later
JSON-Schema-subset import, not for dispatch.

Recursion goes through `forward()` (like `z.lazy`): `object-editor.tsx` is an unrelated
proof of concept, not part of this shape.
*/

import { $bind, $observe, $on, o, Repeat, type attrs_input, type Renderable } from "elt"
import { $resizable } from "elt/ui"
import { Select } from "elt/ui/select"
import {
  allows_delete,
  allows_insert,
  append_set_member,
  insert_array_at,
  insert_map_entry,
  remove_array_at,
  remove_map_entry,
  remove_set_member,
  resolve_item_default,
  table_column_keys,
  table_has_extra_keys,
} from "./list-edit"
import {
  INVALID_MOUNT,
  is_valid_mount,
  safe_array_index,
  safe_map_key,
  safe_map_value,
  safe_object_child,
  safe_set_member,
  safe_table_cell,
} from "./mount"
// Subpath, not the "elt/ui" barrel: this only needs DateTimePicker itself,
// not ui/index.tsx's side effects (theme init, reset/layout/form/typography
// CSS) -- a real elt/ui app will load those anyway, but editor/schema.tsx
// shouldn't force them as a side effect of importing one component.
import { DateTimePicker, type DateTimePickerAttributesBase } from "elt/ui/date"
import { $auto_grow } from "elt/ui/textarea"
import type { SelectSingleAttributes } from "elt/ui/select"
import { add_counts, type ErrorCounts, error_summary, MountedErrors, NO_ERRORS } from "./errors"
import { $forward_attrs, skip_keys } from "./forward-attrs"
import { ink_classes, type_style_of_kind, type_style_of_value } from "./type-style"
import {
  create_filter_state,
  default_settings,
  type EditorSettings,
  type FilterState,
  or_readonly,
  render_composite_chrome,
  resolve_settings,
  composite_preview_inner,
  value_preview_text,
} from "./composite-toolbar"
import {
  $editor_menu_when,
  delete_section,
  type MenuSection,
  type MenuSettings,
  REMOVE,
  type Removal,
  removal,
  open_menu_from_button,
  type_change_item,
  type_change_sections,
} from "./context-menu"
import {
  cls_start_text,
  type GridTrack,
  type GridWidths,
  LABEL_TRACK,
  render_composite_grid,
  render_label_cell,
} from "./grid"
import { register_constructor } from "./registry"
import { register_unknown_type_change_catalog, unknown_type_targets } from "./type-change"

// A value that isn't null, an array, or one of the composite built-ins --
// the shape ArrayFactory/MapFactory/SetFactory convert FROM and ObjectFactory
// converts TO by default (Layer 5 "Type-change targets").
function is_plain_object(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    !(value instanceof Map) &&
    !(value instanceof Set) &&
    !(value instanceof Date)
  )
}

// Two values "are the same type" when a mounted widget for one would still be
// a reasonable widget for the other -- used by EitherFactory to avoid
// recreating its branch widget on every unrelated value change (e.g. number
// -> number). Structural, not exact: two plain objects of different shapes
// still count as the same type here; EitherFactory re-checks `canHandle`
// separately when the branch itself needs re-resolving.
function is_same_type(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (a === null || b === null) return false
  if (typeof a !== typeof b) return false
  if (typeof a === "object") return (a as object).constructor === (b as object).constructor
  return true
}

export interface RenderableWidget {
  // The widget's one element (Layer 4 contract): its parent places it as-is, as a grid cell. A
  // widget whose control can't fill a cell (a checkbox) wraps it in one element that does.
  render(): Renderable

  // Error code for this widget's own value, v1 just draws the code. A composite (Object/Array/...) reports
  // how many of its values are in error ("2 errors"), counted from their schema's `check` functions (see
  // `CheckOption`), and shows it on its header line. The shared "no error" observable when nothing under it has a `check`.
  o_error: o.ReadonlyObservable<string | null>

  // Composite widgets' chrome (render_composite_chrome), hoisted out of the body so the shell can
  // place it: `header` on the column's single header line, `toolbar` (add button, filter) under the
  // rows -- they belong to "editing this value", not to whichever kind happens to render it as a
  // grid. Absent for scalar/leaf widgets; `toolbar` is null when it would be empty.
  header?: WidgetHeader
  toolbar?: Renderable | null
}

/**
 * A composite's part of the column header line: its type label, its actions (a warning), and the
 * import/export add-ons the header menu offers.
 */
export interface WidgetHeader {
  o_label: o.ReadonlyObservable<string | null>
  actions: Renderable
  /** The "Add" button, the last thing on the header line. */
  add?: o.RO<Renderable | null>
  import_export?: { id: string; label: string }[]
}

// Open contract (Layer 1b "Asking to open (DOM)" / "Editor shell"): widgets
// dispatch this, the shell only listens -- so it belongs with the widgets
// (here), not with the shell (editor/shell.tsx re-exports it for callers
// that only imported the shell module).
export interface ObjectEditorOpenDetail {
  o_value: o.Observable<unknown>
  title: string
  // Optional: the value's slot -- the factory its parent's schema declares for it (a property's
  // type, an array's `values`), possibly an `either()`/`forward()`. The shell mounts the factory the
  // slot resolves the value to (unknown mode, `anything`, when it can't), re-resolves from it when
  // the value's type changes, and offers the slot's types in the column's type-change menu. Layer
  // 5 "Resolution" step 3's constructor registry (schema.tsx) fills in when this is omitted.
  factory?: Factory<unknown>
  /** Removes the value from its parent: the column's Remove item. Absent when the parent doesn't allow it. */
  on_delete?: Removal
  /** Per-node column vs popup; wins over shell `prefer_popups` when set. */
  open_as?: "column" | "popup"
}

declare global {
  interface GlobalEventHandlersEventMap {
    "elt-object-editor-open": CustomEvent<ObjectEditorOpenDetail>
  }
}

/** Widgets call this to ask the shell to open `o_value` -- never hold a shell reference (Layer 1b). */
export function dispatch_object_editor_open(target: EventTarget, detail: ObjectEditorOpenDetail) {
  target.dispatchEvent(new CustomEvent("elt-object-editor-open", { detail, bubbles: true, composed: true }))
}

// Composite kinds render as a preview + drill-in button when nested inside
// another composite (Layer 4: "object()'s default composite rendering is a
// preview + drill-in") -- only the factory mounted directly in a column (the
// root, or an opened child) renders its full editable content. `kind` is
// used here as the tag it's meant to be (introspection), not for dispatch.
const COMPOSITE_KINDS = new Set(["object", "array", "set", "map"])

// Shared preview cell for any composite property/element nested inside a
// parent composite: the whole cell is a button showing the value's preview
// text, and dispatches the real open event so the shell creates a new column,
// rather than inlining the child's content in place.
function render_composite_preview(
  o_value: o.Observable<unknown>,
  title: string,
  factory: Factory<unknown>,
  slot: Factory<unknown>,
  on_delete: Removal | undefined,
): Renderable {
  let btn!: HTMLButtonElement
  btn =
    // The button is of its value's type color, as every composite's chrome is.
    (
      <button
        type="button"
        title={`Open ${title}`}
        class={o_value.tf((value) => ink_classes(type_style_of_value(value)))}
      >
        {$on("click", () => {
          dispatch_object_editor_open(btn, {
            o_value,
            title,
            factory: slot,
            on_delete,
            open_as: (factory.options as CommonNodeOptions | undefined)?.open_as,
          })
        })}
        <e-row spacing="widget" full-width>
          {/* The type's icon, then what the type's delimiters ([…], {…}) used to enclose. */}
          <span aria-hidden="true">{o_value.tf((value) => type_style_of_value(value).icon())}</span>
          <span e-ellipsis class={cls_start_text}>
            {o_value.tf((value) => composite_preview_inner(value as object) || "empty")}
          </span>
          <span aria-hidden="true">›</span>
        </e-row>
      </button>
    ) as HTMLButtonElement
  return btn
}

/** Unknown-mode branch pick — assigned once `anything` is constructed below. */
let resolve_unknown_value: (value: unknown) => Factory<unknown> = () => unrepresentable_factory

/**
 * The concrete factory that renders `value` under `factory`: unwraps `forward()` and `either()`
 * (recursively -- an Either's branch can itself be a forward to another Either), so callers see the
 * real kind (composite or not) and get the composite's own header/toolbar.
 */
export function concrete_factory(factory: Factory<unknown>, value: unknown): Factory<unknown> {
  let f = factory
  for (;;) {
    if (f instanceof ForwardFactory) f = f.target()
    else if (f instanceof EitherFactory) f = f.resolve(value)
    else return f
  }
}

/**
 * The factory rendering `value` in `slot` (an array/set element, a map key or value, a column): the
 * slot's own when it can handle the value, else unknown mode's.
 */
export function resolve_in_slot(slot: Factory<unknown>, value: unknown): Factory<unknown> {
  // The placeholder of a slot the schema forbids (an undeclared key under `free_keys: false`) handles
  // nothing on purpose: it stays, instead of giving way to a widget that would edit the value.
  if (slot === unrepresentable_factory) return slot
  if (slot.canHandle(value)) return concrete_factory(slot, value)
  return resolve_unknown_value(value)
}

/** Unwraps `forward()`s: the factory they stand for. */
function unforward(f: Factory<unknown>): Factory<unknown> {
  while (f instanceof ForwardFactory) f = f.target()
  return f
}

/** The `check` function of a factory's options, if it has one. */
function check_of(factory: Factory<unknown>): ((value: unknown) => string | null) | undefined {
  const check = (unforward(factory).options as CheckOption | undefined)?.check
  return typeof check === "function" ? check : undefined
}

const HAS_CHECK = new WeakMap<Factory<unknown>, boolean>()

/**
 * Whether `factory` or anything in its schema has a `check`: the composites do no checking, track
 * nothing, when it doesn't. A schema can loop back on itself (`forward()`), and unknown mode
 * (`anything`) has no `check`. Asked once per factory: one is shared by every row.
 */
function has_check(factory: Factory<unknown>): boolean {
  let known = HAS_CHECK.get(factory)
  if (known === undefined) {
    const seen = new Set<Factory<unknown>>()
    const walk = (f: Factory<unknown>): boolean => {
      f = unforward(f)
      if (f === anything || seen.has(f)) return false
      seen.add(f)
      return check_of(f) != null || f.check_slots().some(walk)
    }
    known = walk(factory)
    HAS_CHECK.set(factory, known)
  }
  return known
}

/** The results of the whole-collection check, by factory then by value: an edit leaves the rows it didn't touch as they were. */
type CheckCache = WeakMap<Factory<unknown>, WeakMap<object, ErrorCounts>>

/**
 * The errors of `value` and of everything it holds, in `slot`. Edits replace the objects they change
 * and leave the others as they are, so a value seen again is not checked again.
 */
function check_counts(slot: Factory<unknown>, value: unknown, cache: CheckCache): ErrorCounts {
  const factory = resolve_in_slot(slot, value)
  if (!has_check(factory)) return NO_ERRORS
  const cacheable = typeof value === "object" && value !== null
  let by_value = cache.get(factory)
  if (cacheable) {
    const hit = by_value?.get(value)
    if (hit) return hit
  }
  const counts = new Map<string, number>()
  const own = check_of(factory)?.(value)
  if (own != null) counts.set(own, 1)
  for (const [child_slot, child] of factory.check_children(value)) {
    add_counts(counts, check_counts(child_slot, child, cache))
  }
  if (cacheable) {
    if (!by_value) {
      by_value = new WeakMap()
      cache.set(factory, by_value)
    }
    by_value.set(value, counts)
  }
  return counts
}

/** What a composite does about errors; `null` when nothing under it has a `check`. */
interface CompositeErrors {
  /** Given to the cells, which report to it. Absent when the whole collection is always checked. */
  mounted: MountedErrors | undefined
  oo_counts: o.ReadonlyObservable<ErrorCounts>
  oo_error: o.ReadonlyObservable<string | null>
}

function composite_errors(
  factory: Factory<unknown>,
  o_value: o.Observable<unknown>,
  settings: EditorSettings,
): CompositeErrors | null {
  if (!has_check(factory)) return null
  const mounted = settings.check_all === true ? undefined : new MountedErrors()
  const cache: CheckCache = new WeakMap()
  const oo_counts = o.expression((get): ErrorCounts => {
    const value = get(o_value)
    if (get(settings.check_all)) return check_counts(factory, value, cache)
    const counts = new Map<string, number>()
    const own = check_of(factory)?.(value)
    if (own != null) counts.set(own, 1)
    if (mounted) add_counts(counts, get(mounted.o_counts))
    return counts
  })
  return { mounted, oo_counts, oo_error: oo_counts.tf(error_summary) }
}

/**
 * The types a value in `slot` may be changed to: the slot's own when the schema declares it (an
 * `either()`'s branches; a single type offers only itself), unknown mode's catalog when it doesn't
 * (`anything`), plus `extra` — what the value's own kind adds there (an array can become a Set).
 */
export function slot_type_targets(slot: Factory<unknown>, extra: Factory<unknown>[] = []): Factory<unknown>[] {
  const out: Factory<unknown>[] = []
  const walk = (f: Factory<unknown>) => {
    f = unforward(f)
    if (f === anything) out.push(...unknown_type_targets(), ...extra)
    else if (f instanceof EitherFactory) for (const branch of f.options.options) walk(branch)
    else out.push(f)
  }
  walk(slot)
  return out
}

/**
 * A row value's menu section ("Value", "Key", a Table column's name): its type change, offering what
 * its slot accepts. `resolve` gives the factory rendering it now.
 */
function value_menu_section(
  title: string,
  o_child: o.Observable<unknown>,
  slot: Factory<unknown>,
  resolve: (value: unknown) => Factory<unknown>,
): MenuSection | null {
  if (!is_valid_mount(o_child.get())) return null
  const current = resolve(o_child.get())
  return type_change_item(title, o_child, current, slot_type_targets(slot, current.type_change_extra()))
}

/**
 * The factory rendering `o_child`, re-resolved only when the value's JS type changes (or the mount
 * goes invalid: null). Typing in a field changes the value on every keystroke; re-resolving then
 * would remount the input and lose focus -- and could switch branch mid-typing (a string leaving a
 * color's pattern). Factories are shared instances, so an unchanged result doesn't re-render
 * anything downstream (observers skip identical values).
 */
function o_sticky_factory(o_child: o.ReadonlyObservable<unknown>, resolve: (value: unknown) => Factory<unknown>) {
  return o_child.tf((value, old, current: Factory<unknown> | null | o.NoValue): Factory<unknown> | null => {
    if (!is_valid_mount(value)) return null
    if (current != null && current !== o.NoValue && old !== o.NoValue && is_same_type(value, old)) return current
    return resolve(value)
  })
}

/**
 * A child's cell: its widget, or the composite preview for a composite value (Layer 4). `slot` and
 * `on_delete` go to the column the preview opens; `settings` are the parent's, for a scalar's `readonly`.
 */
function render_child_cell(
  o_child: o.Observable<unknown>,
  title: string,
  slot: Factory<unknown>,
  resolve: (value: unknown) => Factory<unknown>,
  settings: EditorSettings,
  on_delete?: Removal,
  errors?: MountedErrors,
): Renderable {
  return o_sticky_factory(o_child, resolve).tf((factory) => {
    if (factory == null) return null
    if (COMPOSITE_KINDS.has(factory.kind)) {
      return track_cell_errors(
        render_composite_preview(o_child, title, factory, slot, on_delete),
        o_child,
        factory,
        errors,
      )
    }
    if (NULLISH_KINDS.has(factory.kind)) return render_nullish_cell(o_child, title, factory, slot, settings)
    const widget = factory.render(o_child, settings)
    return track_cell_errors(widget.render(), o_child, factory, errors, widget.o_error)
  })
}

/**
 * Reports the cell's errors to its composite while it is on the page: what the factory's `check` says
 * of the value, else the widget's own error. Nothing is tracked for a factory with no `check`.
 */
function track_cell_errors(
  cell: Renderable,
  o_child: o.Observable<unknown>,
  factory: Factory<unknown>,
  errors: MountedErrors | undefined,
  o_widget_error?: o.ReadonlyObservable<string | null>,
): Renderable {
  const check = check_of(factory)
  if (!errors || !check || !(cell instanceof Node)) return cell
  errors.track(
    cell,
    o.expression((get) => check(get(o_child)) ?? (o_widget_error ? get(o_widget_error) : null)),
  )
  return cell
}

const NULLISH_KINDS = new Set(["null", "undefined"])

/**
 * A null or undefined cell: its literal as a button opening the type list straight away (the same list
 * as menu > "Change type…"), so the way out of "nothing" is visible. When the slot offers no other
 * type, or the value is read-only, there is nothing to open: the plain literal, as the factory renders it.
 */
function render_nullish_cell(
  o_child: o.Observable<unknown>,
  title: string,
  factory: Factory<unknown>,
  slot: Factory<unknown>,
  settings: EditorSettings,
): Renderable {
  const sections = type_change_sections(title, o_child, factory, slot_type_targets(slot, factory.type_change_extra()))
  if (!sections) return factory.render(o_child).render()
  return o.tf(settings.readonly, (readonly) =>
    readonly ? factory.render(o_child).render() : render_nullish_button(factory, sections),
  )
}

function render_nullish_button(factory: Factory<unknown>, sections: MenuSection[]): Renderable {
  return (
    <button
      type="button"
      aria-haspopup="menu"
      aria-label={`${factory.kind}, change type`}
      class={ink_classes(type_style_of_kind(factory.kind))}
    >
      {$on("click", (ev) => open_menu_from_button(ev.currentTarget as HTMLElement, () => sections))}
      {factory.kind}
    </button>
  )
}

/** An element's cell (array/set element, map key or value, table cell) in `slot`. */
function render_element_or_preview(
  o_child: o.Observable<unknown>,
  title: string,
  slot: Factory<unknown>,
  settings: EditorSettings,
  on_delete?: Removal,
  errors?: MountedErrors,
): Renderable {
  return render_child_cell(o_child, title, slot, (value) => resolve_in_slot(slot, value), settings, on_delete, errors)
}

// Shared, immutable sentinel -- widgets with nothing to report reuse this
// instead of each allocating their own always-null observable.
const o_no_error: RenderableWidget["o_error"] = o(null as string | null)

// Placeholder widget used before an EitherFactory has resolved a branch, and
// by factories with nothing to render.
const null_widget: RenderableWidget = {
  render: () => null,
  o_error: o_no_error,
}

export abstract class Factory<Options> {
  // Stable id for this factory's kind, e.g. "object", "array", "string".
  // Used for introspection, custom-widget registration, and (later) mapping
  // to/from a JSON-Schema-subset importer -- NOT for render/canHandle
  // dispatch, which goes through the instance/class itself.
  abstract readonly kind: string

  constructor(public options: Options) {}

  // Mounts a widget bound to `o_value`. Per-mount state (anything that
  // varies per cell/row, not per schema definition) MUST live in this
  // method's closure or on the returned RenderableWidget -- never as a field
  // on `this`, since one Factory instance is shared across every row/cell
  // that uses it (e.g. an ArrayFactory's `values`).
  abstract render(o_value: o.Observable<unknown>, defaults?: EditorSettings): RenderableWidget

  // Suitability: can this factory's widget represent `value` as-is? Drives
  // union branch matching (EitherFactory) and unknown-mode auto-pick.
  // Boolean only -- see `canConvert` for "not suitable, but convertible".
  canHandle(_value: unknown): boolean {
    return false
  }

  // Convertibility: could this factory represent `value` if the user
  // explicitly asked to convert it here (Layer 1 "Type changes and
  // conversion")? Only ever consulted from the user-initiated type-change
  // menu -- NEVER during automatic Either resolution, which must not mutate
  // data as a side effect of the value changing under it (see
  // EitherFactory.resolve). Separate from `canHandle`: a value can be
  // inconvertible-but-already-suitable (canHandle true, canConvert
  // irrelevant) or convertible-but-not-suitable-as-is (canHandle false,
  // canConvert true).
  canConvert(_value: unknown): boolean {
    return false
  }

  // Performs the conversion `canConvert` checked. Only ever called after a
  // `canConvert` check returned true for the same value -- this base
  // implementation throws so a caller that skips the check fails loudly
  // instead of silently returning nonsense.
  convert(value: unknown): unknown {
    throw new Error(`${this.kind}: convert() called without a passing canConvert() check (got ${String(value)})`)
  }

  // Value to start from when this kind is force-picked (type change, new
  // array/set item) and no conversion applies, or as the always-available
  // "reset to default" choice in the type-change menu alongside "Convert".
  defaultValue(): unknown {
    return null
  }

  // Type-change targets this kind adds in unknown mode, besides the catalog (an array can become a
  // Set or a Map of the same values). None by default.
  type_change_extra(): Factory<unknown>[] {
    return []
  }

  // The slots of the values this factory holds (an object's property types, an array's `values`…), for
  // `has_check`. None for a scalar.
  check_slots(): Factory<unknown>[] {
    return []
  }

  // What `value` holds, each with its slot: the values `check` runs on when checking the whole collection.
  check_children(_value: unknown): Iterable<[Factory<unknown>, unknown]> {
    return []
  }

  // Type-safe partial override for schema supplement (Layer 5's "extend the
  // default"). Factories are class instances, not plain data, so this
  // replaces "generic deep-merge" as the merge mechanism. Default: shallow-
  // merge `options`. Composite kinds override to recurse into their nested
  // factories (see ObjectFactory.extend for the property-list case).
  extend(partial: Partial<Options>): this {
    const Ctor = this.constructor as new (options: Options) => this
    return new Ctor({ ...this.options, ...partial })
  }
}

// Either's honest "I don't know what this is" terminal state -- see
// EitherFactory.resolve. A read-only placeholder: canHandle/canConvert are
// always false, defaultValue() is null but is NEVER written automatically
// (only the explicit type-change menu writes anything, and only after the
// user picks a different, real kind). Not named "Unknown*" to avoid clashing
// with this spec's separate "unknown mode" (no-schema) vocabulary.
/** Options of a factory that takes none. */
export type NoOptions = Record<string, never>

export class UnrepresentableFactory extends Factory<NoOptions> {
  readonly kind = "unrepresentable"

  render(_o_value: o.Observable<unknown>): RenderableWidget {
    return {
      // TODO: an error/placeholder ("this value's type isn't supported
      // here"), but keep the type-change control available so the user can
      // still force a kind via canConvert/convert or defaultValue() --
      // this widget itself must never write to o_value on its own.
      render: () => <em title="Use the … menu on a parent composite to change type">Unsupported value here</em>,
      o_error: o_no_error,
    }
  }
}

export const unrepresentable_factory = new UnrepresentableFactory({})

export interface EitherOptions {
  options: Factory<unknown>[]
}

export type UndefinedOptions = NoOptions

/**
 * `check` validates a value: the error code it is in, null when it is fine. A composite shows a ⚠ on
 * its header line for the values in error (see `check_all` in `EditorSettings` for which ones). The
 * code is shown as is, with the number of values returning it. A composite with no `check` anywhere
 * in its schema does no checking at all.
 */
export interface CheckOption {
  check?: (value: unknown) => string | null
}

/**
 * Node-level config shared by every composite factory (Layer 5). The presentation options below
 * replace, for this node, the editor-wide attribute of the same name (`<ObjectEditor packed …>`);
 * `packed` also carries on to the columns and popups opened from this node, the others do not.
 * `readonly` is the exception: it adds to the attribute rather than replacing it, and carries on.
 */
export interface CommonNodeOptions extends CheckOption {
  /** Replace default constructor/cardinality title, or false to hide. */
  chrome_label?: string | false
  open_as?: "column" | "popup"
  /** When set, only these factory `kind` values appear in the type-change menu. */
  conversions?: readonly string[]
  /** Frame, header line, toolbar and rows touching and separated by seams (see `EditorSettings`). */
  packed?: boolean
  /** The label on the header line. */
  show_title?: boolean
  /** The row filter. */
  show_filter?: boolean
  /** The "+ Add …" button. */
  show_add?: boolean
  /** The `…` button and menus (change type, import/export, delete). */
  show_menu?: boolean
  /**
   * This node and what it opens can't be changed (see `EditorSettings`). Only adds read-only: `false` doesn't
   * undo the editor's `readonly`, nor that of the node it was opened from.
   */
  readonly?: boolean
  /** Replaces the editor-wide `check_all` for this node only: what it opens doesn't inherit it. */
  check_all?: boolean
  /** The import/export entries of the `…` menu. This node only; there is no editor-wide attribute. */
  show_import_export?: boolean
}

export interface PropertyOption {
  name?: string | RegExp
  type: Factory<unknown>
  required?: boolean // defaults to true
}

export interface ObjectOptions extends CommonNodeOptions {
  properties?: PropertyOption[]
  /** When false, only declared properties render; no add/remove. Default true. */
  free_keys?: boolean
}

export interface ArrayOptions extends CommonNodeOptions {
  mode?: "auto" | "table" | "list" // defaults to "auto"
  values: Factory<unknown>

  allow_insert?: boolean
  allow_delete?: boolean
  allow_reorder?: boolean

  /** Default value or callback for a newly inserted item. Omitted means `null`. */
  item_default?: unknown | (() => unknown)

  /** Manual table columns instead of first-row auto-detect (Layer 3 Table). */
  columns?: readonly string[]

  // Row identity for RepeatVirtual key reuse under reorder (spec: Layer 1b
  // "Row / element identity"). Omitted ("keyless schema") falls back to
  // index/position -- reorder then does not migrate the row's observable,
  // an accepted, documented degradation. Unknown mode never hits this
  // fallback: it uses the object-stamp mechanism below instead.
  key?: (item: unknown, index: number) => PropertyKey
}

// Well-known enumerable symbol unknown-mode arrays/sets stamp onto object
// elements the first time they're seen, as their row key when no `key` was
// given. Enumerable so it survives `o.clone`'s Object.assign-based copy;
// never shows up in JSON.stringify / Object.keys / for...in.
export const sym_row_id = Symbol("object-editor:row-id")

export interface SetOptions extends CommonNodeOptions {
  values: Factory<unknown>
  item_default?: unknown | (() => unknown)
  // Row identity for RepeatVirtual (Layer 1b) -- unrelated to Set membership,
  // which is always checked by value equality via `Set.has`.
  key?: (item: unknown, index: number) => PropertyKey

  allow_insert?: boolean
  allow_delete?: boolean
  allow_reorder?: boolean
}

export interface MapOptions extends CommonNodeOptions {
  // Separate from `values`: Map keys are edited with their own widget
  // (Layer 3 Map). A Map entry's own key is already a stable row identity
  // (Layer 1b), so there is no separate `key` field here.
  keys: Factory<unknown>
  values: Factory<unknown>

  allow_insert?: boolean
  allow_delete?: boolean
  allow_reorder?: boolean
  /** Default false in schema mode; unknown mode treats as true when omitted. */
  allow_key_type_change?: boolean
}

/** Factory-only: switches between `<input>` and `<textarea>`. */

export interface StringOptions extends Omit<attrs_input, "type" | "value">, CheckOption {
  multiline?: boolean
}

export interface NumberOptions extends Omit<attrs_input, "type" | "value" | "checked">, CheckOption {
  allow_non_finite?: boolean
}

export type BooleanOptions = Omit<attrs_input, "type" | "value" | "checked"> & CheckOption

export type ColorOptions = CheckOption

export interface DatetimeOptions extends Omit<DateTimePickerAttributesBase, "model" | "clearable">, CheckOption {
  date?: boolean
  time?: boolean
  nullable?: boolean
}

export interface SelectOptions<T, T2 = T>
  extends Omit<SelectSingleAttributes<T, T2>, "model" | "multiple" | "options" | "convert_fn" | "label_fn">,
    CheckOption {
  options: T2[]
  convert_fn?: (opt: T2) => T
  label_fn?: (opt: T2) => Renderable
  allow_other?: boolean
  fill_from_table_column?: boolean
}

export type FactoryOptions<Fact> = Fact extends Factory<infer Opts> ? Opts : never

/////////////////////////////////////////////////////////////////
// Factory classes

export class NullFactory extends Factory<NoOptions> {
  readonly kind = "null"

  override canHandle(value: unknown): boolean {
    return value === null
  }

  override defaultValue(): unknown {
    return null
  }

  render(): RenderableWidget {
    return {
      render: () => <span class={ink_classes(type_style_of_kind(this.kind))}>null</span>,
      o_error: o_no_error,
    }
  }
}

export const null_factory = new NullFactory({})

export class UndefinedFactory extends Factory<UndefinedOptions> {
  readonly kind = "undefined"

  override canHandle(value: unknown): boolean {
    return value === undefined
  }

  override defaultValue(): unknown {
    return undefined
  }

  render(): RenderableWidget {
    return {
      render: () => <span class={ink_classes(type_style_of_kind(this.kind))}>undefined</span>,
      o_error: o_no_error,
    }
  }
}

export function undef(opts: UndefinedOptions = {}) {
  return new UndefinedFactory(opts)
}

export class StringFactory extends Factory<StringOptions> {
  readonly kind = "string"

  override canHandle(value: unknown): boolean {
    return typeof value === "string"
  }

  override canConvert(value: unknown): boolean {
    return typeof value === "number" || typeof value === "boolean"
  }

  override convert(value: unknown): unknown {
    return String(value)
  }

  override defaultValue(): unknown {
    return ""
  }

  render(o_value: o.Observable<unknown>, defaults: EditorSettings = default_settings): RenderableWidget {
    const o_str = o_value as o.Observable<string>
    const o_error = o(null as string | null)
    const skip = skip_keys("multiline")
    const readonly = or_readonly(this.options.readonly, defaults.readonly)
    const forwarded = $forward_attrs({ ...this.options, readonly }, skip)
    return {
      render: () =>
        this.options.multiline ? (
          <textarea>
            {/* Grows with its content (elt/ui), instead of a fixed height with a scrollbar. */}
            {$auto_grow()}
            {forwarded}
            {$bind.string(o_str, { o_error })}
          </textarea>
        ) : (
          <input type="text">
            {forwarded}
            {$bind.string(o_str, { o_error })}
          </input>
        ),
      o_error,
    }
  }
}

export function string(opts: StringOptions = {}) {
  return new StringFactory(opts)
}

export class NumberFactory extends Factory<NumberOptions> {
  readonly kind = "number"

  override canHandle(value: unknown): boolean {
    return typeof value === "number"
  }

  override canConvert(value: unknown): boolean {
    if (typeof value === "boolean") return true
    return typeof value === "string" && value.trim() !== "" && !Number.isNaN(Number(value))
  }

  override convert(value: unknown): unknown {
    return Number(value)
  }

  override defaultValue(): unknown {
    return 0
  }

  render(o_value: o.Observable<unknown>, defaults: EditorSettings = default_settings): RenderableWidget {
    const o_num = o_value as o.Observable<number>
    const o_error = o(null as string | null)
    const allow_non_finite = !!this.options.allow_non_finite
    const skip = skip_keys("allow_non_finite")
    const readonly = or_readonly(this.options.readonly, defaults.readonly)
    const forwarded = $forward_attrs({ ...this.options, readonly }, skip)
    return {
      render: () => (
        <input type="number" class={ink_classes(type_style_of_kind(this.kind))}>
          {forwarded}
          {$bind.number(o_num, {
            o_error,
            extra_check: allow_non_finite ? undefined : (value) => (Number.isFinite(value) ? null : "not_finite"),
          })}
        </input>
      ),
      o_error,
    }
  }
}

export function number(opts: NumberOptions = {}) {
  return new NumberFactory(opts)
}

export class BooleanFactory extends Factory<BooleanOptions> {
  readonly kind = "boolean"

  override canHandle(value: unknown): boolean {
    return typeof value === "boolean"
  }

  override canConvert(value: unknown): boolean {
    return typeof value === "number" || value === "true" || value === "false"
  }

  override convert(value: unknown): unknown {
    if (typeof value === "number") return value !== 0
    return value === "true"
  }

  override defaultValue(): unknown {
    return false
  }

  render(o_value: o.Observable<unknown>, defaults: EditorSettings = default_settings): RenderableWidget {
    const o_bool = o_value as o.Observable<boolean>
    // `readonly` does nothing on a checkbox: read-only, it is disabled.
    const attrs: Record<string, unknown> = {
      ...this.options,
      disabled: or_readonly(this.options.disabled, defaults.readonly),
      // The editor's read-only, not a disabled option of the schema's own.
      "aria-readonly": o.tf(defaults.readonly, (ro) => (ro ? "true" : undefined)),
    }
    if (attrs.role == null) attrs.role = "switch"
    const forwarded = $forward_attrs(attrs, skip_keys())
    return {
      // A checkbox keeps its own size, so it can't be its cell: the label is, which also makes the
      // whole cell toggle it. It writes no text, so it has no ink to color: it follows the column's tint.
      render: () => (
        <label>
          <input type="checkbox">
            {forwarded}
            {$bind.boolean(o_bool)}
          </input>
        </label>
      ),
      o_error: o_no_error,
    }
  }
}

export function boolean(opts: BooleanOptions = {}) {
  return new BooleanFactory(opts)
}

export class ColorFactory extends Factory<ColorOptions> {
  readonly kind = "color"

  // Layer 4 color heuristic: `rgba?(...)` or `#`-hex.
  override canHandle(value: unknown): boolean {
    return typeof value === "string" && /^(#[0-9a-fA-F]{3,8}|rgba?\(.*\))$/.test(value)
  }

  override defaultValue(): unknown {
    return "#000000"
  }

  render(_o_value: o.Observable<unknown>): RenderableWidget {
    return {
      // TODO: mount elt/ui's new color control once specs/ui-color-picker.md
      // settles (component shape/name still under discussion there) --
      // $bind.string(o_value) into it, commit on change.
      render: () => <span>{/* elt/ui color control goes here */}</span>,
      o_error: o_no_error,
    }
  }
}

export function color(opts: ColorOptions = {}) {
  return new ColorFactory(opts)
}

// Not in the default unknown catalog (Layer 4 "Widgets for developers") --
// schema-only, since unknown mode has no fixed option list to offer.
export class SelectFactory<T, T2 = T> extends Factory<SelectOptions<T, T2>> {
  readonly kind = "select"

  override canHandle(value: unknown): boolean {
    const convert = this.options.convert_fn ?? ((opt: T2) => opt as unknown as T)
    return this.options.options.some((opt) => convert(opt) === value)
  }

  override defaultValue(): unknown {
    const convert = this.options.convert_fn ?? ((opt: T2) => opt as unknown as T)
    const first = this.options.options[0]
    return first !== undefined ? convert(first) : null
  }

  render(o_value: o.Observable<unknown>, defaults: EditorSettings = default_settings): RenderableWidget {
    const opts = this.options
    const convert_fn = opts.convert_fn ?? ((opt: T2) => opt as unknown as T)
    const o_options = o(opts.options)
    const { options: _opts, convert_fn: _cf, label_fn, allow_other: _ao, fill_from_table_column: _ft, ...rest } = opts
    const o_model = o_value as o.Observable<T>
    return {
      render: () =>
        Select({
          ...rest,
          disabled: or_readonly(rest.disabled, defaults.readonly),
          model: o_model,
          options: o_options,
          convert_fn,
          label_fn,
        }),
      o_error: o_no_error,
    }
  }
}

export function select<T, T2 = T>(opts: SelectOptions<T, T2>) {
  return new SelectFactory(opts)
}

const ISO_8601 = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/

export class DateFactory extends Factory<DatetimeOptions> {
  readonly kind = "date"

  // Layer 4 date/time heuristic: a Date instance, or an ISO 8601 date/date-time
  // string -- deliberately tighter than plain Date.parse() success, which also
  // matches incidental strings like "January" or "5".
  override canHandle(value: unknown): boolean {
    return value instanceof Date || (typeof value === "string" && ISO_8601.test(value))
  }

  // Looser than canHandle on purpose: canHandle gates the unknown-mode
  // heuristic (deliberately tight, Layer 4), canConvert gates the explicit
  // type-change menu where the user already asked for a date and a wider net
  // (any Date.parse()-able string, or a timestamp number) is the more useful
  // default.
  override canConvert(value: unknown): boolean {
    if (typeof value === "number") return true
    return typeof value === "string" && !Number.isNaN(Date.parse(value))
  }

  override convert(value: unknown): unknown {
    return new Date(value as string | number)
  }

  override defaultValue(): unknown {
    return this.options.nullable ? null : new Date()
  }

  render(o_value: o.Observable<unknown>, defaults: EditorSettings = default_settings): RenderableWidget {
    const nullable = !!this.options.nullable
    const show_date = this.options.show_date ?? this.options.date ?? true
    const show_time = this.options.show_time ?? this.options.time ?? false
    const { nullable: _n, date: _d, time: _t, ...options } = this.options
    const picker_rest = { ...options, readonly: or_readonly(options.readonly, defaults.readonly) }
    const o_date = o_value as o.Observable<Date | null>
    return {
      render: () =>
        nullable
          ? DateTimePicker({
              ...picker_rest,
              model: o_date,
              class: ink_classes(type_style_of_kind(this.kind)),
              clearable: true,
              show_date,
              show_time,
            })
          : DateTimePicker({
              ...picker_rest,
              model: o_date as o.IObservable<Date | null, Date>,
              class: ink_classes(type_style_of_kind(this.kind)),
              clearable: false,
              show_date,
              show_time,
            }),
      o_error: o_no_error,
    }
  }
}

export function date(opts: DatetimeOptions = { date: true }) {
  return new DateFactory(opts)
}

/**
 * The slot of `key` in this object schema: the declared property's type (exact name first, then a
 * RegExp catch-all), unknown mode (`anything`) for a free key, the read-only placeholder when free
 * keys aren't allowed.
 */
function slot_for_key(key: string, options: ObjectOptions): Factory<unknown> {
  for (const prop of options.properties ?? []) {
    if (typeof prop.name === "string" && prop.name === key) return prop.type
  }
  for (const prop of options.properties ?? []) {
    if (prop.name instanceof RegExp && prop.name.test(key)) return prop.type
  }
  if (options.free_keys === false) return unrepresentable_factory
  return anything
}

/** Resolve which factory edits `key` on `value` for this object schema. */
function resolve_factory_for_key(key: string, value: unknown, options: ObjectOptions): Factory<unknown> {
  return concrete_factory(slot_for_key(key, options), value)
}

function object_allows_free_keys(options: ObjectOptions): boolean {
  return options.free_keys !== false
}

/** Row key order for the object grid (Layer 3 Object). */
function object_row_keys(value: Record<string, unknown>, options: ObjectOptions): string[] {
  const props = options.properties ?? []
  const string_names = props.filter((p): p is PropertyOption & { name: string } => typeof p.name === "string")
  const is_unknown_layout = props.length === 0

  if (is_unknown_layout) {
    return Object.keys(value).sort()
  }

  const keys: string[] = string_names.map((p) => p.name)
  const claimed = new Set(keys)

  if (object_allows_free_keys(options)) {
    for (const k of Object.keys(value)) {
      if (!claimed.has(k)) keys.push(k)
    }
  }
  return keys
}

function commit_object_key(o_obj: o.Observable<unknown>, key: string, child_value: unknown, previous_key?: string) {
  const obj = o_obj.get()
  if (typeof obj !== "object" || obj === null || Array.isArray(obj)) return
  const next = { ...(obj as Record<string, unknown>) }
  if (previous_key != null && previous_key !== key) delete next[previous_key]
  if (Object.hasOwn(next, key) && previous_key == null) return // collision on add
  next[key] = child_value
  o_obj.set(next)
}

function remove_object_key(o_obj: o.Observable<unknown>, key: string) {
  const obj = o_obj.get()
  if (typeof obj !== "object" || obj === null || Array.isArray(obj)) return
  const next = { ...(obj as Record<string, unknown>) }
  delete next[key]
  o_obj.set(next)
}

export class ObjectFactory extends Factory<ObjectOptions> {
  readonly kind = "object"

  // Plain objects and class instances; not Map/Set/Date, which have their own widgets (listed after
  // object() in `anything`, so accepting them here would hide those).
  override canHandle(value: unknown): boolean {
    return is_plain_object(value)
  }

  override canConvert(value: unknown): boolean {
    return Array.isArray(value) || value instanceof Map || value instanceof Set
  }

  override convert(value: unknown): unknown {
    if (value instanceof Map) return Object.fromEntries(value.entries())
    const arr = Array.isArray(value) ? value : [...(value as Set<unknown>)]
    return Object.fromEntries(arr.map((v, i) => [String(i), v]))
  }

  override defaultValue(): unknown {
    return {}
  }

  override check_slots() {
    return (this.options.properties ?? []).map((p) => p.type)
  }

  override *check_children(value: unknown) {
    if (is_plain_object(value)) {
      for (const [key, child] of Object.entries(value))
        yield [slot_for_key(key, this.options), child] as [Factory<unknown>, unknown]
    }
  }

  render(o_value: o.Observable<unknown>, defaults: EditorSettings = default_settings): RenderableWidget {
    const settings = resolve_settings(this.options, defaults)
    const checks = composite_errors(this, o_value, settings)
    const can_add = object_allows_free_keys(this.options)
    const filter = create_filter_state()
    const declared_keys = new Set(
      (this.options.properties ?? [])
        .filter((p): p is PropertyOption & { name: string } => typeof p.name === "string")
        .map((p) => p.name),
    )
    const oo_row_keys = o_value.tf((value) => {
      if (typeof value !== "object" || value === null || Array.isArray(value)) return [] as string[]
      return object_row_keys(value as Record<string, unknown>, this.options)
    })
    const oo_visible_keys = o.expression((get) => {
      const keys = get(oo_row_keys)
      const root = get(o_value)
      const matches = get(filter.o_matcher)
      if (typeof root !== "object" || root === null || Array.isArray(root)) return keys
      const obj = root as Record<string, unknown>
      return matches ? keys.filter((key) => matches([key, value_preview_text(obj[key])])) : keys
    })

    // Transient rows live outside the observable until the key commits (Layer 1).
    const transient_rows = new Map<string, { o_key: o.Observable<string>; o_value: o.Observable<unknown> }>()
    const o_transient_ids = o<string[]>([])

    const try_commit_transient = (id: string) => {
      const row = transient_rows.get(id)
      if (!row) return
      const key = row.o_key.get().trim()
      if (!key) return
      const obj = o_value.get()
      if (typeof obj !== "object" || obj === null || Array.isArray(obj)) return
      if (Object.hasOwn(obj, key)) return
      const catchalls = (this.options.properties ?? []).filter((p) => p.name instanceof RegExp)
      if (
        catchalls.length > 0 &&
        !catchalls.some((p) => (p.name as RegExp).test(key)) &&
        !(this.options.properties ?? []).some((p) => typeof p.name === "string" && p.name === key)
      ) {
        return
      }
      commit_object_key(o_value, key, row.o_value.get())
      discard_transient(transient_rows, o_transient_ids, id)
    }

    // A key's row can be deleted when free keys are allowed and the schema doesn't declare it.
    const delete_key = (key: string) =>
      removal(REMOVE.key, can_add && !declared_keys.has(key) && (() => remove_object_key(o_value, key)))
    const render_value = (key: string, o_child: o.Observable<unknown>, on_delete?: Removal) =>
      render_child_cell(
        o_child,
        key,
        slot_for_key(key, this.options),
        (value) => resolve_factory_for_key(key, value, this.options),
        settings,
        on_delete,
        checks?.mounted,
      )

    const add_transient = () => {
      const id = `__new_${Date.now()}`
      transient_rows.set(id, { o_key: o(""), o_value: o<unknown>(null) })
      o_transient_ids.set([...o_transient_ids.get(), id])
    }

    // Columns: label (key) | value. Removing and retyping go through the row's menu.
    const tracks: GridTrack[] = [
      { id: "label", initial: LABEL_TRACK },
      { id: "value", initial: "auto", fill: true },
    ]

    return {
      ...render_composite_chrome({
        errors: checks?.oo_counts,
        settings: defaults,
        factory: this as Factory<CommonNodeOptions>,
        o_value,
        filter,
        kind: "object",
        add: can_add ? { label: "Add key", on_add: add_transient } : null,
      }),
      render: () =>
        render_composite_grid({
          packed: settings.packed,
          // Only free keys make the list unbounded.
          virtual: can_add,
          o_tracks: tracks,
          o_keys: oo_visible_keys,
          o_transient_ids,
          render_entry: (o_key) => (
            <e-grid-row>
              {$editor_menu_when(settings, () => {
                const key = o_key.get()
                const o_child = safe_object_child(o_value, key)
                return [
                  value_menu_section("Value", o_child, slot_for_key(key, this.options), (value) =>
                    resolve_factory_for_key(key, value, this.options),
                  ),
                  delete_section(delete_key(key)),
                ]
              })}
              {render_label_cell(o_key)}
              {o_key.tf((key) => render_value(key, safe_object_child(o_value, key), delete_key(key)))}
            </e-grid-row>
          ),
          render_transient: (id) => {
            let row = transient_rows.get(id)
            if (!row) {
              row = { o_key: o(""), o_value: o<unknown>(null) }
              transient_rows.set(id, row)
            }
            const { o_key, o_value: o_child } = row
            return (
              <e-grid-row>
                {transient_menu(settings, REMOVE.key, transient_rows, o_transient_ids, id)}
                <input type="text" placeholder="key" readonly={o.tf(settings.readonly, (ro) => ro || undefined)}>
                  {$bind.string(o_key)}
                  {$on("change", () => try_commit_transient(id))}
                </input>
                {render_value(o_key.get() || id, o_child)}
              </e-grid-row>
            )
          },
        }),
      o_error: checks?.oo_error ?? o_no_error,
    }
  }

  // Merge property lists by name (string names only -- a RegExp-named
  // catch-all entry has no merge key and is simply appended) instead of
  // replacing the whole list, so `.extend({ properties: [...] })` can add or
  // override individual fields.
  override extend(partial: Partial<ObjectOptions>): this {
    if (!partial.properties) return super.extend(partial)
    const by_name = new Map<string, PropertyOption>()
    const unnamed: PropertyOption[] = []
    for (const p of this.options.properties ?? []) {
      if (typeof p.name === "string") by_name.set(p.name, p)
      else unnamed.push(p)
    }
    for (const p of partial.properties) {
      if (typeof p.name === "string") by_name.set(p.name, p)
      else unnamed.push(p)
    }
    const Ctor = this.constructor as new (options: ObjectOptions) => this
    return new Ctor({ ...this.options, ...partial, properties: [...by_name.values(), ...unnamed] })
  }
}

/** An element's menu section (array/set element, map key or value, table cell) in `slot`. */
function element_menu_section(title: string, o_child: o.Observable<unknown>, slot: Factory<unknown>) {
  return value_menu_section(title, o_child, slot, (value) => resolve_in_slot(slot, value))
}

/** A row not committed yet: its menu only discards it. */
function transient_menu<T>(
  settings: MenuSettings,
  label: string,
  rows: Map<string, T>,
  o_ids: o.Observable<string[]>,
  id: string,
) {
  return $editor_menu_when(settings, () => [delete_section(removal(label, () => discard_transient(rows, o_ids, id)))])
}

/**
 * Commits a transient row as soon as one of its observables changes: the value it starts with is not an
 * edit. Observing from the row's own element ties it to the row: it stops when the row goes, committed
 * or discarded.
 */
function $commit_on_edit(try_commit: () => void, ...rows: o.Observable<unknown>[]) {
  return rows.map((row) =>
    $observe(
      row,
      () => {
        try_commit()
      },
      { changes_only: true },
    ),
  )
}

/** Removes `id` from a composite's transient rows. */
function discard_transient<T>(rows: Map<string, T>, o_ids: o.Observable<string[]>, id: string) {
  rows.delete(id)
  o_ids.set(o_ids.get().filter((x) => x !== id))
}

export function object(opts: ObjectOptions = { properties: [] }) {
  return new ObjectFactory(opts)
}

/**
 * Whether a table can lay out rows of `values`: `object()` (a column is a declared property) or
 * `anything` (no schema, columns come from the data). Any other row type (an `either`, a scalar…)
 * has no predictable columns. A `forward()` is looked through, which resolves it.
 */
function supports_table(values: Factory<unknown>): boolean {
  const row_factory = unforward(values)
  return row_factory instanceof ObjectFactory || row_factory === anything
}

const TABLE_UNSUPPORTED =
  'array({ mode: "table" }): `values` must be object(…) or anything, a table needs predictable columns; use a list for other row types'

export class ArrayFactory extends Factory<ArrayOptions> {
  readonly kind = "array"

  constructor(options: ArrayOptions) {
    super(options)
    // A forward() can't be resolved yet (it usually points back at a factory being built): it is
    // checked when rendering.
    if (options.mode === "table" && !(options.values instanceof ForwardFactory) && !supports_table(options.values)) {
      throw new Error(TABLE_UNSUPPORTED)
    }
  }

  override canHandle(value: unknown): boolean {
    return Array.isArray(value)
  }

  override canConvert(value: unknown): boolean {
    return is_plain_object(value) || value instanceof Map || value instanceof Set
  }

  override convert(value: unknown): unknown {
    if (value instanceof Map) return [...value.values()]
    if (value instanceof Set) return [...value]
    return Object.values(value as object)
  }

  override defaultValue(): unknown {
    return []
  }

  override check_slots() {
    return [this.options.values]
  }

  override *check_children(value: unknown) {
    if (Array.isArray(value)) for (const item of value) yield [this.options.values, item] as [Factory<unknown>, unknown]
  }

  // The same values as a Set or a Map.
  override type_change_extra(): Factory<unknown>[] {
    return [set({ values: this.options.values }), map({ keys: string(), values: this.options.values })]
  }

  render(o_value: o.Observable<unknown>, defaults: EditorSettings = default_settings): RenderableWidget {
    const filter = create_filter_state()
    const values_factory = this.options.values
    const mode = this.options.mode ?? "auto"
    const arr = o_value.get()
    // `auto` only picks a table for rows a table can lay out; the others get the list, whose rows resolve their own factory.
    const table_ok = supports_table(values_factory)
    if (mode === "table" && !table_ok) throw new Error(TABLE_UNSUPPORTED)
    const use_table =
      mode === "table" || (mode === "auto" && table_ok && Array.isArray(arr) && this.eval_auto_table(arr))

    if (use_table) {
      return this.render_table(o_value, filter, values_factory, defaults)
    }
    return this.render_list(o_value, filter, values_factory, defaults)
  }

  private render_list(
    o_value: o.Observable<unknown>,
    filter: FilterState,
    values_factory: Factory<unknown>,
    defaults: EditorSettings,
  ): RenderableWidget {
    const settings = resolve_settings(this.options, defaults)
    const checks = composite_errors(this, o_value, settings)
    const o_visible_indices = visible_array_indices(o_value, filter, (item) => [value_preview_text(item)])

    const transient_rows = new Map<string, o.Observable<unknown>>()
    const o_transient_ids = o<string[]>([])

    const try_commit_transient = (id: string) => {
      const row = transient_rows.get(id)
      if (!row) return
      const arr = o_value.get()
      if (!Array.isArray(arr)) return
      insert_array_at(o_value, arr.length, row.get())
      discard_transient(transient_rows, o_transient_ids, id)
    }

    const add_transient = () => {
      const id = `t-${Date.now()}-${Math.random()}`
      const o_row = o(resolve_item_default(this.options.item_default))
      transient_rows.set(id, o_row)
      o_transient_ids.set([...o_transient_ids.get(), id])
    }

    const can_delete = allows_delete(this.options)
    const delete_at = (i: number) => removal(REMOVE.row, can_delete && (() => remove_array_at(o_value, i)))
    // Columns: label (index) | value. Removing and retyping go through the row's menu.
    const tracks: GridTrack[] = [
      { id: "label", initial: LABEL_TRACK },
      { id: "value", initial: "auto", fill: true },
    ]

    return {
      ...render_composite_chrome({
        errors: checks?.oo_counts,
        settings: defaults,
        factory: this as Factory<CommonNodeOptions>,
        o_value,
        filter,
        kind: "array",
        add: allows_insert(this.options) ? { label: "Add item", on_add: add_transient } : null,
      }),
      render: () =>
        render_composite_grid({
          packed: settings.packed,
          o_tracks: tracks,
          o_keys: o_visible_indices,
          o_transient_ids,
          render_entry: (o_i) => (
            <e-grid-row>
              {$editor_menu_when(settings, () => [
                element_menu_section("Value", safe_array_index(o_value, o_i.get()), values_factory),
                delete_section(delete_at(o_i.get())),
              ])}
              {render_label_cell(o_i.tf((i) => String(i)))}
              {o_i.tf((i) =>
                render_element_or_preview(
                  safe_array_index(o_value, i),
                  String(i),
                  values_factory,
                  settings,
                  delete_at(i),
                  checks?.mounted,
                ),
              )}
            </e-grid-row>
          ),
          render_transient: (id) => {
            const row = transient_rows.get(id)
            if (!row) return null
            return (
              <e-grid-row>
                {transient_menu(settings, REMOVE.row, transient_rows, o_transient_ids, id)}
                {$commit_on_edit(() => try_commit_transient(id), row)}
                {render_label_cell("+")}
                {render_element_or_preview(row, "new", values_factory, settings)}
              </e-grid-row>
            )
          },
        }),
      o_error: checks?.oo_error ?? o_no_error,
    }
  }

  private render_table(
    o_value: o.Observable<unknown>,
    filter: FilterState,
    values_factory: Factory<unknown>,
    defaults: EditorSettings,
  ): RenderableWidget {
    const settings = resolve_settings(this.options, defaults)
    const checks = composite_errors(this, o_value, settings)
    const oo_columns = o_value.tf((value) =>
      Array.isArray(value) ? table_column_keys(value, this.options.columns) : [],
    )
    const oo_has_extra = o_value.tf((value) =>
      Array.isArray(value) ? table_has_extra_keys(value, table_column_keys(value, this.options.columns)) : false,
    )
    // Rows match on any of their cells (the columns shown), not on a two-key preview of the row.
    const o_visible_indices = visible_array_indices(o_value, filter, (item) => {
      const row = (item ?? {}) as Record<string, unknown>
      return oo_columns.get().map((col) => value_preview_text(row[col]))
    })
    // Locked widths (first layout, see editor/grid.tsx), then the widths set by dragging a header's
    // edge. Data tracks are keyed by column name; "#" can't collide with one, the index track is not
    // a data key. The last data column fills what's left of the column.
    const o_widths = o<GridWidths>({})
    const oo_tracks = oo_columns.tf((cols): GridTrack[] => [
      { id: "#", initial: "max-content" },
      ...cols.map((col, i) => ({ id: `col:${col}`, initial: LABEL_TRACK, fill: i === cols.length - 1 })),
    ])

    // New rows are appended directly: a table row is an object with every column, already valid.
    const add_row = () => {
      const arr = o_value.get()
      if (Array.isArray(arr)) insert_array_at(o_value, arr.length, resolve_item_default(this.options.item_default))
    }

    const delete_at = (i: number) =>
      removal(REMOVE.row, allows_delete(this.options) && (() => remove_array_at(o_value, i)))
    // A column's slot: the type the rows' schema declares for it, unknown mode otherwise. Shared by the
    // cell and its menu, so both offer the same types.
    const column_slot = (col: string) => {
      const row_factory = unforward(values_factory)
      return row_factory instanceof ObjectFactory ? slot_for_key(col, row_factory.options) : anything
    }

    return {
      ...render_composite_chrome({
        errors: checks?.oo_counts,
        settings: defaults,
        factory: this as Factory<CommonNodeOptions>,
        o_value,
        filter,
        kind: "array",
        warning: oo_has_extra.tf((has) =>
          has ? <span title="Some rows have keys not shown as columns">⚠</span> : null,
        ),
        add: allows_insert(this.options) ? { label: "Add item", on_add: add_row } : null,
      }),
      render: () =>
        render_composite_grid({
          // A table is a spreadsheet-like control: its cells always touch and share seams, whatever
          // the `packed` setting says about the frame, header line and toolbar around it.
          packed: true,
          o_tracks: oo_tracks,
          o_widths,
          o_keys: o_visible_indices,
          head: (
            <e-grid-row sticky="top" surface="tint-2" seam-color="tint-separator">
              {/* The index column: at least four digits wide (a `ch` is the width of a "0" in the heading's own
                  font) plus the cell's padding, and resizable like the others. */}
              <strong>
                {$resizable({
                  min: "calc(4ch + 2 * var(--e-control-pad))",
                  on_resize: (px) => o_widths.set({ ...o_widths.get(), "#": px }),
                })}
                #
              </strong>
              {Repeat(oo_columns, (o_col) => (
                <strong e-ellipsis>
                  {$resizable({ on_resize: (px) => o_widths.set({ ...o_widths.get(), [`col:${o_col.get()}`]: px }) })}
                  {o_col}
                </strong>
              ))}
            </e-grid-row>
          ),
          render_entry: (o_i) => (
            <e-grid-row>
              {$editor_menu_when(settings, (target) => {
                const i = o_i.get()
                // The cell is the row's child holding the target; after the index cell, one per column.
                const row = target?.closest("e-grid-row")
                const cell = row && [...row.children].find((c) => c.contains(target))
                const col = cell ? oo_columns.get()[[...row.children].indexOf(cell) - 1] : undefined
                return [
                  col == null ? null : element_menu_section(col, safe_table_cell(o_value, i, col), column_slot(col)),
                  delete_section(delete_at(i)),
                ]
              })}
              {render_label_cell(o_i.tf((i) => String(i)))}
              {Repeat(oo_columns, (o_col) =>
                o_i.tf((i) =>
                  o_col.tf((col) =>
                    render_element_or_preview(
                      safe_table_cell(o_value, i, col),
                      `${i}:${col}`,
                      column_slot(col),
                      settings,
                      undefined,
                      checks?.mounted,
                    ),
                  ),
                ),
              )}
            </e-grid-row>
          ),
        }),
      o_error: checks?.oo_error ?? o_no_error,
    }
  }

  // Layer 3 Table auto-detect — used when `mode: "auto"` table branch is wired.
  eval_auto_table_for_table_mode(value: unknown): boolean {
    return this.eval_auto_table(value)
  }

  // Layer 3 Table auto-detect, "first-row" rule: non-empty, first element a
  // non-null plain object, every sampled element (first 10) owns every key
  // of the first row.
  private eval_auto_table(value: unknown): boolean {
    if (!Array.isArray(value) || value.length === 0) return false
    const first = value[0]
    if (typeof first !== "object" || first === null || Array.isArray(first)) return false
    const keys = Object.keys(first)
    const sample = value.slice(0, 10)
    return keys.every((key) => sample.every((item) => Object.hasOwn(item, key)))
  }
}

/** Indices of the array's rows matching the composite's filter; `parts` gives a row's searchable text. */
function visible_array_indices(
  o_value: o.ReadonlyObservable<unknown>,
  filter: FilterState,
  parts: (item: unknown) => string[],
) {
  return o.expression((get) => {
    const arr = get(o_value)
    const matches = get(filter.o_matcher)
    if (!Array.isArray(arr)) return [] as number[]
    // No filter: skip building every row's preview text.
    if (!matches) return arr.map((_, i) => i)
    const res: number[] = []
    for (let i = 0; i < arr.length; i++) {
      if (matches([String(i), ...parts(arr[i])])) res.push(i)
    }
    return res
  })
}

export function array(opts: ArrayOptions) {
  return new ArrayFactory(opts)
}

export class SetFactory extends Factory<SetOptions> {
  readonly kind = "set"

  override canHandle(value: unknown): boolean {
    return value instanceof Set
  }

  override canConvert(value: unknown): boolean {
    return Array.isArray(value) || is_plain_object(value)
  }

  override convert(value: unknown): unknown {
    return new Set(Array.isArray(value) ? value : Object.values(value as object))
  }

  override defaultValue(): unknown {
    return new Set()
  }

  override check_slots() {
    return [this.options.values]
  }

  override *check_children(value: unknown) {
    if (value instanceof Set)
      for (const member of value) yield [this.options.values, member] as [Factory<unknown>, unknown]
  }

  // The same values as an array or a Map.
  override type_change_extra(): Factory<unknown>[] {
    return [array({ values: this.options.values }), map({ keys: string(), values: this.options.values })]
  }

  render(o_value: o.Observable<unknown>, defaults: EditorSettings = default_settings): RenderableWidget {
    const settings = resolve_settings(this.options, defaults)
    const checks = composite_errors(this, o_value, settings)
    const filter = create_filter_state()
    const values_factory = this.options.values
    const oo_members = o_value.tf((v) => (v instanceof Set ? [...v] : []))
    const oo_visible_members = o.expression((get) => {
      const members = get(oo_members)
      const matches = get(filter.o_matcher)
      return matches ? members.filter((m) => matches([value_preview_text(m)])) : members
    })

    const transient_rows = new Map<string, o.Observable<unknown>>()
    const o_transient_ids = o<string[]>([])

    const try_commit_transient = (id: string) => {
      const row = transient_rows.get(id)
      if (!row) return
      const val = row.get()
      const s = o_value.get()
      if (!(s instanceof Set) || s.has(val)) return
      append_set_member(o_value, val)
      discard_transient(transient_rows, o_transient_ids, id)
    }

    const add_transient = () => {
      const id = `t-${Date.now()}-${Math.random()}`
      const o_row = o(resolve_item_default(this.options.item_default))
      transient_rows.set(id, o_row)
      o_transient_ids.set([...o_transient_ids.get(), id])
    }

    const can_delete = allows_delete(this.options)
    const delete_member = (member: unknown) =>
      removal(REMOVE.row, can_delete && (() => remove_set_member(o_value, member)))
    // One column: the value. A Set has no key or index to label its rows with.
    const tracks: GridTrack[] = [{ id: "value", initial: "auto", fill: true }]

    return {
      ...render_composite_chrome({
        errors: checks?.oo_counts,
        settings: defaults,
        factory: this as Factory<CommonNodeOptions>,
        o_value,
        filter,
        kind: "set",
        add: allows_insert(this.options) ? { label: "Add member", on_add: add_transient } : null,
      }),
      render: () =>
        render_composite_grid({
          packed: settings.packed,
          o_tracks: tracks,
          o_keys: oo_visible_members,
          o_transient_ids,
          render_entry: (o_member) => (
            <e-grid-row>
              {$editor_menu_when(settings, () => [
                element_menu_section("Value", safe_set_member(o_value, o_member), values_factory),
                delete_section(delete_member(o_member.get())),
              ])}
              {/* Rendered once: editing the member re-keys this row, it must keep its input (and focus). */}
              {render_element_or_preview(
                safe_set_member(o_value, o_member),
                value_preview_text(o_member.get()),
                values_factory,
                settings,
                delete_member(o_member.get()),
                checks?.mounted,
              )}
            </e-grid-row>
          ),
          render_transient: (id) => {
            const row = transient_rows.get(id)
            if (!row) return null
            return (
              <e-grid-row>
                {transient_menu(settings, REMOVE.row, transient_rows, o_transient_ids, id)}
                {$commit_on_edit(() => try_commit_transient(id), row)}
                {render_element_or_preview(row, "new", values_factory, settings)}
              </e-grid-row>
            )
          },
        }),
      o_error: checks?.oo_error ?? o_no_error,
    }
  }
}

export function set(opts: SetOptions) {
  return new SetFactory(opts)
}

export class MapFactory extends Factory<MapOptions> {
  readonly kind = "map"

  override canHandle(value: unknown): boolean {
    return value instanceof Map
  }

  override canConvert(value: unknown): boolean {
    return Array.isArray(value) || is_plain_object(value)
  }

  override convert(value: unknown): unknown {
    if (Array.isArray(value)) return new Map(value.map((v, i) => [i, v]))
    return new Map(Object.entries(value as object))
  }

  override defaultValue(): unknown {
    return new Map()
  }

  override check_slots() {
    return [this.options.keys, this.options.values]
  }

  override *check_children(value: unknown) {
    if (value instanceof Map) {
      for (const [key, child] of value) {
        yield [this.options.keys, key] as [Factory<unknown>, unknown]
        yield [this.options.values, child] as [Factory<unknown>, unknown]
      }
    }
  }

  // The same values as an array or a Set.
  override type_change_extra(): Factory<unknown>[] {
    return [array({ values: this.options.values }), set({ values: this.options.values })]
  }

  render(o_value: o.Observable<unknown>, defaults: EditorSettings = default_settings): RenderableWidget {
    const settings = resolve_settings(this.options, defaults)
    const checks = composite_errors(this, o_value, settings)
    const filter = create_filter_state()
    const keys_factory = this.options.keys
    const values_factory = this.options.values
    const oo_entry_keys = o_value.tf((v) => (v instanceof Map ? [...v.keys()] : []))
    const oo_visible_keys = o.expression((get) => {
      const keys = get(oo_entry_keys)
      const m = get(o_value)
      const matches = get(filter.o_matcher)
      if (!(m instanceof Map)) return keys
      return matches ? keys.filter((k) => matches([value_preview_text(k), value_preview_text(m.get(k))])) : keys
    })

    const transient_rows = new Map<string, { o_key: o.Observable<unknown>; o_val: o.Observable<unknown> }>()
    const o_transient_ids = o<string[]>([])

    const try_commit_transient = (id: string) => {
      const row = transient_rows.get(id)
      if (!row) return
      const key = row.o_key.get()
      if (key === INVALID_MOUNT) return
      if (!insert_map_entry(o_value, key, row.o_val.get())) return
      discard_transient(transient_rows, o_transient_ids, id)
    }

    const add_transient = () => {
      const id = `t-${Date.now()}-${Math.random()}`
      const row = {
        o_key: o(keys_factory.defaultValue()),
        o_val: o(values_factory.defaultValue()),
      }
      transient_rows.set(id, row)
      o_transient_ids.set([...o_transient_ids.get(), id])
    }

    const can_delete = allows_delete(this.options)
    const delete_entry = (key: unknown) => removal(REMOVE.pair, can_delete && (() => remove_map_entry(o_value, key)))
    const key_type_change = this.options.allow_key_type_change !== false
    // Columns: key (a widget) | value. Removing and retyping (key or value) go through the row's menu.
    const tracks: GridTrack[] = [
      { id: "label", initial: LABEL_TRACK },
      { id: "value", initial: "auto", fill: true },
    ]

    return {
      ...render_composite_chrome({
        errors: checks?.oo_counts,
        settings: defaults,
        factory: this as Factory<CommonNodeOptions>,
        o_value,
        filter,
        kind: "map",
        add: allows_insert(this.options) ? { label: "Add entry", on_add: add_transient } : null,
      }),
      render: () =>
        render_composite_grid({
          packed: settings.packed,
          o_tracks: tracks,
          o_keys: oo_visible_keys,
          o_transient_ids,
          render_entry: (o_key) => (
            <e-grid-row>
              {$editor_menu_when(settings, () => [
                key_type_change ? element_menu_section("Key", safe_map_key(o_value, o_key), keys_factory) : null,
                element_menu_section("Value", safe_map_value(o_value, o_key), values_factory),
                delete_section(delete_entry(o_key.get())),
              ])}
              {/* Rendered once: renaming the entry re-keys this row, it must keep its inputs (and focus). */}
              {render_element_or_preview(
                safe_map_key(o_value, o_key),
                value_preview_text(o_key.get()),
                keys_factory,
                settings,
                undefined,
                checks?.mounted,
              )}
              {render_element_or_preview(
                safe_map_value(o_value, o_key),
                value_preview_text(o_key.get()),
                values_factory,
                settings,
                delete_entry(o_key.get()),
                checks?.mounted,
              )}
            </e-grid-row>
          ),
          render_transient: (id) => {
            const row = transient_rows.get(id)
            if (!row) return null
            return (
              <e-grid-row>
                {transient_menu(settings, REMOVE.pair, transient_rows, o_transient_ids, id)}
                {$commit_on_edit(() => try_commit_transient(id), row.o_key, row.o_val)}
                {render_element_or_preview(row.o_key, "new key", keys_factory, settings)}
                {render_element_or_preview(row.o_val, "new", values_factory, settings)}
              </e-grid-row>
            )
          },
        }),
      o_error: checks?.oo_error ?? o_no_error,
    }
  }
}

export function map(opts: MapOptions) {
  return new MapFactory(opts)
}

export class EitherFactory extends Factory<EitherOptions> {
  readonly kind = "either"

  // An either holds nothing itself: a value is checked as the branch it resolves to.
  override check_slots() {
    return this.options.options
  }

  override canHandle(value: unknown): boolean {
    return this.options.options.some((f) => f.canHandle(value))
  }

  override canConvert(value: unknown): boolean {
    return this.options.options.some((f) => f.canConvert(value))
  }

  override convert(value: unknown): unknown {
    const branch = this.options.options.find((f) => f.canConvert(value))
    if (!branch) return super.convert(value) // throws -- canConvert() should have been checked first
    return branch.convert(value)
  }

  override defaultValue(): unknown {
    return this.options.options[0]?.defaultValue() ?? null
  }

  // Automatic (reactive) resolution: which branch already fits the CURRENT
  // value -- no conversion, no write. First canHandle match wins; nothing
  // fits -> `unrepresentable_factory`, a read-only placeholder, never a
  // silent defaultValue() write. canConvert/convert are ONLY ever run from
  // the explicit, user-initiated type-change menu (elsewhere) -- never here,
  // since this reacts to external writes too (undo, import, outside
  // observers) and must not mutate data as a side effect of reacting.
  resolve(value: unknown): Factory<unknown> {
    return this.options.options.find((f) => f.canHandle(value)) ?? unrepresentable_factory
  }

  render(o_value: o.Observable<unknown>, defaults: EditorSettings = default_settings): RenderableWidget {
    // The current branch's widget, re-created only when the value's JS type
    // changes (o_sticky_factory) -- not on every edit, which would remount
    // the control under the user's cursor. Per-mount, in this closure: this
    // EitherFactory instance is shared across every cell/row that resolves to
    // a union (e.g. every element of an `array({ values: anything })`).
    const oo_current_widget = o_sticky_factory(o_value, (value) => concrete_factory(this, value)).tf(
      (branch) => branch?.render(o_value, defaults) ?? null_widget,
    )

    return {
      // No wrapper element: the branch's own element is the cell (Layer 4).
      render: () => oo_current_widget.tf((w) => w.render()),
      // Follows the current branch's own o_error through the swap above --
      // `.p("o_error")` derives the (observable) o_error field of whatever
      // widget is currently set, and `o.proxy` then follows THAT observable,
      // so this stays correct across branch changes without extra wiring.
      o_error: o.proxy(oo_current_widget.p("o_error")) as o.ReadonlyObservable<string | null>,
    }
  }
}

export function either(...factories: Factory<unknown>[]) {
  return new EitherFactory({ options: factories })
}

// Recursion (self-referencing schemas, e.g. "anything" nested inside itself):
// lazily resolves `fn()` on first use and forwards every call to the result.
// Needed because `anything` can't reference itself while it's still being
// constructed.
class ForwardFactory<O> extends Factory<O> {
  readonly kind = "forward"
  private resolved: Factory<O> | null = null

  constructor(private fn: () => Factory<O>) {
    // No options of its own -- everything delegates to the resolved factory.
    super(undefined as unknown as O)
  }

  private resolve(): Factory<O> {
    this.resolved ??= this.fn()
    return this.resolved
  }

  /** The factory this forwards to (see `concrete_factory`). */
  target(): Factory<unknown> {
    return this.resolve() as Factory<unknown>
  }

  render(o_value: o.Observable<unknown>, defaults: EditorSettings = default_settings): RenderableWidget {
    return this.resolve().render(o_value, defaults)
  }

  override canHandle(value: unknown): boolean {
    return this.resolve().canHandle(value)
  }

  override canConvert(value: unknown): boolean {
    return this.resolve().canConvert(value)
  }

  override convert(value: unknown): unknown {
    return this.resolve().convert(value)
  }

  override defaultValue(): unknown {
    return this.resolve().defaultValue()
  }

  override extend(partial: Partial<O>): this {
    return this.resolve().extend(partial) as this
  }
}

export function forward<O>(fn: () => Factory<O>): Factory<O> {
  return new ForwardFactory(fn)
}

/////////////////////////////////////////////////////////////////
// Default unknown-mode schema (Layer 5): heuristic kinds (color, date) are
// listed before plain string/number so their `canHandle` pattern checks get
// first refusal; composites before scalars. Map/Set are recognized here so an
// existing Map/Set value still resolves correctly in unknown mode -- they are
// NOT offered as type-change *targets* in unknown mode (Layer 5 "Type-change
// targets (unknown mode)"), only as the widget for a value that already is one.

const any_rec = forward<unknown>(() => anything)

export const anything: Factory<unknown> = either(
  object({ properties: [] }),
  array({ values: any_rec }),
  map({ keys: any_rec, values: any_rec }),
  set({ values: any_rec }),
  color(),
  date({ date: true, time: true, nullable: true }),
  boolean(),
  number(),
  string(),
  null_factory,
)

register_unknown_type_change_catalog(() => [
  null_factory,
  string(),
  number(),
  boolean(),
  object({ properties: [] }),
  array({ values: anything }),
])

resolve_unknown_value = (value) => concrete_factory(anything, value)

register_constructor(Object, object({ properties: [] }))
register_constructor(Array, array({ values: any_rec }))
register_constructor(Map, map({ keys: any_rec, values: any_rec }))
register_constructor(Set, set({ values: any_rec }))
register_constructor(Date, date({ date: true, time: true, nullable: true }))
