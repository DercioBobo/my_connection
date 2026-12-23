// App shortcuts. They use Ctrl+Shift so shell keys (Ctrl+C without a selection, Ctrl+W, Ctrl+K, Ctrl+R…) reach the terminal.
export type ShortcutAction =
  | 'palette'
  | 'newTab'
  | 'closeTab'
  | 'nextTab'
  | 'prevTab'
  | 'splitRight'
  | 'splitDown'
  | 'splitHost'
  | 'maximizePane'
  | 'search'
  | 'sftp'
  | 'history'
  | 'copy'
  | 'paste'

const CTRL_SHIFT: Record<string, ShortcutAction> = {
  p: 'palette',
  t: 'newTab',
  w: 'closeTab',
  d: 'splitRight',
  e: 'splitDown',
  s: 'splitHost',
  m: 'maximizePane',
  f: 'search',
  b: 'sftp',
  h: 'history',
  c: 'copy',
  v: 'paste'
}

export function matchShortcut(e: KeyboardEvent): ShortcutAction | null {
  if (e.altKey || e.metaKey) return null
  if (e.ctrlKey && e.key === 'Tab') return e.shiftKey ? 'prevTab' : 'nextTab'
  if (!e.ctrlKey && e.shiftKey && e.key === 'Insert') return 'paste'
  if (e.ctrlKey && e.shiftKey) {
    // e.code keeps working on non-US keyboard layouts.
    const fromCode = /^Key([A-Z])$/.exec(e.code)?.[1]?.toLowerCase()
    const key = fromCode ?? e.key.toLowerCase()
    return CTRL_SHIFT[key] ?? null
  }
  return null
}

export const SHORTCUT_LIST: { action: ShortcutAction; keys: string }[] = [
  { action: 'palette', keys: 'Ctrl+Shift+P' },
  { action: 'newTab', keys: 'Ctrl+Shift+T' },
  { action: 'closeTab', keys: 'Ctrl+Shift+W' },
  { action: 'nextTab', keys: 'Ctrl+Tab' },
  { action: 'splitRight', keys: 'Ctrl+Shift+D' },
  { action: 'splitDown', keys: 'Ctrl+Shift+E' },
  { action: 'splitHost', keys: 'Ctrl+Shift+S' },
  { action: 'maximizePane', keys: 'Ctrl+Shift+M' },
  { action: 'search', keys: 'Ctrl+Shift+F' },
  { action: 'sftp', keys: 'Ctrl+Shift+B' },
  { action: 'history', keys: 'Ctrl+Shift+H' },
  { action: 'copy', keys: 'Ctrl+Shift+C' },
  { action: 'paste', keys: 'Ctrl+Shift+V' }
]
