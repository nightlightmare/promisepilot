import pLimit from 'p-limit'

const limit = pLimit({ concurrency: 2, rejectOnClear: true })

export function Gallery({ urls }: { urls: string[] }) {
  const load = () =>
    Promise.all(urls.map((u) => limit(() => fetch(u)))).then(() => limit.pendingCount)
  const cancel = () => limit.clearQueue()
  return (
    <div>
      <button onClick={() => void load()}>{limit.activeCount}</button>
      <button onClick={cancel}>cancel</button>
    </div>
  )
}
