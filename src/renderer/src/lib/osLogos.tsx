// Logos for the systems osDetect recognises (Simple Icons, CC0). Windows has none there, so it is
// drawn here as four panes. Near-black brand colours use the text colour, to show in dark mode.
import type { ReactNode } from 'react'
import {
  siAlmalinux,
  siAlpinelinux,
  siArchlinux,
  siCentos,
  siDebian,
  siElementary,
  siFedora,
  siFreebsd,
  siGentoo,
  siKalilinux,
  siLinux,
  siLinuxmint,
  siMacos,
  siManjaro,
  siNixos,
  siOpenbsd,
  siOpensuse,
  siOpenwrt,
  siPopos,
  siRaspberrypi,
  siRedhat,
  siRockylinux,
  siSuse,
  siUbuntu,
  siVoidlinux,
  siZorin
} from 'simple-icons'
import type { OsId } from '../../../shared/osDetect'

interface Logo {
  name: string
  path: string
  hex: string
}

const icon = (i: { title: string; path: string; hex: string }, name = i.title): Logo => ({ name, path: i.path, hex: i.hex })

const WINDOWS: Logo = {
  name: 'Windows',
  hex: '0078D4',
  path: 'M0 0h11.4v11.4H0zM12.6 0H24v11.4H12.6zM0 12.6h11.4V24H0zM12.6 12.6H24V24H12.6z'
}

export const OS_LOGOS: Record<OsId, Logo> = {
  ubuntu: icon(siUbuntu),
  debian: icon(siDebian),
  centos: icon(siCentos, 'CentOS'),
  rhel: icon(siRedhat, 'Red Hat'),
  fedora: icon(siFedora),
  rocky: icon(siRockylinux, 'Rocky Linux'),
  alma: icon(siAlmalinux, 'AlmaLinux'),
  alpine: icon(siAlpinelinux, 'Alpine Linux'),
  arch: icon(siArchlinux, 'Arch Linux'),
  manjaro: icon(siManjaro),
  opensuse: icon(siOpensuse, 'openSUSE'),
  suse: icon(siSuse, 'SUSE'),
  raspbian: icon(siRaspberrypi, 'Raspberry Pi OS'),
  kali: icon(siKalilinux, 'Kali Linux'),
  mint: icon(siLinuxmint, 'Linux Mint'),
  popos: icon(siPopos, 'Pop!_OS'),
  elementary: icon(siElementary, 'elementary OS'),
  zorin: icon(siZorin, 'Zorin OS'),
  gentoo: icon(siGentoo),
  nixos: icon(siNixos, 'NixOS'),
  void: icon(siVoidlinux, 'Void Linux'),
  openwrt: icon(siOpenwrt, 'OpenWrt'),
  freebsd: icon(siFreebsd, 'FreeBSD'),
  openbsd: icon(siOpenbsd, 'OpenBSD'),
  macos: icon(siMacos, 'macOS'),
  windows: WINDOWS,
  linux: icon(siLinux, 'Linux')
}

/** Relative luminance of a hex colour, 0 (black) to 1 (white). */
function luminance(hex: string): number {
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function OsLogo({ os, size = 18 }: { os: OsId; size?: number }): ReactNode {
  const logo = OS_LOGOS[os]
  const fill = luminance(logo.hex) < 0.05 ? 'currentColor' : `#${logo.hex}`
  return (
    <svg role="img" aria-label={logo.name} viewBox="0 0 24 24" width={size} height={size} fill={fill}>
      <title>{logo.name}</title>
      <path d={logo.path} />
    </svg>
  )
}
