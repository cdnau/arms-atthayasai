// [TAG: DATA_TYPES] โครงสร้างข้อมูล TypeScript ที่ตรงกับตารางจริงใน Supabase PostgreSQL

export type SessionStatus = 'OPEN' | 'BILLING' | 'PAID' | 'CLOSED' | 'MERGED';
export type OrderStatus = 'PENDING_APPROVAL' | 'CONFIRMED' | 'REJECTED' | 'COMPLETED' | 'CANCELLED';
export type PaymentMethod = 'CASH' | 'TRANSFER';
export type DiscountType = 'NONE' | 'FIXED_AMOUNT' | 'PERCENT';

export interface RestaurantTable {
  id: string;
  table_number: string;
  table_code: string; // [TAG: STATIC_QR] รหัสป้าย QR คงที่ประจำโต๊ะ (TBL-01..TBL-10)
  is_active: boolean;
}

export interface SessionTable {
  id: string;
  session_id: string;
  table_id: string;
  joined_at: string;
  released_at: string | null;
}

export interface TableSession {
  id: string;
  status: SessionStatus;
  opened_by: string;
  opened_at: string;
  closed_at: string | null;
  merged_into_id: string | null;
  session_tables?: SessionTable[];
}

export interface MenuCategory {
  id: string;
  name: string;
  display_order: number;
}

export interface MenuModifier {
  id: string;
  menu_id: string;
  name: string;
  extra_price: number;
  is_available: boolean;
}

export interface MenuItem {
  id: string;
  category_id: string;
  code: string | null;
  name: string;
  price: number;
  is_available: boolean;
  is_alcohol: boolean;
  image_url: string | null; // [TAG: MENU_IMAGE] ลิงก์หรือ path รูปภาพสินค้า (เช่น /menus/f01.jpg)
  menu_modifiers?: MenuModifier[];
}

export interface OrderItem {
  id: string;
  order_id: string;
  menu_id: string;
  menu_name_snapshot: string;
  ordered_qty: number;
  served_qty: number;
  cancelled_qty: number;
  unit_price: number;
  note: string | null;
  order_item_modifiers?: { name_snapshot: string; extra_price_snapshot: number }[];
  modifiers?: { name_snapshot: string; extra_price_snapshot: number }[];
}

export interface Order {
  id: string;
  session_id: string;
  source_table_id: string; // [TAG: MERGE_ORIGIN] เก็บเลขโต๊ะต้นทางไว้แยกประวัติหลังรวมโต๊ะ
  source_table_number?: string;
  source: 'CUSTOMER_QR' | 'STAFF';
  status: OrderStatus;
  reject_reason: string | null;
  created_at: string;
  order_items: OrderItem[];
}

export interface PaymentLeg {
  method: PaymentMethod;
  amount: number;
  reference?: string;
}

export interface RefundRecord {
  id: string;
  bill_id: string;
  amount: number;
  method: PaymentMethod;
  reason: string;
  created_at: string;
}

export interface Bill {
  id: string;
  session_id: string;
  bill_number: string;
  customer_name?: string | null;
  subtotal: number;
  discount_type: DiscountType;
  discount_value: number;
  discount_amount: number;
  discount_reason: string | null;
  total: number;
  status: string;
  created_at: string;
  paid_at: string | null;
  payments?: { id: string; method: PaymentMethod; amount: number; reference: string | null; paid_at: string }[];
  refunds?: RefundRecord[];
}

export interface ServiceRequest {
  id: string;
  session_id: string;
  table_id: string;
  request_type: string;
  status: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';
  created_at: string;
}

// [TAG: CALC_HELPERS] ฟังก์ชันคำนวณยอดเงินจากรายการอาหารและตัวเลือกเสริม
export function getOrderItemUnitTotal(it: OrderItem): number {
  const mods = it.order_item_modifiers || it.modifiers || [];
  const modSum = mods.reduce((s, m) => s + Number(m.extra_price_snapshot || 0), 0);
  return Number(it.unit_price || 0) + modSum;
}

export function getOrderTotal(order: Order): number {
  return (order.order_items || []).reduce((sum, it) => {
    const activeQty = Math.max(0, Number(it.ordered_qty) - Number(it.cancelled_qty));
    return sum + activeQty * getOrderItemUnitTotal(it);
  }, 0);
}
