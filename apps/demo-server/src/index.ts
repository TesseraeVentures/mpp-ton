/**
 * MPP-TON Demo Server
 *
 * A weather data API that charges 0.1 TON per request using the
 * Machine Payments Protocol with TON blockchain payments.
 *
 * Usage:
 *   TON_RECIPIENT=EQD... npm run start
 *   curl http://localhost:3000/api/weather-data
 */

import crypto from 'node:crypto'
import { Hono } from 'hono'
import { serve } from '@hono/node-server'
import { Mppx } from 'mppx/server'
import { tonCharge } from '@tesserae/mpp-ton/server'
import { tonToNano, nanoToTon } from '@tesserae/mpp-ton'

// Configuration
const PORT = parseInt(process.env.PORT ?? '3000', 10)
const NETWORK = (process.env.TON_NETWORK ?? 'testnet') as 'mainnet' | 'testnet'
const RECIPIENT = process.env.TON_RECIPIENT ?? 'EQBynBO23ywHy_CgarY9NK9FTz0yDsG82PtcbSTQgGoXwiuA' // demo address
const API_KEY = process.env.TON_API_KEY
const CHARGE_AMOUNT = process.env.CHARGE_AMOUNT ?? '0.1' // TON
const SECRET_KEY = process.env.MPP_SECRET_KEY ?? crypto.randomBytes(32).toString('base64')

// Amount in nanoTON
const chargeNano = tonToNano(CHARGE_AMOUNT)

console.log(`
┌────────────────────────────────────────────┐
│  🌤️  MPP-TON Weather Data Server           │
├────────────────────────────────────────────┤
│  Network:   ${NETWORK.padEnd(29)}│
│  Recipient: ${RECIPIENT.slice(0, 29).padEnd(29)}│
│  Charge:    ${CHARGE_AMOUNT} TON (${chargeNano} nanoTON)${' '.repeat(Math.max(0, 29 - CHARGE_AMOUNT.length - nanoToTon(chargeNano).length - 20))}│
│  Port:      ${String(PORT).padEnd(29)}│
└────────────────────────────────────────────┘
`)

// Create MPP server with TON payment method
const mppx = Mppx.create({
  methods: [
    tonCharge({
      recipient: RECIPIENT,
      network: NETWORK,
      apiKey: API_KEY,
      maxTxAge: 600, // 10 min for demo
    }),
  ],
  secretKey: SECRET_KEY,
})

const app = new Hono()

// Health check
app.get('/', (c) => {
  return c.json({
    service: 'mpp-ton-weather-demo',
    description: 'Weather forecast data API — pay with TON via MPP',
    network: NETWORK,
    price: `${CHARGE_AMOUNT} TON per request`,
    endpoints: {
      '/api/weather-data': `GET — Weather forecast (${CHARGE_AMOUNT} TON)`,
      '/api/weather-data?city=London': 'GET — Weather for specific city',
    },
  })
})

// Paid endpoint: Weather data
app.get('/api/weather-data', async (c) => {
  const request = c.req.raw

  const response = await mppx.charge({
    amount: chargeNano,
    recipient: RECIPIENT,
  })(request)

  if (response.status === 402) {
    return new Response(response.challenge.body, {
      status: 402,
      headers: response.challenge.headers,
    })
  }

  // Payment verified! Return weather data
  const city = c.req.query('city') ?? 'Halifax'
  const weatherData = generateWeatherData(city)

  return response.withReceipt(
    new Response(JSON.stringify(weatherData, null, 2), {
      headers: { 'Content-Type': 'application/json' },
    })
  )
})

// Mock weather data generator (Tesserae weather theme!)
function generateWeatherData(city: string) {
  const conditions = ['Sunny', 'Partly Cloudy', 'Overcast', 'Light Rain', 'Heavy Rain', 'Snow', 'Thunderstorm', 'Fog']
  const now = new Date()

  return {
    city,
    timestamp: now.toISOString(),
    current: {
      temperature: Math.round(Math.random() * 35 - 5),
      feelsLike: Math.round(Math.random() * 35 - 5),
      humidity: Math.round(Math.random() * 60 + 30),
      windSpeed: Math.round(Math.random() * 50),
      windDirection: ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.floor(Math.random() * 8)],
      condition: conditions[Math.floor(Math.random() * conditions.length)],
      pressure: Math.round(Math.random() * 50 + 980),
      uvIndex: Math.round(Math.random() * 11),
    },
    forecast: Array.from({ length: 7 }, (_, i) => {
      const date = new Date(now)
      date.setDate(date.getDate() + i + 1)
      return {
        date: date.toISOString().split('T')[0],
        high: Math.round(Math.random() * 35 - 5),
        low: Math.round(Math.random() * 20 - 10),
        condition: conditions[Math.floor(Math.random() * conditions.length)],
        precipProbability: Math.round(Math.random() * 100),
        windSpeed: Math.round(Math.random() * 50),
      }
    }),
    meta: {
      source: 'Tesserae Weather Oracle (demo)',
      paidVia: 'MPP + TON',
      network: NETWORK,
    },
  }
}

// Start server
serve({ fetch: app.fetch, port: PORT }, () => {
  console.log(`🚀 Server running at http://localhost:${PORT}`)
  console.log(`📡 Try: curl http://localhost:${PORT}/api/weather-data`)
  console.log(`💰 Payment required: ${CHARGE_AMOUNT} TON on ${NETWORK}\n`)
})
