// Folder and file suggestions for what is typed at a prompt (pure, no terminal or SFTP needed):
// which word is a path, which remote folder to list, and the line once a name is chosen.

/** Commands whose arguments are files or folders. Any word with a '/' or starting with '~' or '.' counts too. */
const FILE_COMMANDS = new Set([
  'cd',
  'pushd',
  'ls',
  'll',
  'la',
  'l',
  'tree',
  'cat',
  'bat',
  'less',
  'more',
  'tail',
  'head',
  'vi',
  'vim',
  'nvim',
  'nano',
  'micro',
  'emacs',
  'code',
  'rm',
  'cp',
  'mv',
  'mkdir',
  'rmdir',
  'touch',
  'chmod',
  'chown',
  'chgrp',
  'ln',
  'stat',
  'file',
  'du',
  'df',
  'tar',
  'zip',
  'unzip',
  'gzip',
  'gunzip',
  'source',
  '.',
  'bash',
  'sh',
  'zsh',
  'python',
  'python3',
  'node',
  'php',
  'ruby',
  'perl',
  'diff',
  'wc',
  'sort',
  'grep',
  'find',
  'realpath',
  'readlink',
  'scp',
  'rsync',
  'md5sum',
  'sha256sum',
  'tee',
  'truncate',
  'shred',
  'dos2unix',
  'xxd',
  'hexdump',
  'strings',
  'docker-compose'
])
/** Commands that only take folders. */
const DIR_COMMANDS = new Set(['cd', 'pushd', 'rmdir'])
/** Words that run the next word as the command. */
const PREFIXES = new Set(['sudo', 'doas', 'time', 'nice', 'nohup', 'exec'])

export interface PathWord {
  /** Everything before the path word, kept as typed. */
  head: string
  /** The folder part of the word as typed (escapes kept), ending in '/', or ''. */
  typedDir: string
  /** The folder part with escapes removed, for listing. */
  dir: string
  /** The start of the name being typed (escapes removed). */
  base: string
  dirsOnly: boolean
}

/** Splits on spaces that are not escaped with a backslash. */
function words(text: string): string[] {
  return text.split(/(?<!\\)\s+/).filter(Boolean)
}

export function unescapePath(s: string): string {
  return s.replace(/\\(.)/g, '$1')
}

export function escapePath(name: string): string {
  return name.replace(/([\s'"\\$`!&;|*?()<>{}[\]#~])/g, '\\$1')
}

/**
 * The path word at the end of the line, or null when the end of the line is not a path: the
 * command itself, an option (-x), quotes, variables or a command that takes no files.
 */
export function pathWord(text: string): PathWord | null {
  if (/[\r\n]/.test(text) || text.length > 1000) return null
  const m = /(?:^|(?<!\\)\s)((?:\\.|[^\s\\])*)$/.exec(text)
  if (!m) return null
  const word = m[1] ?? ''
  const head = text.slice(0, text.length - word.length)
  const before = words(head)
  // Skip sudo and the like, then any VAR=value assignments.
  let i = 0
  while (i < before.length && (PREFIXES.has(before[i] as string) || /^[A-Za-z_]\w*=/.test(before[i] as string))) i++
  const command = before[i]
  if (command === undefined) return null // still typing the command itself
  if (/['"`$]/.test(word) || word.startsWith('-')) return null
  const explicit = word.includes('/') || word.startsWith('~') || word.startsWith('.')
  if (!explicit && !FILE_COMMANDS.has(command)) return null
  if (word.startsWith('~') && !/^~(\/|$)/.test(word)) return null // ~otheruser
  const cut = word.lastIndexOf('/') + 1
  const typedDir = word.slice(0, cut)
  return {
    head,
    typedDir,
    dir: unescapePath(typedDir),
    base: unescapePath(word.slice(cut)),
    dirsOnly: DIR_COMMANDS.has(command)
  }
}

/** Joins and tidies a POSIX path: no '.', '..' resolved, no trailing '/' (except the root). */
export function normalizePath(path: string): string {
  const out: string[] = []
  for (const part of path.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') out.pop()
    else out.push(part)
  }
  return '/' + out.join('/')
}

/** The absolute folder to list, or null when it depends on something unknown (home or current folder). */
export function resolveDir(dir: string, cwd: string | null, home: string | null): string | null {
  const expand = (p: string): string | null => (p === '~' || p.startsWith('~/') ? (home ? home + p.slice(1) : null) : p)
  if (dir.startsWith('~')) {
    const p = expand(dir)
    return p ? normalizePath(p) : null
  }
  if (dir.startsWith('/')) return normalizePath(dir)
  if (!cwd) return null
  const base = expand(cwd)
  if (!base || !base.startsWith('/')) return null
  return normalizePath(base + '/' + dir)
}

/**
 * The current folder shown in a prompt: `user@host:/opt/app$`, `root@h:~#`, `user@host ~/src %`,
 * `[user@host ~]$`. Only full paths or paths from home: a bare folder name could be anywhere.
 */
export function cwdFromPrompt(prompt: string): string | null {
  const p = prompt.trimEnd()
  const patterns = [
    /[\w.-]+@[\w.-]+:\s*([~/][^\s$#%>]*)\s*[$#%>]$/,
    /[\w.-]+@[\w.-]+\s+([~/][^\s$#%>]*)\s*[$#%>]$/,
    /\[[\w.-]+@[\w.-]+\s+([~/][^\]\s]*)\]\s*[$#]$/
  ]
  for (const re of patterns) {
    const m = re.exec(p)
    if (m?.[1] && /^(~|~\/.*|\/.*)$/.test(m[1])) return m[1]
  }
  return null
}

/** A folder named in a window title ("~/demo", "/var/log"), or null for any other title. */
export function cwdFromTitle(title: string): string | null {
  const t = title.trim()
  return /^(~|~\/[^\s]*|\/[^\s]*)$/.test(t) ? t : null
}

export interface DirEntry {
  name: string
  isDir: boolean
}

/**
 * Entries that start with what is typed (case-insensitive; exact case first), folders first.
 * Hidden entries come after the others unless a '.' was typed. A file whose name is already
 * typed in full is left out; a folder is kept (choosing it adds the '/').
 */
export function matchEntries(entries: readonly DirEntry[], base: string, dirsOnly: boolean, max = 8): DirEntry[] {
  const q = base.toLowerCase()
  const hiddenOk = base.startsWith('.')
  const list = entries.filter((e) => {
    if (e.name === '.' || e.name === '..') return false
    if (dirsOnly && !e.isDir) return false
    if (!e.name.toLowerCase().startsWith(q)) return false
    if (!e.isDir && e.name === base) return false
    return true
  })
  const rank = (e: DirEntry): number =>
    (e.isDir ? 0 : 2) + (!hiddenOk && e.name.startsWith('.') ? 4 : 0) + (e.name.startsWith(base) ? 0 : 1)
  return list.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name)).slice(0, max)
}

/** The whole line once an entry is chosen: folders end in '/', so the next level can follow. */
export function completeLine(word: PathWord, entry: DirEntry): string {
  return word.head + word.typedDir + escapePath(entry.name) + (entry.isDir ? '/' : '')
}
