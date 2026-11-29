import { defineConfig } from 'vite'
import fs from 'node:fs'
import path from 'node:path'

const outDir = path.resolve(process.cwd(), 'out')
fs.mkdirSync(outDir, { recursive: true })

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    req.on('data', chunk => chunks.push(chunk))
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

export default defineConfig({
  plugins: [{
    name: 'xmax-local-test-api',
    configureServer(server) {
      server.middlewares.use('/xmax-temp-key', (_req, res) => {
        try {
          if (process.env.XMAX_TEMPORARY_API_KEY) {
            res.setHeader('content-type', 'application/json')
            res.end(JSON.stringify({ temporaryApiKey: process.env.XMAX_TEMPORARY_API_KEY }))
            return
          }
          const keyFile = process.env.XMAX_TEMP_KEY_RESPONSE || '/tmp/xmax-temp-key-response.json'
          const raw = JSON.parse(fs.readFileSync(keyFile, 'utf8'))
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify({ temporaryApiKey: raw.data.temporaryApiKey }))
        } catch (error) {
          res.statusCode = 500
          res.end(JSON.stringify({ error: String(error) }))
        }
      })

      server.middlewares.use('/upload', async (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405
          res.end()
          return
        }
        const filename = path.basename(new URL(req.url, 'http://localhost').searchParams.get('filename') || 'xmax-api-cow.webm')
        const target = path.join(outDir, filename)
        const body = await readBody(req)
        fs.writeFileSync(target, body)
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ ok: true, path: target, bytes: body.length }))
      })

      server.middlewares.use('/report', async (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405
          res.end()
          return
        }
        const body = await readBody(req)
        fs.writeFileSync(path.join(outDir, 'xmax-api-report.json'), body)
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ ok: true }))
      })
    },
  }],
})
