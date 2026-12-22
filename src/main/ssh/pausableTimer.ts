/** A one-shot timer that can be paused while waiting for the user. */
export class PausableTimer {
  private handle: NodeJS.Timeout | null = null
  private remaining: number
  private startedAt = 0
  private done = false

  constructor(
    ms: number,
    private readonly fire: () => void
  ) {
    this.remaining = ms
    this.resume()
  }

  pause(): void {
    if (this.done || !this.handle) return
    clearTimeout(this.handle)
    this.handle = null
    this.remaining -= Date.now() - this.startedAt
  }

  resume(): void {
    if (this.done || this.handle) return
    this.startedAt = Date.now()
    this.handle = setTimeout(
      () => {
        this.done = true
        this.handle = null
        this.fire()
      },
      Math.max(0, this.remaining)
    )
  }

  clear(): void {
    this.done = true
    if (this.handle) clearTimeout(this.handle)
    this.handle = null
  }
}
