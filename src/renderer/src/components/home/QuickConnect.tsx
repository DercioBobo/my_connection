import { ArrowRight, Zap } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { parseQuickConnect } from '../../../../shared/quickConnect'
import { useT, type TranslationKey } from '../../i18n'
import { useApp } from '../../store/app'
import { Button } from '../ui/primitives'

export function QuickConnect(): ReactNode {
  const t = useT()
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | null>(null)
  const ref = useRef<HTMLInputElement>(null)
  const focusTick = useApp((s) => s.quickFocusTick)

  useEffect(() => {
    ref.current?.focus()
    ref.current?.select()
  }, [focusTick])

  const submit = (): void => {
    const r = parseQuickConnect(value, { allowNoUser: true })
    if (!r.ok) {
      if (r.reason === 'empty') return
      const host = value.trim().split(/\s+/).pop() ?? 'host'
      setError(t(`quick.err.${r.reason}` as TranslationKey, { host }))
      return
    }
    setError(null)
    setValue('')
    // Ask for the rest (user, how to sign in, save or not) before connecting.
    useApp
      .getState()
      .openHostEditor({ address: r.value.address, port: r.value.port, username: r.value.username, authMethod: 'password' }, { quick: true })
  }

  return (
    <div className="flex flex-col gap-2">
      <label htmlFor="quick-connect" className="text-[13px] font-medium text-muted">
        {t('quick.label')}
      </label>
      <div className="flex items-center gap-2 rounded-xl border border-border bg-surface p-1.5 pl-3 shadow-sm transition-colors focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/25">
        <Zap size={16} className="shrink-0 text-accent" aria-hidden />
        <input
          id="quick-connect"
          ref={ref}
          value={value}
          onChange={(e) => {
            setValue(e.target.value)
            setError(null)
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            // Stop this key press here: the dialog that opens takes focus, and the same Enter
            // must not submit it straight away.
            e.preventDefault()
            if (!e.repeat) submit()
          }}
          placeholder={t('quick.placeholder')}
          spellCheck={false}
          autoComplete="off"
          aria-invalid={!!error}
          aria-describedby="quick-connect-help"
          className="h-9 min-w-0 flex-1 bg-transparent font-mono text-sm text-fg outline-none focus-visible:outline-none placeholder:font-sans placeholder:text-subtle"
        />
        <Button variant="primary" onClick={submit} disabled={!value.trim()}>
          {t('common.connect')}
          <ArrowRight size={15} />
        </Button>
      </div>
      <p id="quick-connect-help" className={error ? 'text-xs text-danger' : 'text-xs text-subtle'} role={error ? 'alert' : undefined}>
        {error ?? t('quick.hint')}
      </p>
    </div>
  )
}
