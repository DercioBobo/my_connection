/**
 * Small fuzzy matcher: every query character must appear in order.
 * Higher scores for consecutive matches and word starts. Returns -1 for no match.
 */
export function fuzzyScore(query: string, text: string): number {
  const q = query.trim().toLowerCase()
  if (!q) return 0
  const s = text.toLowerCase()
  const direct = s.indexOf(q)
  if (direct >= 0) return 1000 - direct + (direct === 0 ? 200 : 0)
  let score = 0
  let ti = 0
  let streak = 0
  for (const ch of q) {
    if (ch === ' ') continue
    const found = s.indexOf(ch, ti)
    if (found < 0) return -1
    streak = found === ti ? streak + 1 : 0
    const wordStart = found === 0 || /[\s@._:/-]/.test(s[found - 1])
    score += 1 + streak * 2 + (wordStart ? 3 : 0)
    ti = found + 1
  }
  return score
}
