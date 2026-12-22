// Host key trust decisions. Pure functions so they can be unit-tested.
import type { KnownHost } from './types'

export type HostKeyDecision =
  | { kind: 'trusted' }
  | { kind: 'unknown'; otherKnownTypes: string[] }
  | { kind: 'changed'; old: KnownHost }

export function hostPortKey(address: string, port: number): string {
  const a = address.toLowerCase()
  return a.includes(':') ? `[${a}]:${port}` : `${a}:${port}`
}

/**
 * Decide what to do with a presented host key.
 * - Same type + same fingerprint: trusted.
 * - Same type + different fingerprint: changed (must block).
 * - No key of this type known: unknown (must ask). Other known types are reported.
 */
export function decideHostKey(
  known: readonly KnownHost[],
  hostPort: string,
  keyType: string,
  fingerprint: string
): HostKeyDecision {
  const forHost = known.filter((k) => k.hostPort === hostPort)
  const sameType = forHost.find((k) => k.keyType === keyType)
  if (sameType) {
    return sameType.fingerprint === fingerprint ? { kind: 'trusted' } : { kind: 'changed', old: sameType }
  }
  return { kind: 'unknown', otherKnownTypes: forHost.map((k) => k.keyType) }
}

/** Reads the key type ("ssh-ed25519", "ssh-rsa", ...) from an SSH wire-format public key blob. */
export function keyTypeFromBlob(blob: Uint8Array): string {
  if (blob.length < 4) return 'unknown'
  const len = ((blob[0] << 24) | (blob[1] << 16) | (blob[2] << 8) | blob[3]) >>> 0
  if (len <= 0 || len > 64 || 4 + len > blob.length) return 'unknown'
  let s = ''
  for (let i = 4; i < 4 + len; i++) s += String.fromCharCode(blob[i])
  return /^[\x21-\x7e]+$/.test(s) ? s : 'unknown'
}

/** Adds or replaces a known host entry (one entry per hostPort + keyType). */
export function upsertKnownHost(known: readonly KnownHost[], entry: KnownHost): KnownHost[] {
  return [...known.filter((k) => !(k.hostPort === entry.hostPort && k.keyType === entry.keyType)), entry]
}
