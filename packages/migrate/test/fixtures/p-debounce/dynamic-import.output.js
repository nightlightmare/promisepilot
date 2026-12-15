export async function lazy() {
  // TODO(promisepilot-migrate): dynamic import() is not converted: convert the code that uses it by hand
  const { default: pDebounce } = await import('p-debounce')
  return pDebounce(async () => 1, 300)
}
