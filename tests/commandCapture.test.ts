import { describe, expect, it } from 'vitest'
import { stripPrompt, toCommand } from '../src/shared/commandLine'

const cmd = (line: string, typedAfter: string, last: string | null = null): string | null => {
  const s = stripPrompt(line, typedAfter, last)
  return s ? toCommand(s.rest) : null
}

describe('command capture', () => {
  it('takes the prompt seen when typing began off the line', () => {
    expect(cmd('demo@test:~$ ls -la', 'demo@test:~$ ')).toBe('ls -la')
    expect(cmd('[root@web01 nginx]# systemctl reload nginx', '[root@web01 nginx]# ')).toBe('systemctl reload nginx')
  })

  it('typing ahead of the prompt: falls back to the last prompt, then a typical prompt ending', () => {
    expect(cmd('demo@test:~$ size', '', 'demo@test:~$ ')).toBe('size')
    expect(cmd('bitnami@ip-172-31-10-78:~$ sudo ls', '', null)).toBe('sudo ls')
    expect(cmd('demo@test:~$ help', 'hel', null)).toBe('help')
    expect(cmd('PS C:\\Users\\me> dir', '')).toBe('dir')
  })

  it('keeps redirections and $ inside the command', () => {
    expect(cmd('u@h:~$ echo $HOME > out.txt', 'u@h:~$ ')).toBe('echo $HOME > out.txt')
  })

  it('skips private (leading space), empty and unrecognisable lines', () => {
    expect(cmd('u@h:~$  export TOKEN=abc', 'u@h:~$ ')).toBeNull()
    expect(cmd('u@h:~$ ', 'u@h:~$ ')).toBeNull()
    expect(cmd('some output without a prompt', '')).toBeNull()
    expect(cmd('[sudo] password for u: ', '[sudo] password for u: ')).toBeNull()
  })
})
