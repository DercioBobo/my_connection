import { describe, expect, it } from 'vitest'
import { parseShellHistory } from '../src/shared/shellHistory'
import { acceptKeys, suggest, suggestSnippets } from '../src/shared/suggest'

describe('shell history files', () => {
  it('bash: newest first, unique, timestamps skipped', () => {
    const text = '#1700000000\nls\n#1700000001\nphp artisan migrate\ngit status\nls\n'
    expect(parseShellHistory(text, 'bash')).toEqual(['ls', 'git status', 'php artisan migrate'])
  })

  it('zsh: extended format and multi-line commands', () => {
    const text = ': 1700000000:0;cd /var/www\n: 1700000005:2;for f in *; do\\\necho $f\\\ndone\nuptime\n'
    expect(parseShellHistory(text, 'zsh')).toEqual(['uptime', 'for f in *; do\necho $f\ndone', 'cd /var/www'])
  })

  it('fish: cmd entries only', () => {
    const text = '- cmd: git pull\n  when: 1700000000\n- cmd: echo a\\\\b\n  when: 1700000001\n  paths:\n    - x\n'
    expect(parseShellHistory(text, 'fish')).toEqual(['echo a\\b', 'git pull'])
  })

  it('drops the cut first line when only the end of the file was read', () => {
    expect(parseShellHistory('tisan migrate\nls\n', 'bash', true)).toEqual(['ls'])
  })
})

describe('suggestions', () => {
  const app = ['php artisan migrate:fresh --seed', 'ls -la', 'git status']
  const server = ['php artisan migrate', 'git stash', 'php artisan migrate:fresh --seed', 'docker compose exec app php artisan migrate']

  it('finds the typed word anywhere: prefix first, then word start, then elsewhere; app history before server', () => {
    expect(suggest('migrate', [app, server])).toEqual([
      'php artisan migrate:fresh --seed',
      'php artisan migrate',
      'docker compose exec app php artisan migrate'
    ])
    expect(suggest('git st', [app, server])).toEqual(['git status', 'git stash'])
  })

  it('is case-insensitive, needs 2 characters, never suggests exactly what is typed', () => {
    expect(suggest('LS', [app])).toEqual(['ls -la'])
    expect(suggest('l', [app])).toEqual([])
    expect(suggest('git status', [app])).toEqual([])
  })

  it('accepting replaces the whole line, so unechoed typing cannot corrupt it', () => {
    expect(acceptKeys('git status')).toBe('\x05\x15git status')
  })
})

describe('snippet suggestions', () => {
  const snippets = [
    { name: 'Deploy', command: 'cd /var/www && git pull && php artisan migrate --force' },
    { name: 'Migrate status', command: 'php artisan migrate:status' },
    { name: 'Restart stack', command: 'sudo systemctl restart nginx\nsudo systemctl restart php-fpm' },
    { name: 'Logs', command: 'tail -f storage/logs/laravel.log' }
  ]

  it('matches the name or the command; name/command starting with the text first', () => {
    expect(suggestSnippets('migrate', snippets).map((s) => s.name)).toEqual(['Migrate status', 'Deploy'])
    expect(suggestSnippets('dep', snippets).map((s) => s.name)).toEqual(['Deploy'])
    expect(suggestSnippets('LARAVEL', snippets).map((s) => s.name)).toEqual(['Logs'])
  })

  it('never offers multi-line snippets (a line break would run part of it) and needs 2 characters', () => {
    expect(suggestSnippets('restart', snippets)).toEqual([])
    expect(suggestSnippets('m', snippets)).toEqual([])
  })

  it('history suggestions skip multi-line commands too', () => {
    expect(suggest('for', [['for f in *; do\necho $f\ndone', 'format disk']])).toEqual(['format disk'])
  })
})
