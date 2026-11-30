const TAGS = new Set(['P', 'DIV', 'BR', 'STRONG', 'B', 'EM', 'I', 'U', 'UL', 'OL', 'LI']);
const DROP_CONTENT = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'SVG', 'MATH']);

/** Sanitize rich text before rendering stored terms in the browser. */
export function sanitizeRichHtml(value: string): string {
  const doc = new DOMParser().parseFromString(value, 'text/html');
  const copyChildren = (parent: Node, target: Node) => {
    parent.childNodes.forEach((node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        target.appendChild(document.createTextNode(node.textContent ?? ''));
      } else if (node instanceof HTMLElement) {
        if (DROP_CONTENT.has(node.tagName)) return;
        if (!TAGS.has(node.tagName)) {
          copyChildren(node, target);
          return;
        }
        const safe = document.createElement(node.tagName.toLowerCase());
        copyChildren(node, safe);
        target.appendChild(safe);
      }
    });
  };
  const clean = document.createElement('div');
  copyChildren(doc.body, clean);
  return clean.innerHTML;
}
