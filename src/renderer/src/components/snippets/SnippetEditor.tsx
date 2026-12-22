// Create or edit a snippet, in a centred dialog (from the Snippets page or "Save as snippet" in the history).
import { SquareCode } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { useT } from '../../i18n'
import { api } from '../../lib/api'
import { useApp } from '../../store/app'
import { Dialog } from '../ui/Dialog'
import { Button, Field, Input } from '../ui/primitives'

export function SnippetEditor(): ReactNode {
  const t = useT()
  const uid = useId()
  const editor = useApp((s) => s.snippetEditor)
  const initial = editor?.initial ?? {}
  const [name, setName] = useState(initial.name ?? '')
  const [command, setCommand] = useState(initial.command ?? '')
  const [errors, setErrors] = useState<{ name?: string; command?: string }>({})
  const [saving, setSaving] = useState(false)
  const { upsertSnippet, toast, closeSnippetEditor } = useApp.getState()

  const save = async (): Promise<void> => {
    const e: typeof errors = {}
    if (!name.trim()) e.name = t('snip.err.name')
    if (!command.trim()) e.command = t('snip.err.command')
    setErrors(e)
    if (e.name || e.command) return
    setSaving(true)
    try {
      upsertSnippet(await api.snippets.save({ id: initial.id, name: name.trim(), command }))
      closeSnippetEditor()
    } catch {
      toast('error', t('error.generic'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      title={initial.id ? t('snip.edit') : t('snip.new')}
      icon={<SquareCode size={18} />}
      onClose={closeSnippetEditor}
      width="max-w-lg"
      closeOnBackdrop={false}
      footer={
        <>
          <Button onClick={closeSnippetEditor}>{t('common.cancel')}</Button>
          <Button variant="primary" onClick={() => void save()} disabled={saving}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <Field label={t('snip.name')} htmlFor={`${uid}-name`} error={errors.name}>
          <Input
            id={`${uid}-name`}
            data-autofocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('snip.namePlaceholder')}
            maxLength={100}
          />
        </Field>
        <Field label={t('snip.command')} htmlFor={`${uid}-cmd`} error={errors.command}>
          <textarea
            id={`${uid}-cmd`}
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            placeholder={t('snip.commandPlaceholder')}
            rows={5}
            spellCheck={false}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && e.ctrlKey) void save()
            }}
            className="w-full resize-y rounded-lg border border-border bg-surface px-3 py-2 font-mono text-[13px] text-fg placeholder:text-subtle focus:border-accent focus:ring-2 focus:ring-accent/25 focus-visible:outline-none"
          />
        </Field>
        <button type="submit" hidden />
      </form>
    </Dialog>
  )
}
