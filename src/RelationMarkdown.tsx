import type { Element, ElementContent, Root } from 'hast'
import Markdown from 'react-markdown'
import rehypeKatex from 'rehype-katex'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import 'katex/dist/katex.min.css'
import type { TechnicalTextProps } from './TechnicalText'

// Older notes often contain plain algorithm notation alongside prose. Only
// match a small grammar in text nodes, never inside explicit math, code or URLs.
const notation =
  /\bdp(?:\[[\w+*/. \t-]{1,48}\]){1,3}(?:[ \t]*=[ \t]*(?:max|min)\([\w[\]()+*/., \t-]{1,160}\))?|\bO\([a-zA-Z0-9 ^+*/.\t-]{1,60}\)|\b\d+(?:\.\d+)?[eE][+-]?\d+\b/g

function formula(value: string) {
  if (value.startsWith('dp')) {
    return value
      .replace(/\bdp\b/g, '\\mathrm{dp}')
      .replace(/\b(max|min)\b/g, '\\$1')
      .replaceAll('*', '\\cdot ')
  }
  if (value.startsWith('O')) return value.replace(/log/g, '\\log ').replaceAll('*', '\\cdot ')
  const [base, power] = value.split(/[eE]/)
  return (base === '1' ? '' : base + '\\times ') + '10^{' + power + '}'
}

function parseNotation(value: string): ElementContent[] {
  let start = 0
  const result: ElementContent[] = []
  for (const match of value.matchAll(notation)) {
    const i = match.index
    if (i > start) result.push({ type: 'text', value: value.slice(start, i) })
    result.push({
      type: 'element',
      tagName: 'code',
      properties: { className: ['math-inline'] },
      children: [{ type: 'text', value: formula(match[0]) }],
    })
    start = i + match[0].length
  }
  if (start < value.length) result.push({ type: 'text', value: value.slice(start) })
  return result
}

function legacyNotation() {
  function walk(parent: Root | Element) {
    for (let i = parent.children.length - 1; i >= 0; i--) {
      const child = parent.children[i]
      if (child.type === 'element' && !['code', 'pre', 'a'].includes(child.tagName)) walk(child)
      if (child.type === 'text' && child.value.search(notation) >= 0) {
        parent.children.splice(i, 1, ...parseNotation(child.value))
      }
    }
  }
  return walk
}

const blocks = [
  'p',
  'pre',
  'blockquote',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'div',
  'section',
  'table',
  'thead',
  'tbody',
  'th',
  'td',
  'tr',
  'ul',
  'ol',
  'li',
  'hr',
  'a',
]

const mathOptions = {
  trust: false,
  strict: 'ignore',
  maxExpand: 400,
  maxSize: 12,
  errorColor: 'currentColor',
} as const

export default function RelationMarkdown({ text, inline }: TechnicalTextProps) {
  return (
    <Markdown
      remarkPlugins={[remarkGfm, remarkMath]}
      rehypePlugins={[legacyNotation, [rehypeKatex, mathOptions]]}
      skipHtml
      disallowedElements={inline ? [...blocks, 'img', 'input'] : ['img', 'input']}
      unwrapDisallowed
      components={{
        a: ({ href, children }) =>
          href && /^https?:\/\//i.test(href) ? (
            <a href={href} target="_blank" rel="noopener noreferrer">
              {children}
            </a>
          ) : (
            <>{children}</>
          ),
        table: ({ children }) => (
          <div className="technical-table">
            <table>{children}</table>
          </div>
        ),
      }}
    >
      {text}
    </Markdown>
  )
}
