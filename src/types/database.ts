export type OrderStatus =
  | "NEW"
  | "ACCEPTED"
  | "PREPARING"
  | "READY"
  | "SERVED"
  | "REJECTED"
  | "CANCELLED";

export type PaymentStatus = "UNPAID" | "PAID";

export type CancellationStatus = "PENDING" | "APPROVED" | "REJECTED";

export interface DayHours {
  is_closed: boolean;
  open_time: string; // "HH:mm" 24-hour
  close_time: string; // "HH:mm" 24-hour
}

export interface HolidayEntry {
  date: string; // "YYYY-MM-DD"
  label: string;
}

export type ManualOverrideMode = "AUTO" | "FORCE_OPEN" | "FORCE_CLOSED";

export interface CafeSettings {
  id: boolean;
  cafe_name: string;
  logo_url: string | null;
  address: string;
  contact_number: string;
  timezone: string;
  is_temporarily_closed: boolean;
  closure_reason: string | null;
  is_accepting_orders: boolean;
  manual_override?: ManualOverrideMode;
  weekly_hours: Record<string, DayHours>;
  holidays: HolidayEntry[];
  session_ttl_minutes: number;
  order_rate_limit_per_session?: number;
  updated_at: string;
}

export interface CafeTable {
  id: string;
  table_number: string;
  display_name: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface Category {
  id: string;
  name: string;
  description: string;
  sort_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface MenuItem {
  id: string;
  category_id: string;
  name: string;
  description: string;
  price_paise: number;
  image_url: string | null;
  is_available: boolean;
  is_archived: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface OrderItem {
  id: string;
  order_id: string;
  menu_item_id: string | null;
  item_name_snapshot: string;
  unit_price_paise_snapshot: number;
  quantity: number;
  line_total_paise: number;
  special_instructions: string;
  created_at: string;
}

export interface Order {
  id: string;
  order_number: string;
  table_id: string;
  table_number_snapshot: string;
  session_id: string;
  status: OrderStatus;
  payment_status: PaymentStatus;
  total_paise: number;
  rejection_reason: string | null;
  cancellation_reason: string | null;
  version: number;
  created_at: string;
  updated_at: string;
  order_items?: OrderItem[];
  cancellation_requests?: CancellationRequest[];
}

export interface CancellationRequest {
  id: string;
  order_id: string;
  session_id: string;
  reason: string;
  status: CancellationStatus;
  reviewed_by: string | null;
  review_note: string;
  created_at: string;
  reviewed_at: string | null;
}

export interface AdminUser {
  id: string;
  email: string;
  full_name: string;
  role: "owner" | "staff";
  is_active: boolean;
}
