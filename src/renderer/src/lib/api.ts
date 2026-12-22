import type { MyConnectionApi } from '../../../shared/api'

declare global {
  interface Window {
    api: MyConnectionApi
  }
}

export const api: MyConnectionApi = window.api
