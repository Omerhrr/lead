export function parseCsv(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, "")
  const rows: string[][] = []
  let field = ""
  let row: string[] = []
  let quoted = false
  const end = () => {
    row.push(field)
    field = ""
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c !== '"') field += c
      else if (text[i + 1] === '"') { field += '"'; i++ }
      else quoted = false
    } else if (c === '"') quoted = true
    else if (c === ",") end()
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++
      end()
      rows.push(row)
      row = []
    } else field += c
  }
  end()
  rows.push(row)
  return rows.filter((r) => r.some((f) => f.trim()))
}

/** Rows keyed by the column names we know, whatever the exporting tool called them. */
export function parseLeadCsv(input: string) {
  const [head = [], ...body] = parseCsv(input)
  const headers = head.map((h) => h.trim().toLowerCase().replace(/[_-]+/g, " "))
  const col = (r: string[], ...names: string[]) => {
    for (const n of names) {
      const i = headers.indexOf(n)
      // drop the guard our export puts in front of formula-like cells
      if (i >= 0 && r[i]?.trim()) return r[i].trim().replace(/^'(?=[=+\-@])/, "")
    }
    return ""
  }
  return body.map((r) => ({
    email: col(r, "email", "e mail", "email address", "work email").toLowerCase(),
    name: col(r, "name", "full name", "contact") || [col(r, "first name"), col(r, "last name")].filter(Boolean).join(" "),
    company: col(r, "company", "company name", "organization", "account"),
    title: col(r, "title", "job title", "role", "position"),
    country: col(r, "country", "location", "region"),
    phone: col(r, "phone", "phone number", "mobile"),
    linkedinUrl: col(r, "linkedin url", "linkedin", "profile"),
    facts: col(r, "notes", "facts", "about", "description"),
    domain: col(r, "website", "domain", "company domain").replace(/^https?:\/\/(www\.)?/, "").split("/")[0].toLowerCase(),
  }))
}

/** Spreadsheet programs run cells that start like formulas, so those are quoted as text. */
export function toCsv(rows: string[][]) {
  const cell = (v: string) => {
    const safe = /^[=+\-@\t\r]/.test(v) && !/^\+[\d\s().-]+$/.test(v) ? `'${v}` : v
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
  }
  return rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n"
}
