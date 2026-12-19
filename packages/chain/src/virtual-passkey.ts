import type { KeyObject } from 'node:crypto'
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign,
} from 'node:crypto'

/**
 * A software passkey: a real P-256 key that answers WebAuthn the way a phone's authenticator
 * does, so scripts and tests can drive the same passkey smart account, and the same on-chain
 * WebAuthn verifier, without a browser. It is for testnet scripts only; real users use their
 * device's passkey through the browser.
 */
export class VirtualPasskey {
  readonly credentialId: string
  private readonly key: KeyObject
  private readonly spki: Buffer

  constructor(
    readonly origin = 'https://swipe.test',
    readonly rpId = 'swipe.test',
    pkcs8?: string,
    credentialId?: string,
  ) {
    if (pkcs8) {
      this.key = createPrivateKey({
        key: Buffer.from(pkcs8, 'base64'),
        format: 'der',
        type: 'pkcs8',
      })
    } else {
      this.key = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey
    }
    this.spki = createPublicKeyDer(this.key)
    this.credentialId = credentialId ?? b64url(randomBytes(32))
  }

  /** The private key, to save a passkey between script runs (testnet only). */
  exportPkcs8(): string {
    return this.key.export({ format: 'der', type: 'pkcs8' }).toString('base64')
  }

  /** What `@simplewebauthn/browser`'s `startRegistration` returns, as far as the kit reads it. */
  startRegistration = async ({ optionsJSON }: { optionsJSON: { challenge: string } }) => {
    const clientDataJSON = this.clientData('webauthn.create', optionsJSON.challenge)
    return {
      id: this.credentialId,
      rawId: this.credentialId,
      type: 'public-key' as const,
      clientExtensionResults: {},
      authenticatorAttachment: 'platform' as const,
      response: {
        clientDataJSON: b64url(clientDataJSON),
        attestationObject: '',
        authenticatorData: b64url(this.authenticatorData()),
        publicKey: b64url(this.spki),
        publicKeyAlgorithm: -7,
        transports: ['internal' as const],
      },
    }
  }

  /** Signs `authenticatorData || sha256(clientDataJSON)` with ES256, DER-encoded, like a device. */
  startAuthentication = async ({ optionsJSON }: { optionsJSON: { challenge: string } }) => {
    const clientDataJSON = this.clientData('webauthn.get', optionsJSON.challenge)
    const authenticatorData = this.authenticatorData()
    const signed = Buffer.concat([authenticatorData, sha256(clientDataJSON)])
    const signature = sign('sha256', signed, { key: this.key, dsaEncoding: 'der' })
    return {
      id: this.credentialId,
      rawId: this.credentialId,
      type: 'public-key' as const,
      clientExtensionResults: {},
      authenticatorAttachment: 'platform' as const,
      response: {
        clientDataJSON: b64url(clientDataJSON),
        authenticatorData: b64url(authenticatorData),
        signature: b64url(signature),
        userHandle: undefined,
      },
    }
  }

  private clientData(type: string, challenge: string): Buffer {
    return Buffer.from(JSON.stringify({ type, challenge, origin: this.origin, crossOrigin: false }))
  }

  /** rpIdHash (32 bytes) | flags: user present + user verified | sign count 0. */
  private authenticatorData(): Buffer {
    return Buffer.concat([sha256(Buffer.from(this.rpId)), Buffer.from([0x05]), Buffer.alloc(4)])
  }
}

function createPublicKeyDer(key: KeyObject): Buffer {
  return createPublicKey(key).export({ format: 'der', type: 'spki' }) as Buffer
}

const sha256 = (b: Buffer) => createHash('sha256').update(b).digest()
const b64url = (b: Buffer) => b.toString('base64url')
