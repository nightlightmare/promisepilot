// Integration test against a local `node:http` server (Node only): real sockets, real `fetch`.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createFetch } from '../src/fetch/index'

interface Res {
  writeHead(status: number, headers?: Record<string, string>): void
  write(chunk: string): void
  end(chunk?: string): void
  on(event: 'close', fn: () => void): void
}
interface Server {
  listen(port: number, host: string, cb: () => void): void
  address(): { port: number }
  close(): void
  closeAllConnections(): void
}

let server: Server
let base = ''
const log: { path: string; at: number; closed?: boolean }[] = []

beforeAll(async () => {
  const http: {
    createServer(fn: (req: { url: string }, res: Res) => void): Server
  } = await import('node:http' as string)
  server = http.createServer((req, res) => {
    const entry: (typeof log)[number] = { path: req.url, at: Date.now() }
    log.push(entry)
    const n = log.filter((e) => e.path == req.url).length
    if (req.url == '/retry-after' && n == 1) {
      res.writeHead(503, { 'retry-after': '1' })
      return res.end('busy')
    }
    if (req.url == '/stream' && n == 1) {
      // A 503 whose body never ends: only the client cancelling it frees the connection.
      res.writeHead(503)
      res.write('x'.repeat(1024))
      res.on('close', () => (entry.closed = true))
      return
    }
    res.writeHead(200)
    res.end('ok')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${server.address().port}`
})

afterAll(() => {
  server.closeAllConnections()
  server.close()
})

describe('createFetch against node:http', () => {
  it('waits for Retry-After before the next attempt', async () => {
    const res = await createFetch()(`${base}/retry-after`)
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('ok')
    const [a, b] = log.filter((e) => e.path == '/retry-after')
    expect(b!.at - a!.at).toBeGreaterThanOrEqual(950)
  })

  it('cancels the body of a retried response, closing its connection', async () => {
    const res = await createFetch({ retry: { minDelay: 200, jitter: 'none' } })(`${base}/stream`)
    expect(await res.text()).toBe('ok')
    const first = log.find((e) => e.path == '/stream')!
    expect(first.closed).toBe(true)
  })
})
