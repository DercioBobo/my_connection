// A tiny, dependency-free validator used to check every IPC payload in main.
// Validators throw ValidationError; they never coerce types.

export class ValidationError extends Error {
  constructor(
    public readonly path: string,
    message: string
  ) {
    super(`${path || 'value'}: ${message}`)
    this.name = 'ValidationError'
  }
}

export type Validator<T> = (value: unknown, path?: string) => T
export type Infer<V> = V extends Validator<infer T> ? T : never

interface StrOpts {
  min?: number
  max?: number
  pattern?: RegExp
  /** Reject control characters (except tab). Default true. */
  noControl?: boolean
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000a-\u001f\u007f]/

export function str(opts: StrOpts = {}): Validator<string> {
  const { min = 0, max = 4096, pattern, noControl = true } = opts
  return (v, p = '') => {
    if (typeof v !== 'string') throw new ValidationError(p, 'expected string')
    if (v.length < min) throw new ValidationError(p, `shorter than ${min}`)
    if (v.length > max) throw new ValidationError(p, `longer than ${max}`)
    if (noControl && CONTROL.test(v)) throw new ValidationError(p, 'control characters')
    if (pattern && !pattern.test(v)) throw new ValidationError(p, 'invalid format')
    return v
  }
}

/** Raw text such as terminal input: control characters allowed. */
export function text(max: number): Validator<string> {
  return str({ max, noControl: false })
}

export function int(min: number, max: number): Validator<number> {
  return (v, p = '') => {
    if (typeof v !== 'number' || !Number.isInteger(v)) throw new ValidationError(p, 'expected integer')
    if (v < min || v > max) throw new ValidationError(p, `out of range ${min}..${max}`)
    return v
  }
}

export function bool(): Validator<boolean> {
  return (v, p = '') => {
    if (typeof v !== 'boolean') throw new ValidationError(p, 'expected boolean')
    return v
  }
}

export function oneOf<const T extends readonly (string | number)[]>(values: T): Validator<T[number]> {
  return (v, p = '') => {
    if (!values.includes(v as T[number])) throw new ValidationError(p, `expected one of ${values.join(', ')}`)
    return v as T[number]
  }
}

export function optional<T>(inner: Validator<T>): Validator<T | undefined> {
  return (v, p) => (v === undefined ? undefined : inner(v, p))
}

export function nullable<T>(inner: Validator<T>): Validator<T | null> {
  return (v, p) => (v === null ? null : inner(v, p))
}

export function arr<T>(inner: Validator<T>, max = 1000): Validator<T[]> {
  return (v, p = '') => {
    if (!Array.isArray(v)) throw new ValidationError(p, 'expected array')
    if (v.length > max) throw new ValidationError(p, `more than ${max} items`)
    return v.map((item, i) => inner(item, `${p}[${i}]`))
  }
}

type Shape = Record<string, Validator<unknown>>
type ObjOf<S extends Shape> = {
  [K in keyof S as undefined extends Infer<S[K]> ? never : K]: Infer<S[K]>
} & {
  [K in keyof S as undefined extends Infer<S[K]> ? K : never]?: Infer<S[K]>
}

/** Plain object with exactly these keys. Unknown keys are rejected. */
export function obj<S extends Shape>(shape: S): Validator<{ [K in keyof ObjOf<S>]: ObjOf<S>[K] }> {
  return (v, p = '') => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new ValidationError(p, 'expected object')
    const proto = Object.getPrototypeOf(v)
    if (proto !== Object.prototype && proto !== null) throw new ValidationError(p, 'expected plain object')
    const input = v as Record<string, unknown>
    for (const key of Object.keys(input)) {
      if (!(key in shape)) throw new ValidationError(p ? `${p}.${key}` : key, 'unknown key')
    }
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(shape)) {
      const val = shape[key](input[key], p ? `${p}.${key}` : key)
      if (val !== undefined) out[key] = val
    }
    return out as { [K in keyof ObjOf<S>]: ObjOf<S>[K] }
  }
}

/** Discriminated union on a `kind` field. */
export function union<T>(key: string, variants: Record<string, Validator<T>>): Validator<T> {
  return (v, p = '') => {
    if (typeof v !== 'object' || v === null) throw new ValidationError(p, 'expected object')
    const tag = (v as Record<string, unknown>)[key]
    if (typeof tag !== 'string' || !Object.prototype.hasOwnProperty.call(variants, tag)) {
      throw new ValidationError(p ? `${p}.${key}` : key, 'unknown variant')
    }
    return variants[tag](v, p)
  }
}

// ---- common building blocks ----

export const id = str({ min: 1, max: 64, pattern: /^[A-Za-z0-9_-]+$/ })
export const hostAddress = str({ min: 1, max: 253, pattern: /^[A-Za-z0-9._:%[\]-]+$/ })
export const username = str({ min: 1, max: 128, pattern: /^[^\s@:]*$/ })
export const port = int(1, 65535)
export const filePath = str({ min: 0, max: 4096 })
export const remotePath = str({ min: 1, max: 4096 })
