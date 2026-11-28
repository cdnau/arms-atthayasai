// [TAG: EDGE_FUNCTION] ฟังก์ชันฝั่ง Server สำหรับรับออเดอร์จากลูกค้า QR โดยไม่ต้องล็อกอิน
// ใช้สิทธิ์ Service Role เพื่อคำนวณราคาจากฐานข้อมูลจริง ป้องกันการแก้ราคาฝั่งหน้าเว็บ

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.47.0';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

Deno.serve(async (req) => {
  // [TAG: CORS] รองรับการเรียกใช้งานข้ามโดเมนจากหน้าเว็บ PWA
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    );

    const body = await req.json();
    const { action, tableCode } = body;

    // [TAG: RESOLVE_QR] ตรวจสอบว่าป้าย QR โต๊ะนี้เปิดให้บริการอยู่หรือไม่ (รองรับรวมโต๊ะ)
    const { data: ctx, error: ctxErr } = await supabase.rpc('resolve_table_qr', {
      p_table_code: tableCode,
    });
    if (ctxErr || !ctx?.ok) {
      return new Response(JSON.stringify({ ok: false, error: ctx?.error || 'TABLE_CLOSED' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (action === 'SERVICE_REQUEST') {
      // [TAG: SERVICE_REQUEST] บันทึกคำขอเรียกพนักงาน / ขอเช็กบิล
      const { error } = await supabase.from('service_requests').insert({
        session_id: ctx.session_id,
        table_id: ctx.table_id,
        request_type: body.requestType || 'เรียกพนักงาน',
      });
      if (error) throw error;

      if (body.requestType === 'ขอเช็กบิล') {
        await supabase.from('table_sessions').update({ status: 'BILLING' }).eq('id', ctx.session_id);
      }

      return new Response(JSON.stringify({ ok: true }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (action === 'SUBMIT_ORDER') {
      // [TAG: LOCK_CHECK] ห้ามสั่งเพิ่มหากโต๊ะอยู่ในสถานะกำลังเช็กบิล (BR-12)
      if (ctx.session_status !== 'OPEN') {
        return new Response(JSON.stringify({ ok: false, error: 'SESSION_BILLING_LOCKED' }), {
          status: 409,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      // [TAG: PRICE_SNAPSHOT] ดึงราคาจริงจากตาราง menu_items และ active recipe
      const menuIds = body.items.map((i: { menuId: string }) => i.menuId);
      const { data: menus, error: menuErr } = await supabase
        .from('menu_items')
        .select('id, name, price, is_available, recipes(id, is_active)')
        .in('id', menuIds);
      if (menuErr) throw menuErr;

      const menuMap = new Map((menus || []).map((m) => [m.id, m]));

      // [TAG: CREATE_ORDER] สร้างหัวออเดอร์สถานะ PENDING_APPROVAL พร้อม idempotency_key
      const { data: order, error: orderErr } = await supabase
        .from('orders')
        .insert({
          session_id: ctx.session_id,
          source_table_id: ctx.table_id,
          source: 'CUSTOMER_QR',
          status: 'PENDING_APPROVAL',
          idempotency_key: body.idempotencyKey,
        })
        .select('id')
        .single();
      if (orderErr) throw orderErr;

      // [TAG: ORDER_ITEMS] บันทึกรายการอาหารและราคา ณ เวลาสั่ง
      const orderItemsPayload = body.items.map((item: { menuId: string; qty: number; note?: string }) => {
        const m = menuMap.get(item.menuId);
        if (!m || !m.is_available) throw new Error('MENU_UNAVAILABLE');
        const activeRecipe = (m.recipes || []).find((r: { is_active: boolean }) => r.is_active);
        return {
          order_id: order.id,
          menu_id: m.id,
          menu_name_snapshot: m.name,
          recipe_id: activeRecipe?.id || null,
          ordered_qty: item.qty,
          unit_price: m.price,
          note: item.note || null,
        };
      });

      const { error: itemsErr } = await supabase.from('order_items').insert(orderItemsPayload);
      if (itemsErr) throw itemsErr;

      return new Response(JSON.stringify({ ok: true, order_id: order.id }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ ok: false, error: 'UNKNOWN_ACTION' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: String(err) }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
