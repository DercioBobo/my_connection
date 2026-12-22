import { describe, expect, it } from 'vitest'
import { paneTitle } from '../src/shared/paneTitle'

describe('paneTitle', () => {
  it('keeps only the folder from the usual "user@host: folder" title', () => {
    expect(paneTitle('bitnami@ip-172-31-29-215: ~/stack')).toBe('~/stack')
    expect(paneTitle('root@web:/var/www')).toBe('/var/www')
    expect(paneTitle('root@web')).toBe('')
  })
  it('keeps titles set by programs', () => {
    expect(paneTitle('vim: config.php')).toBe('vim: config.php')
    expect(paneTitle('htop')).toBe('htop')
  })
  it('drops control and text-direction characters and limits the length', () => {
    expect(paneTitle('a\u0007b\u202ec')).toBe('abc')
    expect(paneTitle('x'.repeat(500))).toHaveLength(200)
  })
})
