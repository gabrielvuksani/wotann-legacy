export function textMatchScrollExpression(query: string, occurrence: number): string {
  return `(() => {
    const needle = ${JSON.stringify(query.trim().toLowerCase())};
    const occurrence = ${Math.max(1, Math.trunc(occurrence))};
    if (!needle || !document.body) return false;
    // Walk only VISIBLE text: the match numbers come from the page-text snapshot, and counting
    // script/style/hidden nodes here made "match N" scroll to a different occurrence than the
    // one numbered in the find results (cookie banners and JSON-LD blocks were full of hits).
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
    let count = 0;
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const value = node.nodeValue || "";
      const lower = value.toLowerCase();
      let from = 0;
      for (;;) {
        const at = lower.indexOf(needle, from);
        if (at === -1) break;
        count += 1;
        if (count === occurrence) {
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + needle.length);
          const rect = range.getBoundingClientRect();
          window.scrollBy(rect.left - (window.innerWidth / 2), rect.top - (window.innerHeight / 2));
          const selection = window.getSelection();
          if (selection) {
            selection.removeAllRanges();
            selection.addRange(range);
          }
          return true;
        }
        from = at + Math.max(needle.length, 1);
      }
    }
    return false;
  })()`;
}
