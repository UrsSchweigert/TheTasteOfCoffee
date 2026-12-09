// The only way the page makes elements. Text goes in through textContent, never as
// markup: nothing in this package uses innerHTML, outerHTML or insertAdjacentHTML
// (test/built-page.test.ts reads the sources to keep it so).

export type Child = Node | string;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Readonly<Record<string, string>> = {},
  ...children: readonly Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  for (const child of children) node.append(typeof child === 'string' ? document.createTextNode(child) : child);
  return node;
}

export function clear(node: Element): void {
  node.replaceChildren();
}
