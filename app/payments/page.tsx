'use client'

import { useState, useEffect, useCallback, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  Plus, ChevronLeft, ChevronRight, Calendar, List,
  Pencil, Trash2, CheckCircle, Repeat, Table2, X, ChevronDown, ChevronUp,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { cn, formatCurrency, localToday } from '@/lib/utils'
import type { Payment, PaymentEntryStatus, PaymentType } from '@/types'
import { PaymentDialog } from '@/components/payments/PaymentDialog'
import { useIsMobile } from '@/hooks/useIsMobile'
import { toast } from 'sonner'

const MONTH_NAMES = ['January','February','March','April','May','June','July','August','September','October','November','December']

/**
 * No read-only role remains — associates now manage payments for their own
 * (affiliate-scoped) clients; the API enforces the scope. Kept as a hook so the
 * per-row call sites don't change.
 */
function useReadOnly(): boolean {
  return false
}

// ─── Config ───────────────────────────────────────────────────────────────────

const TYPE_LABELS: Record<string, string> = {
  retainer_monthly:  'Retainer (1mo)',
  retainer_quarterly:'Retainer (3mo PIF)',
  retainer_biweekly: 'Retainer (2 weeks)',
  retainer_weekly:   'Retainer (1 week)',
  deposit:           'Deposit',
  remaining_balance: 'Remaining Balance',
  partial_payment:   'Partial Payment',
  one_time:          'One-Time',
  rev_share:         'Rev-Share',
}

const SOURCE_LABELS: Record<string, string> = {
  stripe: 'Stripe', zelle: 'Zelle', other: 'Other',
}

const STATUS_STYLE: Record<PaymentEntryStatus, { label: string; badge: string; border: string; calBg: string; dot: string }> = {
  paid:      { label: 'Paid',        badge: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30', border: 'border-l-emerald-500', calBg: 'bg-emerald-500/10 border-emerald-500/25',   dot: 'bg-emerald-400' },
  paid_late: { label: 'Paid (Late)', badge: 'bg-emerald-500/10 text-emerald-500/60 border-emerald-500/20', border: 'border-l-emerald-700', calBg: 'bg-emerald-500/5 border-emerald-700/30',    dot: 'bg-emerald-600' },
  pending:   { label: 'Open',        badge: 'bg-muted/60 text-muted-foreground border-border',          border: 'border-l-border',      calBg: 'bg-muted/30 border-border/40',              dot: 'bg-muted-foreground/60' },
  overdue:   { label: 'Overdue',     badge: 'bg-red-500/15 text-red-400 border-red-500/30',             border: 'border-l-red-500',     calBg: 'bg-red-500/10 border-red-500/25',           dot: 'bg-red-400' },
  voided:    { label: 'Voided',      badge: 'bg-muted/30 text-muted-foreground/40 border-border/30',    border: 'border-l-border/30',   calBg: 'bg-muted/20 border-border/20',              dot: 'bg-muted-foreground/30' },
  waived:    { label: 'Waived',      badge: 'bg-muted/30 text-muted-foreground/40 border-border/30',    border: 'border-l-border/30',   calBg: 'bg-muted/20 border-border/20',              dot: 'bg-muted-foreground/30' },
}

function addDays(dateStr: string, days: number) {
  const d = new Date(dateStr + 'T00:00:00')
  d.setDate(d.getDate() + days)
  return d.toISOString().split('T')[0]
}

function paymentLabel(p: Payment) {
  if (p.description) return p.description
  const base = TYPE_LABELS[p.payment_type] || p.payment_type
  if (p.payment_type === 'rev_share' && p.rev_share_percent != null) return `${base} (${p.rev_share_percent}%)`
  return base
}


// ─── Main Page ────────────────────────────────────────────────────────────────

export default function PaymentsPage() {
  const router = useRouter()
  const readOnly = useReadOnly()
  const [payments, setPayments] = useState<Payment[]>([])
  const [loading, setLoading] = useState(true)
  const [view, setView] = useState<'list' | 'table' | 'calendar'>('calendar')
  const [datePreset, setDatePreset] = useState<'all' | 'this_month' | 'last_month' | 'custom'>('all')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [clientFilter, setClientFilter] = useState<string>('all')
  const [affiliateFilter, setAffiliateFilter] = useState<string>('all')
  const [showVoided, setShowVoided] = useState(false)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<Payment | null>(null)
  const [prefill, setPrefill] = useState<Partial<{ client_id: string; payment_type: PaymentType; amount: number; due_date: string }> | undefined>()
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null)
  const [calMonth, setCalMonth] = useState(() => {
    const n = new Date(); return { year: n.getFullYear(), month: n.getMonth() }
  })

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/payments')
      const data = await res.json()
      const today = localToday()
      const normalized = (Array.isArray(data) ? data : []).map((p: Payment) =>
        p.status === 'pending' && p.due_date && p.due_date < today ? { ...p, status: 'overdue' as const } : p
      )
      setPayments(normalized)
    } finally { setLoading(false) }
  }, [])

  useEffect(() => { load() }, [load])

  function openAdd(prefillDate?: string) {
    setEditing(null)
    setPrefill(prefillDate ? { due_date: prefillDate } : undefined)
    setDialogOpen(true)
  }

  function openEdit(p: Payment) { setEditing(p); setPrefill(undefined); setDialogOpen(true) }

  async function markPaid(p: Payment) {
    const today = localToday()
    const status = today <= p.due_date ? 'paid' : 'paid_late'
    await fetch(`/api/payments/${p.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status, paid_date: today, due_date: p.due_date }),
    })
    setPayments(prev => prev.map(x => x.id === p.id ? { ...x, status, paid_date: today } : x))
    toast.success(status === 'paid' ? 'Marked paid ✓' : 'Marked paid (late) ✓')
  }

  async function deletePayment(id: string) {
    await fetch(`/api/payments/${id}`, { method: 'DELETE' })
    setPayments(prev => prev.filter(x => x.id !== id))
    setDeleteConfirm(null)
    toast.success('Payment deleted')
  }

  function cloneWith(p: Payment, daysOffset: number) {
    setPrefill({ client_id: p.client_id, payment_type: p.payment_type, amount: p.amount, due_date: addDays(p.due_date, daysOffset) })
    setEditing(null)
    setDialogOpen(true)
  }

  // ── Summary calcs ──
  const today = new Date(); today.setHours(0,0,0,0)
  const overdue = payments.filter(p => p.status === 'overdue')
  const overdueAmt = overdue.reduce((s, p) => s + p.amount, 0)

  const todayStr = localToday()
  // Everything scheduled on today's calendar (excl. voided/waived), and how much
  // of it has actually been collected.
  const todaysPayments = payments.filter(p => p.due_date === todayStr && !['voided', 'waived'].includes(p.status))
  const onCalendarTodayAmt = todaysPayments.reduce((s, p) => s + p.amount, 0)
  const collectedTodayAmt = todaysPayments
    .filter(p => p.status === 'paid' || p.status === 'paid_late')
    .reduce((s, p) => s + p.amount, 0)

  const thisMonthStart = new Date(today.getFullYear(), today.getMonth(), 1)
  const collectedThisMonth = payments.filter(p => {
    if (p.status !== 'paid' && p.status !== 'paid_late') return false
    if (!p.paid_date) return false
    return new Date(p.paid_date + 'T00:00:00') >= thisMonthStart
  })
  const collectedAmt = collectedThisMonth.reduce((s, p) => s + p.amount, 0)

  // When in calendar view, scope projected to the viewed month; in table view use all time
  const projectedMonthStart = view === 'calendar'
    ? new Date(calMonth.year, calMonth.month, 1)
    : null
  const projectedMonthEnd = view === 'calendar'
    ? new Date(calMonth.year, calMonth.month + 1, 0)
    : null
  const inProjectedPeriod = (dateStr?: string | null) => {
    if (!dateStr) return false
    if (!projectedMonthStart || !projectedMonthEnd) return true // table view = all time
    const d = new Date(dateStr + 'T00:00:00')
    return d >= projectedMonthStart && d <= projectedMonthEnd
  }
  // Projected = what the month will total = already collected this month
  // (by paid date) + still-upcoming open payments (due today → period end).
  // Overdue AND past-due-still-open payments are excluded — both "should have
  // landed but didn't" — so Projected reads as Collected + Upcoming.
  const projected = payments.filter(p => {
    if (p.status === 'paid' || p.status === 'paid_late') return inProjectedPeriod(p.paid_date ?? p.due_date)
    if (p.status === 'pending') return !!p.due_date && p.due_date >= todayStr && inProjectedPeriod(p.due_date)
    return false // overdue / voided / waived excluded
  })
  const projectedAmt = projected.reduce((s, p) => s + p.amount, 0)

  // Unique clients for filter dropdown
  const clientOptions = useMemo(() => {
    const seen = new Map<string, string>()
    payments.forEach(p => {
      const name = (p.client as any)?.name
      if (p.client_id && name) seen.set(p.client_id, name)
    })
    return Array.from(seen.entries()).sort((a, b) => a[1].localeCompare(b[1]))
  }, [payments])

  // Unique affiliates for filter dropdown
  const affiliateOptions = useMemo(() => {
    const seen = new Map<string, string>()
    payments.forEach(p => {
      const aff = (p.client as any)?.affiliate
      if (aff?.id && aff?.name) seen.set(aff.id, aff.name)
    })
    return Array.from(seen.entries()).sort((a, b) => a[1].localeCompare(b[1]))
  }, [payments])

  // Date-filtered payments (applied to all views) — voided payments hidden unless toggled on
  const dateBoundPayments = useMemo(() => {
    const visible = showVoided ? payments : payments.filter(p => p.status !== 'voided')
    if (datePreset === 'all') return visible
    const now = new Date()
    let from = '', to = ''
    if (datePreset === 'this_month') {
      from = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-01`
      to = new Date(now.getFullYear(), now.getMonth()+1, 0).toISOString().split('T')[0]
    } else if (datePreset === 'last_month') {
      const y = now.getMonth() === 0 ? now.getFullYear()-1 : now.getFullYear()
      const m = now.getMonth() === 0 ? 12 : now.getMonth()
      from = `${y}-${String(m).padStart(2,'0')}-01`
      to = new Date(now.getFullYear(), now.getMonth(), 0).toISOString().split('T')[0]
    } else {
      from = dateFrom; to = dateTo
    }
    return visible.filter(p => (!from || p.due_date >= from) && (!to || p.due_date <= to))
  }, [payments, datePreset, dateFrom, dateTo, showVoided])

  // Affiliate-filtered — applied to every view, including the calendar.
  const scopedPayments = useMemo(() =>
    affiliateFilter === 'all'
      ? dateBoundPayments
      : dateBoundPayments.filter(p => (p.client as any)?.affiliate?.id === affiliateFilter),
  [dateBoundPayments, affiliateFilter])

  // Client-filtered on top (list/table views)
  const visiblePayments = useMemo(() =>
    clientFilter === 'all' ? scopedPayments : scopedPayments.filter(p => p.client_id === clientFilter),
  [scopedPayments, clientFilter])

  const isMobile = useIsMobile()

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold tracking-tight">Payments</h1>
          <p className="text-sm text-muted-foreground mt-0.5">Track retainers, deposits, and balances</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center rounded-lg border border-border bg-card p-0.5 gap-0.5">
            <button onClick={() => setView('list')} className={cn('flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium transition-all', view === 'list' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}>
              <List className="w-3.5 h-3.5" /> List
            </button>
            <button onClick={() => setView('table')} className={cn('flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium transition-all', view === 'table' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}>
              <Table2 className="w-3.5 h-3.5" /> Table
            </button>
            <button onClick={() => setView('calendar')} className={cn('flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium transition-all', view === 'calendar' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}>
              <Calendar className="w-3.5 h-3.5" /> Calendar
            </button>
          </div>
          {!isMobile && !readOnly && (
            <Button size="sm" className="h-8 gap-1.5 text-xs" onClick={() => openAdd()}>
              <Plus className="w-3.5 h-3.5" /> Add Payment
            </Button>
          )}
        </div>
      </div>

      {/* Filter bar */}
      <div className="flex items-center gap-2 flex-wrap">
        <div className="flex items-center rounded-lg border border-border bg-card p-0.5 gap-0.5">
          {(['all','this_month','last_month','custom'] as const).map(p => (
            <button key={p} onClick={() => setDatePreset(p)} className={cn('px-3 py-1.5 rounded-md text-xs font-medium transition-all whitespace-nowrap', datePreset === p ? 'bg-secondary text-foreground' : 'text-muted-foreground hover:text-foreground')}>
              {p === 'all' ? 'All Time' : p === 'this_month' ? 'This Month' : p === 'last_month' ? 'Last Month' : 'Custom'}
            </button>
          ))}
        </div>
        {datePreset === 'custom' && (
          <div className="flex items-center gap-1.5">
            <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)} className="h-8 px-2 text-xs rounded-lg border border-border bg-card text-foreground" />
            <span className="text-xs text-muted-foreground">to</span>
            <input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)} className="h-8 px-2 text-xs rounded-lg border border-border bg-card text-foreground" />
          </div>
        )}
        {affiliateOptions.length > 1 && (
          <select
            value={affiliateFilter}
            onChange={e => setAffiliateFilter(e.target.value)}
            className="h-8 px-2 text-xs rounded-lg border border-border bg-card text-foreground cursor-pointer"
          >
            <option value="all">All Affiliates</option>
            {affiliateOptions.map(([id, name]) => (
              <option key={id} value={id}>{name}</option>
            ))}
          </select>
        )}
        {view === 'table' && (
          <select
            value={clientFilter}
            onChange={e => setClientFilter(e.target.value)}
            className="h-8 px-2 text-xs rounded-lg border border-border bg-card text-foreground cursor-pointer"
          >
            <option value="all">All Clients</option>
            {clientOptions.map(([id, name]) => (
              <option key={id} value={id}>{name}</option>
            ))}
          </select>
        )}
        <button
          onClick={() => setShowVoided(v => !v)}
          className={cn(
            'px-3 py-1.5 rounded-lg border text-xs font-medium transition-all',
            showVoided
              ? 'bg-secondary text-foreground border-border'
              : 'bg-card text-muted-foreground/60 border-border hover:text-foreground'
          )}
        >
          {showVoided ? 'Hide Voided' : 'Show Voided'}
        </button>
        {(datePreset !== 'all' || clientFilter !== 'all' || affiliateFilter !== 'all') && (
          <button onClick={() => { setDatePreset('all'); setDateFrom(''); setDateTo(''); setClientFilter('all'); setAffiliateFilter('all') }} className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors">
            <X className="w-3 h-3" /> Clear
          </button>
        )}
      </div>

      {/* Summary — 4 cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="bg-card border border-border rounded-xl px-4 py-3 text-center">
          <div className="text-2xl font-bold text-red-400">{formatCurrency(overdueAmt)}</div>
          <div className="text-xs text-muted-foreground mt-0.5">Overdue ({overdue.length})</div>
        </div>
        <div className="bg-card border border-border rounded-xl px-4 py-3 text-center">
          <div className="text-2xl font-bold text-amber-400">
            {formatCurrency(collectedTodayAmt)}
            <span className="text-muted-foreground/50"> / {formatCurrency(onCalendarTodayAmt)}</span>
          </div>
          <div className="text-xs text-muted-foreground mt-0.5">Collected Today</div>
        </div>
        <div className="bg-card border border-border rounded-xl px-4 py-3 text-center">
          <div className="text-2xl font-bold text-emerald-400">{formatCurrency(collectedAmt)}</div>
          <div className="text-xs text-muted-foreground mt-0.5">Collected This Month</div>
        </div>
        <div className="bg-card border border-border rounded-xl px-4 py-3 text-center">
          <div className="text-2xl font-bold text-primary">{formatCurrency(projectedAmt)}</div>
          <div className="text-xs text-muted-foreground mt-0.5">
            {view === 'calendar' ? `${MONTH_NAMES[calMonth.month]} Projected` : 'Projected Total'}
          </div>
        </div>
      </div>

      {loading ? (
        <div className="space-y-2">{[...Array(5)].map((_,i) => <div key={i} className="h-14 bg-card border border-border rounded-xl animate-pulse" />)}</div>
      ) : view === 'list' ? (
        <TableView
          payments={visiblePayments}
          isMobile={isMobile}
          onAdd={openAdd}
          onEdit={openEdit}
          onMarkPaid={markPaid}
          onClone={cloneWith}
          deleteConfirm={deleteConfirm}
          onDeleteRequest={id => setDeleteConfirm(id)}
          onDeleteConfirm={deletePayment}
          onDeleteCancel={() => setDeleteConfirm(null)}
          onClientClick={id => router.push(`/clients/${id}`)}
        />
      ) : view === 'table' ? (
        <SpreadsheetView
          payments={visiblePayments}
          onEdit={openEdit}
          onMarkPaid={markPaid}
          onAdd={openAdd}
          onClientClick={id => router.push(`/clients/${id}`)}
        />
      ) : (
        <CalendarView
          payments={scopedPayments}
          month={calMonth}
          onMonthChange={setCalMonth}
          onEdit={openEdit}
          onMarkPaid={markPaid}
          onDayClick={date => openAdd(date)}
        />
      )}

      <PaymentDialog
        open={dialogOpen}
        onClose={() => { setDialogOpen(false); setEditing(null); setPrefill(undefined) }}
        onSaved={load}
        payment={editing}
        prefill={prefill}
      />

      {/* Mobile FAB */}
      {isMobile && (
        <button
          onClick={() => openAdd()}
          className="fixed right-4 z-40 w-12 h-12 rounded-full bg-primary text-primary-foreground shadow-xl flex items-center justify-center hover:brightness-110 active:scale-95 transition-all"
          style={{ bottom: 'calc(env(safe-area-inset-bottom) + 134px)' }}
        >
          <Plus className="w-6 h-6" />
        </button>
      )}
    </div>
  )
}

// ─── Table View (card-row style) ──────────────────────────────────────────────

function TableView({
  payments, isMobile, onAdd, onEdit, onMarkPaid, onClone, deleteConfirm, onDeleteRequest, onDeleteConfirm, onDeleteCancel, onClientClick,
}: {
  payments: Payment[]
  isMobile: boolean
  onAdd: () => void
  onEdit: (p: Payment) => void
  onMarkPaid: (p: Payment) => void
  onClone: (p: Payment, days: number) => void
  deleteConfirm: string | null
  onDeleteRequest: (id: string) => void
  onDeleteConfirm: (id: string) => void
  onDeleteCancel: () => void
  onClientClick: (id: string) => void
}) {
  const readOnly = useReadOnly()
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set(['History']))

  function toggleSection(title: string) {
    setCollapsed(prev => {
      const next = new Set(prev)
      if (next.has(title)) next.delete(title); else next.add(title)
      return next
    })
  }

  const sorted = [...payments].sort((a, b) => {
    const order: Record<string, number> = { overdue: 0, pending: 1, paid: 2, paid_late: 2, voided: 3, waived: 3 }
    const oa = order[a.status] ?? 2, ob = order[b.status] ?? 2
    if (oa !== ob) return oa - ob
    return a.due_date.localeCompare(b.due_date)
  })

  if (sorted.length === 0) {
    return (
      <div className="bg-card border border-border rounded-2xl p-16 text-center text-muted-foreground text-sm">
        No payments yet. Click <span className="text-foreground font-medium">Add Payment</span> to get started.
      </div>
    )
  }

  const sections: { title: string; color: string; items: Payment[] }[] = [
    { title: 'Overdue',  color: 'text-red-400',           items: sorted.filter(p => p.status === 'overdue') },
    { title: 'Open',     color: 'text-amber-400',          items: sorted.filter(p => p.status === 'pending') },
    { title: 'History',  color: 'text-muted-foreground',   items: sorted.filter(p => ['paid','paid_late','waived','voided'].includes(p.status)) },
  ].filter(s => s.items.length > 0)

  return (
    <div className="space-y-4">
      {isMobile && !readOnly && (
        <button
          onClick={onAdd}
          className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl border border-dashed border-border/60 text-sm text-muted-foreground hover:text-foreground hover:border-border active:bg-muted/20 transition-colors"
        >
          <Plus className="w-4 h-4" /> Add Payment
        </button>
      )}
      {sections.map(section => {
        const isCollapsed = collapsed.has(section.title)
        return (
          <div key={section.title} className="space-y-1.5">
            <button
              onClick={() => toggleSection(section.title)}
              className="flex items-center gap-2 w-full px-1 group"
            >
              <span className={cn('text-xs font-semibold uppercase tracking-wider', section.color)}>
                {section.title}
              </span>
              <span className="text-xs text-muted-foreground font-normal">({section.items.length})</span>
              <ChevronRight className={cn('w-3.5 h-3.5 text-muted-foreground/40 ml-auto transition-transform', !isCollapsed && 'rotate-90')} />
            </button>
            {!isCollapsed && (
              <div className="space-y-1.5">
                {section.items.map(p => isMobile ? (
                  <MobilePaymentRow
                    key={p.id}
                    payment={p}
                    onMarkPaid={() => onMarkPaid(p)}
                    onEdit={() => onEdit(p)}
                  />
                ) : (
                  <PaymentRow
                    key={p.id}
                    payment={p}
                    deleteConfirm={deleteConfirm}
                    onMarkPaid={() => onMarkPaid(p)}
                    onClone={days => onClone(p, days)}
                    onEdit={() => onEdit(p)}
                    onClientClick={() => onClientClick(p.client_id)}
                    onDeleteRequest={() => onDeleteRequest(p.id)}
                    onDeleteConfirm={() => onDeleteConfirm(p.id)}
                    onDeleteCancel={onDeleteCancel}
                  />
                ))}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

// Affiliate initials chip — shown wherever a payment renders so affiliate-
// linked deals (e.g. Jair → Malakai) are visible on the payment record itself.
function AffiliateChip({ payment, size = 'sm' }: { payment: Payment; size?: 'sm' | 'xs' }) {
  const affiliate = (payment.client as any)?.affiliate
  if (!affiliate) return null
  return (
    <span
      title={affiliate.name}
      className={cn(
        'rounded-full bg-violet-500/20 border border-violet-500/30 flex items-center justify-center flex-shrink-0',
        size === 'sm' ? 'w-5 h-5' : 'w-4 h-4',
      )}
    >
      <span className={cn('font-bold text-violet-400', size === 'sm' ? 'text-[8px]' : 'text-[7px]')}>
        {affiliate.initials}
      </span>
    </span>
  )
}

function MobilePaymentRow({ payment: p, onMarkPaid, onEdit }: {
  payment: Payment
  onMarkPaid: () => void
  onEdit: () => void
}) {
  const readOnly = useReadOnly()
  const [confirming, setConfirming] = useState(false)
  const st = STATUS_STYLE[p.status] ?? STATUS_STYLE.pending
  const isPaid = ['paid','paid_late','waived','voided'].includes(p.status)
  const clientName = (p.client as any)?.name ?? 'Unknown'
  const dueDate = new Date(p.due_date + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

  return (
    <div className={cn('bg-card border border-border border-l-2 rounded-xl px-3 py-2.5 flex items-center gap-3', st.border)}>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold text-foreground truncate">{clientName}</span>
          <AffiliateChip payment={p} size="xs" />
          <span className="text-sm font-bold tabular-nums text-foreground flex-shrink-0">{formatCurrency(p.amount)}</span>
        </div>
        <div className="text-xs text-muted-foreground/70 truncate mt-0.5">
          {paymentLabel(p)} · Due {dueDate}
        </div>
      </div>
      <div className="flex items-center gap-1.5 flex-shrink-0">
        {readOnly ? (
          <span className={cn('text-[10px] font-semibold px-2 py-1 rounded-full border whitespace-nowrap', st.badge)}>{st.label}</span>
        ) : isPaid ? (
          <>
            <span className={cn('text-[10px] font-semibold px-2 py-1 rounded-full border whitespace-nowrap', st.badge)}>{st.label}</span>
            <button onClick={onEdit} className="p-1.5 rounded-lg text-muted-foreground/50 hover:text-foreground active:bg-muted/30 transition-colors">
              <Pencil className="w-3.5 h-3.5" />
            </button>
          </>
        ) : confirming ? (
          <>
            <span className="text-xs text-muted-foreground">Sure?</span>
            <button
              onClick={() => { setConfirming(false); onMarkPaid() }}
              className="text-xs font-medium text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-1.5 rounded-lg active:bg-emerald-500/20"
            >
              Yes
            </button>
            <button
              onClick={() => setConfirming(false)}
              className="text-xs text-muted-foreground px-2 py-1.5"
            >
              No
            </button>
          </>
        ) : (
          <>
            <button
              onClick={() => setConfirming(true)}
              className="flex items-center gap-1 text-xs font-medium text-emerald-400 border border-emerald-500/30 px-2.5 py-1.5 rounded-lg active:bg-emerald-500/10 transition-colors"
            >
              <CheckCircle className="w-3.5 h-3.5" /> Paid
            </button>
            <button onClick={onEdit} className="p-1.5 rounded-lg text-muted-foreground/50 hover:text-foreground active:bg-muted/30 transition-colors">
              <Pencil className="w-3.5 h-3.5" />
            </button>
          </>
        )}
      </div>
    </div>
  )
}

function PaymentRow({
  payment: p, deleteConfirm, onMarkPaid, onClone, onEdit, onClientClick, onDeleteRequest, onDeleteConfirm, onDeleteCancel,
}: {
  payment: Payment
  deleteConfirm: string | null
  onMarkPaid: () => void
  onClone: (days: number) => void
  onEdit: () => void
  onClientClick: () => void
  onDeleteRequest: () => void
  onDeleteConfirm: () => void
  onDeleteCancel: () => void
}) {
  const readOnly = useReadOnly()
  const st = STATUS_STYLE[p.status] ?? STATUS_STYLE.pending
  const isPaid = ['paid','paid_late','waived','voided'].includes(p.status)
  const clientName = (p.client as any)?.name ?? 'Unknown'
  const affiliate = (p.client as any)?.affiliate
  const isDeleting = deleteConfirm === p.id

  return (
    <div className={cn('bg-card border border-border border-l-2 rounded-xl px-4 py-3 flex items-center gap-3 group hover:bg-muted/10 transition-colors', st.border)}>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <button onClick={onClientClick} className="font-semibold text-foreground hover:text-primary transition-colors text-sm">
            {clientName}
          </button>
          {affiliate && (
            <span title={affiliate.name} className="w-5 h-5 rounded-full bg-violet-500/20 border border-violet-500/30 flex items-center justify-center flex-shrink-0">
              <span className="text-[8px] font-bold text-violet-400">{affiliate.initials}</span>
            </span>
          )}
          <span className="text-xs text-muted-foreground">{paymentLabel(p)}</span>
          <span className={cn('text-[10px] font-semibold px-1.5 py-0.5 rounded-full border whitespace-nowrap', st.badge)}>{st.label}</span>
          {p.source && <span className="text-[10px] text-muted-foreground/50">{SOURCE_LABELS[p.source]}</span>}
        </div>
        <div className="text-xs text-muted-foreground mt-0.5">
          {formatCurrency(p.amount)}
          {' · Due '}
          {new Date(p.due_date + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
          {p.paid_date && ` · Paid ${new Date(p.paid_date + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`}
          {p.notes && ` · ${p.notes}`}
        </div>
      </div>

      {/* Actions — visible on hover */}
      <div className={cn(
        'flex items-center gap-1 flex-shrink-0 opacity-0 group-hover:opacity-100 transition-opacity',
        readOnly && 'hidden',
      )}>
        {!isPaid && (
          <button
            onClick={onMarkPaid}
            className="flex items-center gap-1 text-[10px] text-emerald-400 hover:text-emerald-300 border border-emerald-500/30 hover:bg-emerald-950/30 px-2 py-1 rounded-md transition-all"
          >
            <CheckCircle className="w-3 h-3" /> Paid
          </button>
        )}
        <button onClick={() => onClone(7)}  title="+1 week"  className="text-[10px] text-muted-foreground hover:text-foreground border border-border/60 hover:border-border px-2 py-1 rounded-md transition-all">+1wk</button>
        <button onClick={() => onClone(14)} title="+2 weeks" className="text-[10px] text-muted-foreground hover:text-foreground border border-border/60 hover:border-border px-2 py-1 rounded-md transition-all">+2wk</button>
        <button onClick={() => onClone(30)} title="+1 month" className="text-[10px] text-muted-foreground hover:text-foreground border border-border/60 hover:border-border px-2 py-1 rounded-md transition-all">+1mo</button>
        <button onClick={onEdit} className="text-muted-foreground/60 hover:text-foreground p-1.5 rounded-md hover:bg-muted/40 transition-colors">
          <Pencil className="w-3 h-3" />
        </button>
        {isDeleting ? (
          <div className="flex items-center gap-1">
            <span className="text-[10px] text-red-400">Sure?</span>
            <button onClick={onDeleteConfirm} className="text-[10px] bg-red-500/20 text-red-400 border border-red-500/40 hover:bg-red-500/30 px-2 py-0.5 rounded-md">Yes</button>
            <button onClick={onDeleteCancel}  className="text-[10px] text-muted-foreground hover:text-foreground px-1 py-0.5">No</button>
          </div>
        ) : (
          <button onClick={onDeleteRequest} className="text-muted-foreground/30 hover:text-red-400 p-1.5 rounded-md hover:bg-red-950/20 transition-colors">
            <Trash2 className="w-3 h-3" />
          </button>
        )}
      </div>
    </div>
  )
}

// ─── Calendar View ────────────────────────────────────────────────────────────

// ─── Spreadsheet View ─────────────────────────────────────────────────────────

const SPREADSHEET_COLS = [
  { key: 'client',       label: 'Client',     width: 'w-40'  },
  { key: 'affiliate',    label: 'Affiliate',  width: 'w-28'  },
  { key: 'type',         label: 'Type',       width: 'w-36'  },
  { key: 'amount',       label: 'Amount',     width: 'w-24'  },
  { key: 'due_date',     label: 'Due Date',   width: 'w-28'  },
  { key: 'paid_date',    label: 'Paid Date',  width: 'w-28'  },
  { key: 'status',       label: 'Status',     width: 'w-24'  },
  { key: 'source',       label: 'Source',     width: 'w-20'  },
  { key: 'notes',        label: 'Notes',      width: 'flex-1'},
]

function SpreadsheetView({
  payments, onEdit, onMarkPaid, onAdd, onClientClick,
}: {
  payments: Payment[]
  onEdit: (p: Payment) => void
  onMarkPaid: (p: Payment) => void
  onAdd: (date?: string) => void
  onClientClick: (id: string) => void
}) {
  const [sortCol, setSortCol] = useState<string>('due_date')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc')

  function toggleSort(col: string) {
    if (sortCol === col) setSortDir(d => d === 'asc' ? 'desc' : 'asc')
    else { setSortCol(col); setSortDir('asc') }
  }

  const sorted = useMemo(() => {
    return [...payments].sort((a, b) => {
      let va = '', vb = ''
      if (sortCol === 'client') {
        va = (a.client as any)?.name ?? ''
        vb = (b.client as any)?.name ?? ''
      } else if (sortCol === 'affiliate') {
        va = (a.client as any)?.affiliate?.name ?? ''
        vb = (b.client as any)?.affiliate?.name ?? ''
      } else if (sortCol === 'type') { va = paymentLabel(a); vb = paymentLabel(b) }
      else if (sortCol === 'amount') return sortDir === 'asc' ? a.amount - b.amount : b.amount - a.amount
      else if (sortCol === 'due_date') { va = a.due_date; vb = b.due_date }
      else if (sortCol === 'paid_date') { va = a.paid_date ?? ''; vb = b.paid_date ?? '' }
      else if (sortCol === 'status') { va = a.status; vb = b.status }
      else if (sortCol === 'source') { va = a.source ?? ''; vb = b.source ?? '' }
      else if (sortCol === 'notes') { va = a.notes ?? ''; vb = b.notes ?? '' }
      return sortDir === 'asc' ? va.localeCompare(vb) : vb.localeCompare(va)
    })
  }, [payments, sortCol, sortDir])

  function fmtDate(d?: string | null) {
    if (!d) return '—'
    return new Date(d + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
  }

  const SortIcon = ({ col }: { col: string }) => {
    if (sortCol !== col) return <ChevronDown className="w-3 h-3 opacity-20" />
    return sortDir === 'asc' ? <ChevronUp className="w-3 h-3 opacity-70" /> : <ChevronDown className="w-3 h-3 opacity-70" />
  }

  return (
    <div className="bg-card border border-border rounded-2xl overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-sm border-collapse">
          <thead>
            <tr className="border-b border-border bg-background/40">
              {SPREADSHEET_COLS.map(col => (
                <th
                  key={col.key}
                  onClick={() => toggleSort(col.key)}
                  className={cn('px-3 py-2.5 text-left text-[11px] font-semibold text-muted-foreground uppercase tracking-wider cursor-pointer hover:text-foreground transition-colors select-none whitespace-nowrap', col.width)}
                >
                  <span className="flex items-center gap-1">
                    {col.label} <SortIcon col={col.key} />
                  </span>
                </th>
              ))}
              <th className="w-16 px-3 py-2.5" />
            </tr>
          </thead>
          <tbody>
            {sorted.length === 0 && (
              <tr>
                <td colSpan={SPREADSHEET_COLS.length + 1} className="px-4 py-12 text-center text-sm text-muted-foreground">
                  No payments match the current filters.
                </td>
              </tr>
            )}
            {sorted.map((p, i) => {
              const st = STATUS_STYLE[p.status] ?? STATUS_STYLE.pending
              const isPaid = ['paid','paid_late','waived','voided'].includes(p.status)
              const clientName = (p.client as any)?.name ?? '—'
              const clientId = (p.client as any)?.id
              return (
                <tr
                  key={p.id}
                  onClick={() => onEdit(p)}
                  className={cn(
                    'border-b border-border/40 cursor-pointer transition-colors group',
                    i % 2 === 0 ? 'bg-transparent' : 'bg-muted/20',
                    'hover:bg-primary/5'
                  )}
                >
                  {/* Client */}
                  <td className="px-3 py-2.5">
                    <button
                      onClick={e => { e.stopPropagation(); if (clientId) onClientClick(clientId) }}
                      className="font-medium text-foreground hover:text-primary transition-colors truncate max-w-[140px] block text-left"
                    >
                      {clientName}
                    </button>
                  </td>
                  {/* Affiliate */}
                  <td className="px-3 py-2.5">
                    {(p.client as any)?.affiliate ? (
                      <span className="flex items-center gap-1.5">
                        <AffiliateChip payment={p} size="xs" />
                        <span className="text-xs text-muted-foreground/80 truncate max-w-[80px]">{(p.client as any).affiliate.name}</span>
                      </span>
                    ) : (
                      <span className="text-muted-foreground/30 text-xs">—</span>
                    )}
                  </td>
                  {/* Type */}
                  <td className="px-3 py-2.5 text-muted-foreground/80 truncate max-w-[140px]">{paymentLabel(p)}</td>
                  {/* Amount */}
                  <td className="px-3 py-2.5 font-semibold tabular-nums">{formatCurrency(p.amount)}</td>
                  {/* Due Date */}
                  <td className="px-3 py-2.5 text-muted-foreground/80 whitespace-nowrap">{fmtDate(p.due_date)}</td>
                  {/* Paid Date */}
                  <td className="px-3 py-2.5 text-muted-foreground/80 whitespace-nowrap">{fmtDate(p.paid_date)}</td>
                  {/* Status */}
                  <td className="px-3 py-2.5">
                    <span className={cn('text-[10px] font-semibold px-2 py-0.5 rounded-full border whitespace-nowrap', st.badge)}>
                      {st.label}
                    </span>
                  </td>
                  {/* Source */}
                  <td className="px-3 py-2.5 text-muted-foreground/60 text-xs">{SOURCE_LABELS[p.source ?? ''] ?? '—'}</td>
                  {/* Notes */}
                  <td className="px-3 py-2.5 text-muted-foreground/60 text-xs truncate max-w-[200px]">{p.notes ?? '—'}</td>
                  {/* Actions */}
                  <td className="px-3 py-2.5" onClick={e => e.stopPropagation()}>
                    {!isPaid && (
                      <button
                        onClick={() => onMarkPaid(p)}
                        className="opacity-0 group-hover:opacity-100 flex items-center gap-1 text-[10px] text-emerald-400 border border-emerald-500/30 px-2 py-1 rounded-md hover:bg-emerald-500/10 transition-all whitespace-nowrap"
                      >
                        <CheckCircle className="w-3 h-3" /> Paid
                      </button>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
          <tfoot>
            <tr className="border-t border-border/60">
              <td colSpan={SPREADSHEET_COLS.length + 1} className="px-3 py-2">
                <button
                  onClick={() => onAdd()}
                  className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" /> Add row
                </button>
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  )
}

const DAY_NAMES = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat']

function CalendarView({
  payments, month, onMonthChange, onEdit, onMarkPaid, onDayClick,
}: {
  payments: Payment[]
  month: { year: number; month: number }
  onMonthChange: (m: { year: number; month: number }) => void
  onEdit: (p: Payment) => void
  onMarkPaid: (p: Payment) => void
  onDayClick: (date: string) => void
}) {
  const { year, month: mo } = month
  const today = new Date(); today.setHours(0,0,0,0)
  const isMobile = useIsMobile()

  const firstDay = new Date(year, mo, 1).getDay()
  const daysInMonth = new Date(year, mo + 1, 0).getDate()
  const cells: (number | null)[] = [...Array(firstDay).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)]
  while (cells.length % 7 !== 0) cells.push(null)

  function prevMonth() {
    onMonthChange(mo === 0 ? { year: year - 1, month: 11 } : { year, month: mo - 1 })
  }
  function nextMonth() {
    onMonthChange(mo === 11 ? { year: year + 1, month: 0 } : { year, month: mo + 1 })
  }

  function dateStr(day: number) {
    return `${year}-${String(mo + 1).padStart(2,'0')}-${String(day).padStart(2,'0')}`
  }

  function paymentsOnDay(day: number) {
    const ds = dateStr(day)
    return payments.filter(p => p.due_date === ds)
  }

  if (isMobile) {
    const daysWithPayments = Array.from({ length: daysInMonth }, (_, i) => i + 1)
      .map(day => ({ day, items: paymentsOnDay(day) }))
      .filter(d => d.items.length > 0)

    return (
      <div className="bg-card border border-border rounded-2xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3.5 border-b border-border">
          <button onClick={prevMonth} className="p-1.5 rounded-lg hover:bg-muted/40 text-muted-foreground hover:text-foreground transition-colors">
            <ChevronLeft className="w-5 h-5" />
          </button>
          <div className="text-base font-semibold">{MONTH_NAMES[mo]} {year}</div>
          <button onClick={nextMonth} className="p-1.5 rounded-lg hover:bg-muted/40 text-muted-foreground hover:text-foreground transition-colors">
            <ChevronRight className="w-5 h-5" />
          </button>
        </div>
        {daysWithPayments.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted-foreground">No payments this month</div>
        ) : (
          <div className="divide-y divide-border/40">
            {daysWithPayments.map(({ day, items }) => {
              const cellDate = new Date(year, mo, day); cellDate.setHours(0,0,0,0)
              const isToday = cellDate.getTime() === today.getTime()
              return (
                <div key={day} className="px-4 py-3">
                  <div className="flex items-center gap-2 mb-2">
                    <span className={cn(
                      'text-xs font-semibold w-6 h-6 flex items-center justify-center rounded-full flex-shrink-0',
                      isToday ? 'bg-primary text-primary-foreground' : 'text-muted-foreground bg-secondary/50'
                    )}>
                      {day}
                    </span>
                    <span className="text-xs text-muted-foreground">{DAY_NAMES[cellDate.getDay()]}</span>
                  </div>
                  <div className="space-y-1.5">
                    {items.map(p => {
                      const st = STATUS_STYLE[p.status] ?? STATUS_STYLE.pending
                      const clientName = (p.client as any)?.name ?? '?'
                      const isPaid = ['paid','paid_late','waived','voided'].includes(p.status)
                      return (
                        <div key={p.id} className={cn('rounded-lg px-3 py-2.5 border', st.calBg)} onClick={() => onEdit(p)}>
                          <div className="flex items-center justify-between gap-2">
                            <span className="flex items-center gap-1.5 min-w-0">
                              {(p.client as any)?.id ? (
                                <Link
                                  href={`/clients/${(p.client as any).id}`}
                                  className="text-sm font-semibold text-foreground hover:text-primary transition-colors truncate text-left"
                                  onClick={e => e.stopPropagation()}
                                >
                                  {clientName}
                                </Link>
                              ) : (
                                <span className="text-sm font-semibold text-foreground truncate text-left">{clientName}</span>
                              )}
                              <AffiliateChip payment={p} size="xs" />
                            </span>
                            <span className="text-sm font-bold tabular-nums flex-shrink-0">{formatCurrency(p.amount)}</span>
                          </div>
                          <div className="flex items-center justify-between gap-2 mt-1">
                            <span className="text-[11px] text-muted-foreground/70 truncate">{paymentLabel(p)}</span>
                            <span className={cn('text-[9px] font-bold px-1.5 py-0.5 rounded-full border whitespace-nowrap flex-shrink-0', st.badge)}>{st.label}</span>
                          </div>
                          {p.notes && (
                            <div className="text-[11px] text-muted-foreground/60 mt-1 truncate">{p.notes}</div>
                          )}
                          {!isPaid && (
                            <button
                              onClick={e => { e.stopPropagation(); onMarkPaid(p) }}
                              className="mt-1.5 text-[11px] text-emerald-400 flex items-center gap-1"
                            >
                              <CheckCircle className="w-3 h-3" /> Mark paid
                            </button>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="bg-card border border-border rounded-2xl overflow-hidden">
      {/* Month nav */}
      <div className="flex items-center justify-between px-6 py-4 border-b border-border">
        <button onClick={prevMonth} className="p-1.5 rounded-lg hover:bg-muted/40 text-muted-foreground hover:text-foreground transition-colors">
          <ChevronLeft className="w-5 h-5" />
        </button>
        <div className="text-lg font-semibold">{MONTH_NAMES[mo]} {year}</div>
        <button onClick={nextMonth} className="p-1.5 rounded-lg hover:bg-muted/40 text-muted-foreground hover:text-foreground transition-colors">
          <ChevronRight className="w-5 h-5" />
        </button>
      </div>

      {/* Day headers */}
      <div className="grid grid-cols-7 border-b border-border bg-background/30">
        {DAY_NAMES.map(d => (
          <div key={d} className="py-2.5 text-center text-[11px] font-semibold text-muted-foreground/50 uppercase tracking-wider">{d}</div>
        ))}
      </div>

      {/* Grid */}
      <div className="grid grid-cols-7" style={{ gridAutoRows: 'minmax(130px, auto)' }}>
        {cells.map((day, idx) => {
          if (!day) return <div key={`empty-${idx}`} className={cn('border-r border-b border-border/20 bg-background/10', idx % 7 === 6 && 'border-r-0')} />

          const cellDate = new Date(year, mo, day); cellDate.setHours(0,0,0,0)
          const isToday = cellDate.getTime() === today.getTime()
          const dayPayments = paymentsOnDay(day)
          const isLastRow = idx >= cells.length - 7
          const ds = dateStr(day)

          return (
            <div
              key={`day-${idx}`}
              className={cn(
                'border-r border-b border-border/20 p-2 min-h-[130px] cursor-pointer hover:bg-muted/10 transition-colors group/day',
                isLastRow && 'border-b-0',
                idx % 7 === 6 && 'border-r-0',
              )}
              onClick={() => onDayClick(ds)}
            >
              {/* Day number */}
              <div className={cn(
                'text-xs font-semibold w-7 h-7 flex items-center justify-center rounded-full mb-1.5 transition-colors group-hover/day:bg-muted/30',
                isToday ? 'bg-primary text-primary-foreground group-hover/day:bg-primary' : 'text-muted-foreground/60',
              )}>
                {day}
              </div>

              {/* Payment cards */}
              <div className="space-y-1" onClick={e => e.stopPropagation()}>
                {dayPayments.map(p => {
                  const st = STATUS_STYLE[p.status] ?? STATUS_STYLE.pending
                  const clientName = (p.client as any)?.name ?? '?'
                  const isPaid = ['paid','paid_late','waived','voided'].includes(p.status)

                  return (
                    <div
                      key={p.id}
                      className={cn('rounded-lg px-2.5 py-2 border cursor-pointer hover:brightness-110 transition-all group/card', st.calBg)}
                      onClick={() => onEdit(p)}
                    >
                      {/* Client + amount row */}
                      <div className="flex items-center justify-between gap-1 mb-1">
                        <span className="flex items-center gap-1 min-w-0">
                          {(p.client as any)?.id ? (
                            <Link
                              href={`/clients/${(p.client as any).id}`}
                              className="text-xs font-semibold text-foreground hover:text-primary transition-colors truncate text-left"
                              onClick={e => e.stopPropagation()}
                            >
                              {clientName}
                            </Link>
                          ) : (
                            <span className="text-xs font-semibold text-foreground truncate text-left">{clientName}</span>
                          )}
                          <AffiliateChip payment={p} size="xs" />
                        </span>
                        <span className="text-xs font-bold tabular-nums flex-shrink-0">{formatCurrency(p.amount)}</span>
                      </div>
                      {/* Type */}
                      <div className="text-[10px] text-muted-foreground/70 truncate">{paymentLabel(p)}</div>
                      {p.notes && (
                        <div className="text-[10px] text-muted-foreground/50 truncate mt-0.5 mb-1">{p.notes}</div>
                      )}
                      {/* Status badge + mark paid */}
                      <div className="flex items-center justify-between gap-1">
                        <span className={cn('text-[9px] font-bold px-1.5 py-0.5 rounded-full border whitespace-nowrap', st.badge)}>{st.label}</span>
                        {!isPaid && (
                          <button
                            onClick={e => { e.stopPropagation(); onMarkPaid(p) }}
                            className="opacity-0 group-hover/card:opacity-100 text-emerald-400 hover:text-emerald-300 transition-all flex-shrink-0"
                            title="Mark paid"
                          >
                            <CheckCircle className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
