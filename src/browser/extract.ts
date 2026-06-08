/** Deterministic data the browser can extract from the current DOM. */
export type BrowserExtractKind = "links" | "headings" | "buttons" | "fields" | "tables" | "lists";

export interface BrowserExtract {
  readonly kind: BrowserExtractKind;
  readonly items: readonly Record<string, string>[];
}

export function browserExtractExpression(kind: BrowserExtractKind, limit: number): string {
  const safeLimit = Math.max(1, Math.min(limit, 100));
  return `(() => {
    const clean = (v) => String(v || "").replace(/\\s+/g, " ").trim();
    const label = (el) => clean(el.getAttribute("aria-label") || el.innerText || el.textContent || el.value || el.placeholder || el.name || el.id);
    const limited = (items) => items.slice(0, ${safeLimit});
    if (${JSON.stringify(kind)} === "links") return limited(Array.from(document.querySelectorAll("a[href]")).map((a) => ({ text: label(a), href: a.href })));
    if (${JSON.stringify(kind)} === "headings") return limited(Array.from(document.querySelectorAll("h1,h2,h3,h4,h5,h6")).map((h) => ({ level: h.tagName.toLowerCase(), text: label(h) })));
    if (${JSON.stringify(kind)} === "buttons") return limited(Array.from(document.querySelectorAll("button,[role='button'],input[type='button'],input[type='submit']")).map((b) => ({ text: label(b), role: b.getAttribute("role") || "button" })));
    if (${JSON.stringify(kind)} === "fields") return limited(Array.from(document.querySelectorAll("input,textarea,select,[contenteditable='true']")).map((f) => {
      const isSelect = f instanceof HTMLSelectElement;
      const options = isSelect
        ? Array.from(f.options).slice(0, 20).map((o) => clean(o.label || o.textContent || o.value)).filter(Boolean).join(" / ")
        : "";
      return { label: label(f), tag: f.tagName.toLowerCase(), type: clean(f.getAttribute("type")), options };
    }));
    if (${JSON.stringify(kind)} === "tables") return limited(Array.from(document.querySelectorAll("table")).map((table) => {
      const caption = clean(table.querySelector("caption")?.textContent || table.getAttribute("aria-label") || "");
      const headerCells = Array.from(table.querySelectorAll("thead th, tr:first-child th"));
      const headers = headerCells.map((cell) => clean(cell.textContent)).filter(Boolean);
      const rows = Array.from(table.querySelectorAll("tbody tr, tr")).filter((row) => row.querySelector("td,th"));
      const bodyRows = rows.filter((row) => !headerCells.some((cell) => cell.parentElement === row));
      const sampleRows = bodyRows.slice(0, 5).map((row) =>
        Array.from(row.querySelectorAll("th,td")).map((cell) => clean(cell.textContent)).filter(Boolean).join(" | ")
      ).filter(Boolean);
      return { caption, headers: headers.join(" | "), rows: sampleRows.join(" / "), rowCount: String(bodyRows.length || rows.length) };
    }));
    return limited(Array.from(document.querySelectorAll("ul,ol,[role='list']")).map((list) => {
      const ordered = list.tagName.toLowerCase() === "ol" || list.getAttribute("aria-orientation") === "ordered";
      const items = Array.from(list.children)
        .filter((item) => item.tagName.toLowerCase() === "li" || item.getAttribute("role") === "listitem")
        .map((item) => clean(item.textContent))
        .filter(Boolean);
      return { ordered: String(ordered), itemCount: String(items.length), items: items.slice(0, 12).join(" / ") };
    }).filter((list) => list.itemCount !== "0"));
  })()`;
}
