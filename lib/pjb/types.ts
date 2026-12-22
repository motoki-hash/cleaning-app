// PJ予算管理アプリ Phase 1 — 型定義

export type ProjectStatus = '未着手' | '進行中' | '完了' | '保留'

export type Project = {
  id: string
  name: string
  total_budget: number
  target_profit: number
  room_count: number
  unit_price: number
  status: ProjectStatus
  started_at: string | null
  completed_at: string | null
  notes: string | null
  business?: string | null
  pm_name?: string | null
  qa_name?: string | null
  design_company?: string | null
  contractor_company?: string | null
  sales_month?: string | null
  client_name?: string | null
  load_factor?: number | null
  stay_start?: string | null
  stay_end?: string | null
  group_id?: string | null       // 同じ案件の「期」をまとめるID（期なし＝空）
  period_no?: number | null
  period_label?: string | null
  operator_name?: string | null
  address?: string | null
  hotel_name?: string | null             // ホテル名（パッチ051）
  property_name?: string | null          // 物件名（パッチ051）
  image_path?: string | null             // 案件の画像（Storage pjb-files。パッチ051）
  image_pos?: string | null              // 画像の表示位置「x y」（割合。空欄は真ん中。パッチ052）
  schedule_base_date?: string | null
  schedule_open_week?: number | null
  schedule_open_label?: string | null   // OPEN予定の列に出す文言（空＝OPEN）
  open_date?: string | null
  preopen_start_date?: string | null
  schedule_notes?: string | null
  zero_open_week?: number | null
  bns_budget_sales?: number | null
  floor_area_tsubo?: number | null
  bns_budget_cost?: number | null
  bns_budget_profit?: number | null
  schedule_months?: number | null
  meeting_mode?: string | null    // 全体会議：空＝自動／on＝いつも追う／off＝追わない
  baseline_open_date?: string | null     // 当初OPEN日（全体会議。パッチ038）
  actual_open_date?: string | null       // 実際のOPEN日（パッチ040）
  baseline_open_set_at?: string | null
  baseline_open_note?: string | null
  zero_notes?: string | null
  handover_date?: string | null          // 完了・引渡日（パッチ048）
  recognition_status?: string | null     // 予定／確定（パッチ048）
  recognized_at?: string | null
  recognized_by?: string | null
  recognition_note?: string | null
  recognized_sales?: number | null       // 確定した時点のBNS売上
  recognized_cost?: number | null        // 確定した時点のBNS原価予定
  created_at: string
  updated_at: string
}

export type SalesItem = {
  id: string
  project_id: string
  category_id: string
  title: string
  amount: number
  created_at: string
  updated_at: string
}

export type PjbDocument = {
  id: string
  project_id: string
  order_id: string | null
  doc_type: string
  file_path: string
  file_name: string
  content_type: string | null
  size_bytes: number | null
  note: string | null
  uploaded_at: string
}

export type ScheduleKind = 'zero' | 'rough' | 'preopen'

// 範囲の塗りつぶし（選んだ週を上から下まで塗って、縦文字を入れる）
export type ScheduleBand = { id: string; start: number; len: number; label: string; color: string }

export type ScheduleSet = {
  id: string
  project_id: string
  kind: ScheduleKind
  name: string
  sort_order: number
  months?: number | null   // 版の表示期間（ヶ月）。空＝案件の設定を使う
  bands?: ScheduleBand[] | null   // 範囲の塗りつぶし
  notes?: string | null           // 版の備考欄。空＝案件の備考欄を使う
  open_week?: number | null       // 版のOPEN予定の週（0始まり）
  open_label?: string | null      // 版のOPENの列に出す文言（空＝OPEN）
  base_date?: string | null       // 版の1ヶ月目の開始日（基準日）。空＝案件の設定を使う（SQLパッチ054）
  is_final?: boolean              // 確定版（全体会議のフェーズは、この版から自動で決まる）
}

export type ScheduleTask = {
  id: string
  project_id: string
  schedule_id?: string | null
  kind: ScheduleKind
  sort_order: number
  category: string
  name: string
  assignee: string
}

export type ScheduleBar = {
  id: string
  task_id: string
  project_id: string
  schedule_id?: string | null
  kind: ScheduleKind
  start_week: number | null
  length_weeks: number | null
  start_date: string | null
  end_date: string | null
  label: string
  color: string
}

export type BudgetGroup = 'BNS外予算' | 'BNS予算'

export type BudgetCategory = {
  id: string
  project_id: string
  group_name: BudgetGroup
  name: string
  original_budget: number
  latest_budget: number
  sell_amount: number
  counts_as_cost: boolean
  sort_order: number
  notes: string | null
  created_at: string
  updated_at: string
}

export type Vendor = {
  id: string
  name: string
  contact: string | null
  notes: string | null
  created_at: string
}

export const ORDER_STATUSES = [
  '見積依頼中', '見積受領', '発注待ち', '発注済',
  '完了', '請求書待ち', '支払待ち', '支払済',
] as const
export type OrderStatus = typeof ORDER_STATUSES[number]

export type Order = {
  id: string
  project_id: string
  category_id: string
  vendor_id: string | null
  title: string
  estimate_amount: number
  order_amount: number
  status: OrderStatus
  estimated_at: string | null
  ordered_at: string | null
  delivered_at: string | null
  need_by?: string | null        // 発注の必要日（パッチ043。実行前は列がない）
  delivery_due?: string | null   // 納品の予定日（パッチ043）
  invoice_received: boolean
  invoice_received_at: string | null
  invoice_due_date: string | null
  payment_scheduled_at: string | null
  paid: boolean
  paid_at: string | null
  notes: string | null
  created_by: string | null
  created_at: string
  updated_at: string
}

export type PoLineItem = {
  content: string
  reducedTax: boolean
  qty: number
  unit: string
  unitPrice: number
  taxRate: 0.1 | 0.08
}

export type PurchaseOrderDoc = {
  id: string
  order_id: string
  project_id: string
  quote_number: string | null
  issue_date: string | null
  vendor_zip: string | null
  vendor_address: string | null
  issuer_name: string | null
  issuer_zip: string | null
  issuer_address: string | null
  issuer_tel: string | null
  issuer_email: string | null
  issuer_contact: string | null
  delivery_date: string | null
  delivery_place: string | null
  notes: string | null
  line_items: PoLineItem[]
  subtotal: number
  tax_amount: number
  total_amount: number
  status: 'draft' | 'issued'
  created_at: string
  updated_at: string
}

export const ADDITIONAL_WORK_STATUSES = [
  '検討中', '見積待ち', '承認待ち', '承認済', '発注済', '完了', '却下',
] as const
export type AdditionalWorkStatus = typeof ADDITIONAL_WORK_STATUSES[number]

export type AdditionalWork = {
  id: string
  project_id: string
  category_id: string
  vendor_id: string | null
  title: string
  content: string | null
  amount: number
  occurred_on: string | null
  status: AdditionalWorkStatus
  budget_impact: '増額' | '減額' | '影響なし'
  estimate_file_url: string | null
  notes: string | null
  created_by: string | null
  created_at: string
  updated_at: string
}

export const VE_STATUSES = ['検討中', '提案中', '採用', '不採用'] as const
export type VeStatus = typeof VE_STATUSES[number]

export type VeItem = {
  id: string
  project_id: string
  category_id: string | null
  content: string
  target_item: string | null
  planned_reduction: number
  confirmed_reduction: number
  drawing_no?: string | null
  original_amount?: number
  changed_amount?: number
  designer_comment?: string | null
  status: VeStatus
  notes: string | null
  created_by: string | null
  created_at: string
  updated_at: string
}

export type CostChange = {
  id: string
  category_id: string
  field_name: string
  before_amount: number | null
  after_amount: number | null
  reason: string | null
  changed_by: string | null
  changed_at: string
}

export type Investor = {
  id: string
  project_id: string
  name: string
  room_count: number
  investment_amount: number
  ratio_start: number
  ratio_mid: number
  notes: string | null
  created_at: string
  updated_at: string
}

export type InvestorPhase = '着工' | '中間' | '完了'

export type InvestorBilling = {
  id: string
  investor_id: string
  phase: InvestorPhase
  amount: number
  invoiced: boolean
  invoiced_at: string | null
  paid: boolean
  paid_at: string | null
  notes: string | null
  created_at: string
  updated_at: string
}

export type ActivityLog = {
  id: string
  project_id: string
  user_email: string | null
  actor_name?: string | null   // 操作した人の名前（パッチ044）
  action: string
  entity_type: string
  entity_label: string | null
  before_value: string | null
  after_value: string | null
  created_at: string
}

export type CategorySummary = {
  category: BudgetCategory
  orderedAmount: number
  unorderedPlanned: number
  quotedAmount: number      // 未発注のうち、見積を受け取った・発注待ちの金額（原価の確かさの判定に使う）
  additionalCost: number
  confirmedVe: number
  plannedVe: number
  effectiveBudget: number   // 最新予算（内訳の合計）− 採用したVE
  landingForecast: number
  variance: number
  consumptionRate: number
  state: 'normal' | 'warning' | 'danger'
  pendingAdditionalWorkCount: number
  undecidedVeCount: number
}

export type Alert = {
  id: string
  severity: 'warning' | 'danger' | 'info'
  kind: string
  message: string
  href?: string
}
