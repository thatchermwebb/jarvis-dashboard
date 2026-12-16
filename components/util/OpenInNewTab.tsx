'use client'

import { useEffect } from 'react'

// Global "open in a new tab" support for the whole CRM.
//
// Most clickable navigation in the app is a <button>/<div>/<tr> that does
// router.push(...) on click — not a real <a>, so the browser's middle-click and
// Cmd/Ctrl-click "open in new tab" don't work on them. Rather than rewrite every
// card/row into an anchor (many are <tr>, which can't be wrapped in <a>), we tag
// each navigable element with `data-href="/route"` and handle the new-tab
// gestures here, once, globally:
//   • middle-click (mouse wheel button)  → open data-href in a new tab
//   • Cmd/Ctrl + left-click               → open data-href in a new tab
// Plain left-click is untouched, so in-app SPA navigation still works as before.
export function OpenInNewTab() {
  useEffect(() => {
    // Nearest ancestor carrying a data-href, unless a real <a> is closer (let
    // genuine links handle their own new-tab behavior).
    function hrefFor(target: EventTarget | null): string | null {
      let el = target as HTMLElement | null
      while (el && el !== document.body) {
        if (el.tagName === 'A' && el.getAttribute('href')) return null
        const href = el.dataset?.href
        if (href) return href
        el = el.parentElement
      }
      return null
    }

    function open(href: string) {
      const w = window.open(href, '_blank')
      if (w) w.opener = null
    }

    // Suppress the middle-click autoscroll bubble over taggable targets.
    function onMouseDown(e: MouseEvent) {
      if (e.button === 1 && hrefFor(e.target)) e.preventDefault()
    }
    // Middle-click fires auxclick, not click.
    function onAuxClick(e: MouseEvent) {
      if (e.button !== 1) return
      const href = hrefFor(e.target)
      if (!href) return
      e.preventDefault()
      open(href)
    }
    // Cmd/Ctrl + left-click. Capture phase + stopPropagation so the element's
    // own onClick (which would SPA-navigate the current tab) never fires.
    function onClickCapture(e: MouseEvent) {
      if (e.button !== 0 || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return
      const href = hrefFor(e.target)
      if (!href) return
      e.preventDefault()
      e.stopPropagation()
      open(href)
    }

    document.addEventListener('mousedown', onMouseDown)
    document.addEventListener('auxclick', onAuxClick)
    document.addEventListener('click', onClickCapture, true)
    return () => {
      document.removeEventListener('mousedown', onMouseDown)
      document.removeEventListener('auxclick', onAuxClick)
      document.removeEventListener('click', onClickCapture, true)
    }
  }, [])

  return null
}
