/**
 * @tesserae/mpp-ton/client — Client-side TON payment handling
 *
 * Creates and broadcasts TON transactions when an agent receives
 * a 402 Payment Required challenge.
 *
 * @example
 * ```ts
 * import { tonCharge } from '@tesserae/mpp-ton/client'
 * import { Mppx } from 'mppx/client'
 *
 * Mppx.create({
 *   methods: [tonCharge({ mnemonic: [...] })],
 * })
 * ```
 */

import { Method, Credential } from 'mppx'
import { ton } from './index.js'
import { TonApi } from './ton-api.js'
import type { TonClientConfig } from './types.js'

import { mnemonicToPrivateKey, KeyPair } from '@ton/crypto'
import {
  WalletContractV4,
  TonClient,
  internal,
  toNano,
  Address,
  SendMode,
} from '@ton/ton'

/**
 * Create a TON client payment method for MPP.
 *
 * When the agent encounters a 402 response, this method:
 * 1. Parses the challenge for amount, recipient, and network
 * 2. Creates a TON transfer message
 * 3. Signs it with the wallet key
 * 4. Broadcasts the transaction
 * 5. Returns the tx hash as credential proof
 */
export function tonCharge(config: TonClientConfig) {
  return Method.toClient(ton, {
    async createCredential({ challenge }) {
      const request = challenge.request as {
        amount: string
        recipient: string
        jetton?: string
        network?: 'mainnet' | 'testnet'
        memo?: string
      }

      const network = request.network ?? config.network ?? 'testnet'
      const amount = request.amount
      const recipient = request.recipient

      if (!amount || !recipient) {
        throw new Error('Challenge missing required fields: amount, recipient')
      }

      // Get wallet keypair
      const keyPair = await getKeyPair(config)

      // Create wallet contract
      const wallet = WalletContractV4.create({
        publicKey: keyPair.publicKey,
        workchain: 0,
      })

      const endpoint = config.endpoint ?? (
        network === 'mainnet'
          ? 'https://toncenter.com/api/v2/jsonRPC'
          : 'https://testnet.toncenter.com/api/v2/jsonRPC'
      )

      const client = new TonClient({
        endpoint,
        apiKey: config.apiKey,
      })

      const walletContract = client.open(wallet)

      // Check balance
      const balance = await walletContract.getBalance()
      const requiredAmount = BigInt(amount)

      if (balance < requiredAmount + BigInt(10_000_000)) { // +0.01 TON for fees
        throw new Error(
          `Insufficient balance: have ${balance.toString()} nanoTON, ` +
          `need ${requiredAmount.toString()} + fees. ` +
          `Fund your wallet: ${wallet.address.toString({ testOnly: network === 'testnet' })}`
        )
      }

      if (request.jetton) {
        // Jetton transfer — would need to interact with the Jetton wallet contract
        // For now, throw a clear error
        throw new Error(
          'Jetton payments are not yet supported in push mode. ' +
          'Use native TON transfers or wait for Jetton support.'
        )
      }

      // Get seqno
      const seqno = await walletContract.getSeqno()

      // Create and send transfer
      await walletContract.sendTransfer({
        secretKey: keyPair.secretKey,
        seqno,
        sendMode: SendMode.PAY_GAS_SEPARATELY,
        messages: [
          internal({
            to: Address.parse(recipient),
            value: requiredAmount,
            body: request.memo ?? 'MPP payment',
            bounce: false,
          }),
        ],
      })

      // Wait for transaction to appear (poll for a few seconds)
      const senderAddress = wallet.address.toString({
        testOnly: network === 'testnet',
      })

      // Give the network a moment to process
      await sleep(3000)

      // Try to find the transaction
      const api = new TonApi({ network, apiKey: config.apiKey, endpoint: config.endpoint })
      let txHash = ''
      let lt = ''

      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          const txs = await api.getTransactions(senderAddress, 5)
          const matchingTx = txs.find(tx => {
            for (const msg of tx.outMsgs ?? []) {
              if (msg.destination?.toLowerCase().includes(recipient.toLowerCase())) {
                const value = BigInt(msg.value ?? '0')
                if (value >= requiredAmount) return true
              }
            }
            return false
          })

          if (matchingTx) {
            txHash = matchingTx.hash
            lt = matchingTx.lt
            break
          }
        } catch {
          // Retry
        }
        await sleep(2000)
      }

      if (!txHash) {
        // Transaction was sent but we couldn't find it yet
        // Use a placeholder — server will verify by scanning recipient's transactions
        txHash = `pending_${Date.now()}_${seqno}`
      }

      // Create and serialize credential with payment proof
      const credential = Credential.from({
        challenge,
        payload: {
          txHash,
          lt: lt || undefined,
          senderAddress,
        },
      })
      return Credential.serialize(credential)
    },
  })
}

async function getKeyPair(config: TonClientConfig): Promise<KeyPair> {
  if (config.mnemonic) {
    return mnemonicToPrivateKey(config.mnemonic)
  }

  if (config.secretKey) {
    const secretKeyBuf = Buffer.from(config.secretKey, 'hex')
    // @ton/crypto KeyPair has secretKey (64 bytes) and publicKey (32 bytes)
    // The first 32 bytes of secretKey is the private key, last 32 is public key
    return {
      secretKey: secretKeyBuf,
      publicKey: secretKeyBuf.subarray(32),
    }
  }

  throw new Error(
    'TON wallet credentials required. Provide either:\n' +
    '  - mnemonic: 24-word mnemonic phrase as string array\n' +
    '  - secretKey: 64-byte hex-encoded secret key'
  )
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

// Re-export for convenience
export { ton } from './index.js'
