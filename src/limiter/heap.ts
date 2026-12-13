/** Heap entry: `p` priority (higher first), `s` insertion counter (FIFO tie-break), `i` index (-1 when out). */
export interface HeapNode {
  p: number
  s: number
  i: number
}

const before = (a: HeapNode, b: HeapNode): boolean => a.p > b.p || (a.p === b.p && a.s < b.s)

const put = (heap: HeapNode[], n: HeapNode, i: number): void => {
  heap[i] = n
  n.i = i
}

/** Moves the node at `i` to its place, up or down, and keeps every `i` field in sync. */
const fix = (heap: HeapNode[], i: number): void => {
  const n = heap[i]!
  for (let parent; i > 0 && before(n, heap[(parent = (i - 1) >> 1)]!); i = parent) {
    put(heap, heap[parent]!, i)
  }
  for (let child; (child = 2 * i + 1) < heap.length; i = child) {
    if (child + 1 < heap.length && before(heap[child + 1]!, heap[child]!)) child++
    if (!before(heap[child]!, n)) break
    put(heap, heap[child]!, i)
  }
  put(heap, n, i)
}

/** Binary heap insert, O(log n). */
export const push = <T extends HeapNode>(heap: T[], n: T): void => {
  heap.push(n)
  fix(heap, heap.length - 1)
}

/** Removes `n` wherever it is, O(log n). Returns `false` if it is not in the heap. */
export const remove = <T extends HeapNode>(heap: T[], n: T): boolean => {
  const i = n.i
  if (heap[i] !== n) return false
  const last = heap.pop()!
  if (last !== n) {
    put(heap, last, i)
    fix(heap, i)
  }
  n.i = -1
  return true
}

/** Removes and returns the first node (highest priority, earliest inserted). */
export const pop = <T extends HeapNode>(heap: T[]): T | undefined => {
  const n = heap[0]
  if (n) remove(heap, n)
  return n
}
