import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getAffiliateScope, callerCanAccessClient } from '@/lib/auth-server'
import { PAID_STATUSES, dispatchPaymentSucceeded } from '@/lib/webhooks'

export const runtime = 'nodejs'

export async function GET(req: NextRequest) {
  const supabase = await createClient()
  const { searchParams } = new URL(req.url)
  const clientId = searchParams.get('client_id')
  const status = searchParams.get('status')

  // Associates only see payments belonging to their own affiliated clients.
  // `!inner` makes the embedded client a join filter rather than a nullable side-load.
  const scope = await getAffiliateScope()
  const clientJoin = scope
    ? 'client:clients!inner(id, name, business_name, affiliate_id, affiliate:affiliates(id, name, initials))'
    : 'client:clients(id, name, business_name, affiliate_id, affiliate:affiliates(id, name, initials))'

  // PostgREST caps every response at ~1000 rows. With thousands of recurring
  // retainer invoices, a single unpaginated query silently drops the tail —
  // and because we order by due_date ascending, the rows that vanish are the
  // FUTURE-dated ones, so the calendar/list/table go blank partway through the
  // upcoming months. Page through with .range() until every row is fetched.
  // (Secondary sort on id keeps paging deterministic across due_date ties.)
  const PAGE = 1000
  type Row = Record<string, unknown>
  const all: Row[] = []
  for (let from = 0; ; from += PAGE) {
    let query = supabase
      .from('payments')
      .select(`*, ${clientJoin}`)
      .order('due_date', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1)

    if (scope) query = query.eq('client.affiliate_id', scope)
    if (clientId) query = query.eq('client_id', clientId)
    if (status) query = query.eq('status', status)

    const { data, error } = await query
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })

    const page = (data ?? []) as Row[]
    all.push(...page)
    if (page.length < PAGE) break // last page reached
  }
  return NextResponse.json(all)
}

export async function POST(req: NextRequest) {
  const supabase = await createClient()
  const body = await req.json()
  if (!(await callerCanAccessClient(supabase, body.client_id))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  // Overdue only if due_date is strictly before today (yesterday or earlier)
  if (body.status === 'pending' && body.due_date) {
    const today = new Date(); today.setHours(0,0,0,0)
    const due = new Date(body.due_date + 'T00:00:00')
    if (due < today) body.status = 'overdue'
  }

  const { data, error } = await supabase.from('payments').insert(body).select().single()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  // A payment logged as already paid → fire the outbound webhook (best-effort).
  if (PAID_STATUSES.has(data.status)) {
    const { data: client } = await supabase
      .from('clients')
      .select('id, name, business_name, email, phone, market_location, stage, monthly_retainer')
      .eq('id', data.client_id)
      .maybeSingle()
    await dispatchPaymentSucceeded(supabase, data, client)
  }

  return NextResponse.json(data, { status: 201 })
}
