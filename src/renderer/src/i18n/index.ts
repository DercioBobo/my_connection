import type { AppError, Language } from '../../../shared/types'
import { useApp } from '../store/app'
import { en } from './en'
import { ptPT, type TranslationKey } from './pt-PT'

export type { TranslationKey }
export type Params = Record<string, string | number>

const dictionaries: Record<Language, Record<TranslationKey, string>> = { 'pt-PT': ptPT, en }

export function translate(lang: Language, key: TranslationKey, params?: Params): string {
  const template = dictionaries[lang][key] ?? ptPT[key] ?? key
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (m, name: string) => (name in params ? String(params[name]) : m))
}

export type TFunction = (key: TranslationKey, params?: Params) => string

/** Hook returning a translate function bound to the current language. */
export function useT(): TFunction {
  const lang = useApp((s) => s.settings.language)
  return (key, params) => translate(lang, key, params)
}

/** Non-hook access for store code. */
export function t(key: TranslationKey, params?: Params): string {
  return translate(useApp.getState().settings.language, key, params)
}

export function errorText(tf: TFunction, error: AppError | undefined): string {
  if (!error) return tf('error.generic')
  const params: Params = { address: '', port: '', path: '', host: '', detail: '', ...(error.params ?? {}) }
  return tf(`error.${error.code}` as TranslationKey, params)
}
