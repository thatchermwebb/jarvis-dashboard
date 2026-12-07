export type ClientStage =
  | 'onboarding'
  | 'onboarding_stage_2'
  | 'free_trial'
  | 'free_trial_pending'
  | 'trial_ending_soon'
  | 'trial_concluded'
  | 'active_client'
  | 'overdue'
  | 'payment_issue'
  | 'paused'
  | 'churn_risk'
  | 'churned'
  | 'free_trial_lost'
  | 'won_back'
  | 'do_not_contact'

export type ClientSentiment =
  | 'happy'
  | 'neutral'
  | 'confused'
  | 'concerned'
  | 'frustrated'
  | 'angry'
  | 'ghosting'
  | 'close_ready'

export type UrgencyLevel = 'low' | 'medium' | 'high' | 'critical'

export type PaymentStatus = 'current' | 'failed' | 'pending' | 'discounted'

export type AdStatus = 'live' | 'off' | 'rejected' | 'limited_learning'

export type LogType = 'call' | 'text' | 'voicemail' | 'meeting' | 'note' | 'email'

export type LogOutcome =
  | 'answered'
  | 'voicemail'
  | 'texted'
  | 'no_answer'
  | 'meeting_booked'

export type TaskType =
  | 'build_ads'
  | 'upload_creatives'
  | 'fix_ai'
  | 'fix_crm'
  | 'check_leads'
  | 'change_location'
  | 'pause_campaign'
  | 'launch_campaign'
  | 'add_hooks'
  | 'check_rejected_ad'
  | 'add_drive_assets'
  | 'verify_calendar'
  | 'check_payment'

export type TaskPriority = 'urgent' | 'high' | 'medium' | 'low'

export type TaskStatus = 'open' | 'in_progress' | 'done' | 'blocked'

export interface Affiliate {
  id: string
  name: string
  initials: string
  /** Percent of each client payment paid to this affiliate as commission (e.g. 10 = 10%). */
  commission_rate?: number
  created_at: string
}

/** Status of a single affiliate commission (derived from its underlying payment). */
export type CommissionStatus = 'paid' | 'open' | 'overdue'

/** One commission line = one client payment × the affiliate's rate. */
export interface CommissionLine {
  payment_id: string
  client_id: string
  client_name: string
  payment_type: string
  payment_amount: number
  commission: number
  due_date: string
  /** When the client paid the underlying payment, if collected. */
  payment_paid_date?: string | null
  payment_status: string
  status: CommissionStatus
  /** When the commission was paid out to the affiliate, if it has been. */
  commission_paid_date?: string | null
  marked_by?: string | null
}

export interface AffiliateCommissionData {
  affiliate: (Affiliate & { commission_rate: number }) | null
  /** Populated for admins only — the roster to toggle between. */
  affiliates: Affiliate[]
  lines: CommissionLine[]
  /** Current MRR across this affiliate's active clients. */
  mrr: number
  client_count: number
}

// Where the client's owner is in their business journey.
export type GrowthStage = 'launching' | 'hiring' | 'scaling'

// Contract lifecycle.
export type ContractStatus = 'proposed' | 'sent' | 'signed' | 'over'

export interface Client {
  id: string
  created_at: string
  updated_at: string
  signed_at?: string
  /** When the client actually entered churned/paused. Stamped once on that
   *  transition (see clients PATCH); Reports buckets churn by this, not updated_at. */
  churned_at?: string | null
  created_by?: string

  // Core
  name: string
  business_name?: string
  owner_name?: string
  phone?: string
  email?: string
  market_location?: string
  timezone?: string
  stage: ClientStage
  assigned_owner?: string
  assigned_va?: string
  assigned_closer?: string
  monthly_retainer?: number
  payment_frequency?: string
  payment_status?: PaymentStatus
  deal_notes?: string
  /** Intro-call discovery worksheet (Connection / Situation / Problem / Solution). Keyed by field id. */
  discovery_profile?: Record<string, string> | null
  advertised_package?: string
  /** Prospect Tier (1=bought-in, 2=unsure, 3=uncertain) — sales qualification. */
  prospect_tier?: number | null
  /** Creative the client is currently running, picked from the Creative Library. */
  creative_package?: string | null
  growth_stage?: GrowthStage
  affiliate_id?: string
  affiliate?: Affiliate

  // Contract
  contract_status?: ContractStatus
  contract_start?: string
  contract_end?: string
  contract_payment_count?: number
  contract_total_value?: number

  // Trial
  trial_start?: string
  trial_end?: string
  trial_health_score?: number
  close_probability?: number
  close_call_booked?: boolean
  trial_outcome?: string
  trial_lost_reason?: string

  // Communication
  last_contact_date?: string
  last_contact_method?: string
  last_call_outcome?: string
  last_call_summary?: string
  last_client_sentiment?: ClientSentiment
  next_followup_date?: string | null
  followup_reason?: string | null
  suggested_message?: string
  promises_made?: string
  objections?: string
  client_concerns?: string

  // Ads
  ad_status?: AdStatus
  new_ads?: boolean
  campaign_link?: string
  ad_account_link?: string
  /** Ad platform account ID (e.g. act_123…) — typed on the profile. */
  ad_account_id?: string | null
  budget?: number
  spend?: number
  leads?: number
  cpl?: number
  bookings?: number
  cost_per_booking?: number
  best_ad?: string
  worst_ad?: string
  creative_status?: string
  location_targeting?: string
  last_ad_change?: string
  next_ad_action?: string

  // AI/CRM
  ghl_location_link?: string
  ai_status?: string
  avg_ai_response_time?: string
  phone_numbers_collected?: number
  vehicle_info_collected?: boolean
  area_collected?: boolean
  conversations_needing_human?: number
  missed_conversations?: number
  booking_rate?: number
  crm_issue?: boolean

  // Risk
  churn_risk_score?: number
  risk_reason?: string
  save_action?: string
  thatcher_needed?: boolean
  va_needed?: boolean
  trepp_needed?: boolean
  /** Pulls this client onto Diego's call list regardless of stage (overrides the active→Trepp default). */
  diego_needed?: boolean
  payment_issue?: boolean
  /** Moves this call into the separate "Call Backs" bin on the Calls queue. */
  callback?: boolean
  /** Moves this call into the separate "Stalled Onboarding" bin on the Calls queue. */
  stalled_onboarding?: boolean
  /** Unreachable/ghosting marker — moves the call into the "Follow Ups" bin. */
  follow_up?: boolean
  /** Date the client entered Follow Ups (starts the days-tried tracker). */
  follow_up_since?: string | null
  urgency_level?: UrgencyLevel

  // ── Luna: we pay this client's ad-spend and bill them a recurring subscription.
  /** Marks the client as running in Luna — shows them on the Luna tracker. */
  running_in_luna?: boolean
  /** Luna ad account is live. */
  luna_live?: boolean
  /** The recurring subscription invoice has been sent. */
  luna_subscription_sent?: boolean
  /** Recurring amount we bill them for ad-spend. */
  luna_payment_amount?: number
  /** Billing cadence for the Luna subscription: 'day' | 'week' | 'month'. */
  luna_payment_frequency?: string
  /** Date the client's Luna ad was paused (set when Luna → Paused). */
  luna_paused_at?: string | null
  /** Date the subscription payment failed. Overdue is derived from this. */
  luna_failed_at?: string | null
  /** Which kind of pause when Luna is not live: 'client' | 'trial'. */
  luna_pause_type?: string | null
  /** Current ad-spend subscription period (end = when it's due to renew). */
  luna_spend_start?: string | null
  luna_spend_end?: string | null

  // AI situation summary (cached)
  ai_situation_summary?: string | null
  ai_summary_updated_at?: string | null

  // Links
  slack_thread?: string
  google_drive_folder?: string

  // Computed (not in DB)
  priority_score?: number
  trial_days_left?: number
}

export interface JarvisMemory {
  id: string
  created_at: string
  user_id: string
  content: string
  category: 'preference' | 'fact' | 'client' | 'instruction'
  client_id?: string | null
  active: boolean
}

export interface CommunicationLog {
  id: string
  client_id: string
  created_at: string
  log_type?: LogType
  outcome?: LogOutcome
  summary?: string
  sentiment?: ClientSentiment
  promises_made?: string
  objections?: string
  next_step?: string
  followup_date?: string
  created_by?: string
  ad_creative?: string
  trial_notes?: string
}

export interface Task {
  id: string
  client_id?: string | null
  created_at: string
  updated_at: string
  title?: string
  task_type?: TaskType
  priority?: TaskPriority
  assigned_va?: string
  assigned_to?: string
  due_date?: string
  due_time?: string
  status?: TaskStatus
  slack_sent?: boolean
  notes?: string
  asset_links?: string
  client?: Pick<Client, 'id' | 'name' | 'stage'> | null
}

export interface TimelineEvent {
  id: string
  client_id: string
  created_at: string
  event_type?: string
  description?: string
  created_by?: string
  metadata?: Record<string, unknown>
}

export interface CloseBrief {
  id: string
  client_id: string
  created_at: string
  trial_dates?: string
  results_summary?: string
  client_mood?: string
  main_pain?: string
  best_closing_angle?: string
  potential_objection?: string
  recommended_offer?: string
  diego_notes?: string
  generated_content?: {
    brief?: string
    client_text?: string
    objection_notes?: string
    call_script?: string
  }
}

export type AdProductionStatus = 'not_started' | 'in_progress' | 'review' | 'done'
export type AdProductionPriority = 'low' | 'med' | 'high' | 'urgent'

export interface AdProduction {
  id: string
  created_at: string
  client_id: string
  ad_name: string
  due_date?: string
  status: AdProductionStatus
  assigned_to?: string
  priority: AdProductionPriority
  notes?: string
  format?: string
  slack_sent?: boolean
  slack_sent_at?: string
  client?: Pick<Client, 'id' | 'name' | 'business_name'>
}

export interface GHLAppointment {
  id: string
  title: string
  startTime: string
  endTime: string
  status: string
  calendarId?: string
  locationId?: string
  contactId?: string
  assignedUserId?: string
  notes?: string
  contact?: { name?: string; email?: string; phone?: string }
}

export type PaymentEntryStatus = 'pending' | 'paid' | 'paid_late' | 'overdue' | 'waived' | 'voided'
export type PaymentSource = 'stripe' | 'zelle' | 'other'
export type PaymentFrequency = 'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'one_time'
export type PaymentType =
  | 'retainer_monthly'
  | 'retainer_biweekly'
  | 'retainer_weekly'
  | 'retainer_quarterly'
  | 'deposit'
  | 'remaining_balance'
  | 'one_time'
  | 'partial_payment'
  | 'rev_share'

export interface Payment {
  id: string
  created_at: string
  updated_at: string
  client_id: string
  schedule_id?: string
  payment_type: PaymentType
  description?: string
  amount: number
  /** For rev_share payments: the revenue-share percentage (e.g. 15 = 15%). */
  rev_share_percent?: number | null
  due_date: string
  paid_date?: string
  status: PaymentEntryStatus
  source?: PaymentSource
  notes?: string
  client?: Pick<Client, 'id' | 'name' | 'business_name'>
}

export interface PaymentSchedule {
  id: string
  created_at: string
  client_id: string
  label?: string
  payment_type: PaymentType
  amount: number
  /** For rev_share plans: the revenue-share percentage (e.g. 15 = 15%). */
  rev_share_percent?: number | null
  frequency: PaymentFrequency
  start_date: string
  end_date?: string
  active: boolean
  notes?: string
  client?: Pick<Client, 'id' | 'name' | 'business_name'>
}

export type TeamVaId = 'wilson' | 'samuel'
export type TeamEntryStatus = 'idle' | 'running' | 'paused' | 'completed'

export interface TeamTimeEntry {
  id: string
  created_at: string
  updated_at: string
  va_id: TeamVaId
  description?: string | null
  is_standard: boolean
  client_id?: string | null
  assigned_at?: string | null
  started_at?: string | null
  completed_at?: string | null
  running_since?: string | null
  accumulated_seconds: number
  status: TeamEntryStatus
  paid: boolean
  paid_at?: string | null
  work_order_id?: string | null
  client?: Pick<Client, 'id' | 'name' | 'business_name' | 'advertised_package'> | null
}

export interface DashboardStats {
  active_clients: number
  free_trials: number
  trials_ending_today: number
  trials_ending_this_week: number
  payment_issues: number
  at_risk_clients: number
  close_ready_trials: number
  thatcher_needed: number
  va_tasks_open: number
  tasks_due_today: number
  tasks_overdue: number
  overdue_followups: number
  monthly_recurring_revenue: number
  weekly_recurring_revenue: number
}

// ─── Media Buying ──────────────────────────────────────────────────────────────

export type AdRating = 'good' | 'decent' | 'bad'
export type MediaAdStatus = 'in_production' | 'active' | 'paused' | 'retired'
export type MediaDecision = 'leave' | 'spend_to_winner' | 'spend_to_winner_order_1' | 'order_2'
export type WorkOrderStatus = 'todo' | 'in_production' | 'produced' | 'uploaded' | 'done'
export type MonthlyUpdateStatus = 'ads_produced' | 'completed'

export interface MediaAd {
  id: string
  created_at: string
  client_id: string
  slot?: number | null
  name?: string
  service_type?: string
  price_point?: string
  angle?: string
  video_link?: string
  creative?: string
  cpl?: number
  rating?: AdRating
  status: MediaAdStatus
  work_order_id?: string | null
  launched_at?: string | null
  retired_at?: string | null
  client?: Pick<Client, 'id' | 'name' | 'business_name'> | null
}

// Periodic structured account review on the main Media Buying page.
export interface MediaAccountLog {
  id: string
  created_at: string
  created_by?: string | null
  client_id: string
  period_start?: string | null
  period_end?: string | null
  creatives?: string | null
  leads?: number | null
  cpl?: number | null
  numbers_submitted?: number | null
  booked?: number | null
  spend?: number | null
  revenue?: number | null
  situation?: string | null
  verdict?: string | null
  changes?: string | null
  follow_up_date?: string | null
}

// An account row on the Media Buying tracker: a client + their latest review.
export interface MediaAccount {
  id: string
  name: string
  business_name?: string | null
  market_location?: string | null
  stage?: string | null
  ad_account_link?: string | null
  campaign_link?: string | null
  latest?: MediaAccountLog | null
  last_checked?: string | null   // latest log created_at
  next_followup?: string | null  // latest log follow_up_date
  log_count?: number
}

export interface MediaReview {
  id: string
  created_at: string
  client_id: string
  week: string
  reviewed_by?: string
  reviewed_at?: string
  ad1_id?: string | null
  ad1_rating?: AdRating
  ad1_cpl?: number
  ad1_creative?: string
  ad2_id?: string | null
  ad2_rating?: AdRating
  ad2_cpl?: number
  ad2_creative?: string
  decision?: MediaDecision
  winner_slot?: number | null
  notes?: string
  client?: Pick<Client, 'id' | 'name' | 'business_name'> | null
}

export interface MediaCreative {
  id: string
  created_at: string
  code: string
  name?: string
  notes?: string
  status: 'active' | 'retired'
  created_by?: string
}

// Dashboard row: a creative plus its computed network performance.
export interface MediaCreativeStats extends MediaCreative {
  deployments: number
  good: number
  decent: number
  bad: number
  avg_cpl: number | null
  score: number | null       // good=2, decent=1, bad=0 mean; null if no ratings
  running_now: number        // # clients currently running it (active/paused)
}

export interface MediaWorkOrder {
  id: string
  created_at: string
  client_id: string
  review_id?: string | null
  replaces_slot?: number | null
  service_type?: string
  price_point?: string
  angle?: string
  notes?: string
  target_creative?: string | null
  status: WorkOrderStatus
  produced_ad_id?: string | null
  produced_by?: string
  produced_at?: string
  video_link?: string
  uploaded_by?: string
  uploaded_at?: string
  client?: Pick<Client, 'id' | 'name' | 'business_name' | 'advertised_package'> | null
}
