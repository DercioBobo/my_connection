// Which system a server runs, from its /etc/os-release (read over SFTP after connecting: no
// command is run). Only the ids the app has a logo for are kept; any other Linux is 'linux'.

export const OS_IDS = [
  'ubuntu',
  'debian',
  'centos',
  'rhel',
  'fedora',
  'rocky',
  'alma',
  'alpine',
  'arch',
  'manjaro',
  'opensuse',
  'suse',
  'raspbian',
  'kali',
  'mint',
  'popos',
  'elementary',
  'zorin',
  'gentoo',
  'nixos',
  'void',
  'openwrt',
  'freebsd',
  'openbsd',
  'macos',
  'windows',
  'linux'
] as const
export type OsId = (typeof OS_IDS)[number]

/** os-release ID values (lower case) → the app's id. */
const BY_ID: Record<string, OsId> = {
  ubuntu: 'ubuntu',
  debian: 'debian',
  centos: 'centos',
  rhel: 'rhel',
  redhat: 'rhel',
  fedora: 'fedora',
  rocky: 'rocky',
  almalinux: 'alma',
  alpine: 'alpine',
  arch: 'arch',
  archarm: 'arch',
  manjaro: 'manjaro',
  'manjaro-arm': 'manjaro',
  opensuse: 'opensuse',
  'opensuse-leap': 'opensuse',
  'opensuse-tumbleweed': 'opensuse',
  sles: 'suse',
  sled: 'suse',
  raspbian: 'raspbian',
  kali: 'kali',
  linuxmint: 'mint',
  pop: 'popos',
  elementary: 'elementary',
  zorin: 'zorin',
  gentoo: 'gentoo',
  nixos: 'nixos',
  void: 'void',
  openwrt: 'openwrt',
  freebsd: 'freebsd',
  openbsd: 'openbsd'
}

function field(text: string, name: string): string {
  const m = new RegExp(`^${name}=(.*)$`, 'm').exec(text)
  return m
    ? m[1]
        .trim()
        .replace(/^["']|["']$/g, '')
        .toLowerCase()
    : ''
}

/** The id for an os-release text; a derivative not listed falls back to its parent (ID_LIKE), then 'linux'. */
export function osFromRelease(text: string): OsId | '' {
  const id = field(text, 'ID')
  if (!id) return ''
  if (BY_ID[id]) return BY_ID[id]
  for (const like of field(text, 'ID_LIKE').split(/\s+/)) if (BY_ID[like]) return BY_ID[like]
  return 'linux'
}

export function isOsId(v: unknown): v is OsId {
  return typeof v === 'string' && (OS_IDS as readonly string[]).includes(v)
}
