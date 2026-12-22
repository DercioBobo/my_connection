// The SOCKS side of a dynamic forward (ssh -D): reads what a browser or tool sends to the local
// proxy, says where it wants to go, and builds the replies. SOCKS5 without a password (what
// browsers and curl use) and SOCKS4/4a CONNECT. Pure, so it is unit tested.

export type SocksParse =
  /** Not enough bytes yet. */
  | { kind: 'more' }
  | { kind: 'bad'; reply?: Buffer }
  /** SOCKS5 greeting answered; the request follows. */
  | { kind: 'greeting'; reply: Buffer; used: number }
  | { kind: 'connect'; version: 4 | 5; host: string; port: number; used: number }

/** SOCKS5: the greeting (version, the auth methods offered). Only "no authentication" is accepted. */
export function parseGreeting(buf: Buffer): SocksParse {
  if (buf.length < 1) return { kind: 'more' }
  if (buf[0] === 4) return parseSocks4(buf)
  if (buf[0] !== 5) return { kind: 'bad' }
  if (buf.length < 2) return { kind: 'more' }
  const n = buf[1] as number
  if (buf.length < 2 + n) return { kind: 'more' }
  const methods = buf.subarray(2, 2 + n)
  if (!methods.includes(0)) return { kind: 'bad', reply: Buffer.from([5, 0xff]) }
  return { kind: 'greeting', reply: Buffer.from([5, 0]), used: 2 + n }
}

/** SOCKS5: the request after the greeting. Only CONNECT. */
export function parseRequest(buf: Buffer): SocksParse {
  if (buf.length < 4) return { kind: 'more' }
  if (buf[0] !== 5) return { kind: 'bad' }
  if (buf[1] !== 1) return { kind: 'bad', reply: reply5(7) }
  let host: string
  let at: number
  switch (buf[3]) {
    case 1:
      if (buf.length < 10) return { kind: 'more' }
      host = Array.from(buf.subarray(4, 8)).join('.')
      at = 8
      break
    case 3: {
      const len = buf[4] as number
      if (buf.length < 5 + len + 2) return { kind: 'more' }
      host = buf.subarray(5, 5 + len).toString('utf8')
      at = 5 + len
      break
    }
    case 4: {
      if (buf.length < 22) return { kind: 'more' }
      const parts: string[] = []
      for (let i = 0; i < 16; i += 2) parts.push(buf.readUInt16BE(4 + i).toString(16))
      host = parts.join(':')
      at = 20
      break
    }
    default:
      return { kind: 'bad', reply: reply5(8) }
  }
  return { kind: 'connect', version: 5, host, port: buf.readUInt16BE(at), used: at + 2 }
}

/** SOCKS4 / 4a CONNECT: version, command, port, IPv4 (0.0.0.x means a name follows), user id, [name]. */
function parseSocks4(buf: Buffer): SocksParse {
  if (buf.length < 9) return { kind: 'more' }
  if (buf[1] !== 1) return { kind: 'bad', reply: reply4(false) }
  const port = buf.readUInt16BE(2)
  const userEnd = buf.indexOf(0, 8)
  if (userEnd < 0) return { kind: 'more' }
  const ip = Array.from(buf.subarray(4, 8))
  if (ip[0] === 0 && ip[1] === 0 && ip[2] === 0 && ip[3] !== 0) {
    const nameEnd = buf.indexOf(0, userEnd + 1)
    if (nameEnd < 0) return { kind: 'more' }
    return { kind: 'connect', version: 4, host: buf.subarray(userEnd + 1, nameEnd).toString('utf8'), port, used: nameEnd + 1 }
  }
  return { kind: 'connect', version: 4, host: ip.join('.'), port, used: userEnd + 1 }
}

/** SOCKS5 reply: 0 = connected, 1 = general failure, 5 = refused, 7 = command not supported, 8 = address type not supported. */
export function reply5(code: number): Buffer {
  return Buffer.from([5, code, 0, 1, 0, 0, 0, 0, 0, 0])
}

export function reply4(ok: boolean): Buffer {
  return Buffer.from([0, ok ? 0x5a : 0x5b, 0, 0, 0, 0, 0, 0])
}

export function replyFor(version: 4 | 5, ok: boolean): Buffer {
  return version === 4 ? reply4(ok) : reply5(ok ? 0 : 5)
}
