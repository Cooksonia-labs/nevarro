/**
 * Minimal JSX-to-HTML-string runtime so email templates can be written as
 * .tsx files without pulling in React. Configured via tsconfig.json
 * (jsxFactory: "h", jsxFragmentFactory: "Fragment"). Templates compile to
 * `h(tag, props, ...children)` calls and return plain HTML strings ready
 * to hand to Postmark / any other transport.
 *
 * Intentionally tiny — when @nevarro/email grows up (Task 2.2.10) this
 * should be swapped for react-email's renderer.
 */

export type EmailNode = string | number | null | undefined | false | EmailNode[];

const VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr',
]);

export function h(
  tag: string | ((props: Record<string, unknown>) => string),
  props: Record<string, unknown> | null,
  ...children: EmailNode[]
): string {
  if (typeof tag === 'function') {
    return tag({ ...(props ?? {}), children });
  }
  const attrs = renderAttrs(props);
  const inner = renderChildren(children);
  if (VOID_TAGS.has(tag)) return `<${tag}${attrs} />`;
  return `<${tag}${attrs}>${inner}</${tag}>`;
}

export function Fragment(props: { children: EmailNode[] }): string {
  return renderChildren(props.children);
}

function renderAttrs(props: Record<string, unknown> | null): string {
  if (!props) return '';
  const parts: string[] = [];
  for (const [rawKey, value] of Object.entries(props)) {
    if (rawKey === 'children' || value == null || value === false) continue;
    const key = attrName(rawKey);
    if (value === true) {
      parts.push(` ${key}`);
    } else if (key === 'style' && typeof value === 'object') {
      parts.push(` style="${escapeAttr(styleToString(value as Record<string, string | number>))}"`);
    } else {
      parts.push(` ${key}="${escapeAttr(String(value))}"`);
    }
  }
  return parts.join('');
}

function renderChildren(children: EmailNode[]): string {
  const out: string[] = [];
  for (const child of children.flat(10) as EmailNode[]) {
    if (child == null || child === false) continue;
    out.push(typeof child === 'string' ? escapeText(child) : String(child));
  }
  return out.join('');
}

function attrName(name: string): string {
  if (name === 'className') return 'class';
  if (name === 'htmlFor') return 'for';
  return name;
}

function styleToString(obj: Record<string, string | number>): string {
  return Object.entries(obj)
    .map(([k, v]) => `${kebab(k)}:${typeof v === 'number' ? `${v}px` : v}`)
    .join(';');
}

function kebab(s: string): string {
  return s.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
}

const ENTITY_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeText(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ENTITY_MAP[c] ?? c);
}

export function escapeAttr(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ENTITY_MAP[c] ?? c);
}

/**
 * Marker for raw HTML that should bypass escaping. Use sparingly — caller
 * is responsible for ensuring the content is already safe.
 */
export function raw(html: string): string {
  return html;
}
