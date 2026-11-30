interface TextPart {
  text: string
  changed: boolean
}

interface TextDiff {
  before: TextPart[]
  after: TextPart[]
}

interface Op {
  kind: "same" | "removed" | "added"
  text: string
}

// Past this the word-by-word table gets slow; the changed middle just shows whole.
const MAX_CELLS = 250_000

// Unchanged words kept on each side of a change when a long text is shortened.
const CONTEXT_WORDS = 8

// Shorter texts show in full; folding a sentence or two only hides the point.
const MIN_WORDS_TO_SHORTEN = 40

const tokenize = (text: string): string[] => text.match(/\s+|\S+/g) ?? []

const wordCount = (tokens: string[]) =>
  tokens.filter((t) => t.trim() !== "").length

/** Lines up two token lists by their longest common subsequence. */
const alignMiddle = (a: string[], b: string[]): Op[] => {
  const removed = a.map((text): Op => ({ kind: "removed", text }))
  const added = b.map((text): Op => ({ kind: "added", text }))
  if (a.length * b.length > MAX_CELLS) return [...removed, ...added]

  const width = b.length + 1
  const table = new Uint32Array((a.length + 1) * width)
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i * width + j] =
        a[i] === b[j]
          ? table[(i + 1) * width + j + 1] + 1
          : Math.max(table[(i + 1) * width + j], table[i * width + j + 1])
    }
  }

  const ops: Op[] = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      ops.push({ kind: "same", text: a[i] })
      i++
      j++
    } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
      ops.push(removed[i++])
    } else {
      ops.push(added[j++])
    }
  }
  return [...ops, ...removed.slice(i), ...added.slice(j)]
}

const align = (a: string[], b: string[]): Op[] => {
  // Most edits touch one spot; trimming the shared ends keeps the table small.
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--
    endB--
  }

  const same = (text: string): Op => ({ kind: "same", text })
  return [
    ...a.slice(0, start).map(same),
    ...alignMiddle(a.slice(start, endA), b.slice(start, endB)),
    ...a.slice(endA).map(same),
  ]
}

/**
 * One side of the diff. Where only the other side changed, an empty mark holds
 * the spot, so both sides fold around the same place.
 */
const sideParts = (ops: Op[], own: Op["kind"]): TextPart[] => {
  const tokens: TextPart[] = []
  const isSpot = (token?: TextPart) => token?.changed && token.text === ""

  for (const op of ops) {
    if (op.kind === "same") {
      tokens.push({ text: op.text, changed: false })
    } else if (op.kind === own) {
      // A real change replaces the spot mark, which would split the highlight.
      if (isSpot(tokens.at(-1))) tokens.pop()
      tokens.push({ text: op.text, changed: true })
    } else if (!tokens.at(-1)?.changed) {
      tokens.push({ text: "", changed: true })
    }
  }

  const changedWord = (i: number) =>
    Boolean(tokens[i]?.changed && tokens[i].text.trim() !== "")

  const parts: TextPart[] = []
  tokens.forEach(({ text, changed }, i) => {
    // Spaces only count between two changed words, so "at noon" is one mark.
    const isSpace = text !== "" && text.trim() === ""
    const marked = isSpace ? changedWord(i - 1) && changedWord(i + 1) : changed
    const last = parts.at(-1)
    if (last && last.changed === marked) last.text += text
    else parts.push({ text, changed: marked })
  })
  return parts
}

/** Word-level diff: the words that went away from `from`, and the new ones in `to`. */
const diffWords = (from: string, to: string): TextDiff => {
  const ops = align(tokenize(from), tokenize(to))
  return { before: sideParts(ops, "removed"), after: sideParts(ops, "added") }
}

const firstWords = (text: string, n: number) => {
  const tokens = tokenize(text)
  let words = 0
  const end = tokens.findIndex((t) => t.trim() !== "" && ++words > n)
  return (end === -1 ? text : tokens.slice(0, end).join("")).trimEnd()
}

const lastWords = (text: string, n: number) => {
  const tokens = tokenize(text)
  let words = 0
  let start = tokens.length
  while (start > 0 && words < n) {
    if (tokens[--start].trim() !== "") words++
  }
  return tokens.slice(start).join("").trimStart()
}

/** Folds long unchanged stretches down to the words around each change. */
const shorten = (parts: TextPart[]): TextPart[] => {
  const total = wordCount(tokenize(parts.map((p) => p.text).join("")))
  if (total < MIN_WORDS_TO_SHORTEN || !parts.some((p) => p.changed))
    return parts

  return parts.map((part, i) => {
    if (part.changed) return part
    const words = wordCount(tokenize(part.text))
    const isFirst = i === 0
    const isLast = i === parts.length - 1
    const keep = (isFirst || isLast ? 1 : 2) * CONTEXT_WORDS
    if (words <= keep + 3) return part

    const body = part.text.trim()
    const head = isFirst ? "" : firstWords(body, CONTEXT_WORDS)
    const tail = isLast ? "" : lastWords(body, CONTEXT_WORDS)
    // Keep the space that separates this stretch from the changed words beside it.
    const lead = !isFirst && /^\s/.test(part.text) ? " " : ""
    const trail = !isLast && /\s$/.test(part.text) ? " " : ""
    const text = [head, tail].filter(Boolean).join(" … ")
    return {
      text: `${lead}${isFirst ? "… " : ""}${text}${isLast ? " …" : ""}${trail}`,
      changed: false,
    }
  })
}

const isShortened = (parts: TextPart[]) =>
  shorten(parts).some((part, i) => part.text !== parts[i].text)

export { diffWords, isShortened, shorten, type TextPart }
