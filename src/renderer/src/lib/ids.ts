/** Short random id that passes the IPC id validator ([A-Za-z0-9_-]). */
export function newId(prefix = ''): string {
  return prefix + crypto.randomUUID().replace(/-/g, '').slice(0, 16)
}
