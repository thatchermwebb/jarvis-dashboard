'use client'

import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { Suspense } from 'react'
import { ChevronDown, ChevronUp, ExternalLink, Pencil, Trash2, ChevronLeft, ChevronRight, LayoutList, CalendarDays, ArrowUpDown, History, X, CheckSquare, Columns3, Filter, Check, Search } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { CallQueueCard, type PaymentDueFlag, type PaymentDueInfo } from '@/components/call-queue/CallQueueCard'
import { LogCallDialog } from '@/components/clients/LogCallDialog'
import { ScheduleCallDialog } from '@/components/clients/ScheduleCallDialog'
import { AuthorBadge } from '@/components/ui/author-badge'
import { RichText, richTextToPlain } from '@/components/ui/rich-text'
import { cn, timeAgo, localToday, daysUntil, formatCurrency, formatDate } from '@/lib/utils'
import { calculatePriorityScore, priorityBin, binRank, type PaymentDueState } from '@/lib/scoring'
import type { Client } from '@/types'

// ─── Constants ────────────────────────────────────────────────────────────────

const OUTCOME_CONFIG: Record<string, { label: string; color: string }> = {
  answered:       { label: 'Answered',       color: 'text-emerald-400' },
  voicemail:      { label: 'Left VM',        color: 'text-yellow-400' },
  texted:         { label: 'Texted',         color: 'text-blue-400' },
  no_answer:      { label: 'No Answer',      color: 'text-muted-foreground' },
  meeting_booked: { label: 'Meeting Booked', color: 'text-violet-400' },
}

const TYPE_ICON: Record<string, string> = {
  call: '📞', text: '💬', voicemail: '📬', meeting: '📅', note: '📝', email: '✉️',
}

const CAL_MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December']
const CAL_DAYS = ['Su','Mo','Tu','We','Th','Fr','Sa']

type QueueTab = 'today' | 'tomorrow' | 'this_week' | 'all'
type ViewMode = 'queue' | 'board' | 'calendar' | 'log'
type SortMode = 'priority' | 'due_date'
type OwnerFilter = 'mine' | 'thatcher' | 'trepp' | 'all'

// Status (stage) filter for the queue — grouped the way the book is usually
// talked about. "All statuses" is the default (no filtering).
// Mirrors the Clients list taxonomy + colors so every client status is
// selectable here and the dots match the rest of the app.
type StatusKey =
  | 'active'
  | 'trial_complete'
  | 'trial_active'
  | 'trial_pending'
  | 'onboarding'
  | 'onboarding_2'
  | 'overdue'
  | 'paused'
  | 'churned'
  | 'dnc'
const STATUS_GROUPS: Record<StatusKey, Set<string>> = {
  active: new Set(['active_client', 'won_back']),
  trial_complete: new Set(['trial_concluded']),
  trial_active: new Set(['free_trial', 'trial_ending_soon']),
  trial_pending: new Set(['free_trial_pending']),
  onboarding: new Set(['onboarding']),
  onboarding_2: new Set(['onboarding_stage_2']),
  overdue: new Set(['overdue', 'payment_issue', 'churn_risk']),
  paused: new Set(['paused']),
  churned: new Set(['churned', 'free_trial_lost']),
  dnc: new Set(['do_not_contact']),
}
const STATUS_FILTERS: { key: StatusKey; label: string; dot: string }[] = [
  { key: 'active',         label: 'Active',                dot: 'bg-emerald-500' },
  { key: 'trial_complete', label: 'Free Trial (Complete)', dot: 'bg-teal-500'    },
  { key: 'trial_active',   label: 'Free Trial (Active)',   dot: 'bg-violet-500'  },
  { key: 'trial_pending',  label: 'Free Trial (Pending)',  dot: 'bg-amber-500'   },
  { key: 'onboarding',     label: 'Onboarding',            dot: 'bg-blue-500'    },
  { key: 'onboarding_2',   label: 'Onboarding Stage 2',    dot: 'bg-indigo-500'  },
  { key: 'overdue',        label: 'Overdue',               dot: 'bg-red-500'     },
  { key: 'paused',         label: 'Paused',                dot: 'bg-slate-500'   },
  { key: 'churned',        label: 'Churned / Lost',        dot: 'bg-muted-foreground' },
  { key: 'dnc',            label: 'Do Not Contact',        dot: 'bg-zinc-500'    },
]
// Multi-select: an empty selection means "all statuses" (no filtering);
// otherwise a client matches if its stage falls in ANY of the picked groups.
function matchesStatus(stage: string, selected: StatusKey[]): boolean {
  return selected.length === 0 || selected.some(k => STATUS_GROUPS[k].has(stage))
}

// ─── Call-list ownership ────────────────────────────────────────────────────────
// Who owns a client's calls by default. Flags are explicit overrides; absent
// those, ACTIVE clients route to Trepp and everyone else (trials, onboarding,
// completed trials, and all other stages) routes to Diego. Overrides, highest
// priority first: `diego_needed` pulls any client (even an active one) onto
// Diego's list regardless of stage; `thatcher_needed` sends it to Thatcher;
// `trepp_needed`/`va_needed` throws any client (e.g. a trial) onto Trepp's list.
const ACTIVE_STAGES = new Set(['active_client', 'won_back'])
type CallOwner = 'diego' | 'thatcher' | 'trepp'
function callOwner(c: Client): CallOwner {
  if (c.diego_needed) return 'diego'
  if (c.thatcher_needed) return 'thatcher'
  if (c.trepp_needed || c.va_needed) return 'trepp'
  return ACTIVE_STAGES.has(c.stage) ? 'trepp' : 'diego'
}

// Persist the picked statuses so the filter survives reloads / navigation.
const STATUS_FILTER_KEY = 'cza-calls-status-filter'
function loadStatusFilter(): StatusKey[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(STATUS_FILTER_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((k): k is StatusKey => k in STATUS_GROUPS)
  } catch {
    return []
  }
}

// Human labels for the payment-due badge on call cards
const PAYMENT_TYPE_LABEL: Record<string, string> = {
  retainer_monthly: 'Retainer (Monthly)',
  retainer_quarterly: 'Retainer (Quarterly)',
  retainer_biweekly: 'Retainer (Bi-weekly)',
  retainer_weekly: 'Retainer (Weekly)',
  deposit: 'Deposit',
  remaining_balance: 'Remaining Balance',
  one_time: 'One-Time',
  partial_payment: 'Partial Payment',
  rev_share: 'Rev-Share',
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function offsetStr(days: number): string {
  const [y, m, d] = localToday().split('-').map(Number)
  const ms = Date.UTC(y, m - 1, d) + days * 86_400_000
  const dt = new Date(ms)
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`
}

function stageDotColor(stage: string): string {
  if (stage === 'active_client' || stage === 'won_back') return 'bg-emerald-400'
  if (stage === 'free_trial' || stage === 'trial_ending_soon') return 'bg-violet-400'
  if (stage === 'free_trial_pending') return 'bg-amber-400'
  if (stage === 'overdue' || stage === 'churn_risk' || stage === 'payment_issue') return 'bg-red-400'
  if (stage === 'paused') return 'bg-slate-400'
  return 'bg-muted-foreground/40'
}

// ─── Calendar View ────────────────────────────────────────────────────────────

function stagePlainText(stage: string) {
  const map: Record<string, string> = {
    active_client: 'Active', won_back: 'Won Back', free_trial: 'Free Trial',
    trial_ending_soon: 'Trial Ending', free_trial_pending: 'Trial Pending',
    overdue: 'Overdue', churn_risk: 'Churn Risk', payment_issue: 'Payment Issue',
    paused: 'Paused', onboarding: 'Onboarding',
  }
  return map[stage] ?? stage
}

function DayPopup({ day, year, month, clients, onClose }: {
  day: number; year: number; month: number; clients: Client[]; onClose: () => void
}) {
  const router = useRouter()
  const label = new Date(year, month, day).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })
  const todayLocal = localToday()
  const dateStr = `${year}-${String(month + 1).padStart(2,'0')}-${String(day).padStart(2,'0')}`
  const isOverdue = dateStr < todayLocal
  const isToday = dateStr === todayLocal

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="absolute inset-0 bg-black/50" />
      <div
        className="relative bg-card border border-border rounded-2xl shadow-2xl w-full max-w-sm overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-border/40">
          <div>
            <div className="text-sm font-semibold">{label}</div>
            <div className="text-xs text-muted-foreground mt-0.5">
              {clients.length} {clients.length === 1 ? 'follow-up' : 'follow-ups'}
              {isOverdue && <span className="ml-2 text-red-400">· Overdue</span>}
              {isToday && <span className="ml-2 text-amber-400">· Today</span>}
            </div>
          </div>
          <button onClick={onClose} className="text-muted-foreground hover:text-foreground transition-colors p-1 rounded-lg hover:bg-secondary/50">
            <X className="w-4 h-4" />
          </button>
        </div>
        {/* Client list */}
        <div className="divide-y divide-border/30 max-h-[60vh] overflow-y-auto">
          {clients.map(c => (
            <button
              key={c.id}
              onClick={() => { router.push(`/clients/${c.id}`); onClose() }} data-href={`/clients/${c.id}`}
              className="w-full text-left px-5 py-3.5 hover:bg-secondary/30 transition-colors flex items-center gap-3"
            >
              <span className={cn('w-2 h-2 rounded-full flex-shrink-0', stageDotColor(c.stage))} />
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium truncate">{c.name}</div>
                {c.business_name && <div className="text-xs text-muted-foreground truncate">{c.business_name}</div>}
              </div>
              <div className="flex items-center gap-2 flex-shrink-0">
                <span className="text-[10px] text-muted-foreground/60">{stagePlainText(c.stage)}</span>
                {c.priority_score != null && (
                  <span className="text-[10px] font-mono text-muted-foreground/40">{c.priority_score}</span>
                )}
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

function QueueCalendarView({ clients }: { clients: Client[] }) {
  const today = new Date(); today.setHours(0,0,0,0)
  const [viewYear, setViewYear] = useState(today.getFullYear())
  const [viewMonth, setViewMonth] = useState(today.getMonth())
  const [popupDay, setPopupDay] = useState<number | null>(null)

  const firstDay = new Date(viewYear, viewMonth, 1).getDay()
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate()
  const cells: (number | null)[] = [...Array(firstDay).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)]
  while (cells.length % 7 !== 0) cells.push(null)

  const byDay: Record<string, Client[]> = {}
  clients.forEach(c => {
    if (c.next_followup_date) {
      const [y, m, d] = c.next_followup_date.split('-').map(Number)
      if (y === viewYear && m === viewMonth + 1) {
        const k = String(d)
        if (!byDay[k]) byDay[k] = []
        byDay[k].push(c)
      }
    }
  })

  function prevMonth() {
    if (viewMonth === 0) { setViewYear(y => y - 1); setViewMonth(11) }
    else setViewMonth(m => m - 1)
  }
  function nextMonth() {
    if (viewMonth === 11) { setViewYear(y => y + 1); setViewMonth(0) }
    else setViewMonth(m => m + 1)
  }

  const todayLocal = new Date(); todayLocal.setHours(0,0,0,0)
  const popupClients = popupDay ? (byDay[String(popupDay)] ?? []) : []

  return (
    <>
      <div className="bg-card border border-border rounded-xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-border/40">
          <button onClick={prevMonth} className="p-1.5 rounded-lg hover:bg-secondary/50 text-muted-foreground hover:text-foreground transition-colors">
            <ChevronLeft className="w-4 h-4" />
          </button>
          <h3 className="text-sm font-semibold">{CAL_MONTHS[viewMonth]} {viewYear}</h3>
          <button onClick={nextMonth} className="p-1.5 rounded-lg hover:bg-secondary/50 text-muted-foreground hover:text-foreground transition-colors">
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
        {/* Day headers */}
        <div className="grid grid-cols-7 border-b border-border/40">
          {CAL_DAYS.map(d => (
            <div key={d} className="py-2 text-center text-[10px] font-semibold text-muted-foreground/50 uppercase">{d}</div>
          ))}
        </div>
        {/* Day grid */}
        <div className="grid grid-cols-7">
          {cells.map((day, idx) => {
            if (!day) return <div key={`e-${idx}`} className="border-b border-r border-border/20 min-h-[80px]" />
            const cellDate = new Date(viewYear, viewMonth, day); cellDate.setHours(0,0,0,0)
            const isToday = cellDate.getTime() === todayLocal.getTime()
            const isPast = cellDate < todayLocal
            const clientsHere = byDay[String(day)] ?? []
            const hasClients = clientsHere.length > 0
            return (
              <div
                key={`d-${idx}`}
                onClick={() => hasClients && setPopupDay(day)}
                className={cn(
                  'border-b border-r border-border/20 min-h-[80px] p-1.5 transition-colors',
                  isToday && 'bg-primary/5',
                  isPast && !isToday && 'opacity-50',
                  hasClients && 'cursor-pointer hover:bg-secondary/20'
                )}
              >
                <div className={cn(
                  'text-xs font-medium mb-1 w-5 h-5 flex items-center justify-center rounded-full',
                  isToday ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'
                )}>
                  {day}
                </div>
                <div className="space-y-0.5">
                  {clientsHere.slice(0, 3).map(c => (
                    <div
                      key={c.id}
                      className="w-full text-left flex items-center gap-1 bg-secondary/50 rounded px-1.5 py-0.5"
                    >
                      <span className={cn('w-1.5 h-1.5 rounded-full flex-shrink-0', stageDotColor(c.stage))} />
                      <span className="text-[10px] text-foreground/80 truncate">{c.name}</span>
                    </div>
                  ))}
                  {clientsHere.length > 3 && (
                    <div className="text-[9px] text-muted-foreground/50 pl-1">+{clientsHere.length - 3} more</div>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {popupDay && (
        <DayPopup
          day={popupDay}
          year={viewYear}
          month={viewMonth}
          clients={popupClients}
          onClose={() => setPopupDay(null)}
        />
      )}
    </>
  )
}

// ─── Log entry types ──────────────────────────────────────────────────────────

interface CommunicationLog {
  id: string
  created_at: string
  client_id: string
  log_type: string
  outcome: string
  summary: string
  sentiment: string
  promises_made: string
  objections: string
  next_step: string
  followup_date: string
  created_by: string
  ad_creative?: string
  trial_notes?: string
  client?: { id: string; name: string; business_name?: string; stage?: string }
}

// ─── Board view (tier columns) ──────────────────────────────────────────────

const BOARD_COLS = [
  { key: 'upcoming',   title: 'Upcoming Payments', accent: 'text-amber-300',   bar: 'bg-amber-500/70' },
  { key: 'churn',      title: 'Churn Risks',       accent: 'text-red-300',     bar: 'bg-red-500/70' },
  { key: 'onboarding', title: 'Onboarding',        accent: 'text-blue-300',    bar: 'bg-blue-500/70' },
  { key: 'trials',     title: 'Trials',            accent: 'text-cyan-300',    bar: 'bg-cyan-500/70' },
  { key: 'active',     title: 'Active Clients',    accent: 'text-emerald-300', bar: 'bg-emerald-500/70' },
  { key: 'pif',        title: 'Active on PIF',     accent: 'text-violet-300',  bar: 'bg-violet-500/70' },
  { key: 'overdue',    title: 'Overdue',           accent: 'text-red-400',     bar: 'bg-red-600/80' },
] as const

const shortDate = (d?: string) => (d ? formatDate(d).replace(/,?\s*\d{4}$/, '') : '')

function boardMeta(col: string, c: Client, pay?: { dueDate: string; amount: number }): React.ReactNode {
  if (col === 'upcoming' && pay) {
    return <span className="text-amber-300">{formatCurrency(pay.amount)} · due {shortDate(pay.dueDate)}</span>
  }
  if (col === 'overdue' && pay) {
    const d = daysUntil(pay.dueDate)
    const late = d != null && d < 0 ? ` · ${-d}d late` : ''
    return <span className="text-red-400">{formatCurrency(pay.amount)} · overdue {shortDate(pay.dueDate)}{late}</span>
  }
  if (col === 'churn') return <span className="text-red-400">Churn risk {c.churn_risk_score}</span>
  if (col === 'trials') {
    const d = c.trial_end ? daysUntil(c.trial_end) : null
    if (d != null) return <span className={cn(d <= 0 ? 'text-red-400' : d <= 3 ? 'text-amber-400' : 'text-cyan-300')}>{d <= 0 ? 'Trial ended' : `Trial ends in ${d}d`}</span>
  }
  if (c.last_contact_date) return <span className="text-muted-foreground/60">Last contact {timeAgo(c.last_contact_date)}</span>
  return null
}

function BoardColumn({ title, accent, bar, count, collapsed, onToggle, children }: {
  title: string; accent: string; bar: string; count: number; collapsed: boolean; onToggle: () => void; children: React.ReactNode
}) {
  if (collapsed) {
    return (
      <button
        onClick={onToggle}
        className="flex-shrink-0 w-11 h-64 rounded-xl border border-border/50 bg-card/60 hover:bg-secondary/30 transition-colors flex flex-col items-center gap-2 pt-3"
        title={`Expand ${title}`}
      >
        <span className={cn('w-1.5 h-1.5 rounded-full', bar)} />
        <span className="text-[10px] font-semibold text-muted-foreground">{count}</span>
        <span className={cn('text-xs font-medium [writing-mode:vertical-rl] rotate-180 mt-1', accent)}>{title}</span>
      </button>
    )
  }
  return (
    <div className="flex-shrink-0 w-64 rounded-xl border border-border/50 bg-card/40">
      <button onClick={onToggle} className="w-full flex items-center gap-2 px-3 py-2.5 border-b border-border/40 hover:bg-secondary/20 transition-colors rounded-t-xl">
        <span className={cn('w-1.5 h-4 rounded-full flex-shrink-0', bar)} />
        <span className={cn('text-sm font-semibold flex-1 text-left', accent)}>{title}</span>
        <span className="text-[11px] font-bold text-muted-foreground bg-secondary/60 px-1.5 py-0.5 rounded">{count}</span>
        <ChevronDown className="w-3.5 h-3.5 text-muted-foreground/60" />
      </button>
      <div className="p-2 space-y-2 max-h-[70vh] overflow-y-auto">
        {count === 0 ? <div className="text-xs text-muted-foreground/40 text-center py-6">Empty</div> : children}
      </div>
    </div>
  )
}

function BoardCard({ client, meta, onClick }: { client: Client; meta: React.ReactNode; onClick: () => void }) {
  return (
    <button onClick={onClick} data-href={`/clients/${client.id}`} className="w-full text-left bg-card border border-border/50 rounded-lg px-3 py-2.5 hover:border-border hover:bg-secondary/20 transition-colors">
      <div className="font-semibold text-sm text-foreground truncate">{client.name}</div>
      {client.business_name && client.business_name !== client.name && (
        <div className="text-xs text-muted-foreground truncate">{client.business_name}</div>
      )}
      {client.market_location && <div className="text-[11px] text-muted-foreground/50 truncate">{client.market_location}</div>}
      {meta && <div className="text-[11px] mt-1.5">{meta}</div>}
    </button>
  )
}

// ─── Status filter dropdown ───────────────────────────────────────────────────

function StatusDropdown({ value, onChange }: { value: StatusKey[]; onChange: (v: StatusKey[]) => void }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    function handler(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [open])
  const active = value.length > 0
  const toggle = (key: StatusKey) =>
    onChange(value.includes(key) ? value.filter(k => k !== key) : [...value, key])
  // Label: none → "All statuses"; one → that label; many → "N statuses".
  const label = value.length === 0
    ? 'All statuses'
    : value.length === 1
      ? (STATUS_FILTERS.find(s => s.key === value[0])?.label ?? '1 status')
      : `${value.length} statuses`
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        title="Filter by status"
        className={cn(
          'flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors',
          active
            ? 'border-primary/40 bg-primary/10 text-primary'
            : 'border-border/40 text-muted-foreground hover:text-foreground'
        )}
      >
        <Filter className="w-3 h-3" />
        <span>{label}</span>
        <ChevronDown className="w-3 h-3" />
      </button>
      {open && (
        <div className="absolute right-0 top-full mt-1 z-20 w-56 bg-card border border-border rounded-xl shadow-xl overflow-hidden py-1">
          {STATUS_FILTERS.map(s => {
            const checked = value.includes(s.key)
            return (
              <button
                key={s.key}
                type="button"
                onClick={() => toggle(s.key)}
                className={cn(
                  'w-full flex items-center gap-2 text-left px-3 py-1.5 text-xs transition-colors',
                  checked ? 'bg-primary/10 text-primary font-medium' : 'text-muted-foreground hover:bg-secondary/50 hover:text-foreground'
                )}
              >
                <span className={cn(
                  'flex items-center justify-center w-4 h-4 rounded border shrink-0',
                  checked ? 'bg-primary border-primary text-primary-foreground' : 'border-border/60'
                )}>
                  {checked && <Check className="w-3 h-3" />}
                </span>
                <span className={cn('w-2 h-2 rounded-full shrink-0', s.dot)} />
                <span>{s.label}</span>
              </button>
            )
          })}
          {active && (
            <>
              <div className="my-1 border-t border-border/40" />
              <button
                type="button"
                onClick={() => onChange([])}
                className="w-full text-left px-3 py-1.5 text-xs text-muted-foreground hover:bg-secondary/50 hover:text-foreground transition-colors"
              >
                Clear (all statuses)
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )
}

// ─── Main Page ────────────────────────────────────────────────────────────────

function CallsPageInner() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const filterClientId = searchParams.get('client_id')

  // View / tab state
  const [queueTab, setQueueTab] = useState<QueueTab>('today')
  // Which list: the main queue, or one of the flagged bins pulled out of it.
  const { user } = useAuth()
  const [bin, setBin] = useState<'queue' | 'callbacks' | 'stalled' | 'ghost'>('queue')
  const inBin = bin !== 'queue'
  const [showChurned, setShowChurned] = useState(false)
  const [viewMode, setViewMode] = useState<ViewMode>(filterClientId ? 'log' : 'queue')
  // Keyword search for the History/log view (client name, business, or summary).
  const [logSearch, setLogSearch] = useState('')
  const [sortMode, setSortMode] = useState<SortMode>('priority')
  const [ownerFilter, setOwnerFilter] = useState<OwnerFilter>('mine')
  const [statusFilter, setStatusFilter] = useState<StatusKey[]>([])
  // Hydrate the saved selection on mount (client-only, so SSR stays stable).
  useEffect(() => { setStatusFilter(loadStatusFilter()) }, [])
  // Persist every change so the filter sticks across reloads and navigation.
  useEffect(() => {
    try { window.localStorage.setItem(STATUS_FILTER_KEY, JSON.stringify(statusFilter)) } catch { /* ignore */ }
  }, [statusFilter])

  // Multi-select (bulk owner/flag assignment)
  const [selectMode, setSelectMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [bulkUpdating, setBulkUpdating] = useState(false)
  // Booked closing-calls (collapsed out of the main queue)
  const [showBooked, setShowBooked] = useState(false)

  // Data
  const [allClients, setAllClients] = useState<Client[]>([])
  const [logs, setLogs] = useState<CommunicationLog[]>([])
  const [loadingQueue, setLoadingQueue] = useState(true)
  const [loadingLog, setLoadingLog] = useState(false)

  // Dialogs
  const [logOpen, setLogOpen] = useState(false)
  const [scheduleOpen, setScheduleOpen] = useState(false)
  const [expandedLog, setExpandedLog] = useState<string | null>(null)
  const [editingLog, setEditingLog] = useState<CommunicationLog | null>(null)
  const [paymentFlags, setPaymentFlags] = useState<Record<string, PaymentDueInfo>>({})
  // Board payment buckets: earliest unpaid payment due in the next 7 days (not yet
  // overdue) vs the earliest overdue unpaid payment — two separate columns.
  const [upcomingPay, setUpcomingPay] = useState<Record<string, { dueDate: string; amount: number }>>({})
  const [overduePay, setOverduePay] = useState<Record<string, { dueDate: string; amount: number }>>({})
  const [nextPay, setNextPay] = useState<Record<string, { dueDate: string; amount: number }>>({})
  // Collapsed board columns.
  const [collapsedCols, setCollapsedCols] = useState<Set<string>>(new Set())

  const loadQueue = useCallback(async () => {
    setLoadingQueue(true)
    const [clientsRes, paymentsRes] = await Promise.all([
      fetch('/api/clients?prioritized=true'),
      fetch('/api/payments'),
    ])
    const data = await clientsRes.json()
    const all: Client[] = Array.isArray(data) ? data : []

    // Build a per-client "most urgent unpaid payment" (amount + plan + timing) for the call cards.
    const payments = await paymentsRes.json().catch(() => [])
    const t = localToday()
    const tom = offsetStr(1)
    const in5 = offsetStr(5) // surface upcoming payments up to 5 days out
    const in7 = offsetStr(7) // board "upcoming payments this week" window
    const upc: Record<string, { dueDate: string; amount: number }> = {}
    const over: Record<string, { dueDate: string; amount: number }> = {}
    const next: Record<string, { dueDate: string; amount: number }> = {}
    const flags: Record<string, PaymentDueInfo> = {}
    const rank: Record<PaymentDueFlag, number> = { overdue: 4, today: 3, tomorrow: 2, soon: 1 }
    for (const p of (Array.isArray(payments) ? payments : [])) {
      if (!p.client_id || !p.due_date) continue
      if (!['pending', 'overdue'].includes(p.status)) continue // unpaid only
      // Next scheduled payment (today or later), regardless of urgency window — shown on every card.
      if (p.due_date >= t) {
        const n = next[p.client_id]
        if (!n || p.due_date < n.dueDate) next[p.client_id] = { dueDate: p.due_date, amount: Number(p.amount) || 0 }
      }
      // Board payment buckets: overdue (past due / flagged) vs upcoming (due today..+7).
      if (p.status === 'overdue' || p.due_date < t) {
        const o = over[p.client_id]
        if (!o || p.due_date < o.dueDate) over[p.client_id] = { dueDate: p.due_date, amount: Number(p.amount) || 0 }
      } else if (p.due_date <= in7) {
        const u = upc[p.client_id]
        if (!u || p.due_date < u.dueDate) upc[p.client_id] = { dueDate: p.due_date, amount: Number(p.amount) || 0 }
      }
      let flag: PaymentDueFlag | null = null
      if (p.status === 'overdue' || p.due_date < t) flag = 'overdue'
      else if (p.due_date === t) flag = 'today'
      else if (p.due_date === tom) flag = 'tomorrow'
      else if (p.due_date <= in5) flag = 'soon' // 2–5 days out
      if (!flag) continue
      const existing = flags[p.client_id]
      if (!existing || rank[flag] > rank[existing.flag]) {
        flags[p.client_id] = {
          flag,
          amount: Number(p.amount) || 0,
          dueDate: p.due_date,
          typeLabel: PAYMENT_TYPE_LABEL[p.payment_type] ?? 'Payment',
        }
      }
    }
    setPaymentFlags(flags)
    setUpcomingPay(upc)
    setOverduePay(over)
    setNextPay(next)

    // Recompute each client's priority with real billing urgency folded in, so
    // the bin sort surfaces payment-due clients first.
    const pdState = (id: string): PaymentDueState => {
      const flag = flags[id]?.flag
      if (flag === 'overdue') return 'overdue'
      if (flag === 'today') return 'today'
      if (flag === 'tomorrow' || flag === 'soon') return 'soon'
      return null
    }
    // Keep the whole book here; the queue's stage visibility (hiding dead stages,
    // the churned toggle) is applied at display time in getTabClients.
    setAllClients(all.map(c => ({ ...c, priority_score: calculatePriorityScore(c, pdState(c.id)) })))
    setLoadingQueue(false)
  }, [])

  const loadLog = useCallback(async () => {
    setLoadingLog(true)
    const url = filterClientId ? `/api/communication-logs?client_id=${filterClientId}` : '/api/communication-logs'
    const res = await fetch(url)
    const data = await res.json()
    setLogs(Array.isArray(data) ? data : [])
    setLoadingLog(false)
  }, [filterClientId])

  useEffect(() => { loadQueue() }, [loadQueue])
  useEffect(() => { if (viewMode === 'log') loadLog() }, [viewMode, loadLog])

  // Filter clients by tab (booked closing-calls are handled separately, not in the queue)
  const getTabClients = useCallback((tab: QueueTab): Client[] => {
    const t = localToday()
    const tom = offsetStr(1)
    const in7 = offsetStr(7)
    // Callbacks & stalled onboardings live in their own bins — never in the main queue. Dead stages are
    // hidden unless they have a follow-up/are onboarding; churned & lost are further
    // gated behind the "Churned" toggle.
    const pool = allClients.filter(c => {
      if (!matchesStatus(c.stage, statusFilter)) return false // status filter
      if (c.stage === 'do_not_contact') return false // never surface — do not contact
      if (c.close_call_booked || c.callback || c.stalled_onboarding || c.follow_up) return false
      if (c.next_followup_date || c.stage === 'onboarding' || c.stage === 'onboarding_stage_2') return true
      if (c.stage === 'trial_concluded') return false
      if ((c.stage === 'churned' || c.stage === 'free_trial_lost') && !showChurned) return false
      return true
    })

    let filtered: Client[]
    switch (tab) {
      case 'today':
        filtered = pool.filter(c => {
          if (!c.next_followup_date) return true // never contacted / no date = due now
          return c.next_followup_date <= t
        })
        break
      case 'tomorrow':
        filtered = pool.filter(c => c.next_followup_date === tom)
        break
      case 'this_week':
        filtered = pool.filter(c => {
          if (!c.next_followup_date) return false
          return c.next_followup_date > t && c.next_followup_date <= in7
        })
        break
      case 'all':
        filtered = pool.filter(c => c.next_followup_date)
        break
    }

    // Owner filter — whose call is it (active→Trepp, else→Diego, flags override)
    if (ownerFilter === 'mine') {
      filtered = filtered.filter(c => callOwner(c) === 'diego')
    } else if (ownerFilter === 'thatcher') {
      filtered = filtered.filter(c => callOwner(c) === 'thatcher')
    } else if (ownerFilter === 'trepp') {
      filtered = filtered.filter(c => callOwner(c) === 'trepp')
    }

    if (sortMode === 'due_date') {
      return [...filtered].sort((a, b) => {
        if (!a.next_followup_date && !b.next_followup_date) return (b.priority_score ?? 0) - (a.priority_score ?? 0)
        if (!a.next_followup_date) return 1
        if (!b.next_followup_date) return -1
        const cmp = a.next_followup_date.localeCompare(b.next_followup_date)
        if (cmp !== 0) return cmp
        return (b.priority_score ?? 0) - (a.priority_score ?? 0)
      })
    }
    // priority: hard bin separation (Clients → Onboarding → Trials → Inactive),
    // then within-bin urgency (payment-aware priority_score, baked in loadQueue).
    return [...filtered].sort((a, b) => {
      const byBin = binRank(priorityBin(b)) - binRank(priorityBin(a))
      if (byBin !== 0) return byBin
      return (b.priority_score ?? 0) - (a.priority_score ?? 0)
    })
  }, [allClients, ownerFilter, sortMode, showChurned, statusFilter])

  // Calendar shows all clients with followup dates
  const calendarClients = useMemo(() => allClients.filter(c => c.next_followup_date), [allClients])

  // Booked closing-calls, collapsed out of the main queue
  const bookedClients = useMemo(() => allClients.filter(c => c.close_call_booked), [allClients])

  const tabClients = useMemo(() => getTabClients(queueTab), [getTabClients, queueTab])

  // The Call Backs bin: every callback-flagged client (owner-filtered + sorted the
  // same way), regardless of follow-up date — a flat "deferred" list.
  const binClients = useCallback((flag: 'callback' | 'stalled_onboarding' | 'follow_up') => {
    let filtered = allClients.filter(c => c[flag] && !c.close_call_booked && c.stage !== 'do_not_contact' && matchesStatus(c.stage, statusFilter))
    if (ownerFilter === 'mine') filtered = filtered.filter(c => callOwner(c) === 'diego')
    else if (ownerFilter === 'thatcher') filtered = filtered.filter(c => callOwner(c) === 'thatcher')
    else if (ownerFilter === 'trepp') filtered = filtered.filter(c => callOwner(c) === 'trepp')
    return [...filtered].sort((a, b) => {
      const byBin = binRank(priorityBin(b)) - binRank(priorityBin(a))
      if (byBin !== 0) return byBin
      return (b.priority_score ?? 0) - (a.priority_score ?? 0)
    })
  }, [allClients, ownerFilter, statusFilter])
  const callbackClients = useMemo(() => binClients('callback'), [binClients])
  const stalledClients = useMemo(() => binClients('stalled_onboarding'), [binClients])
  const ghostClients = useMemo(() => binClients('follow_up'), [binClients])

  // ── Board view: one client per column, most-important column wins (left→right).
  const boardColumns = useMemo(() => {
    let pool = allClients.filter(c => !c.close_call_booked)
    if (ownerFilter === 'mine') pool = pool.filter(c => callOwner(c) === 'diego')
    else if (ownerFilter === 'thatcher') pool = pool.filter(c => callOwner(c) === 'thatcher')
    else if (ownerFilter === 'trepp') pool = pool.filter(c => callOwner(c) === 'trepp')

    const g: Record<string, Client[]> = { upcoming: [], churn: [], onboarding: [], trials: [], active: [], pif: [], overdue: [] }
    const TRIAL = new Set(['free_trial', 'free_trial_pending'])
    for (const c of pool) {
      // Upcoming (due this week, not overdue) is the top priority; overdue is pulled
      // into its own bucket (shown far right) rather than scattered into other columns.
      if (upcomingPay[c.id] && !overduePay[c.id]) { g.upcoming.push(c); continue }
      if (overduePay[c.id]) { g.overdue.push(c); continue }
      if ((c.churn_risk_score ?? 0) >= 60) { g.churn.push(c); continue }
      if (c.stage === 'onboarding' || c.stage === 'onboarding_stage_2') { g.onboarding.push(c); continue }
      if (TRIAL.has(c.stage ?? '')) { g.trials.push(c); continue }
      if (c.stage === 'active_client') {
        if (c.payment_frequency === 'quarterly') g.pif.push(c)
        else g.active.push(c)
      }
      // other stages (paused, concluded, churned, lost) aren't part of the tier board
    }
    g.upcoming.sort((a, b) => upcomingPay[a.id].dueDate.localeCompare(upcomingPay[b.id].dueDate)) // soonest first
    g.overdue.sort((a, b) => overduePay[a.id].dueDate.localeCompare(overduePay[b.id].dueDate))     // oldest overdue first
    g.churn.sort((a, b) => (b.churn_risk_score ?? 0) - (a.churn_risk_score ?? 0))
    for (const k of ['onboarding', 'trials', 'active', 'pif']) g[k].sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''))
    return g
  }, [allClients, ownerFilter, upcomingPay, overduePay])

  const visibleClients = bin === 'callbacks' ? callbackClients
    : bin === 'stalled' ? stalledClients
    : bin === 'ghost' ? ghostClients
    : tabClients

  const tabCounts = useMemo(() => ({
    today: getTabClients('today').length,
    tomorrow: getTabClients('tomorrow').length,
    this_week: getTabClients('this_week').length,
    all: getTabClients('all').length,
  }), [getTabClients])
  const tabCount = (tab: QueueTab) => tabCounts[tab]

  // ── Multi-select / bulk assign ──────────────────────────────────────────
  function toggleSelect(id: string) {
    setSelectedIds(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }
  function selectAllVisible() {
    setSelectedIds(new Set(visibleClients.map(c => c.id)))
  }
  function clearSelection() {
    setSelectedIds(new Set())
  }
  function exitSelectMode() {
    setSelectMode(false)
    clearSelection()
  }
  async function bulkAssign(field: 'thatcher_needed' | 'trepp_needed' | 'va_needed' | 'diego_needed') {
    if (selectedIds.size === 0) return
    setBulkUpdating(true)
    const ids = [...selectedIds]
    try {
      const results = await Promise.all(
        ids.map(id =>
          fetch(`/api/clients/${id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ [field]: true }),
          }).then(r => r.ok)
        )
      )
      const ok = results.filter(Boolean).length
      const labelMap = { thatcher_needed: 'Thatcher', trepp_needed: 'Trepp', va_needed: 'Coaching', diego_needed: 'Diego' }
      toast.success(`Assigned ${ok} to ${labelMap[field]}`)
      exitSelectMode()
      await loadQueue()
    } catch {
      toast.error('Bulk assign failed')
    } finally {
      setBulkUpdating(false)
    }
  }

  async function deleteLog(id: string) {
    await fetch(`/api/communication-logs/${id}`, { method: 'DELETE' })
    setLogs(prev => prev.filter(l => l.id !== id))
    if (expandedLog === id) setExpandedLog(null)
  }

  // Tab trigger style
  const tabStyle = (active: boolean) => cn(
    'relative px-0 mr-5 pb-2.5 pt-0 text-sm font-medium transition-colors',
    active ? 'text-foreground' : 'text-muted-foreground hover:text-foreground/80'
  )

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      {/* Page header */}
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold tracking-tight">Calls</h1>
          <p className="text-sm text-muted-foreground mt-1">Manage your call queue and contact history</p>
        </div>
        <div className="flex gap-2 pt-1 flex-wrap">
          <Button size="sm" variant="outline" className="h-9 px-4 text-sm border-border/60 text-muted-foreground hover:text-foreground" onClick={() => setScheduleOpen(true)}>
            Schedule Call
          </Button>
          <Button size="sm" className="h-9 px-4 text-sm bg-primary text-primary-foreground hover:bg-primary/90 font-medium" onClick={() => setLogOpen(true)}>
            Log Call
          </Button>
        </div>
      </div>

      {/* Client filter banner */}
      {filterClientId && (
        <div className="flex items-center gap-2 bg-secondary/40 border border-border/40 rounded-xl px-4 py-2.5 text-sm">
          <span className="text-muted-foreground">Showing history for</span>
          <button
            onClick={() => router.push(`/clients/${filterClientId}`)} data-href={`/clients/${filterClientId}`}
            className="font-medium text-primary hover:underline"
          >
            {logs[0]?.client?.name ?? 'client'}
          </button>
          <button
            onClick={() => router.push('/calls')}
            className="ml-auto text-xs text-muted-foreground hover:text-foreground transition-colors"
          >
            ✕ Clear filter
          </button>
        </div>
      )}

      {/* ── Controls ──────────────────────────────────────────────────────── */}
      {/* Row 1: view switcher (left) + sort (right, queue only) */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex bg-secondary/40 border border-border/40 rounded-lg p-0.5">
          {(([
            { key: 'queue', label: 'Queue', icon: LayoutList },
            { key: 'board', label: 'Board', icon: Columns3 },
            { key: 'calendar', label: 'Calendar', icon: CalendarDays },
            { key: 'log', label: 'History', icon: History },
          ] as { key: ViewMode; label: string; icon: typeof LayoutList }[])
            // Diego doesn't use Calendar/History — hidden on his profile only.
            .filter(t => !(user?.id === 'diego' && (t.key === 'calendar' || t.key === 'log')))
          ).map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              onClick={() => setViewMode(key)}
              className={cn(
                'flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors',
                viewMode === key ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        {viewMode === 'queue' && (
          <div className="flex items-center gap-1 flex-shrink-0">
            <button
              onClick={() => { if (selectMode) exitSelectMode(); else setSelectMode(true) }}
              className={cn(
                'flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs transition-colors',
                selectMode ? 'bg-primary/15 text-primary' : 'text-muted-foreground hover:text-foreground hover:bg-secondary/50'
              )}
              title="Select multiple to assign"
            >
              <CheckSquare className="w-3 h-3" />
              <span>{selectMode ? 'Done' : 'Select'}</span>
            </button>
            <button
              onClick={() => setSortMode(s => s === 'priority' ? 'due_date' : 'priority')}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs text-muted-foreground hover:text-foreground hover:bg-secondary/50 transition-colors"
              title="Toggle sort order"
            >
              <ArrowUpDown className="w-3 h-3" />
              <span>{sortMode === 'priority' ? 'Priority' : 'Due Date'}</span>
            </button>
          </div>
        )}
      </div>

      {/* Row 2 (queue only): time tabs (left) + type filter (right) */}
      {viewMode === 'queue' && (
        <div className="flex items-center justify-between gap-3 flex-wrap border-b border-border/40 -mt-2">
          {/* Queue / Call Backs toggle + time-range tabs */}
          <div className="flex items-end gap-3 overflow-x-auto">
            {/* Queue vs Call Backs bin */}
            <div className="flex bg-secondary/40 border border-border/40 rounded-lg p-0.5 mb-2 flex-shrink-0">
              <button
                onClick={() => setBin('queue')}
                className={cn('px-2.5 py-1 rounded-md text-xs font-medium transition-colors',
                  bin === 'queue' ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground')}
              >
                Queue
              </button>
              <button
                onClick={() => setBin('callbacks')}
                className={cn('px-2.5 py-1 rounded-md text-xs font-medium transition-colors inline-flex items-center gap-1.5',
                  bin === 'callbacks' ? 'bg-background text-indigo-300 shadow-sm' : 'text-muted-foreground hover:text-foreground')}
              >
                Call Backs
                {callbackClients.length > 0 && (
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300">{callbackClients.length}</span>
                )}
              </button>
              <button
                onClick={() => setBin('stalled')}
                className={cn('px-2.5 py-1 rounded-md text-xs font-medium transition-colors inline-flex items-center gap-1.5 whitespace-nowrap',
                  bin === 'stalled' ? 'bg-background text-sky-300 shadow-sm' : 'text-muted-foreground hover:text-foreground')}
              >
                Stalled Onboarding
                {stalledClients.length > 0 && (
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300">{stalledClients.length}</span>
                )}
              </button>
              <button
                onClick={() => setBin('ghost')}
                className={cn('px-2.5 py-1 rounded-md text-xs font-medium transition-colors inline-flex items-center gap-1.5 whitespace-nowrap',
                  bin === 'ghost' ? 'bg-background text-orange-300 shadow-sm' : 'text-muted-foreground hover:text-foreground')}
              >
                Ghost
                {ghostClients.length > 0 && (
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-orange-500/15 text-orange-300">{ghostClients.length}</span>
                )}
              </button>
            </div>

            {!inBin && ([
              { key: 'today', label: 'Today' },
              { key: 'tomorrow', label: 'Tomorrow' },
              { key: 'this_week', label: 'This Week' },
              { key: 'all', label: 'All' },
            ] as { key: QueueTab; label: string }[]).map(({ key, label }) => (
              <button
                key={key}
                onClick={() => setQueueTab(key)}
                className={tabStyle(queueTab === key)}
              >
                {label}
                {tabCount(key) > 0 && (
                  <span className={cn(
                    'ml-1.5 text-[10px] font-bold px-1.5 py-0.5 rounded',
                    queueTab === key ? 'bg-primary/15 text-primary' : 'bg-secondary/60 text-muted-foreground'
                  )}>
                    {tabCount(key)}
                  </span>
                )}
                {queueTab === key && (
                  <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-primary rounded-t" />
                )}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 mb-2 flex-shrink-0">
            {/* Status filter — Active / Trial / Onboarding / At Risk / Paused */}
            <StatusDropdown value={statusFilter} onChange={setStatusFilter} />

            {/* Churned toggle — dead clients are hidden by default */}
            {!inBin && (
              <button
                onClick={() => setShowChurned(v => !v)}
                title="Show churned / lost clients"
                className={cn(
                  'px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors',
                  showChurned ? 'border-red-500/40 bg-red-500/10 text-red-300' : 'border-border/40 text-muted-foreground hover:text-foreground'
                )}
              >
                {showChurned ? 'Churned ✓' : 'Churned'}
              </button>
            )}

            {/* Owner filter: Mine / Thatcher / Trepp / All */}
            <div className="flex bg-secondary/40 border border-border/40 rounded-lg p-0.5">
              {([
                { key: 'mine', label: 'Diego' },
                { key: 'thatcher', label: 'Thatcher' },
                { key: 'trepp', label: 'Trepp' },
                { key: 'all', label: 'All' },
              ] as { key: OwnerFilter; label: string }[]).map(({ key, label }) => (
                <button
                  key={key}
                  onClick={() => setOwnerFilter(key)}
                  className={cn(
                    'px-2.5 py-1 rounded-md text-xs font-medium transition-colors',
                    ownerFilter === key ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ── QUEUE VIEW ────────────────────────────────────────────────────── */}
      {viewMode === 'queue' && (
        <div className="space-y-3">
          {/* Bulk-assign bar (select mode) */}
          {selectMode && (
            <div className="sticky top-2 z-10 flex items-center gap-2 flex-wrap bg-card/95 backdrop-blur border border-border/60 rounded-xl px-4 py-2.5 shadow-sm">
              <span className="text-sm font-medium">{selectedIds.size} selected</span>
              <button onClick={selectAllVisible} className="text-xs text-primary hover:underline">Select all</button>
              {selectedIds.size > 0 && (
                <button onClick={clearSelection} className="text-xs text-muted-foreground hover:text-foreground">Clear</button>
              )}
              <div className="ml-auto flex items-center gap-2">
                <span className="text-xs text-muted-foreground hidden sm:inline">Assign:</span>
                <button disabled={selectedIds.size === 0 || bulkUpdating} onClick={() => bulkAssign('diego_needed')}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium border border-teal-500/40 bg-teal-500/10 text-teal-300 disabled:opacity-40 hover:bg-teal-500/20">Diego</button>
                <button disabled={selectedIds.size === 0 || bulkUpdating} onClick={() => bulkAssign('thatcher_needed')}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium border border-amber-500/40 bg-amber-500/10 text-amber-300 disabled:opacity-40 hover:bg-amber-500/20">Thatcher</button>
                <button disabled={selectedIds.size === 0 || bulkUpdating} onClick={() => bulkAssign('trepp_needed')}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium border border-orange-500/40 bg-orange-500/10 text-orange-300 disabled:opacity-40 hover:bg-orange-500/20">Trepp</button>
                <button disabled={selectedIds.size === 0 || bulkUpdating} onClick={() => bulkAssign('va_needed')}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium border border-blue-500/40 bg-blue-500/10 text-blue-300 disabled:opacity-40 hover:bg-blue-500/20">Coaching</button>
              </div>
            </div>
          )}

          {loadingQueue ? (
            [...Array(3)].map((_, i) => (
              <div key={i} className="h-36 bg-card border border-border rounded-xl animate-pulse" />
            ))
          ) : visibleClients.length === 0 ? (
            bin === 'stalled' ? (
              <div className="bg-card border border-border rounded-xl p-12 text-center space-y-2">
                <div className="text-2xl">⏸️</div>
                <div className="text-sm font-medium text-muted-foreground">No stalled onboardings</div>
                <div className="text-xs text-muted-foreground/60">Tap &quot;Stalled Onboarding&quot; on a client record to move it here.</div>
              </div>
            ) : bin === 'callbacks' ? (
              <div className="bg-card border border-border rounded-xl p-12 text-center space-y-2">
                <div className="text-2xl">↩️</div>
                <div className="text-sm font-medium text-muted-foreground">No call backs</div>
                <div className="text-xs text-muted-foreground/60">Tap &quot;Call Back&quot; on any call to move it here.</div>
              </div>
            ) : bin === 'ghost' ? (
              <div className="bg-card border border-border rounded-xl p-12 text-center space-y-2">
                <div className="text-2xl">👻</div>
                <div className="text-sm font-medium text-muted-foreground">No ghosted clients</div>
                <div className="text-xs text-muted-foreground/60">Tap &quot;Ghost&quot; on an unreachable client to track daily contact attempts here.</div>
              </div>
            ) : queueTab === 'today' ? (
              <div className="bg-card border border-border rounded-xl p-14 text-center space-y-3">
                <div className="text-4xl">✅</div>
                <div className="text-base font-semibold">You&apos;re all set!</div>
                <div className="text-sm text-muted-foreground">Everyone has been reached out to for today.</div>
              </div>
            ) : (
              <div className="bg-card border border-border rounded-xl p-12 text-center space-y-2">
                <div className="text-2xl">📭</div>
                <div className="text-sm font-medium text-muted-foreground">No follow-ups in this range</div>
              </div>
            )
          ) : (
            visibleClients.map(c => (
              <CallQueueCard
                key={c.id}
                client={c}
                onUpdated={loadQueue}
                paymentDue={paymentFlags[c.id] ?? null}
                nextPayment={nextPay[c.id] ?? null}
                selectable={selectMode}
                selected={selectedIds.has(c.id)}
                onToggleSelect={toggleSelect}
              />
            ))
          )}

          {/* Booked closing-calls (collapsed out of the queue) */}
          {bookedClients.length > 0 && (
            <div className="pt-2">
              <button
                onClick={() => setShowBooked(s => !s)}
                className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
              >
                {showBooked ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                Closing calls booked ({bookedClients.length})
              </button>
              {showBooked && (
                <div className="space-y-3 mt-3">
                  {bookedClients.map(c => (
                    <CallQueueCard key={c.id} client={c} onUpdated={loadQueue} paymentDue={paymentFlags[c.id] ?? null} nextPayment={nextPay[c.id] ?? null} />
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ── BOARD VIEW (tier columns) ─────────────────────────────────────── */}
      {viewMode === 'board' && (
        <div className="space-y-3">
          {/* Owner filter */}
          <div className="flex bg-secondary/40 border border-border/40 rounded-lg p-0.5 w-fit">
            {([
              { key: 'mine', label: 'Diego' },
              { key: 'thatcher', label: 'Thatcher' },
              { key: 'trepp', label: 'Trepp' },
              { key: 'all', label: 'All' },
            ] as { key: OwnerFilter; label: string }[]).map(({ key, label }) => (
              <button
                key={key}
                onClick={() => setOwnerFilter(key)}
                className={cn('px-2.5 py-1 rounded-md text-xs font-medium transition-colors',
                  ownerFilter === key ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground')}
              >
                {label}
              </button>
            ))}
          </div>

          {loadingQueue ? (
            <div className="h-80 bg-card border border-border rounded-xl animate-pulse" />
          ) : (
            <div className="flex gap-3 overflow-x-auto pb-4 items-start">
              {BOARD_COLS.map(col => {
                const items = boardColumns[col.key] ?? []
                const collapsed = collapsedCols.has(col.key)
                return (
                  <BoardColumn
                    key={col.key}
                    title={col.title}
                    accent={col.accent}
                    bar={col.bar}
                    count={items.length}
                    collapsed={collapsed}
                    onToggle={() => setCollapsedCols(prev => {
                      const n = new Set(prev); if (n.has(col.key)) n.delete(col.key); else n.add(col.key); return n
                    })}
                  >
                    {items.map(c => (
                      <BoardCard
                        key={c.id}
                        client={c}
                        meta={boardMeta(col.key, c, col.key === 'overdue' ? overduePay[c.id] : upcomingPay[c.id])}
                        onClick={() => router.push(`/clients/${c.id}`)}
                      />
                    ))}
                  </BoardColumn>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* ── CALENDAR VIEW ─────────────────────────────────────────────────── */}
      {viewMode === 'calendar' && (
        loadingQueue ? (
          <div className="h-80 bg-card border border-border rounded-xl animate-pulse" />
        ) : (
          <QueueCalendarView clients={calendarClients} />
        )
      )}

      {/* ── LOG / HISTORY VIEW ────────────────────────────────────────────── */}
      {viewMode === 'log' && (() => {
        const q = logSearch.trim().toLowerCase()
        const visibleLogs = q
          ? logs.filter(l =>
              (l.client?.name ?? '').toLowerCase().includes(q) ||
              (l.client?.business_name ?? '').toLowerCase().includes(q) ||
              richTextToPlain(l.summary ?? '').toLowerCase().includes(q)
            )
          : logs
        return (
        <div className="space-y-2">
          {/* Keyword search — filter the history by client, business, or summary */}
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground pointer-events-none" />
            <input
              value={logSearch}
              onChange={e => setLogSearch(e.target.value)}
              placeholder="Search history by client, business, or summary…"
              className="w-full h-9 pl-9 pr-9 rounded-lg bg-card border border-border text-sm text-foreground placeholder:text-muted-foreground outline-none focus:border-primary/50 transition-colors"
            />
            {logSearch && (
              <button
                type="button"
                onClick={() => setLogSearch('')}
                title="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          {loadingLog ? (
            [...Array(5)].map((_, i) => (
              <div key={i} className="h-14 bg-card border border-border rounded-xl animate-pulse" />
            ))
          ) : logs.length === 0 ? (
            <div className="bg-card border border-border rounded-xl p-12 text-center text-muted-foreground text-sm">
              No contacts logged yet. Use &quot;Log Call&quot; to record a contact.
            </div>
          ) : visibleLogs.length === 0 ? (
            <div className="bg-card border border-border rounded-xl p-12 text-center text-muted-foreground text-sm">
              No history matches &quot;{logSearch}&quot;.
            </div>
          ) : (
            visibleLogs.map((log) => {
              const cfg = OUTCOME_CONFIG[log.outcome] ?? { label: log.outcome, color: 'text-muted-foreground' }
              const isExpanded = expandedLog === log.id
              const clientName = log.client?.name ?? 'Unknown'
              return (
                <div key={log.id} className="bg-card border border-border rounded-xl overflow-hidden">
                  <div
                    className="flex items-center gap-3 px-4 py-3 cursor-pointer hover:bg-secondary/20 transition-colors"
                    onClick={() => setExpandedLog(isExpanded ? null : log.id)}
                  >
                    <span className="text-base">{TYPE_ICON[log.log_type] ?? '📞'}</span>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <button
                          className="font-medium text-sm hover:text-primary transition-colors"
                          onClick={(e) => { e.stopPropagation(); router.push(`/clients/${log.client_id}`) }} data-href={`/clients/${log.client_id}`}
                        >
                          {clientName}
                        </button>
                        <span className={cn('text-xs font-medium', cfg.color)}>{cfg.label}</span>
                        {log.sentiment && <span className="text-xs text-muted-foreground">{log.sentiment}</span>}
                        {log.ad_creative && <span className="text-[10px] bg-secondary/60 text-muted-foreground px-1.5 py-0.5 rounded">{log.ad_creative}</span>}
                      </div>
                      {log.summary && (
                        <div className="text-xs text-muted-foreground truncate mt-0.5">{richTextToPlain(log.summary)}</div>
                      )}
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0">
                      <AuthorBadge createdBy={log.created_by} />
                      <span className="text-xs text-muted-foreground">{timeAgo(log.created_at)}</span>
                      {isExpanded ? <ChevronUp className="w-3.5 h-3.5 text-muted-foreground" /> : <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" />}
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="border-t border-border px-4 py-3 space-y-3 bg-secondary/10">
                      {log.summary && (
                        <div>
                          <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-0.5">Summary</div>
                          <RichText html={log.summary} className="text-sm break-words [&_b]:font-semibold [&_strong]:font-semibold [&_u]:underline [&_i]:italic" />
                        </div>
                      )}
                      {log.promises_made && (
                        <div>
                          <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-0.5">Promises Made</div>
                          <div className="text-sm">{log.promises_made}</div>
                        </div>
                      )}
                      {log.next_step && (
                        <div>
                          <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-0.5">Next Step</div>
                          <div className="text-sm">{log.next_step}</div>
                        </div>
                      )}
                      {log.ad_creative && (
                        <div>
                          <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-0.5">Ad Creative</div>
                          <div className="text-sm">{log.ad_creative}</div>
                        </div>
                      )}
                      {log.trial_notes && (
                        <div>
                          <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-0.5">Trial Notes</div>
                          <div className="text-sm">{log.trial_notes}</div>
                        </div>
                      )}
                      {log.followup_date && (
                        <div>
                          <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-0.5">Follow-Up Scheduled</div>
                          <div className="text-sm">{new Date(log.followup_date + 'T00:00:00').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}</div>
                        </div>
                      )}
                      <div className="flex items-center justify-between pt-1">
                        <span className="text-xs text-muted-foreground">
                          Logged by {log.created_by ?? 'Diego'} · {new Date(log.created_at).toLocaleString()}
                        </span>
                        <div className="flex items-center gap-1">
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-6 text-xs gap-1 text-muted-foreground"
                            onClick={() => router.push(`/clients/${log.client_id}`)} data-href={`/clients/${log.client_id}`}
                          >
                            <ExternalLink className="w-3 h-3" /> View Client
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-6 w-6 p-0 text-muted-foreground hover:text-foreground"
                            onClick={(e) => { e.stopPropagation(); setEditingLog(log) }}
                          >
                            <Pencil className="w-3 h-3" />
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-6 w-6 p-0 text-muted-foreground hover:text-red-400"
                            onClick={(e) => { e.stopPropagation(); deleteLog(log.id) }}
                          >
                            <Trash2 className="w-3 h-3" />
                          </Button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )
            })
          )}
        </div>
        )
      })()}

      {/* Dialogs */}
      <LogCallDialog
        open={logOpen}
        onClose={() => setLogOpen(false)}
        onLogged={() => { loadQueue(); if (viewMode === 'log') loadLog() }}
      />
      <LogCallDialog
        open={!!editingLog}
        onClose={() => setEditingLog(null)}
        editLog={editingLog ?? undefined}
        onLogged={() => { setEditingLog(null); loadLog() }}
      />
      <ScheduleCallDialog
        open={scheduleOpen}
        onClose={() => setScheduleOpen(false)}
        onSaved={loadQueue}
      />
    </div>
  )
}

export default function CallsPage() {
  return (
    <Suspense>
      <CallsPageInner />
    </Suspense>
  )
}
