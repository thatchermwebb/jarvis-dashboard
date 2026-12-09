'use client'

import { useState, useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { Search, X, ChevronDown, GripVertical, Plus, Bold, Italic, Underline, Image as ImageIcon, Loader2 } from 'lucide-react'
import { richTextToPlain, RICH_TEXT_CLASS } from '@/components/ui/rich-text'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Input } from '@/components/ui/input'
import { InlineCalendar } from '@/components/ui/inline-calendar'
import { getUserById, USERS, userColor } from '@/lib/auth'
import { TimePicker } from '@/components/ui/time-picker'
import { AuthorBadge } from '@/components/ui/author-badge'
import { cn } from '@/lib/utils'
import type { Client, LogType, LogOutcome, ClientSentiment } from '@/types'

// ─── Constants ────────────────────────────────────────────────────────────────

const LOG_TYPE_LABELS: Record<string, string> = {
  call: '📞 Call', voicemail: '📳 Voicemail', text: '💬 Text',
  meeting: '📅 Meeting', note: '📝 Note', email: '✉️ Email',
}
const OUTCOME_LABELS: Record<string, string> = {
  answered: '✅ Answered', voicemail: '📳 Left Voicemail', texted: '💬 Texted',
  no_answer: '❌ No Answer', meeting_booked: '📅 Meeting Booked',
}
const SENTIMENT_LABELS: Record<string, string> = {
  happy: '😊 Happy', neutral: '😐 Neutral', confused: '😕 Confused',
  concerned: '😟 Concerned', frustrated: '😤 Frustrated', angry: '😠 Angry',
  ghosting: '👻 Ghosting', close_ready: '🎯 Close-Ready',
}
const TRIAL_STAGES = new Set(['free_trial','free_trial_pending','trial_ending_soon','trial_concluded','onboarding','onboarding_stage_2'])

// ─── Helpers ─────────────────────────────────────────────────────────────────

function stageDotColor(stage: string): string {
  if (stage === 'active_client' || stage === 'won_back') return 'bg-emerald-400'
  if (stage === 'free_trial' || stage === 'trial_ending_soon') return 'bg-violet-400'
  if (stage === 'free_trial_pending') return 'bg-amber-400'
  if (stage === 'overdue' || stage === 'churn_risk' || stage === 'payment_issue') return 'bg-red-400'
  if (stage === 'paused') return 'bg-slate-400'
  if (stage === 'trial_concluded') return 'bg-teal-400'
  if (stage === 'onboarding') return 'bg-blue-400'
  if (stage === 'onboarding_stage_2') return 'bg-indigo-400'
  return 'bg-muted-foreground/40'
}

function getActiveUser(): string {
  try {
    const cookie = document.cookie.split(';').find(c => c.trim().startsWith('cza_user='))
    const userId = cookie?.split('=')[1]?.trim()
    const first = userId ? getUserById(userId)?.name.split(' ')[0] : undefined
    if (first) return first
  } catch {}
  return 'Diego'
}

// ─── Ad Creative types ────────────────────────────────────────────────────────

interface AdCreative { id: string; label: string; order: number }

function loadCreatives(): AdCreative[] {
  try {
    const raw = localStorage.getItem('cza_ad_creatives')
    if (!raw) return []
    return JSON.parse(raw) as AdCreative[]
  } catch { return [] }
}

function saveCreatives(list: AdCreative[]) {
  localStorage.setItem('cza_ad_creatives', JSON.stringify(list))
}


// ─── Ad Creative Dropdown ─────────────────────────────────────────────────────

function AdCreativeSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false)
  const [creatives, setCreatives] = useState<AdCreative[]>([])
  const [newLabel, setNewLabel] = useState('')
  const [dragId, setDragId] = useState<string | null>(null)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => { setCreatives(loadCreatives()) }, [])

  useEffect(() => {
    if (!open) return
    function handler(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [open])

  function addCreative() {
    const label = newLabel.trim()
    if (!label) return
    const updated: AdCreative[] = [...creatives, { id: crypto.randomUUID(), label, order: creatives.length }]
    setCreatives(updated); saveCreatives(updated)
    onChange(label); setNewLabel(''); setOpen(false)
  }

  function deleteCreative(id: string) {
    const updated = creatives.filter(c => c.id !== id).map((c, i) => ({ ...c, order: i }))
    setCreatives(updated); saveCreatives(updated)
    if (creatives.find(c => c.id === id)?.label === value) onChange('')
  }

  function onDragStart(e: React.DragEvent, id: string) {
    setDragId(id)
    e.dataTransfer.effectAllowed = 'move'
  }

  function onDrop(e: React.DragEvent, targetId: string) {
    e.preventDefault()
    if (!dragId || dragId === targetId) return
    const from = creatives.findIndex(c => c.id === dragId)
    const to = creatives.findIndex(c => c.id === targetId)
    const updated = [...creatives]
    const [moved] = updated.splice(from, 1)
    updated.splice(to, 0, moved)
    const reordered = updated.map((c, i) => ({ ...c, order: i }))
    setCreatives(reordered); saveCreatives(reordered)
    setDragId(null)
  }

  const sorted = [...creatives].sort((a, b) => a.order - b.order)

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        className="w-full h-10 px-3 flex items-center justify-between gap-2 bg-secondary/50 border border-border/50 rounded-xl hover:bg-secondary/70 transition-colors text-sm"
      >
        <span className={value ? 'text-foreground' : 'text-muted-foreground'}>{value || 'Select or create...'}</span>
        <ChevronDown className="w-3.5 h-3.5 text-muted-foreground flex-shrink-0" />
      </button>

      {open && (
        <div className="absolute top-full left-0 right-0 mt-1 z-50 bg-card border border-border rounded-xl shadow-xl overflow-hidden">
          {sorted.length === 0 && (
            <div className="px-3 py-2 text-xs text-muted-foreground">No creatives yet — add one below</div>
          )}
          {sorted.map(c => (
            <div
              key={c.id}
              draggable
              onDragStart={e => onDragStart(e, c.id)}
              onDragOver={e => e.preventDefault()}
              onDrop={e => onDrop(e, c.id)}
              className={cn(
                'flex items-center gap-2 px-3 py-2 hover:bg-secondary/50 transition-colors cursor-pointer group',
                value === c.label && 'bg-primary/10'
              )}
              onClick={() => { onChange(c.label); setOpen(false) }}
            >
              <GripVertical className="w-3 h-3 text-muted-foreground/30 cursor-grab flex-shrink-0" />
              <span className="flex-1 text-sm">{c.label}</span>
              <button
                type="button"
                onClick={e => { e.stopPropagation(); deleteCreative(c.id) }}
                className="opacity-0 group-hover:opacity-100 text-muted-foreground/50 hover:text-red-400 transition-all flex-shrink-0"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ))}
          {/* Add new */}
          <div className="border-t border-border/40 px-3 py-2 flex items-center gap-2">
            <input
              value={newLabel}
              onChange={e => setNewLabel(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addCreative() } }}
              placeholder="Add new creative..."
              className="flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground/50 py-0.5"
              onClick={e => e.stopPropagation()}
            />
            <button type="button" onClick={addCreative} className="text-primary hover:text-primary/80 flex-shrink-0">
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

// ─── Rich text notes field (bold / italic / underline + shortcuts) ─────────────

function RichTextField({ value, onChange, placeholder, className }: {
  value: string
  onChange: (html: string) => void
  placeholder?: string
  className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [mention, setMention] = useState<{ query: string; rect: { top: number; left: number } } | null>(null)
  const [mentionIdx, setMentionIdx] = useState(0)
  const [uploading, setUploading] = useState(0)

  // Sync external value → DOM only when it differs and the user isn't typing
  // (keeps the caret stable on input; lets JARVIS-driven updates show through).
  useEffect(() => {
    const el = ref.current
    if (el && el.innerHTML !== value && document.activeElement !== el) {
      el.innerHTML = value || ''
    }
  }, [value])

  function apply(cmd: 'bold' | 'italic' | 'underline') {
    ref.current?.focus()
    document.execCommand(cmd)
    onChange(ref.current?.innerHTML ?? '')
  }

  // ── Inline images: paste / drop / pick → upload → insert <img> at caret ──────
  async function uploadOne(file: File): Promise<string | null> {
    const fd = new FormData()
    fd.append('file', file)
    const res = await fetch('/api/uploads', { method: 'POST', body: fd })
    if (!res.ok) {
      const msg = await res.json().catch(() => ({}))
      toast.error(msg.error || 'Image upload failed')
      return null
    }
    const { url } = await res.json()
    return typeof url === 'string' ? url : null
  }

  async function addFiles(files: File[]) {
    const imgs = files.filter(f => f.type.startsWith('image/'))
    if (!imgs.length) return
    const el = ref.current
    el?.focus()
    // If the caret isn't inside the editor yet, drop images at the end.
    const sel = window.getSelection()
    if (el && (!sel || sel.rangeCount === 0 || !el.contains(sel.anchorNode))) {
      const r = document.createRange()
      r.selectNodeContents(el); r.collapse(false)
      sel?.removeAllRanges(); sel?.addRange(r)
    }
    for (const f of imgs) {
      setUploading(u => u + 1)
      try {
        const url = await uploadOne(f)
        if (url && ref.current) {
          ref.current.focus()
          document.execCommand('insertHTML', false, `<img src="${url}" alt="attachment"><br>`)
          onChange(ref.current.innerHTML)
        }
      } finally {
        setUploading(u => u - 1)
      }
    }
  }

  function onPaste(e: React.ClipboardEvent) {
    const files = e.clipboardData?.files ? Array.from(e.clipboardData.files) : []
    const imgs = files.filter(f => f.type.startsWith('image/'))
    if (imgs.length) { e.preventDefault(); void addFiles(imgs) }
  }

  function onDrop(e: React.DragEvent) {
    const files = e.dataTransfer?.files ? Array.from(e.dataTransfer.files) : []
    const imgs = files.filter(f => f.type.startsWith('image/'))
    if (imgs.length) { e.preventDefault(); void addFiles(imgs) }
  }

  // Detect a "@query" being typed right before the caret.
  function currentMention(): { query: string; node: Text; atIndex: number } | null {
    const sel = window.getSelection()
    if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) return null
    const node = sel.focusNode
    if (!node || node.nodeType !== Node.TEXT_NODE) return null
    const offset = sel.focusOffset
    const before = (node.textContent ?? '').slice(0, offset)
    const m = /(?:^|\s)@(\w*)$/.exec(before)
    if (!m) return null
    return { query: m[1], node: node as Text, atIndex: offset - m[1].length - 1 }
  }

  const matches = mention
    ? USERS.filter(u =>
        u.name.toLowerCase().includes(mention.query.toLowerCase()) ||
        u.id.includes(mention.query.toLowerCase()))
    : []

  function syncMention() {
    const info = currentMention()
    if (!info) { setMention(null); return }
    const rect = window.getSelection()?.getRangeAt(0).getBoundingClientRect()
    setMention({ query: info.query, rect: { top: (rect?.bottom ?? 0) + 4, left: rect?.left ?? 0 } })
    setMentionIdx(0)
  }

  function insertMention(user: typeof USERS[number]) {
    const info = currentMention()
    const el = ref.current
    if (!info || !el) { setMention(null); return }
    const range = document.createRange()
    range.setStart(info.node, info.atIndex)
    range.setEnd(info.node, info.atIndex + 1 + info.query.length)
    range.deleteContents()
    const span = document.createElement('span')
    span.setAttribute('data-mention', user.id)
    span.setAttribute('contenteditable', 'false')
    span.style.color = userColor(user.id)
    span.style.fontWeight = '600'
    span.textContent = '@' + user.name.split(' ')[0]
    range.insertNode(span)
    const space = document.createTextNode(' ')
    span.after(space)
    const sel = window.getSelection()
    const after = document.createRange()
    after.setStartAfter(space); after.collapse(true)
    sel?.removeAllRanges(); sel?.addRange(after)
    onChange(el.innerHTML)
    setMention(null)
    el.focus()
  }

  // ── Markdown input rules (Notion-style) ─────────────────────────────────────
  // Text of the current line up to the caret, flattening whatever block wrappers
  // contentEditable produced (div/p/li/h*) into newlines so we can read "## ".
  function lineBeforeCaret(): string | null {
    const sel = window.getSelection()
    const el = ref.current
    if (!sel || !sel.isCollapsed || sel.rangeCount === 0 || !el || !el.contains(sel.focusNode)) return null
    const pre = sel.getRangeAt(0).cloneRange()
    pre.setStart(el, 0)
    const tmp = document.createElement('div')
    tmp.appendChild(pre.cloneContents())
    const flattened = tmp.innerHTML
      .replace(/<br[^>]*>/gi, '\n')
      .replace(/<\/(div|p|li|h[1-6]|blockquote|pre)>/gi, '\n')
    const dec = document.createElement('textarea')
    dec.innerHTML = flattened.replace(/<[^>]+>/g, '')
    const parts = dec.value.split('\n')
    return parts[parts.length - 1]
  }

  // Delete n chars immediately before the caret (the consumed markdown token).
  function deleteBeforeCaret(n: number) {
    const sel = window.getSelection()
    if (!sel || !sel.isCollapsed) return
    const node = sel.focusNode
    const off = sel.focusOffset
    if (!node || node.nodeType !== Node.TEXT_NODE || off < n) return
    const r = document.createRange()
    r.setStart(node, off - n); r.setEnd(node, off)
    r.deleteContents()
    const c = document.createRange()
    c.setStart(node, off - n); c.collapse(true)
    sel.removeAllRanges(); sel.addRange(c)
  }

  // Wrap a just-closed inline span at the caret: **bold** *italic* `code`.
  function applyInlineRule(): boolean {
    const sel = window.getSelection()
    if (!sel || !sel.isCollapsed) return false
    const node = sel.focusNode
    if (!node || node.nodeType !== Node.TEXT_NODE) return false
    const off = sel.focusOffset
    const before = (node.textContent ?? '').slice(0, off)
    const tries: { re: RegExp; tag: string; d: number }[] = [
      { re: /`([^`]+)`$/, tag: 'code', d: 1 },
      { re: /\*\*([^*]+)\*\*$/, tag: 'strong', d: 2 },
      { re: /__([^_]+)__$/, tag: 'strong', d: 2 },
      { re: /\*([^*\s][^*]*)\*$/, tag: 'em', d: 1 },
      { re: /_([^_\s][^_]*)_$/, tag: 'em', d: 1 },
    ]
    for (const t of tries) {
      const m = t.re.exec(before)
      if (!m) continue
      const content = m[1]
      const spanLen = content.length + t.d * 2
      const r = document.createRange()
      r.setStart(node as Text, off - spanLen); r.setEnd(node as Text, off)
      r.deleteContents()
      const elTag = document.createElement(t.tag)
      elTag.textContent = content
      r.insertNode(elTag)
      const after = document.createRange()
      after.setStartAfter(elTag); after.collapse(true)
      sel.removeAllRanges(); sel.addRange(after)
      return true
    }
    return false
  }

  // Line-start token → block, on space: #/##/### , - / * , 1. , >
  function applyBlockRule(): boolean {
    const line = lineBeforeCaret()
    if (line == null) return false
    const token = line.replace(/^\s+/, '')
    if (!/^(#{1,3}|[-*]|>|\d+\.)$/.test(token)) return false
    deleteBeforeCaret(token.length)
    if (token[0] === '#') document.execCommand('formatBlock', false, 'H' + token.length)
    else if (token === '-' || token === '*') document.execCommand('insertUnorderedList')
    else if (token === '>') document.execCommand('formatBlock', false, 'BLOCKQUOTE')
    else document.execCommand('insertOrderedList')
    return true
  }

  // A lone --- / *** / ___ line → horizontal divider, on Enter.
  function applyDividerRule(): boolean {
    const line = lineBeforeCaret()
    if (line == null) return false
    const t = line.trim()
    if (!/^(-{3,}|\*{3,}|_{3,})$/.test(t)) return false
    deleteBeforeCaret(t.length)
    document.execCommand('insertHorizontalRule')
    return true
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (mention && matches.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setMentionIdx(i => (i + 1) % matches.length); return }
      if (e.key === 'ArrowUp') { e.preventDefault(); setMentionIdx(i => (i - 1 + matches.length) % matches.length); return }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); insertMention(matches[mentionIdx]); return }
      if (e.key === 'Escape') { e.preventDefault(); setMention(null); return }
    }
    if (e.metaKey || e.ctrlKey) {
      const k = e.key.toLowerCase()
      const cmd = k === 'b' ? 'bold' : k === 'i' ? 'italic' : k === 'u' ? 'underline' : null
      if (cmd) { e.preventDefault(); apply(cmd); return }
    }
    // Markdown shortcuts — inline + block on space, divider on Enter.
    if (e.key === ' ' && !e.altKey) {
      if (applyInlineRule()) {
        e.preventDefault()
        document.execCommand('insertText', false, ' ')
        onChange(ref.current?.innerHTML ?? '')
        return
      }
      if (applyBlockRule()) {
        e.preventDefault()
        onChange(ref.current?.innerHTML ?? '')
        return
      }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
      if (applyDividerRule()) {
        e.preventDefault()
        onChange(ref.current?.innerHTML ?? '')
        return
      }
    }
  }

  const isEmpty = richTextToPlain(value) === ''

  return (
    <div>
      <div className="flex items-center gap-1 mb-1.5">
        {([['bold', Bold], ['italic', Italic], ['underline', Underline]] as const).map(([cmd, Icon]) => (
          <button
            key={cmd}
            type="button"
            tabIndex={-1}
            onMouseDown={e => { e.preventDefault(); apply(cmd) }}
            title={`${cmd[0].toUpperCase()}${cmd.slice(1)} (⌘${cmd[0].toUpperCase()})`}
            className="w-7 h-7 flex items-center justify-center rounded-md border border-border/50 text-muted-foreground hover:text-foreground hover:bg-secondary/60 transition-colors"
          >
            <Icon className="w-3.5 h-3.5" />
          </button>
        ))}
        <button
          type="button"
          tabIndex={-1}
          onMouseDown={e => { e.preventDefault(); fileInputRef.current?.click() }}
          title="Add image"
          className="w-7 h-7 flex items-center justify-center rounded-md border border-border/50 text-muted-foreground hover:text-foreground hover:bg-secondary/60 transition-colors"
        >
          <ImageIcon className="w-3.5 h-3.5" />
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={e => { const fs = e.target.files ? Array.from(e.target.files) : []; e.target.value = ''; void addFiles(fs) }}
        />
        <span className="ml-1 text-[10px] text-muted-foreground/50 select-none">Type @ to mention · paste or drop images</span>
        {uploading > 0 && (
          <span className="ml-auto flex items-center gap-1 text-[10px] text-primary">
            <Loader2 className="w-3 h-3 animate-spin" /> Uploading…
          </span>
        )}
      </div>
      <div className="relative">
        {isEmpty && (
          <div className="pointer-events-none absolute left-3 top-2.5 text-sm text-muted-foreground select-none">{placeholder}</div>
        )}
        <div
          ref={ref}
          contentEditable
          suppressContentEditableWarning
          onInput={() => { onChange(ref.current?.innerHTML ?? ''); syncMention() }}
          onKeyUp={syncMention}
          onClick={syncMention}
          onBlur={() => setTimeout(() => setMention(null), 150)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onDrop={onDrop}
          onDragOver={e => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault() }}
          className={cn(
            'bg-secondary/50 border border-border/50 rounded-xl px-3 py-2.5 text-sm leading-relaxed overflow-y-auto focus:outline-none focus:border-primary/50',
            RICH_TEXT_CLASS,
            '[&_img]:max-w-[240px] [&_img]:max-h-[220px] [&_img]:rounded-lg [&_img]:my-1.5 [&_img]:border [&_img]:border-border/40',
            className,
          )}
        />
        {mention && matches.length > 0 && (
          <div
            className="fixed z-[60] w-56 bg-card border border-border rounded-xl shadow-2xl overflow-hidden py-1"
            style={{ top: mention.rect.top, left: mention.rect.left }}
          >
            {matches.map((u, i) => (
              <button
                key={u.id}
                type="button"
                onMouseDown={e => { e.preventDefault(); insertMention(u) }}
                onMouseEnter={() => setMentionIdx(i)}
                className={cn('w-full flex items-center gap-2.5 px-3 py-1.5 text-left text-sm transition-colors',
                  i === mentionIdx ? 'bg-secondary/70' : 'hover:bg-secondary/40')}
              >
                <span className="w-5 h-5 rounded-full flex items-center justify-center text-[9px] font-bold flex-shrink-0"
                  style={{ backgroundColor: userColor(u.id) + '33', color: userColor(u.id) }}>{u.initials}</span>
                <span className="font-medium" style={{ color: userColor(u.id) }}>{u.name.split(' ')[0]}</span>
                <span className="text-xs text-muted-foreground ml-auto truncate">{u.role}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

// ─── EditableLog interface ────────────────────────────────────────────────────

interface EditableLog {
  id: string
  log_type: string
  outcome: string
  summary?: string
  sentiment?: string
  promises_made?: string
  next_step?: string
  followup_date?: string
  created_by?: string
  ad_creative?: string
  trial_notes?: string
  client_id: string
  client?: { id: string; name: string; business_name?: string; stage?: string }
}

interface Props {
  open: boolean
  onClose: () => void
  client?: Client
  editLog?: EditableLog
  onLogged?: () => void
}

// ─── Main Dialog ──────────────────────────────────────────────────────────────

export function LogCallDialog({ open, onClose, client: preselectedClient, editLog, onLogged }: Props) {
  const [clients, setClients] = useState<Client[]>([])
  const [search, setSearch] = useState('')
  const [showDropdown, setShowDropdown] = useState(false)
  const [selectedClient, setSelectedClient] = useState<Client | null>(preselectedClient ?? null)
  const [loading, setLoading] = useState(false)
  const [trialNotesOpen, setTrialNotesOpen] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)

  const [form, setForm] = useState({
    log_type: 'call' as LogType,
    outcome: '' as LogOutcome | '',
    summary: '',
    sentiment: '' as ClientSentiment | '',
    promises_made: '',
    next_step: '',
    followup_date: '',
    followup_time: '',
    created_by: 'Diego',
    ad_creative: '',
    trial_notes: '',
  })

  // Determine effective client stage for trial notes logic
  const effectiveStage = preselectedClient?.stage ?? editLog?.client?.stage ?? selectedClient?.stage ?? ''
  const isTrialStage = TRIAL_STAGES.has(effectiveStage)

  // ─── JARVIS autonomous control ──────────────────────────────────────────────
  // JARVIS drives this dialog directly: selects the client, types into fields
  // character-by-character (fast), and closes it when the log is saved.
  const typeTimersRef = useRef<Map<string, ReturnType<typeof setInterval>>>(new Map())
  const [jarvisField, setJarvisField] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    // Announce to JARVIS that a dialog is live — it re-drives the draft if a
    // voice wizard is in progress.
    window.dispatchEvent(new CustomEvent('jarvis:log-dialog-state', { detail: { open: true } }))

    function animateType(field: string, value: string) {
      const timers = typeTimersRef.current
      const existing = timers.get(field)
      if (existing) clearInterval(existing)
      setJarvisField(field)
      if (!value) {
        setForm(prev => ({ ...prev, [field]: '' }))
        return
      }
      let i = 0
      const timer = setInterval(() => {
        i += 3 // 3 chars / 12ms ≈ 250 chars per second
        setForm(prev => ({ ...prev, [field]: value.slice(0, i) }))
        if (i >= value.length) {
          clearInterval(timer)
          timers.delete(field)
          setTimeout(() => setJarvisField(f => (f === field ? null : f)), 400)
        }
      }, 12)
      timers.set(field, timer)
    }

    function onDrive(e: Event) {
      const { field, value, label, stage } = (e as CustomEvent).detail ?? {}
      if (!field) return
      if (field === 'client') {
        setSelectedClient({ id: value, name: label ?? '', stage: stage ?? '' } as Client)
        setSearch(''); setShowDropdown(false)
        setJarvisField('client')
        setTimeout(() => setJarvisField(f => (f === 'client' ? null : f)), 600)
        return
      }
      if (['summary', 'promises_made', 'next_step', 'trial_notes'].includes(field)) {
        animateType(field, String(value ?? ''))
      } else {
        // selects + dates apply instantly with a highlight flash
        setForm(prev => ({ ...prev, [field]: String(value ?? '') }))
        setJarvisField(field)
        setTimeout(() => setJarvisField(f => (f === field ? null : f)), 600)
      }
    }

    function onJarvisClose(e: Event) {
      const saved = (e as CustomEvent).detail?.saved
      if (saved) toast.success('JARVIS logged the call')
      onClose()
    }

    window.addEventListener('jarvis:drive-log', onDrive)
    window.addEventListener('jarvis:close-log-call', onJarvisClose)
    const timers = typeTimersRef.current
    return () => {
      window.removeEventListener('jarvis:drive-log', onDrive)
      window.removeEventListener('jarvis:close-log-call', onJarvisClose)
      timers.forEach(t => clearInterval(t))
      timers.clear()
      setJarvisField(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const driveGlow = (field: string) =>
    jarvisField === field ? 'ring-2 ring-[#22ccff]/70 shadow-[0_0_12px_rgba(34,204,255,0.35)] transition-shadow' : ''

  useEffect(() => {
    if (open && editLog) {
      setForm({
        log_type: (editLog.log_type as LogType) ?? 'call',
        outcome: (editLog.outcome as LogOutcome) ?? '',
        summary: editLog.summary ?? '',
        sentiment: (editLog.sentiment as ClientSentiment) ?? '',
        promises_made: editLog.promises_made ?? '',
        next_step: editLog.next_step ?? '',
        followup_date: editLog.followup_date ?? '',
        followup_time: (editLog as { followup_time?: string }).followup_time ?? '',
        created_by: editLog.created_by ?? 'Diego',
        ad_creative: editLog.ad_creative ?? '',
        trial_notes: editLog.trial_notes ?? '',
      })
      setTrialNotesOpen(TRIAL_STAGES.has(editLog.client?.stage ?? ''))
    }
    if (open && !editLog) {
      setTrialNotesOpen(isTrialStage)
      setForm(prev => ({ ...prev, created_by: getActiveUser() }))
    }
    if (open && !preselectedClient && !editLog) {
      fetch('/api/clients').then(r => r.json()).then(d => setClients(Array.isArray(d) ? d : [])).catch(() => {})
    }
    if (open) {
      setSelectedClient(preselectedClient ?? null)
      setSearch('')
    }
  }, [open, preselectedClient, editLog, isTrialStage])

  // When selected client changes, update trial notes expand
  useEffect(() => {
    if (open && !editLog) {
      setTrialNotesOpen(TRIAL_STAGES.has(selectedClient?.stage ?? preselectedClient?.stage ?? ''))
    }
  }, [selectedClient, preselectedClient, open, editLog])

  useEffect(() => {
    if (!open) {
      setForm({ log_type: 'call', outcome: '', summary: '', sentiment: '', promises_made: '', next_step: '', followup_date: '', followup_time: '', created_by: 'Diego', ad_creative: '', trial_notes: '' })
      setSearch(''); setShowDropdown(false); setTrialNotesOpen(false)
    }
  }, [open])

  function set(field: string, value: string) {
    setForm(prev => ({ ...prev, [field]: value }))
  }

  const filtered = clients.filter(c =>
    c.name.toLowerCase().includes(search.toLowerCase()) ||
    (c.business_name ?? '').toLowerCase().includes(search.toLowerCase())
  ).slice(0, 12)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!richTextToPlain(form.summary)) return toast.error('Summary / Notes is required')
    const clientId = editLog?.client_id ?? selectedClient?.id ?? preselectedClient?.id
    if (!clientId) return toast.error('Select a client')
    setLoading(true)
    try {
      const payload: Record<string, unknown> = {
        ...form,
        client_id: clientId,
        sentiment: form.sentiment || undefined,
        ad_creative: form.ad_creative || undefined,
        trial_notes: form.trial_notes || undefined,
        // Only include followup_date if set — don't overwrite existing
        followup_date: form.followup_date || undefined,
      }
      if (editLog) {
        const res = await fetch(`/api/communication-logs/${editLog.id}`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
        })
        if (!res.ok) throw new Error('Failed to update')
        toast.success('Entry updated')
      } else {
        const res = await fetch('/api/communication-logs', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
        })
        if (!res.ok) throw new Error('Failed to log')
        toast.success('Call logged')
      }
      onLogged?.()
      onClose()
    } catch (err) {
      toast.error(String(err))
    } finally {
      setLoading(false)
    }
  }

  const displayName = editLog?.client?.name ?? preselectedClient?.name ?? selectedClient?.name

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="w-[90vw] max-w-4xl max-h-[92vh] overflow-y-auto bg-card border-border p-0">
        <DialogHeader className="px-6 pt-6 pb-4 border-b border-border/40">
          <DialogTitle className="text-xl">{editLog ? 'Edit Entry' : 'Log Call / Contact'}</DialogTitle>
        </DialogHeader>

        <form
          onSubmit={handleSubmit}
          onKeyDown={(e) => {
            // Cmd/Ctrl+Enter saves the log from anywhere in the form (incl. the notes box).
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault()
              if (!loading) handleSubmit(e)
            }
          }}
          className="p-6"
        >
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">

            {/* ── LEFT COLUMN ───────────────────────────────────────── */}
            <div className="space-y-5">

              {/* Client */}
              {(preselectedClient || editLog) ? (
                <div className="bg-secondary/40 rounded-xl px-4 py-3 text-sm flex items-center gap-2">
                  {effectiveStage && (
                    <span className={cn('w-2 h-2 rounded-full flex-shrink-0', stageDotColor(effectiveStage))} />
                  )}
                  <span>
                    {editLog ? 'Editing entry for' : 'Logging for'}{' '}
                    <span className="font-semibold text-foreground">{displayName}</span>
                    {(preselectedClient?.business_name || editLog?.client?.business_name) && (
                      <span className="text-muted-foreground"> · {preselectedClient?.business_name ?? editLog?.client?.business_name}</span>
                    )}
                  </span>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <Label className="text-sm font-medium">Client</Label>
                  <div className="relative">
                    <div
                      className={cn('flex items-center gap-2 bg-secondary/50 border border-border rounded-xl px-3 h-11 cursor-text', showDropdown && 'border-primary/50', driveGlow('client'))}
                      onClick={() => { setShowDropdown(true); setTimeout(() => searchRef.current?.focus(), 50) }}
                    >
                      {selectedClient && !showDropdown ? (
                        <div className="flex-1 flex items-center gap-2">
                          <span className={cn('w-2 h-2 rounded-full flex-shrink-0', stageDotColor(selectedClient.stage))} />
                          <span className="text-sm font-medium">{selectedClient.name}</span>
                          <button type="button" onClick={e => { e.stopPropagation(); setSelectedClient(null); setSearch('') }} className="ml-auto text-muted-foreground hover:text-foreground">
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <>
                          <Search className="w-4 h-4 text-muted-foreground flex-shrink-0" />
                          <input
                            ref={searchRef}
                            value={search}
                            onChange={e => setSearch(e.target.value)}
                            onFocus={() => setShowDropdown(true)}
                            onBlur={() => setTimeout(() => setShowDropdown(false), 150)}
                            placeholder="Search clients..."
                            className="flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
                          />
                        </>
                      )}
                    </div>
                    {showDropdown && filtered.length > 0 && (
                      <div className="absolute top-full left-0 right-0 mt-1 z-50 bg-card border border-border rounded-xl shadow-xl overflow-hidden max-h-60 overflow-y-auto">
                        {filtered.map(c => (
                          <button
                            key={c.id}
                            type="button"
                            className="w-full text-left px-4 py-2.5 hover:bg-secondary/60 transition-colors flex items-center gap-2"
                            onMouseDown={() => { setSelectedClient(c); setSearch(''); setShowDropdown(false) }}
                          >
                            <span className={cn('w-2 h-2 rounded-full flex-shrink-0', stageDotColor(c.stage))} />
                            <span className="text-sm font-medium">{c.name}</span>
                            {c.business_name && <span className="text-xs text-muted-foreground ml-auto">{c.business_name}</span>}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Type + Outcome */}
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-sm font-medium">Type</Label>
                  <Select value={form.log_type} onValueChange={v => v && set('log_type', v)}>
                    <SelectTrigger className={cn('bg-secondary/50 h-10 text-sm', driveGlow('log_type'))}>
                      <span>{LOG_TYPE_LABELS[form.log_type] ?? form.log_type}</span>
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(LOG_TYPE_LABELS).map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-sm font-medium">Outcome <span className="text-muted-foreground/50 font-normal text-xs">(optional)</span></Label>
                  <Select value={form.outcome || 'none'} onValueChange={(v: string | null) => set('outcome', !v || v === 'none' ? '' : v)}>
                    <SelectTrigger className={cn('bg-secondary/50 h-10 text-sm', driveGlow('outcome'))}>
                      <span className={form.outcome ? undefined : 'text-muted-foreground'}>
                        {form.outcome ? (OUTCOME_LABELS[form.outcome as LogOutcome] ?? form.outcome) : 'Select outcome...'}
                      </span>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none"><span className="text-muted-foreground">None</span></SelectItem>
                      {Object.entries(OUTCOME_LABELS).map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {/* Summary — always visible, required */}
              <div className="space-y-1.5">
                <Label className="text-sm font-medium">
                  Summary / Notes <span className="text-primary text-xs ml-1">*</span>
                </Label>
                <RichTextField
                  value={form.summary}
                  onChange={v => set('summary', v)}
                  placeholder="What happened? What did they say? Key points..."
                  className={cn('min-h-[260px]', driveGlow('summary'))}
                />
              </div>

              {/* Ad Creative */}
              <div className="space-y-1.5">
                <Label className="text-sm font-medium">Ad Creative <span className="text-muted-foreground/50 font-normal text-xs">(optional)</span></Label>
                <AdCreativeSelect value={form.ad_creative} onChange={v => set('ad_creative', v)} />
              </div>
            </div>

            {/* ── RIGHT COLUMN ──────────────────────────────────────── */}
            <div className="space-y-5">

              {/* Sentiment */}
              <div className="space-y-1.5">
                <Label className="text-sm font-medium">Client Sentiment <span className="text-muted-foreground/50 font-normal text-xs">(optional)</span></Label>
                <Select value={form.sentiment} onValueChange={v => v && set('sentiment', v)}>
                  <SelectTrigger className={cn('bg-secondary/50 h-10 text-sm', driveGlow('sentiment'))}>
                    <span className={form.sentiment ? undefined : 'text-muted-foreground'}>
                      {form.sentiment ? (SENTIMENT_LABELS[form.sentiment] ?? form.sentiment) : 'Mood...'}
                    </span>
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(SENTIMENT_LABELS).map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>

              {/* Follow-Up Date + Time */}
              <div className="space-y-1.5">
                <Label className="text-sm font-medium">Follow-Up Date <span className="text-muted-foreground/50 font-normal text-xs">(optional)</span></Label>
                <div className={cn('rounded-xl', driveGlow('followup_date'))}>
                  <InlineCalendar value={form.followup_date} onChange={v => set('followup_date', v)} />
                </div>
                {form.followup_date && (
                  <div className="space-y-1 pt-1">
                    <Label className="text-xs text-muted-foreground">Time (optional)</Label>
                    <TimePicker value={form.followup_time} onChange={v => set('followup_time', v)} />
                  </div>
                )}
              </div>

              {/* Action Item */}
              <div className="space-y-1.5">
                <Label className="text-sm font-medium">Action Item <span className="text-muted-foreground/50 font-normal text-xs">(optional)</span></Label>
                <Input value={form.promises_made} onChange={e => set('promises_made', e.target.value)} placeholder="What was promised / needs to happen?" className={cn('bg-secondary/50 h-10 text-sm', driveGlow('promises_made'))} />
              </div>
            </div>
          </div>

          {/* Footer */}
          <div className="flex items-center justify-between mt-6 pt-5 border-t border-border/40">
            <span className="flex items-center gap-2 text-xs text-muted-foreground">
              <AuthorBadge createdBy={form.created_by} size="sm" /> {form.created_by}
            </span>
            <div className="flex gap-3">
              <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
              <Button type="submit" disabled={loading} className="px-8">
                {loading ? 'Saving...' : editLog ? 'Save Changes' : 'Log Contact'}
              </Button>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
