const http = require('node:http')
const { randomBytes, timingSafeEqual } = require('node:crypto')
const { MODEL, PROMPT_VERSION, validateRequest, matchProfile } = require('./matcher.cjs')

function createBridge({ token, apiKey, model = MODEL, match = matchProfile }) {
  const version = `${model}:${PROMPT_VERSION}:${randomBytes(8).toString('hex')}`
  let active = 0
  const server = http.createServer(async (req, res) => {
    const reply = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)) }
    // Reject websites and DNS rebinding. No API key or profile is exposed by this service.
    if (req.headers.host !== `127.0.0.1:${server.address().port}`) return reply(403, { error: 'forbidden' })
    const origin = req.headers.origin
    if (origin && !/^chrome-extension:\/\/[a-p]{32}$/.test(origin)) return reply(403, { error: 'forbidden' })
    if (origin) res.setHeader('Access-Control-Allow-Origin', origin)
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Headers', 'authorization, content-type')
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST')
      return reply(204, {})
    }
    const received = Buffer.from(req.headers.authorization || '')
    const expected = Buffer.from(`Bearer ${token}`)
    if (received.length !== expected.length || !timingSafeEqual(received, expected)) return reply(401, { error: 'unauthorized' })
    if (req.method === 'GET' && req.url === '/health') return reply(200, { ready: !!apiKey, model, version })
    if (req.method !== 'POST' || req.url !== '/match') return reply(404, { error: 'not-found' })
    if (!apiKey) return reply(503, { error: 'missing-api-key' })
    if (active >= 4) return reply(429, { error: 'busy' })
    active++
    try {
      let raw = ''
      req.setEncoding('utf8')
      for await (const chunk of req) {
        raw += chunk.toString('utf8')
        if (Buffer.byteLength(raw) > 256000) return reply(413, { error: 'too-large' })
      }
      let data
      try { data = JSON.parse(raw) } catch { return reply(400, { error: 'invalid-request' }) }
      if (!validateRequest(data)) return reply(400, { error: 'invalid-request' })
      const result = await match(data, { apiKey, model })
      reply(200, result)
    } catch {
      // Do not forward provider errors: they can contain request data or credentials.
      reply(502, { error: 'ai-unavailable' })
    } finally { active-- }
  })
  server.requestTimeout = 20000
  return server
}

if (require.main === module) {
  require('dotenv').config({ path: require('node:path').join(__dirname, '..', '.env') })
  const server = createBridge({ token: require('./token.cjs')(), apiKey: process.env.OPENAI_API_KEY })
  server.on('error', () => { console.error('AI bridge could not start. Check whether port 43127 is already in use.'); process.exitCode = 1 })
  server.listen(43127, '127.0.0.1', () => console.log(`AI bridge listening on 127.0.0.1:43127 (${MODEL}). API key ${process.env.OPENAI_API_KEY ? 'configured' : 'missing; set OPENAI_API_KEY in .env'}.`))
}
module.exports = { createBridge }
