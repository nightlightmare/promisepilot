import pDebounce from 'p-debounce'

async function suggest(prefix: string): Promise<string[]> {
  return [prefix]
}

const debouncedSuggest = pDebounce(async (prefix: string) => suggest(prefix), 200)

export function SearchBox({ onResults }: { onResults: (items: string[]) => void }) {
  return (
    <input
      onChange={async (event) => {
        onResults(await debouncedSuggest(event.currentTarget.value))
      }}
    />
  )
}
