import type { TermOptions } from '../lib/terminalRegistry'
import { terminalTheme } from '../lib/termThemes'
import { useApp } from './app'

export function isDarkMode(): boolean {
  return document.documentElement.classList.contains('dark')
}

export function currentTermOptions(): TermOptions {
  const { settings } = useApp.getState()
  return {
    fontSize: settings.fontSize,
    scrollback: settings.scrollback,
    theme: terminalTheme(settings.terminalScheme, isDarkMode())
  }
}
