export async function lazy() {
  const { default: pDebounce } = await import('p-debounce')
  return pDebounce(async () => 1, 300)
}
