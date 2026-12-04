'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Check, Loader2, Heart, Search, AlertTriangle, Target, TrendingUp } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { Client } from '@/types'

// ─── Intro-call discovery script ────────────────────────────────────────────────
// Fill-in-the-blank worksheet Diego works through on the intro call. Sections map
// to the Connection → Situation → Problem → Solution sales framework. Each field
// is a free-text answer saved onto client.discovery_profile (keyed by `id`).

type Field = { id: string; label: string; hint?: string; rows?: number }
type Section = { key: string; title: string; blurb: string; icon: React.ReactNode; accent: string; fields: Field[] }
type Call = { key: string; title: string; subtitle: string; sections: Section[] }

const CALLS: Call[] = [
  {
    key: 'call1',
    title: 'Call 1 — Intro Call',
    subtitle: 'Connection → Situation → Problem → Solution',
    sections: [
      {
        key: 'connection',
        title: 'Connection',
        blurb: 'Introduce yourself and build rapport.',
        icon: <Heart className="w-4 h-4" />,
        accent: 'text-rose-300',
        fields: [
          { id: 'connection_notes', label: 'Connection & rapport', hint: 'Who they are, common ground, how the call opened.', rows: 3 },
        ],
      },
      {
        key: 'situation',
        title: 'Situation',
        blurb: 'Previous-situation questions — refer back to the CZA notes.',
        icon: <Search className="w-4 h-4" />,
        accent: 'text-sky-300',
        fields: [
          { id: 'prev_growth', label: 'What were they doing previously to grow the business?' },
          { id: 'prev_income', label: 'How much were they making?' },
          { id: 'prev_duration', label: 'How long had they been doing that?' },
        ],
      },
      {
        key: 'problem',
        title: 'Problem',
        blurb: 'Problem-awareness questions — probe for specifics.',
        icon: <AlertTriangle className="w-4 h-4" />,
        accent: 'text-amber-300',
        fields: [
          { id: 'liked_previous', label: 'How did they like what they were doing?' },
          { id: 'impacts', label: 'What impact did doing it that way have on their business and life?', hint: 'Probe into answers and get specifics.', rows: 4 },
        ],
      },
      {
        key: 'solution',
        title: 'Solution',
        blurb: 'Goals, intrinsic motivation, and what they want in a provider.',
        icon: <Target className="w-4 h-4" />,
        accent: 'text-emerald-300',
        fields: [
          { id: 'goals', label: 'What are their goals with the business?' },
          { id: 'why_detailing', label: 'Why detailing in the first place?', hint: 'Intrinsic motivations.' },
          { id: 'future_pace', label: "When you've achieved [goal], what does that look like?", hint: 'Future-pace success: What are you going to do? How does it feel? How’s your energy?', rows: 4 },
          { id: 'provider_criteria', label: 'What are you specifically looking for in a service provider / company?', hint: 'Communication, speed, results, ROI?', rows: 3 },
        ],
      },
    ],
  },
  {
    key: 'call2',
    title: 'Call 2 — Trial Review & Close',
    subtitle: 'Review the trial results and tie them back to their goal.',
    sections: [
      {
        key: 'trial_review',
        title: 'Trial Review',
        blurb: 'Walk the numbers, pace them out, and gauge conviction.',
        icon: <TrendingUp className="w-4 h-4" />,
        accent: 'text-violet-300',
        fields: [
          { id: 'trial_earnings', label: 'How much did you make over the trial?' },
          { id: 'projected_monthly', label: 'Pacing that out to projected monthly revenue', hint: 'Extrapolate the trial results to a monthly number.' },
          { id: 'goal_relation', label: 'Relating it back to their previously stated goal', hint: 'Reference the goal captured on Call 1.' },
          { id: 'system_feeling', label: 'How do you actually feel about our system?', rows: 3 },
          { id: 'confidence_close', label: 'Do you feel that with our system and our help we can actually get you to [goal]?', hint: 'If they say yes, probe into why.', rows: 4 },
        ],
      },
    ],
  },
]

const ALL_FIELD_IDS = CALLS.flatMap(c => c.sections.flatMap(s => s.fields.map(f => f.id)))

// Textarea that grows to fit its content (no inner scrollbar) and never shrinks
// below `minRows`. Re-measures whenever the value changes — including the first
// render, so pre-filled answers open at full height.
function AutoTextarea({ value, minRows, className, ...rest }: {
  value: string
  minRows: number
  className?: string
} & Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'rows'>) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    // px padding (py-2 = 8px top + 8px bottom) + ~20px per line of text-sm.
    const minH = 16 + minRows * 20
    el.style.height = 'auto'
    el.style.height = `${Math.max(el.scrollHeight, minH)}px`
  }, [value, minRows])
  return <textarea ref={ref} value={value} rows={minRows} className={className} {...rest} />
}

export function DiscoveryProfilePanel({ client, onSaved, readOnly }: {
  client: Client
  onSaved?: (updated: Client) => void
  readOnly?: boolean
}) {
  const initial = useMemo(() => {
    const base: Record<string, string> = {}
    for (const id of ALL_FIELD_IDS) base[id] = client.discovery_profile?.[id] ?? ''
    return base
  }, [client.discovery_profile])

  const [draft, setDraft] = useState<Record<string, string>>(initial)
  const [saving, setSaving] = useState(false)

  const dirty = ALL_FIELD_IDS.some(id => (draft[id] ?? '') !== (initial[id] ?? ''))
  const filledCount = ALL_FIELD_IDS.filter(id => (draft[id] ?? '').trim() !== '').length

  function set(id: string, value: string) { setDraft(d => ({ ...d, [id]: value })) }

  async function save() {
    if (!dirty || saving) return
    setSaving(true)
    // Strip empty answers so the stored blob stays lean.
    const payload: Record<string, string> = {}
    for (const id of ALL_FIELD_IDS) { const v = (draft[id] ?? '').trim(); if (v) payload[id] = v }
    try {
      const res = await fetch(`/api/clients/${client.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ discovery_profile: payload }),
      })
      if (!res.ok) throw new Error()
      const updated = await res.json()
      onSaved?.(updated)
      toast.success('Discovery saved')
    } catch {
      toast.error('Failed to save')
    } finally {
      setSaving(false)
    }
  }

  const inputClass = 'w-full rounded-lg bg-secondary/40 border border-border/50 px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground/40 outline-none focus:border-primary/40 resize-none overflow-hidden disabled:opacity-60'

  return (
    <div className="space-y-4">
      {/* Header / progress + save */}
      <div className="flex items-center justify-between gap-3 bg-card border border-border rounded-xl px-4 py-3 sticky top-2 z-10 backdrop-blur">
        <div>
          <div className="text-sm font-semibold">Sales Discovery</div>
          <div className="text-[11px] text-muted-foreground">{filledCount} of {ALL_FIELD_IDS.length} answered · Intro Call + Trial Review</div>
        </div>
        {!readOnly && (
          <button
            onClick={save}
            disabled={!dirty || saving}
            className={cn(
              'flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-sm font-medium transition-colors',
              dirty ? 'bg-primary text-primary-foreground hover:bg-primary/90' : 'bg-secondary/60 text-muted-foreground',
            )}
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : dirty ? null : <Check className="w-3.5 h-3.5" />}
            {saving ? 'Saving…' : dirty ? 'Save' : 'Saved'}
          </button>
        )}
      </div>

      {CALLS.map(call => (
        <div key={call.key} className="space-y-4">
          {/* Call divider */}
          <div className="flex items-center gap-3 pt-2">
            <div className="h-px flex-1 bg-border/60" />
            <div className="text-center">
              <div className="text-xs font-bold uppercase tracking-wider text-foreground/80">{call.title}</div>
              <div className="text-[11px] text-muted-foreground">{call.subtitle}</div>
            </div>
            <div className="h-px flex-1 bg-border/60" />
          </div>

          {call.sections.map(section => (
            <div key={section.key} className="bg-card border border-border rounded-xl p-4 space-y-3">
              <div className="flex items-center gap-2">
                <span className={section.accent}>{section.icon}</span>
                <div>
                  <div className="text-sm font-semibold leading-tight">{section.title}</div>
                  <div className="text-[11px] text-muted-foreground">{section.blurb}</div>
                </div>
              </div>
              <div className="space-y-3">
                {section.fields.map(field => (
                  <div key={field.id}>
                    <label className="text-xs font-medium text-foreground/80 block mb-1">{field.label}</label>
                    {field.hint && <div className="text-[11px] text-muted-foreground/60 mb-1">{field.hint}</div>}
                    <AutoTextarea
                      value={draft[field.id] ?? ''}
                      onChange={e => set(field.id, e.target.value)}
                      onBlur={save}
                      disabled={readOnly}
                      minRows={field.rows ?? 2}
                      placeholder="…"
                      className={inputClass}
                    />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}
