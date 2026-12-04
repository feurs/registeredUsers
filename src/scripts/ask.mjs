#!/usr/bin/env node
// Minimal Apertus call through the OpenAI-compatible gateway. No dependencies (Node 20.12+).
//
//   node src/scripts/ask.mjs "Hello, who are you?"
//   node src/scripts/ask.mjs --model apertus-v1-5-70b "Bonjour"
//   node src/scripts/ask.mjs --system "Answer in JSON" "Is 'the Italian place at 7' the same as 'Bella Vista 19:15'?"
//   node src/scripts/ask.mjs --image photo.jpg "What is in this picture?"
//   node src/scripts/ask.mjs --list
//
// Config (env or .env.local at repo root): LLM_BASE_URL, LLM_API_KEY, LLM_NAME
// (falls back to APERTUS_ENDPOINT, APERTUS_API_KEY).

import { readFileSync } from 'node:fs'
import { extname, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const root = resolve(import.meta.dirname, '../..')
for (const f of ['.env.local', '.env']) {
  try {
    process.loadEnvFile(resolve(root, f))
  } catch {}
}

const BASE_URL = (process.env.LLM_BASE_URL ?? process.env.APERTUS_ENDPOINT ?? '').replace(/\/$/, '')
const API_KEY = process.env.LLM_API_KEY ?? process.env.APERTUS_API_KEY
if (!BASE_URL || !API_KEY) {
  console.error('Missing LLM_BASE_URL / LLM_API_KEY (or APERTUS_ENDPOINT / APERTUS_API_KEY) in .env.local')
  process.exit(1)
}

const { values: opts, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    model: { type: 'string', default: process.env.LLM_NAME ?? 'apertus-v1-5-8b' },
    system: { type: 'string' },
    image: { type: 'string' },
    list: { type: 'boolean', default: false },
  },
})

async function api(path, body) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${API_KEY}`, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  })
  const text = await res.text()
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}: ${text.slice(0, 500)}`)
  return JSON.parse(text)
}

if (opts.list) {
  const { data } = await api('/models')
  console.log(data.map((m) => m.id).join('\n'))
  process.exit(0)
}

const prompt = positionals.join(' ')
if (!prompt) {
  console.error('Usage: node src/scripts/ask.mjs [--model id] [--system text] [--image file] "prompt"')
  process.exit(1)
}

let content = prompt
if (opts.image) {
  const mime = { '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif' }[extname(opts.image).toLowerCase()] ?? 'image/jpeg'
  const data = readFileSync(opts.image).toString('base64')
  content = [
    { type: 'text', text: prompt },
    { type: 'image_url', image_url: { url: `data:${mime};base64,${data}` } },
  ]
}

const messages = [...(opts.system ? [{ role: 'system', content: opts.system }] : []), { role: 'user', content }]

const started = Date.now()
const res = await api('/chat/completions', { model: opts.model, messages, temperature: 0.2 })
const msg = res.choices[0].message

if (msg.reasoning_content) console.log(`\x1b[2m${msg.reasoning_content.trim()}\x1b[0m\n`)
console.log(msg.content)
const u = res.usage ?? {}
console.error(`\n\x1b[2m[${res.model ?? opts.model}, ${Date.now() - started} ms, ${u.prompt_tokens ?? '?'} in / ${u.completion_tokens ?? '?'} out]\x1b[0m`)
