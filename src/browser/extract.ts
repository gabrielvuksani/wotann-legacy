/** Deterministic data the browser can extract from the current DOM. */
export type BrowserExtractKind = "links" | "headings" | "buttons" | "fields" | "forms" | "tables" | "lists";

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
    const formFieldSelector = "input,textarea,select,[contenteditable='true']";
    const formButtonSelector = "button,[role='button'],input[type='button'],input[type='submit']";
    const hidden = (el) => el.hidden === true || el.getAttribute("aria-hidden") === "true" || clean(el.getAttribute("type")).toLowerCase() === "hidden";
    const fieldLabel = (field) => {
      const labels = field.labels ? Array.from(field.labels).map((l) => clean(l.textContent)).filter(Boolean).join(" / ") : "";
      return clean(field.getAttribute("aria-label") || labels || field.getAttribute("placeholder") || field.getAttribute("name") || field.id || field.getAttribute("autocomplete") || field.tagName);
    };
    const fieldType = (field) => {
      const tag = field.tagName.toLowerCase();
      if (tag === "input") return clean(field.getAttribute("type") || "text").toLowerCase();
      if (tag === "select") return "select";
      if (tag === "textarea") return "textarea";
      if (field.getAttribute("contenteditable") === "true") return "contenteditable";
      return tag;
    };
    const fieldSummary = (field) => {
      const name = fieldLabel(field);
      const required = field.required === true || field.getAttribute("aria-required") === "true" ? "required" : "";
      const autocomplete = clean(field.getAttribute("autocomplete"));
      let options = "";
      if (field instanceof HTMLSelectElement) {
        const all = Array.from(field.options);
        options = all.slice(0, 20).map((o) => clean(o.label || o.textContent || o.value)).filter(Boolean).join(" / ");
        // A long dropdown says so, instead of silently looking like a complete list.
        if (all.length > 20) options += " / ...and " + (all.length - 20) + " more";
      }
      const details = [fieldType(field), required, autocomplete ? "autocomplete=" + autocomplete : "", options ? "options: " + options : ""].filter(Boolean).join(" ");
      return clean((name || field.tagName.toLowerCase()) + (details ? " [" + details + "]" : ""));
    };
    const fieldTarget = (field) => {
      const type = fieldType(field);
      const name = fieldLabel(field);
      const autocomplete = clean(field.getAttribute("autocomplete"));
      let options = "";
      if (field instanceof HTMLSelectElement) {
        const all = Array.from(field.options);
        options = all.slice(0, 20).map((o) => clean(o.label || o.textContent || o.value)).filter(Boolean).join(" / ");
        if (all.length > 20) options += " / ...and " + (all.length - 20) + " more";
      }
      const sensitive = /password|passcode|one-time-code|otp|cc-|card|cvv|cvc|ssn|secret|token|api-key/i.test(type + " " + autocomplete + " " + name);
      const role = type === "select" ? "combobox" : type === "checkbox" || type === "radio" ? type : type === "file" ? "button" : "textbox";
      return {
        role,
        name: clean(name || field.tagName.toLowerCase()),
        type,
        options,
        sensitive: sensitive ? "true" : "",
      };
    };
    const buttonSummary = (button) => clean(label(button) || button.getAttribute("type") || button.getAttribute("role") || button.tagName);
    const formSummary = (form, index, fields, buttons) => {
      const actionAttr = clean(form.getAttribute("action"));
      return {
        name: clean(form.getAttribute("aria-label") || form.getAttribute("name") || form.id || "form " + (index + 1)),
        method: clean(form.getAttribute("method") || "get").toLowerCase(),
        action: actionAttr ? form.action : "",
        fields: fields.map(fieldSummary).filter(Boolean).slice(0, 20).join(" / "),
        _fieldsJson: JSON.stringify(fields.map(fieldTarget).filter((field) => field.name).slice(0, 20)),
        buttons: buttons.map(buttonSummary).filter(Boolean).slice(0, 12).join(" / "),
        fieldCount: String(fields.length),
        buttonCount: String(buttons.length),
      };
    };
    if (${JSON.stringify(kind)} === "links") return limited(Array.from(document.querySelectorAll("a[href]")).map((a) => ({ text: label(a), href: a.href })));
    if (${JSON.stringify(kind)} === "headings") return limited(Array.from(document.querySelectorAll("h1,h2,h3,h4,h5,h6")).map((h) => ({ level: h.tagName.toLowerCase(), text: label(h) })));
    if (${JSON.stringify(kind)} === "buttons") return limited(Array.from(document.querySelectorAll("button,[role='button'],input[type='button'],input[type='submit']")).map((b) => ({ text: label(b), role: b.getAttribute("role") || "button" })));
    if (${JSON.stringify(kind)} === "fields") return limited(Array.from(document.querySelectorAll("input,textarea,select,[contenteditable='true']")).map((f) => {
      const isSelect = f instanceof HTMLSelectElement;
      const options = isSelect
        ? Array.from(f.options).slice(0, 20).map((o) => clean(o.label || o.textContent || o.value)).filter(Boolean).join(" / ")
        : "";
      // Identify a field by its label (aria-label/<label>/placeholder/name), NEVER by its current value:
      // el.value reads a password input's cleartext, which would let the model read back a secret typed
      // server-side by browse_fill_credentials. Mirrors the "forms" path, which already uses fieldLabel.
      return { label: fieldLabel(f), tag: f.tagName.toLowerCase(), type: clean(f.getAttribute("type")), options };
    }));
    if (${JSON.stringify(kind)} === "forms") {
      const forms = Array.from(document.querySelectorAll("form"));
      const items = forms.map((form, index) => formSummary(
        form,
        index,
        Array.from(form.querySelectorAll(formFieldSelector)).filter((field) => !hidden(field)),
        Array.from(form.querySelectorAll(formButtonSelector)).filter((button) => !hidden(button))
      ));
      const looseFields = Array.from(document.querySelectorAll(formFieldSelector)).filter((field) => !field.closest("form") && !hidden(field));
      const looseButtons = Array.from(document.querySelectorAll(formButtonSelector)).filter((button) => !button.closest("form") && !hidden(button));
      if (looseFields.length > 0 || looseButtons.length > 0) {
        items.push({
          // Parenthesized so it can never read as a REAL form that happens to be named "page fields".
          name: "(fields outside any form)",
          method: "",
          action: "",
          fields: looseFields.map(fieldSummary).filter(Boolean).slice(0, 20).join(" / "),
          buttons: looseButtons.map(buttonSummary).filter(Boolean).slice(0, 12).join(" / "),
          fieldCount: String(looseFields.length),
          buttonCount: String(looseButtons.length),
        });
      }
      return limited(items.filter((item) => item.fieldCount !== "0" || item.buttonCount !== "0"));
    }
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
