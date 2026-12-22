// Keyword ranking (BM25) over learned passages. No embedding service needed.
const STOP = new Set("a an and are as at be but by can do does for from how i if in is it me my of on or our so that the their them they this to us was we what when where which who why will with you your".split(" "))

export const words = (s: string) =>
  (s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => !STOP.has(w)).map((w) => (w.length > 3 ? w.replace(/s$/, "") : w))

export function rank<T extends { text: string }>(passages: T[], query: string, limit = 8): T[] {
  const terms = [...new Set(words(query))]
  if (!terms.length || !passages.length) return []
  const docs = passages.map((p) => words(p.text))
  const average = docs.reduce((n, d) => n + d.length, 0) / docs.length || 1
  const found = new Map(terms.map((t) => [t, docs.filter((d) => d.includes(t)).length]))
  return passages
    .map((p, i) => {
      let score = 0
      for (const t of terms) {
        const tf = docs[i].filter((w) => w === t).length
        if (!tf) continue
        const idf = Math.log(1 + (docs.length - found.get(t)! + 0.5) / (found.get(t)! + 0.5))
        score += (idf * tf * 2.2) / (tf + 1.2 * (0.25 + (0.75 * docs[i].length) / average))
      }
      return { p, score }
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.p)
}
