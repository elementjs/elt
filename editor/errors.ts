import { node_observe, node_on_disconnected, o } from "elt"

// What the editor says about a composite's errors: the codes its values' `check` functions returned
// (a `check` option, see `CheckOption` in schema.tsx), each with how many values returned it.

export type ErrorCounts = ReadonlyMap<string, number>

export const NO_ERRORS: ErrorCounts = new Map()

/** Adds `from` to `into`. */
export function add_counts(into: Map<string, number>, from: ErrorCounts) {
  for (const [code, n] of from) into.set(code, (into.get(code) ?? 0) + n)
}

/** The composite's `o_error`: how many values are in error, null when none. */
export function error_summary(counts: ErrorCounts): string | null {
  let n = 0
  for (const count of counts.values()) n += count
  return n === 0 ? null : n === 1 ? "1 error" : `${n} errors`
}

/** One line per distinct code, with its count when several values return it. */
export function error_details(counts: ErrorCounts): string {
  return [...counts].map(([code, n]) => (n === 1 ? code : `${code} (×${n})`)).join("\n")
}

/**
 * The errors of the values a composite currently shows: each mounted cell reports its own and drops
 * it when it leaves the page (a virtual list unmounts the rows that scroll away, a type change
 * replaces a cell's widget).
 */
export class MountedErrors {
  private readonly entries = new Map<object, string>()
  readonly o_counts = o<ErrorCounts>(NO_ERRORS)

  set(key: object, code: string | null) {
    if (code == null) {
      if (!this.entries.delete(key)) return
    } else {
      if (this.entries.get(key) === code) return
      this.entries.set(key, code)
    }
    const counts = new Map<string, number>()
    for (const c of this.entries.values()) counts.set(c, (counts.get(c) ?? 0) + 1)
    this.o_counts.set(counts)
  }

  /** Reports `o_code` for as long as `node` is on the page. */
  track(node: Node, o_code: o.ReadonlyObservable<string | null>) {
    const key = {}
    node_observe(node, o_code, (code) => this.set(key, code))
    node_on_disconnected(node, () => this.set(key, null))
  }
}
