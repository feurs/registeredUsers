#!/usr/bin/env node
// Camera demo. Serves index.html, forwards frames to the Apertus gateway for a
// description (so the API key never reaches the browser), and proxies face matching
// to the local OpenCV service (YuNet + SFace, src/face-service) at /api/face/*.
// No dependencies (Node 20.12+).
//
//   .venv/bin/python src/face-service/face_service.py   (OpenCV face matching on :5181)
//   node src/camera-demo/server.mjs                      → http://localhost:5180

import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../..')
for (const f of ['.env.local', '.env']) {
  try {
    process.loadEnvFile(resolve(root, f))
  } catch {}
}

const BASE_URL = (process.env.LLM_BASE_URL ?? process.env.APERTUS_ENDPOINT ?? '').replace(/\/$/, '')
const API_KEY = process.env.LLM_API_KEY ?? process.env.APERTUS_API_KEY
const PORT = Number(process.env.PORT ?? 5180)
const FACE_SERVICE_URL = (process.env.FACE_SERVICE_URL ?? 'http://127.0.0.1:5181').replace(/\/$/, '')
const MODELS = ['apertus-v1-5-8b', 'apertus-v1-5-70b']
const MAX_BODY = 5 * 1024 * 1024

if (!BASE_URL || !API_KEY) {
  console.error('Missing LLM_BASE_URL / LLM_API_KEY (or APERTUS_ENDPOINT / APERTUS_API_KEY) in .env.local')
  process.exit(1)
}

const page = () => readFileSync(resolve(import.meta.dirname, 'index.html'))

function readJson(req) {
  return new Promise((ok, fail) => {
    let size = 0
    const chunks = []
    req.on('data', (c) => {
      size += c.length
      if (size > MAX_BODY) {
        fail(new Error('Frame too large'))
        req.destroy()
      } else chunks.push(c)
    })
    req.on('end', () => {
      try {
        ok(JSON.parse(Buffer.concat(chunks).toString()))
      } catch {
        fail(new Error('Invalid JSON'))
      }
    })
  })
}

const isImage = (s) => /^data:image\/(jpeg|png|webp);base64,/.test(s ?? '')
const imagePart = (url) => ({ type: 'image_url', image_url: { url } })

async function chat(model, content, maxTokens = 200) {
  const started = Date.now()
  const res = await fetch(`${BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: MODELS.includes(model) ? model : MODELS[0],
      temperature: 0,
      max_tokens: maxTokens,
      messages: [{ role: 'user', content }],
    }),
  })
  const body = await res.text()
  if (!res.ok) throw new Error(`Gateway ${res.status}: ${body.slice(0, 300)}`)
  const json = JSON.parse(body)
  return { text: json.choices[0].message.content ?? '', model: json.model, ms: Date.now() - started }
}

async function describe({ image, prompt, model }) {
  if (!isImage(image)) throw new Error('Expected a base64 image data URL')
  const text = prompt?.trim() || 'Describe what you see in one or two sentences.'
  return chat(model, [{ type: 'text', text }, imagePart(image)])
}

// Local OpenCV face service (src/face-service). Stays on this machine.
async function faceService(path, body) {
  try {
    const res = await fetch(`${FACE_SERVICE_URL}${path}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined)
    return { status: res.status, data: await res.json() }
  } catch {
    return { status: 503, data: { error: 'Face service not running. Start: .venv/bin/python src/face-service/face_service.py' } }
  }
}

createServer(async (req, res) => {
  const send = (status, data, type = 'application/json') => {
    res.writeHead(status, { 'Content-Type': type })
    res.end(Buffer.isBuffer(data) || typeof data === 'string' ? data : JSON.stringify(data))
  }
  try {
    if (req.method === 'GET' && req.url === '/') return send(200, page(), 'text/html; charset=utf-8')
    if (req.method === 'POST' && req.url === '/api/describe') return send(200, await describe(await readJson(req)))
    if (req.method === 'GET' && req.url === '/api/face/health') {
      const r = await faceService('/health')
      return send(r.status, r.data)
    }
    if (req.method === 'POST' && req.url === '/api/face/embed') {
      const r = await faceService('/embed', await readJson(req))
      return send(r.status, r.data)
    }
    send(404, { error: 'Not found' })
  } catch (e) {
    send(502, { error: e.message })
  }
}).listen(PORT, '127.0.0.1', () => console.log(`Camera demo on http://localhost:${PORT}`))
