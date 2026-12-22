import type { TFunction } from '../i18n'

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let v = n / 1024
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`
}

export function formatDate(ms: number, lang: string): string {
  if (!ms) return ''
  return new Intl.DateTimeFormat(lang, { dateStyle: 'short', timeStyle: 'short' }).format(new Date(ms))
}

export function timeAgo(ms: number, t: TFunction): string {
  const diff = Math.max(0, Date.now() - ms)
  const min = Math.floor(diff / 60000)
  if (min < 1) return t('time.justNow')
  if (min < 60) return t('time.minutes', { n: min })
  const h = Math.floor(min / 60)
  if (h < 24) return t('time.hours', { n: h })
  return t('time.days', { n: Math.floor(h / 24) })
}

export function countLines(text: string): number {
  return text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n').length
}
