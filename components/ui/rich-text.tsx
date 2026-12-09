'use client'

import { useState } from 'react'
import { createPortal } from 'react-dom'
import { userColor } from '@/lib/auth'
import { cn } from '@/lib/utils'

// Minimal rich text used by call/contact notes: bold / italic / underline,
// @-mentions, and inline images. Notes are authored in a contentEditable field
// (RichTextField, in LogCallDialog) that emits HTML from document.execCommand,
// and read back through <RichText>. Mentions are stored as
// <span data-mention="<userId>">@Name</span>; their color is derived from the
// user at render time, never trusted from storage. Images are stored as
// <img src="<url>"> and only a safe src survives sanitizing.

const ALLOWED_TAGS = new Set([
  'b', 'strong', 'i', 'em', 'u', 'br', 'div', 'p', 'span', 'ul', 'ol', 'li', 'img',
  // Markdown block structure (headings / divider / quote / inline code).
  'h1', 'h2', 'h3', 'hr', 'blockquote', 'code', 'pre',
])

// Shared display styling for rendered notes — applied both to the read-only
// <RichText> and the editable field, so what you type matches what's saved.
// Restores list markers/indent + heading/quote/divider/code styling that the
// Tailwind preflight reset would otherwise strip.
export const RICH_TEXT_CLASS = [
  '[&_ul]:list-disc [&_ul]:pl-5 [&_ul]:my-1 [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:my-1 [&_li]:my-0.5 [&_p]:my-1',
  '[&_b]:font-semibold [&_strong]:font-semibold [&_u]:underline [&_i]:italic [&_em]:italic',
  '[&_h1]:text-lg [&_h1]:font-bold [&_h1]:mt-2.5 [&_h1]:mb-1 [&_h2]:text-base [&_h2]:font-bold [&_h2]:mt-2 [&_h2]:mb-1',
  '[&_h3]:text-sm [&_h3]:font-semibold [&_h3]:mt-1.5 [&_h3]:mb-0.5',
  '[&_hr]:my-2.5 [&_hr]:border-0 [&_hr]:border-t [&_hr]:border-border',
  '[&_blockquote]:border-l-2 [&_blockquote]:border-primary/40 [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground [&_blockquote]:my-1',
  '[&_code]:bg-secondary/80 [&_code]:px-1 [&_code]:py-0.5 [&_code]:rounded [&_code]:text-[0.85em] [&_code]:font-mono',
].join(' ')

// Inline formatting that pasted content (e.g. bold labels from a doc) carries as
// style attributes rather than semantic tags. We keep only these properties so
// bold/italic/underline survive, while dropping everything else (colors, fonts,
// backgrounds, url()/expression() — any exfil or layout-hijack vector).
const STYLE_ALLOW = /^(font-weight|font-style|text-decoration|text-decoration-line)$/

/** Return a sanitized `style` value with only safe formatting declarations, or ''. */
function safeStyle(attrs: string): string {
  const m = /\bstyle\s*=\s*"([^"]*)"/i.exec(attrs) || /\bstyle\s*=\s*'([^']*)'/i.exec(attrs)
  if (!m) return ''
  const keep: string[] = []
  for (const decl of m[1].split(';')) {
    const idx = decl.indexOf(':')
    if (idx < 0) continue
    const prop = decl.slice(0, idx).trim().toLowerCase()
    const val = decl.slice(idx + 1).trim()
    if (!STYLE_ALLOW.test(prop)) continue
    if (val.length > 40 || /[<>"'`\\(){}@]|url|expression|javascript/i.test(val)) continue
    keep.push(`${prop}:${val}`)
  }
  return keep.join(';')
}

/** Keep only a safe image src: our https storage URLs, root-relative paths, or
 *  inline data:image. Blocks javascript:, protocol-relative //host, etc. */
function safeImgSrc(attrs: string): string {
  const m = /\bsrc\s*=\s*"([^"]*)"/i.exec(attrs) || /\bsrc\s*=\s*'([^']*)'/i.exec(attrs)
  const src = (m ? m[1] : '').trim()
  if (!/^(https:\/\/|data:image\/|\/(?!\/))/i.test(src)) return ''
  return src.replace(/["'<>]/g, '')
}

/** Strip everything except basic formatting tags; keep `data-mention` on spans
 *  and a safe `src` on images. */
export function sanitizeRichText(html: string): string {
  if (!html) return ''
  let s = html.replace(/<\/?(?:script|style|iframe|object|embed)[^>]*>/gi, '')
  s = s.replace(/<(\/?)([a-zA-Z0-9]+)((?:\s[^>]*)?)>/g, (_m, close: string, tag: string, attrs: string) => {
    const t = tag.toLowerCase()
    if (!ALLOWED_TAGS.has(t)) return ''
    if (t === 'br') return '<br>'
    if (t === 'hr') return '<hr>'
    if (t === 'img') {
      if (close) return ''
      const src = safeImgSrc(attrs || '')
      return src ? `<img src="${src}">` : ''
    }
    if (close) return `</${t}>`
    if (t === 'span') {
      const m = /data-mention\s*=\s*"([a-z0-9_-]+)"/i.exec(attrs || '')
      if (m) return `<span data-mention="${m[1].toLowerCase()}">`
    }
    // Preserve only safe inline formatting (bold/italic/underline from pasted HTML).
    const style = safeStyle(attrs || '')
    return style ? `<${t} style="${style}">` : `<${t}>`
  })
  return s
}

/** Re-apply each mention's user color (from our own map, so it's XSS-safe). */
export function styleMentions(html: string): string {
  return html.replace(/<span data-mention="([a-z0-9_-]+)">/g, (_m, id: string) =>
    `<span data-mention="${id}" style="color:${userColor(id)};font-weight:600">`)
}

/** Give sanitized images their display styling + the zoomable hook class. */
function styleImages(html: string): string {
  return html.replace(/<img src="([^"]*)">/g, (_m, src: string) =>
    `<img src="${src}" class="rt-img" alt="attachment" ` +
    `style="max-width:min(340px,100%);max-height:300px;border-radius:10px;margin:6px 0;` +
    `display:block;cursor:zoom-in;border:1px solid rgba(255,255,255,0.08)" />`)
}

/** Plain text of a rich value — used for empty checks and truncated previews.
 *  An image counts as content so an image-only note isn't treated as empty. */
export function richTextToPlain(html: string): string {
  if (!html) return ''
  return html
    .replace(/<img\b[^>]*>/gi, ' [image] ')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Read-only renderer for stored note HTML (colored mentions + zoomable images). */
export function RichText({ html, className }: { html?: string | null; className?: string }) {
  const [zoom, setZoom] = useState<string | null>(null)
  const out = styleMentions(styleImages(sanitizeRichText(html ?? '')))

  function onClick(e: React.MouseEvent) {
    const el = e.target as HTMLElement
    if (el instanceof HTMLImageElement && el.classList.contains('rt-img')) {
      e.stopPropagation()
      setZoom(el.currentSrc || el.src)
    }
  }

  return (
    <>
      <div
        className={cn(RICH_TEXT_CLASS, className)}
        onClick={onClick}
        dangerouslySetInnerHTML={{ __html: out }}
      />
      {zoom && typeof document !== 'undefined' && createPortal(
        <div
          onClick={() => setZoom(null)}
          className="fixed inset-0 z-[200] flex items-center justify-center bg-black/80 p-6 cursor-zoom-out backdrop-blur-sm"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={zoom} alt="attachment" className="max-h-full max-w-full rounded-xl shadow-2xl" />
        </div>,
        document.body,
      )}
    </>
  )
}
