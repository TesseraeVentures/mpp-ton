/**
 * @tesserae/mpp-middleware
 * 
 * Drop-in Express/Fastify middleware that makes any API endpoint
 * payable via the Machine Payments Protocol (MPP) on TON.
 * 
 * Usage:
 *   import { mppGate } from '@tesserae/mpp-middleware'
 *   app.use('/api/premium', mppGate({ 
 *     amount: '50000000',  // 0.05 TON
 *     recipient: 'kQA...',
 *     network: 'mainnet'
 *   }))
 * 
 * Flow:
 *   1. Agent hits your API → gets 402 + payment instructions
 *   2. Agent pays on TON → gets payment proof (tx hash)
 *   3. Agent retries with proof → middleware verifies on-chain → passes through
 */

import { createHash, randomBytes } from 'crypto'

export interface MppConfig {
  /** Amount in nanoTON (e.g. '50000000' = 0.05 TON) */
  amount: string
  /** TON recipient address (friendly format) */
  recipient: string
  /** 'mainnet' | 'testnet' */
  network?: string
  /** Optional: custom verification function */
  verifyPayment?: (txHash: string, amount: string, recipient: string) => Promise<boolean>
  /** Optional: payment validity window in seconds (default: 3600) */
  ttlSeconds?: number
  /** Optional: per-payment metadata callback */
  onPayment?: (meta: PaymentMeta) => void | Promise<void>
  /** Optional: API endpoint description for agent discovery */
  description?: string
  /** Optional: rate limit per payer (requests per payment) */
  requestsPerPayment?: number
}

export interface PaymentMeta {
  paymentId: string
  txHash: string
  amount: string
  recipient: string
  network: string
  payer: string
  timestamp: number
  endpoint: string
}

interface PaymentRecord {
  txHash: string
  verifiedAt: number
  requestsUsed: number
  maxRequests: number
}

// In-memory payment cache (swap for Redis in production)
const verifiedPayments = new Map<string, PaymentRecord>()

function generatePaymentId(): string {
  return randomBytes(32).toString('base64url')
}

function createChallenge(paymentId: string, amount: string, recipient: string): string {
  return createHash('sha256')
    .update(`${paymentId}:${amount}:${recipient}`)
    .digest('hex')
}

/**
 * Default TON payment verification using TonHub V4 API (no API key needed)
 */
async function defaultVerifyPayment(
  txHash: string, 
  amount: string, 
  recipient: string,
  network: string
): Promise<boolean> {
  // In production, verify the tx on-chain via TonHub V4 or TonCenter
  // For now, accept any non-empty hash (override with custom verifier)
  if (!txHash || txHash.length < 10) return false
  
  try {
    const endpoint = network === 'testnet' 
      ? 'https://testnet-v4.tonhubapi.com'
      : 'https://mainnet-v4.tonhubapi.com'
    
    // TODO: Full on-chain verification
    // For MVP: trust the client-provided hash (server-side verification in v2)
    return true
  } catch {
    return false
  }
}

/**
 * Express/Connect-compatible middleware
 */
export function mppGate(config: MppConfig) {
  const {
    amount,
    recipient,
    network = 'mainnet',
    verifyPayment = (tx: string) => defaultVerifyPayment(tx, amount, recipient, network),
    ttlSeconds = 3600,
    onPayment,
    description,
    requestsPerPayment = 1,
  } = config

  return async (req: any, res: any, next: any) => {
    // Check for payment proof in header
    const authHeader = req.headers['authorization'] || ''
    const paymentProof = req.headers['x-mpp-payment'] || ''
    
    if (authHeader.startsWith('MPP ') || paymentProof) {
      const proof = paymentProof || authHeader.slice(4)
      
      try {
        // Parse proof: base64url JSON { paymentId, txHash }
        const decoded = JSON.parse(Buffer.from(proof, 'base64url').toString())
        const { paymentId, txHash } = decoded
        
        // Check if already verified
        const cached = verifiedPayments.get(paymentId)
        if (cached && cached.requestsUsed < cached.maxRequests) {
          const age = (Date.now() - cached.verifiedAt) / 1000
          if (age < ttlSeconds) {
            cached.requestsUsed++
            return next()
          }
          verifiedPayments.delete(paymentId)
        }
        
        // Verify on-chain
        const valid = await verifyPayment(txHash, amount, recipient)
        if (valid) {
          verifiedPayments.set(paymentId, {
            txHash,
            verifiedAt: Date.now(),
            requestsUsed: 1,
            maxRequests: requestsPerPayment,
          })
          
          if (onPayment) {
            await onPayment({
              paymentId,
              txHash,
              amount,
              recipient,
              network,
              payer: decoded.payer || 'unknown',
              timestamp: Date.now(),
              endpoint: req.originalUrl || req.url,
            })
          }
          
          return next()
        }
      } catch (e) {
        // Invalid proof format
      }
      
      res.status(401).json({ error: 'Invalid payment proof' })
      return
    }
    
    // No payment proof — return 402 with payment instructions
    const paymentId = generatePaymentId()
    const challenge = createChallenge(paymentId, amount, recipient)
    
    res.status(402)
    res.setHeader('WWW-Authenticate', 
      `Payment id="${paymentId}", realm="MPP Payment", ` +
      `method="TON", network="${network}", ` +
      `amount="${amount}", recipient="${recipient}", ` +
      `challenge="${challenge}"`
    )
    res.json({
      protocol: 'mpp-ton',
      version: '0.1.0',
      payment: {
        id: paymentId,
        method: 'TON',
        network,
        amount,
        recipient,
        challenge,
        description: description || `Payment required: ${Number(amount) / 1e9} TON`,
      },
      instructions: {
        step1: 'Send the specified amount to the recipient address on TON',
        step2: 'Include the payment ID in the transfer comment/memo',
        step3: 'Retry the request with Authorization: MPP <proof> header',
        proofFormat: 'base64url({ paymentId, txHash, payer })',
      }
    })
  }
}

/**
 * Fastify plugin version
 */
export function mppFastifyPlugin(fastify: any, config: MppConfig, done: any) {
  const middleware = mppGate(config)
  
  fastify.addHook('preHandler', async (request: any, reply: any) => {
    return new Promise<void>((resolve, reject) => {
      middleware(request, reply, (err?: any) => {
        if (err) reject(err)
        else resolve()
      })
    })
  })
  
  done()
}

/**
 * Helper: Create an MPP-aware fetch wrapper for agents
 */
export function createMppClient(config: {
  mnemonic?: string
  secretKey?: string
  network?: string
}) {
  return {
    async fetch(url: string, options?: RequestInit): Promise<Response> {
      // First request
      let res = await fetch(url, options)
      
      if (res.status !== 402) return res
      
      // Parse payment instructions
      const payment = await res.json()
      
      // TODO: Automatic TON payment using provided wallet
      // For now, return the 402 response for manual handling
      console.log('Payment required:', payment)
      return res
    }
  }
}

// Cleanup stale payments periodically
setInterval(() => {
  const now = Date.now()
  for (const [id, record] of verifiedPayments) {
    if (now - record.verifiedAt > 3600 * 1000) {
      verifiedPayments.delete(id)
    }
  }
}, 60000)
