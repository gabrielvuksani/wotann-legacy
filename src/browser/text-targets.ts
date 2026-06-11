import type { TargetCandidate } from "./perception";
import type { BrowserTextMatch } from "./find-text";

export type TextMatchTarget = TargetCandidate;

export function textMatchTargetsExpression(query: string, limit: number): string {
  const boundedLimit = Math.max(1, Math.min(50, Math.trunc(limit)));
  return `(() => {
    const needle = ${JSON.stringify(query.trim().toLowerCase())};
    const limit = ${boundedLimit};
    if (!needle || !document.body) return [];

    const interactiveRoles = new Set([
      "button",
      "link",
      "textbox",
      "combobox",
      "checkbox",
      "radio",
      "menuitem",
      "option",
      "searchbox",
      "switch",
      "tab",
    ]);

    function clean(value) {
      return String(value || "").replace(/\\s+/g, " ").trim();
    }

    function attr(el, name) {
      return clean(el.getAttribute(name));
    }

    function visibleElement(el) {
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    }

    function labelsText(el) {
      if (el.labels && el.labels.length > 0) {
        const text = clean(Array.from(el.labels).map((label) => label.innerText || label.textContent || "").join(" "));
        if (text) return text;
      }
      const id = attr(el, "id");
      if (id) {
        for (const label of Array.from(document.querySelectorAll("label"))) {
          if (label.htmlFor === id) {
            const text = clean(label.innerText || label.textContent || "");
            if (text) return text;
          }
        }
      }
      return "";
    }

    function roleFor(el) {
      const explicit = attr(el, "role").toLowerCase();
      if (interactiveRoles.has(explicit)) return explicit;

      const tag = el.tagName.toLowerCase();
      if (tag === "a" && el.hasAttribute("href")) return "link";
      if (tag === "button") return "button";
      if (tag === "textarea") return "textbox";
      if (tag === "select") return "combobox";
      if (el.isContentEditable) return "textbox";
      if (tag === "input") {
        const type = attr(el, "type").toLowerCase() || "text";
        if (type === "button" || type === "submit" || type === "reset") return "button";
        if (type === "checkbox") return "checkbox";
        if (type === "radio") return "radio";
        if (type === "search") return "searchbox";
        if (type !== "hidden") return "textbox";
      }
      if (el.hasAttribute("onclick")) return "button";
      const tabIndex = Number(el.getAttribute("tabindex"));
      if (Number.isFinite(tabIndex) && tabIndex >= 0) return "button";
      return "";
    }

    function nameFor(el, role) {
      const aria = attr(el, "aria-label");
      if (aria) return aria;

      if (role === "textbox" || role === "searchbox" || role === "combobox" || role === "checkbox" || role === "radio") {
        const labeled = labelsText(el);
        if (labeled) return labeled;
        const placeholder = attr(el, "placeholder");
        if (placeholder) return placeholder;
      }

      const text = clean(el.innerText || el.textContent || "");
      if (text) return text;
      const value = attr(el, "value");
      if (value) return value;
      const title = attr(el, "title");
      if (title) return title;
      return attr(el, "name") || attr(el, "id");
    }

    function targetFromElement(el) {
      if (!visibleElement(el)) return null;
      const role = roleFor(el);
      if (!role) return null;
      const name = nameFor(el, role);
      if (!name) return null;
      return { role, name };
    }

    function targetForText(parent) {
      const label = parent.closest("label");
      if (label && label.control) {
        const target = targetFromElement(label.control);
        if (target) return target;
      }
      for (let el = parent; el && el !== document.body; el = el.parentElement) {
        const target = targetFromElement(el);
        if (target) return target;
      }
      return null;
    }

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const el = node.parentElement;
        if (!el) return NodeFilter.FILTER_REJECT;
        const tag = el.tagName;
        if (tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT" || tag === "TEMPLATE") {
          return NodeFilter.FILTER_REJECT;
        }
        const style = window.getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden") return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });

    const out = [];
    for (let node = walker.nextNode(); node !== null && out.length < limit; node = walker.nextNode()) {
      const value = node.nodeValue || "";
      const lower = value.toLowerCase();
      let from = 0;
      for (;;) {
        const at = lower.indexOf(needle, from);
        if (at === -1 || out.length >= limit) break;
        out.push(targetForText(node.parentElement));
        from = at + Math.max(needle.length, 1);
      }
    }
    return out;
  })()`;
}

export function validTextMatchTarget(value: unknown): value is TextMatchTarget {
  if (value === null || typeof value !== "object") return false;
  const target = value as { readonly role?: unknown; readonly name?: unknown };
  return typeof target.role === "string" && target.role.trim().length > 0 && typeof target.name === "string" && target.name.trim().length > 0;
}

export function withTextMatchTargets(
  matches: readonly BrowserTextMatch[],
  targets: readonly unknown[],
): readonly BrowserTextMatch[] {
  return matches.map((match, index) => {
    const target = targets[index];
    return validTextMatchTarget(target) ? { ...match, target } : match;
  });
}
