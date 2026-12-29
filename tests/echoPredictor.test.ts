import { describe, expect, it } from 'vitest'
import { EchoPredictor } from '../src/shared/echoPredictor'

const RTT = 100
const P = 'u@h:~$ '

/** A terminal line with a server RTT ms away. */
function setup(prompt = P) {
  const p = new EchoPredictor()
  let now = 0
  let line = prompt
  p.output([...line], false, now)
  return {
    p,
    type: (keys: string, floor: number | null = prompt.length) => {
      for (const k of keys) p.input(k, [...line], floor, now)
    },
    show: (next: string, lineBreak = false, wait = RTT) => {
      now += wait
      line = next
      p.output([...line], lineBreak, now)
      p.expire(now)
    },
    pass: (ms: number) => {
      now += ms
      p.expire(now)
    },
    seen: () => p.predicted()?.join('') ?? null
  }
}

/** The same, after a first command proved that this prompt echoes. */
function known() {
  const t = setup()
  t.type('l')
  t.show(P + 'l')
  t.type('\r')
  t.show(P, true)
  return t
}

describe('local echo prediction', () => {
  it('shows nothing until the program is seen to echo, then everything typed', () => {
    const t = setup()
    t.type('ls')
    expect(t.seen()).toBeNull()
    t.show(P + 'l')
    expect(t.seen()).toBe(P + 'ls')
    t.type(' -la')
    expect(t.seen()).toBe(P + 'ls -la')
    t.show(P + 'ls -la')
    expect(t.seen()).toBeNull()
  })

  it('shows the first key at once at a prompt known to echo', () => {
    const t = known()
    t.type('c')
    expect(t.seen()).toBe(P + 'c')
  })

  it('never shows a password', () => {
    const t = known()
    t.type('su')
    t.show(P + 'su')
    t.type('\rsec')
    expect(t.seen()).toBeNull()
    t.show('Password: ', true)
    t.type('ret')
    expect(t.seen()).toBeNull()
    t.pass(5000)
    t.type('x')
    expect(t.seen()).toBeNull()
  })

  it('masked passwords are not taken for an echo', () => {
    const t = known()
    t.type('\r')
    t.show('Password: ', true)
    t.type('*a')
    t.show('Password: *')
    expect(t.seen()).toBeNull()
  })

  it('Backspace erases what was typed but not the prompt', () => {
    const t = known()
    t.type('ab\x7f')
    expect(t.seen()).toBe(P + 'a')
    t.type('\x7f\x7f')
    expect(t.seen()).toBe(P)
    t.show(P + 'a', false, 10)
    t.show(P + 'ab', false, 1)
    expect(t.seen()).toBe(P)
  })

  it('keeps what was typed on screen after Enter until the echo comes', () => {
    const t = known()
    t.type('ls\rpwd')
    expect(t.seen()).toBe(P + 'ls')
    t.show('', true)
    expect(t.seen()).toBeNull()
    t.show(P)
    expect(t.seen()).toBe(P + 'pwd')
  })

  it('realigns with keys typed ahead that came with the prompt', () => {
    const t = known()
    t.type('\rpwd')
    t.show(P + 'p', true)
    t.show(P + 'pw')
    expect(t.seen()).toBe(P + 'pwd')
  })

  it('takes back guesses that were wrong or never answered', () => {
    const t = known()
    t.type('j')
    t.show('something else')
    expect(t.seen()).toBeNull()
    const u = known()
    u.type('j')
    u.pass(1500)
    expect(u.seen()).toBeNull()
    u.type('k')
    expect(u.seen()).toBeNull()
  })

  it('stays out of the way on a fast connection', () => {
    const t = setup()
    t.type('l')
    t.show(P + 'l', false, 5)
    t.type('s')
    expect(t.seen()).toBeNull()
  })
})
