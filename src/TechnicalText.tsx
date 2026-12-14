import { Component, lazy, memo, Suspense, type ReactNode } from 'react'
import './technical.css'

const RichText = lazy(() => import('./RelationMarkdown'))

export type TechnicalTextProps = { text: string; inline?: boolean }

// Plain summaries are common on large canvases. Skip the Markdown parser and its
// font bundle entirely until we see formatting, a formula or a possible link.
const formatting =
  /[\n`$*_~[|\\<>]|^\s*(?:#{1,6}|[-+]|\d+[.)])\s|\bO\s*\(|\b\d+(?:\.\d+)?e[+-]?\d|https?:\/\//i

class RichTextBoundary extends Component<
  { fallback: ReactNode; resetKey: string; children: ReactNode },
  { failed: boolean; key: string }
> {
  state = { failed: false, key: '' }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  static getDerivedStateFromProps(
    props: { resetKey: string },
    state: { failed: boolean; key: string },
  ) {
    if (props.resetKey !== state.key) return { failed: false, key: props.resetKey }
    return null
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

export const TechnicalText = memo(function TechnicalText({ text, inline = false }: TechnicalTextProps) {
  const Container = inline ? 'span' : 'div'
  const plain = inline ? text : <p>{text}</p>
  return (
    <Container className={inline ? 'technical-text technical-inline' : 'technical-text'}>
      {formatting.test(text) ? (
        <RichTextBoundary fallback={plain} resetKey={text}>
          <Suspense fallback={plain}>
            <RichText text={text} inline={inline} />
          </Suspense>
        </RichTextBoundary>
      ) : (
        plain
      )}
    </Container>
  )
})
