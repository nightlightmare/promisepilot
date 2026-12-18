import { createLimiter } from 'promisepilot'

const limit = createLimiter({ concurrency: 2 })

export function Gallery({ urls }: { urls: string[] }) {
  const load = () =>
    Promise.all(urls.map((u) => limit.run(() => fetch(u)))).then(() => limit.size)
  const cancel = () => limit.clear()
  return (
    <div>
      <button onClick={() => void load()}>{limit.pending}</button>
      <button onClick={cancel}>cancel</button>
    </div>
  )
}
