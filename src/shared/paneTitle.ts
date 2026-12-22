/**
 * What a pane header shows from the window title the remote shell sets. Most shells send
 * "user@host: ~/folder": the header already names the host, so only the rest is kept.
 * The text comes from the server: control characters are dropped and its length is limited.
 */
export function paneTitle(raw: string): string {
  const clean = raw.replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim()
  return clean.replace(/^[^\s@:]+@[^\s:]+(:\s*|$)/, '').slice(0, 200)
}
