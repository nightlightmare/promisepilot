/**
 * Batches what a screen reader hears from a polite live region that changes often (a timeline,
 * an event log): the region is updated at once for sighted users but stays `aria-busy` until no
 * change happened for a while, at most every `interval` ms, so assistive technology announces the
 * changes in one go instead of line by line (docs/design/promo.md Q28).
 */
export function batchAnnouncements(region: HTMLElement, interval = 500): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  return () => {
    if (timer !== undefined) return
    region.setAttribute('aria-busy', 'true')
    timer = setTimeout(() => {
      timer = undefined
      region.setAttribute('aria-busy', 'false')
    }, interval)
  }
}

/** `document.querySelector` that fails loudly when the page's markup and its script disagree. */
export function $<T extends Element = HTMLElement>(
  selector: string,
  root: ParentNode = document,
): T {
  const el = root.querySelector<T>(selector)
  if (!el) throw new Error(`Missing element: ${selector}`)
  return el
}

/** Formats virtual ms since the start of a run as `1.234 s`. */
export const seconds = (ms: number): string => `${(ms / 1000).toFixed(3)} s`
