/**
 * MPP-TON Demo Client
 *
 * An AI agent that fetches weather data from the demo server,
 * automatically handling the 402 → pay with TON → get data flow.
 *
 * Usage:
 *   TON_MNEMONIC="word1 word2 ... word24" npm run start
 *
 * Or with a secret key:
 *   TON_SECRET_KEY=<64-byte-hex> npm run start
 */

import { Mppx } from 'mppx/client'
import { tonCharge } from '@tesserae/mpp-ton/client'
import { nanoToTon } from '@tesserae/mpp-ton'
import { mnemonicNew } from '@ton/crypto'

const SERVER_URL = process.env.SERVER_URL ?? 'http://localhost:3000'
const NETWORK = (process.env.TON_NETWORK ?? 'testnet') as 'mainnet' | 'testnet'

async function main() {
  console.log('🤖 MPP-TON Demo Agent')
  console.log('━'.repeat(50))

  // Get or generate wallet credentials
  let mnemonic: string[]
  if (process.env.TON_MNEMONIC) {
    mnemonic = process.env.TON_MNEMONIC.split(' ')
    console.log('🔑 Using provided mnemonic')
  } else {
    console.log('🔑 No mnemonic provided, generating a new test wallet...')
    mnemonic = await mnemonicNew()
    console.log(`📝 Mnemonic (save this!):\n   ${mnemonic.join(' ')}\n`)
    console.log('⚠️  Fund this wallet on testnet before running!')
    console.log('   Use: https://t.me/testgiver_ton_bot\n')
  }

  // Create MPP client with TON payment method
  const mppx = Mppx.create({
    methods: [
      tonCharge({
        mnemonic,
        network: NETWORK,
        apiKey: process.env.TON_API_KEY,
      }),
    ],
    polyfill: false,
    onChallenge: async (challenge, { createCredential }) => {
      const request = challenge.request as any
      console.log('\n💳 Payment Required!')
      console.log(`   Amount:    ${nanoToTon(request.amount)} TON`)
      console.log(`   Recipient: ${request.recipient}`)
      console.log(`   Network:   ${request.network ?? NETWORK}`)
      console.log('   Sending payment...\n')
      return createCredential()
    },
  })

  // Step 1: Check the server
  console.log(`\n📡 Connecting to ${SERVER_URL}...`)
  try {
    const infoRes = await fetch(`${SERVER_URL}/`)
    const info = await infoRes.json()
    console.log(`✅ Server: ${info.service}`)
    console.log(`   Price: ${info.price}`)
  } catch (err: any) {
    console.error(`❌ Cannot reach server: ${err.message}`)
    console.error('   Make sure the demo server is running: npm run demo:server')
    process.exit(1)
  }

  // Step 2: Request weather data (will trigger 402 → pay → data flow)
  console.log('\n🌤️  Requesting weather data...')
  const startTime = Date.now()

  try {
    const res = await mppx.fetch(`${SERVER_URL}/api/weather-data?city=Halifax`)

    if (res.status === 200) {
      const data = await res.json()
      const elapsed = Date.now() - startTime

      console.log('\n✅ Payment successful! Weather data received:')
      console.log('━'.repeat(50))
      console.log(JSON.stringify(data, null, 2))
      console.log('━'.repeat(50))
      console.log(`⏱️  Total time: ${elapsed}ms`)

      // Check for receipt header
      const receipt = res.headers.get('x-payment-receipt')
      if (receipt) {
        console.log(`🧾 Receipt: ${receipt}`)
      }
    } else if (res.status === 402) {
      console.log('\n⚠️  Payment was required but could not be completed.')
      console.log('   Make sure your wallet has enough testnet TON.')
      const body = await res.text()
      console.log(`   Server response: ${body}`)
    } else {
      console.log(`\n❌ Unexpected response: ${res.status}`)
      console.log(await res.text())
    }
  } catch (err: any) {
    console.error(`\n❌ Error: ${err.message}`)
    if (err.message.includes('Insufficient balance')) {
      console.error('\n💡 Fund your testnet wallet:')
      console.error('   1. Open @testgiver_ton_bot on Telegram')
      console.error('   2. Send it your wallet address')
      console.error('   3. Wait for testnet TON to arrive')
    }
  }
}

main().catch(console.error)
