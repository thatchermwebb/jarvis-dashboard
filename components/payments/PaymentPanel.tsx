'use client'

import { useState, useEffect, useCallback } from 'react'
import { toast } from 'sonner'
import { Plus, Check, CalendarDays, Repeat, Trash2, Pencil, PauseCircle, XCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn, formatCurrency, formatDate, localToday } from '@/lib/utils'
import type { Payment, PaymentSchedule, PaymentType, PaymentFrequency } from '@/types'

const PAYMENT_TYPES: { value: PaymentType; label: string }[] = [
  { value: 'retainer_monthly', label: 'Retainer (1 month)' },
  { value: 'retainer_quarterly', label: 'Retainer (3 months)' },
  { value: 'retainer_biweekly', label: 'Retainer (2 weeks)' },
  { value: 'retainer_weekly', label: 'Retainer (1 week)' },
  { value: 'deposit', label: 'Deposit' },
  { value: 'remaining_balance', label: 'Remaining Balance' },
  { value: 'one_time', label: 'One-Time' },
  { value: 'rev_share', label: 'Rev-Share' },
]

const STATUS_CONFIG: Record<string, { label: string; color: string }> = {
  pending:   { label: 'Open',      color: 'text-yellow-400 border-yellow-800 bg-yellow-950/40' },
  paid:      { label: 'Paid',      color: 'text-emerald-400 border-emerald-800 bg-emerald-950/40' },
  paid_late: { label: 'Paid Late', color: 'text-emerald-500/60 border-emerald-700/40 bg-emerald-900/20' },
  overdue:   { label: 'Overdue',   color: 'text-red-400 border-red-800 bg-red-950/40' },
  waived:    { label: 'Waived',    color: 'text-muted-foreground border-border bg-secondary/30' },
}

function typeLabel(t: string) {
  return PAYMENT_TYPES.find((p) => p.value === t)?.label ?? t
}

interface Props {
  clientId: string
  clientName?: string
  clientStage?: string
}

export function PaymentPanel({ clientId, clientName, clientStage }: Props) {
  // No read-only role remains; associates manage payments for their own clients
  // (the API enforces the affiliate scope).
  const readOnly = false
  const [payments, setPayments] = useState<Payment[]>([])
  const [schedules, setSchedules] = useState<PaymentSchedule[]>([])
  const [loading, setLoading] = useState(true)
  const [addOpen, setAddOpen] = useState(false)
  const [scheduleOpen, setScheduleOpen] = useState(false)
  const [editPayment, setEditPayment] = useState<Payment | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    const [pRes, sRes] = await Promise.all([
      fetch(`/api/payments?client_id=${clientId}`),
      fetch(`/api/payment-schedules?client_id=${clientId}`),
    ])
    const [pData, sData] = await Promise.all([pRes.json(), sRes.json()])
    const today = localToday()
    const normalized = (Array.isArray(pData) ? pData : []).map((p: Payment) =>
      p.status === 'pending' && p.due_date && p.due_date < today ? { ...p, status: 'overdue' as const } : p
    )
    setPayments(normalized)
    setSchedules(Array.isArray(sData) ? sData : [])
    setLoading(false)
  }, [clientId])

  useEffect(() => { load() }, [load])

  async function markStatus(id: string, status: string) {
    // Send today's browser-local date; the server decides paid vs paid_late
    // from paid_date vs due_date (not from the row's overdue bucket).
    const paidDate = localToday()
    const isPay = status === 'paid'
    try {
      const res = await fetch(`/api/payments/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(isPay ? { status: 'paid', paid_date: paidDate } : { status }),
      })
      const updated = await res.json().catch(() => null)
      setPayments((prev) => prev.map((p) => p.id === id
        ? { ...p, status: (updated?.status ?? status) as any, paid_date: isPay ? paidDate : p.paid_date }
        : p))
      toast.success(isPay ? 'Marked as paid' : 'Updated')
    } catch {
      toast.error('Failed to update')
    }
  }

  async function deletePayment(id: string) {
    await fetch(`/api/payments/${id}`, { method: 'DELETE' })
    setPayments((prev) => prev.filter((p) => p.id !== id))
    toast.success('Deleted')
  }

  async function cancelSchedule(id: string) {
    if (!confirm('Cancel this plan? All future unpaid invoices will be voided.')) return
    const res = await fetch(`/api/payment-schedules/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'cancel' }),
    })
    if (res.ok) { toast.success('Plan cancelled — future invoices voided'); load() }
    else toast.error('Failed to cancel plan')
  }

  async function pauseSchedule(id: string) {
    if (!confirm('Pause this plan? Future invoices stay open but no new ones will generate.')) return
    const res = await fetch(`/api/payment-schedules/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'pause' }),
    })
    if (res.ok) { toast.success('Plan paused'); load() }
    else toast.error('Failed to pause plan')
  }

  async function resumeSchedule(id: string) {
    const res = await fetch(`/api/payment-schedules/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ active: true }),
    })
    if (res.ok) { toast.success('Plan resumed'); load() }
    else toast.error('Failed to resume plan')
  }

  const isChurnedOrPaused = clientStage === 'churned' || clientStage === 'paused'

  async function voidFutureInvoices() {
    if (!confirm('Void all future unpaid invoices for this client? This clears their upcoming & projected billing. Paid invoices are untouched.')) return
    const res = await fetch('/api/payments/void-future', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: clientId }),
    })
    const data = await res.json().catch(() => null)
    if (res.ok) { toast.success(`Voided ${data?.voided ?? 0} future invoice${data?.voided === 1 ? '' : 's'}`); load() }
    else toast.error(data?.error || 'Failed to void invoices')
  }

  const overdue = payments.filter((p) => p.status === 'overdue')
  const upcoming = payments.filter((p) => p.status === 'pending')
  const history = payments.filter((p) => ['paid', 'paid_late', 'waived'].includes(p.status))

  const totalOwed = [...overdue, ...upcoming].reduce((s, p) => s + p.amount, 0)
  const totalPaid = history.filter((p) => p.status !== 'waived').reduce((s, p) => s + p.amount, 0)

  return (
    <div className="space-y-4">
      {/* Summary + actions */}
      <div className="flex items-center justify-between">
        <div className="flex gap-4 text-xs text-muted-foreground">
          {totalOwed > 0 && <span className="text-yellow-400 font-medium">{formatCurrency(totalOwed)} upcoming</span>}
          {totalPaid > 0 && <span className="text-emerald-400">{formatCurrency(totalPaid)} collected</span>}
        </div>
        <div className={cn('flex gap-2', readOnly && 'hidden')}>
          {isChurnedOrPaused && (
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs gap-1 border-red-500/40 text-red-400 hover:bg-red-500/10 hover:text-red-300"
              onClick={voidFutureInvoices}
            >
              <XCircle className="w-3 h-3" /> Void Future Invoices
            </Button>
          )}
          <Button size="sm" variant="outline" className="h-7 text-xs gap-1" onClick={() => setScheduleOpen(true)}>
            <Repeat className="w-3 h-3" /> Set Schedule
          </Button>
          <Button size="sm" variant="outline" className="h-7 text-xs gap-1" onClick={() => setAddOpen(true)}>
            <Plus className="w-3 h-3" /> Add Payment
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="h-24 bg-card border border-border rounded-xl animate-pulse" />
      ) : payments.length === 0 ? (
        <div className="bg-card border border-border rounded-xl p-6 text-center text-xs text-muted-foreground">
          No payments yet. Add a one-time payment or set a recurring schedule.
        </div>
      ) : (
        <div className="space-y-4">
          {/* Overdue */}
          {overdue.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-red-400 uppercase tracking-wider">Overdue ({overdue.length})</div>
              {overdue.map((p) => (
                <PaymentRow key={p.id} payment={p} onMark={(s) => markStatus(p.id, s)} onDelete={() => deletePayment(p.id)} onEdit={() => setEditPayment(p)} />
              ))}
            </div>
          )}

          {/* Upcoming */}
          {upcoming.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-yellow-400 uppercase tracking-wider">Upcoming ({upcoming.length})</div>
              {upcoming.map((p) => (
                <PaymentRow key={p.id} payment={p} onMark={(s) => markStatus(p.id, s)} onDelete={() => deletePayment(p.id)} onEdit={() => setEditPayment(p)} />
              ))}
            </div>
          )}

          {/* History */}
          {history.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">History ({history.length})</div>
              {history.map((p) => (
                <PaymentRow key={p.id} payment={p} onMark={(s) => markStatus(p.id, s)} onDelete={() => deletePayment(p.id)} onEdit={() => setEditPayment(p)} />
              ))}
            </div>
          )}

          {/* Schedules */}
          {schedules.length > 0 && (
            <div className="space-y-1.5 pt-2 border-t border-border">
              <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Recurring Schedules</div>
              {schedules.map((s) => (
                <div key={s.id} className={cn('bg-card border rounded-lg px-3 py-2.5 text-xs', s.active ? 'border-border' : 'border-border/40 opacity-60')}>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-1 min-w-0">
                      <Repeat className="w-3 h-3 text-muted-foreground flex-shrink-0" />
                      <span className="text-foreground font-medium truncate">{s.label || typeLabel(s.payment_type)}</span>
                      <span className="text-muted-foreground">{formatCurrency(s.amount)} · {s.frequency}</span>
                      {!s.active && <span className="text-[10px] text-amber-400 border border-amber-500/30 bg-amber-500/10 rounded px-1.5 py-0.5">Paused</span>}
                    </div>
                    <div className={cn('flex items-center gap-1 flex-shrink-0', readOnly && 'hidden')}>
                      {s.active ? (
                        <>
                          <button onClick={() => pauseSchedule(s.id)} title="Pause plan"
                            className="p-1 text-muted-foreground/50 hover:text-amber-400 transition-colors">
                            <PauseCircle className="w-3.5 h-3.5" />
                          </button>
                          <button onClick={() => cancelSchedule(s.id)} title="Cancel plan — void future invoices"
                            className="p-1 text-muted-foreground/50 hover:text-red-400 transition-colors">
                            <XCircle className="w-3.5 h-3.5" />
                          </button>
                        </>
                      ) : (
                        <button onClick={() => resumeSchedule(s.id)}
                          className="text-[10px] text-primary/70 hover:text-primary transition-colors px-1.5 py-0.5 border border-primary/20 rounded">
                          Resume
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="text-muted-foreground/60 mt-0.5 pl-5">from {s.start_date}{s.end_date ? ` → ${s.end_date}` : ''}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <AddPaymentDialog open={addOpen} onClose={() => setAddOpen(false)} clientId={clientId} clientName={clientName} onSaved={load} />
      <AddScheduleDialog open={scheduleOpen} onClose={() => setScheduleOpen(false)} clientId={clientId} clientName={clientName} onSaved={load} />
      {editPayment && (
        <EditPaymentDialog payment={editPayment} onClose={() => setEditPayment(null)} onSaved={() => { load(); setEditPayment(null) }} />
      )}
    </div>
  )
}

function PaymentRow({ payment: p, onMark, onDelete, onEdit }: {
  payment: Payment; onMark: (s: string) => void; onDelete: () => void; onEdit: () => void
}) {
  const readOnly = false
  const cfg = STATUS_CONFIG[p.status] ?? STATUS_CONFIG.pending
  const isPaid = p.status === 'paid' || p.status === 'paid_late' || p.status === 'waived'

  return (
    <div className="bg-card border border-border rounded-lg px-3 py-2.5 flex items-center gap-3">
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-sm font-medium text-foreground">{formatCurrency(p.amount)}</span>
          <span className="text-xs text-muted-foreground">
            {typeLabel(p.payment_type)}
            {p.payment_type === 'rev_share' && p.rev_share_percent != null && ` (${p.rev_share_percent}%)`}
          </span>
          <Badge variant="outline" className={cn('text-[10px] px-1.5', cfg.color)}>{cfg.label}</Badge>
        </div>
        <div className="text-xs text-muted-foreground mt-0.5 flex items-center gap-2">
          <CalendarDays className="w-3 h-3 flex-shrink-0" />
          Due {formatDate(p.due_date)}
          {p.paid_date && <span>· Paid {formatDate(p.paid_date)}</span>}
          {p.notes && <span>· {p.notes}</span>}
        </div>
      </div>
      <div className="flex items-center gap-1 flex-shrink-0">
        {!isPaid && (
          <Button size="sm" variant="ghost" className="h-7 text-xs text-emerald-400 hover:text-emerald-300 hover:bg-emerald-950/40 px-2 gap-1" onClick={() => onMark('paid')}>
            <Check className="w-3 h-3" /> Paid
          </Button>
        )}

        <Button size="sm" variant="ghost" className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground" onClick={onEdit}>
          <Pencil className="w-3 h-3" />
        </Button>
        <Button size="sm" variant="ghost" className="h-7 w-7 p-0 text-muted-foreground hover:text-red-400" onClick={onDelete}>
          <Trash2 className="w-3 h-3" />
        </Button>
      </div>
    </div>
  )
}

function AddPaymentDialog({ open, onClose, clientId, clientName, onSaved }: {
  open: boolean; onClose: () => void; clientId: string; clientName?: string; onSaved: () => void
}) {
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState({ payment_type: 'retainer_monthly' as PaymentType, amount: '', rev_share_percent: '', due_date: '', notes: '' })

  function set(field: string, value: string) { setForm((f) => ({ ...f, [field]: value })) }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!form.amount || !form.due_date) return toast.error('Amount and due date required')
    setSaving(true)
    try {
      const res = await fetch('/api/payments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...form,
          amount: Number(form.amount),
          rev_share_percent: form.payment_type === 'rev_share' && form.rev_share_percent !== '' ? Number(form.rev_share_percent) : null,
          client_id: clientId,
          status: 'pending',
        }),
      })
      if (!res.ok) throw new Error()
      toast.success('Payment added')
      onSaved()
      onClose()
      setForm({ payment_type: 'retainer_monthly', amount: '', rev_share_percent: '', due_date: '', notes: '' })
    } catch { toast.error('Failed') } finally { setSaving(false) }
  }

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="max-w-sm bg-card border-border">
        <DialogHeader><DialogTitle>Add Payment{clientName ? ` — ${clientName}` : ''}</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="space-y-3 mt-2">
          <div className="space-y-1.5">
            <Label>Type</Label>
            <Select value={form.payment_type} onValueChange={(v) => v && set('payment_type', v)}>
              <SelectTrigger className="bg-secondary/50"><SelectValue /></SelectTrigger>
              <SelectContent>{PAYMENT_TYPES.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Amount ($)</Label>
              <Input type="number" value={form.amount} onChange={(e) => set('amount', e.target.value)} placeholder="500" className="bg-secondary/50" />
            </div>
            <div className="space-y-1.5">
              <Label>Due Date</Label>
              <Input type="date" value={form.due_date} onChange={(e) => set('due_date', e.target.value)} className="bg-secondary/50" />
            </div>
          </div>
          {form.payment_type === 'rev_share' && (
            <div className="space-y-1.5">
              <Label>Rev-Share %</Label>
              <Input type="number" step="0.01" min="0" max="100" value={form.rev_share_percent} onChange={(e) => set('rev_share_percent', e.target.value)} placeholder="15" className="bg-secondary/50" />
            </div>
          )}
          <div className="space-y-1.5">
            <Label>Notes</Label>
            <Input value={form.notes} onChange={(e) => set('notes', e.target.value)} placeholder="Optional note..." className="bg-secondary/50" />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={saving}>{saving ? 'Saving...' : 'Add Payment'}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function EditPaymentDialog({ payment, onClose, onSaved }: { payment: Payment; onClose: () => void; onSaved: () => void }) {
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState({
    payment_type: payment.payment_type,
    amount: String(payment.amount),
    rev_share_percent: payment.rev_share_percent != null ? String(payment.rev_share_percent) : '',
    due_date: payment.due_date,
    paid_date: payment.paid_date ?? '',
    status: payment.status,
    notes: payment.notes ?? '',
  })

  function set(field: string, value: string) { setForm((f) => ({ ...f, [field]: value })) }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    try {
      const res = await fetch(`/api/payments/${payment.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...form,
          amount: Number(form.amount),
          rev_share_percent: form.payment_type === 'rev_share' && form.rev_share_percent !== '' ? Number(form.rev_share_percent) : null,
          paid_date: form.paid_date || null,
        }),
      })
      if (!res.ok) throw new Error()
      toast.success('Payment updated')
      onSaved()
    } catch { toast.error('Failed to update') } finally { setSaving(false) }
  }

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-sm bg-card border-border">
        <DialogHeader><DialogTitle>Edit Payment</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="space-y-3 mt-2">
          <div className="space-y-1.5">
            <Label>Type</Label>
            <Select value={form.payment_type} onValueChange={(v) => v && set('payment_type', v)}>
              <SelectTrigger className="bg-secondary/50"><SelectValue /></SelectTrigger>
              <SelectContent>{PAYMENT_TYPES.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Status</Label>
            <Select value={form.status} onValueChange={(v) => v && set('status', v)}>
              <SelectTrigger className="bg-secondary/50"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="pending">Pending</SelectItem>
                <SelectItem value="paid">Paid</SelectItem>
                <SelectItem value="paid_late">Paid Late</SelectItem>
                <SelectItem value="overdue">Overdue</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Amount ($)</Label>
              <Input type="number" value={form.amount} onChange={(e) => set('amount', e.target.value)} className="bg-secondary/50" />
            </div>
            <div className="space-y-1.5">
              <Label>Due Date</Label>
              <Input type="date" value={form.due_date} onChange={(e) => set('due_date', e.target.value)} className="bg-secondary/50" />
            </div>
          </div>
          {form.payment_type === 'rev_share' && (
            <div className="space-y-1.5">
              <Label>Rev-Share %</Label>
              <Input type="number" step="0.01" min="0" max="100" value={form.rev_share_percent} onChange={(e) => set('rev_share_percent', e.target.value)} placeholder="15" className="bg-secondary/50" />
            </div>
          )}
          <div className="space-y-1.5">
            <Label>Paid Date</Label>
            <Input type="date" value={form.paid_date} onChange={(e) => set('paid_date', e.target.value)} className="bg-secondary/50" />
          </div>
          <div className="space-y-1.5">
            <Label>Notes</Label>
            <Input value={form.notes} onChange={(e) => set('notes', e.target.value)} placeholder="Optional note..." className="bg-secondary/50" />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={saving}>{saving ? 'Saving...' : 'Save Changes'}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// One consolidated billing cadence → drives both payment_type and frequency.
const BILLING_PLANS: { value: string; label: string; payment_type: PaymentType; frequency: PaymentFrequency }[] = [
  { value: 'monthly',   label: 'Monthly Retainer',       payment_type: 'retainer_monthly',   frequency: 'monthly' },
  { value: 'quarterly', label: 'Quarterly — 3-Month PIF', payment_type: 'retainer_quarterly', frequency: 'quarterly' },
  { value: 'biweekly',  label: 'Bi-weekly Retainer',      payment_type: 'retainer_biweekly',  frequency: 'biweekly' },
  { value: 'weekly',    label: 'Weekly Retainer',         payment_type: 'retainer_weekly',    frequency: 'weekly' },
  { value: 'rev_share', label: 'Rev-Share (Monthly)',     payment_type: 'rev_share',          frequency: 'monthly' },
  { value: 'one_time',  label: 'One-Time',                payment_type: 'one_time',           frequency: 'one_time' },
]

function AddScheduleDialog({ open, onClose, clientId, clientName, onSaved }: {
  open: boolean; onClose: () => void; clientId: string; clientName?: string; onSaved: () => void
}) {
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState({
    billing: 'monthly',
    amount: '', rev_share_percent: '', start_date: '', end_date: '', notes: '',
  })

  function set(field: string, value: string) { setForm((f) => ({ ...f, [field]: value })) }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!form.amount || !form.start_date) return toast.error('Amount and start date required')
    const plan = BILLING_PLANS.find((p) => p.value === form.billing) ?? BILLING_PLANS[0]
    setSaving(true)
    try {
      const res = await fetch('/api/payment-schedules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          payment_type: plan.payment_type,
          frequency: plan.frequency,
          amount: Number(form.amount),
          rev_share_percent: plan.payment_type === 'rev_share' && form.rev_share_percent !== '' ? Number(form.rev_share_percent) : null,
          start_date: form.start_date,
          end_date: form.end_date || undefined,
          notes: form.notes,
          client_id: clientId,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error)
      toast.success(`Plan created — ${data.payments_created} invoices generated`)
      onSaved(); onClose()
    } catch (err) { toast.error(String(err)) } finally { setSaving(false) }
  }

  const fieldClass = 'w-full rounded-md border border-border bg-secondary/50 px-3 h-9 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:border-primary/50'
  const labelClass = 'text-xs font-medium text-muted-foreground uppercase tracking-wider block mb-1.5'

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="max-w-lg bg-card border-border">
        <DialogHeader><DialogTitle>Set Pay Schedule{clientName ? ` — ${clientName}` : ''}</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="space-y-4 mt-2">
          <div>
            <label className={labelClass}>Billing</label>
            <select value={form.billing} onChange={(e) => set('billing', e.target.value)}
              className={fieldClass + ' cursor-pointer'}>
              {BILLING_PLANS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className={labelClass}>Amount ($)</label>
              <input type="number" value={form.amount} onChange={(e) => set('amount', e.target.value)} placeholder="500" className={fieldClass} />
            </div>
            <div>
              <label className={labelClass}>Start Date</label>
              <input type="date" value={form.start_date} onChange={(e) => set('start_date', e.target.value)} className={fieldClass} />
            </div>
          </div>
          {form.billing === 'rev_share' && (
            <div>
              <label className={labelClass}>Rev-Share %</label>
              <div className="relative">
                <input type="number" step="0.01" min="0" max="100" value={form.rev_share_percent}
                  onChange={(e) => set('rev_share_percent', e.target.value)} placeholder="15" className={fieldClass + ' pr-8'} />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">%</span>
              </div>
              <p className="text-xs text-muted-foreground mt-1">The revenue-share rate for each invoice. Amount above is the dollars billed per period.</p>
            </div>
          )}
          <div>
            <label className={labelClass}>End Date <span className="text-muted-foreground/40 font-normal normal-case tracking-normal">(optional)</span></label>
            <input type="date" value={form.end_date} onChange={(e) => set('end_date', e.target.value)} className={fieldClass} />
          </div>
          <div>
            <label className={labelClass}>Notes</label>
            <textarea value={form.notes} onChange={(e) => set('notes', e.target.value)} placeholder="Pay plan details..." rows={2}
              className="w-full rounded-md border border-border bg-secondary/50 px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:border-primary/50 resize-none" />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={saving}>{saving ? 'Creating...' : 'Create Payment Plan'}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
