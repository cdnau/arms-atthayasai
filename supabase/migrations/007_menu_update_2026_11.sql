-- [TAG: MENU_UPDATE_2026_11] อัปเดตเมนูตามใบเมนูใหม่ (เมนูอาหาร + เมนูเครื่องดื่ม)
-- - เปลี่ยนชื่อ/เรียงหมวดหมู่ใหม่ + เพิ่มหมวด เบียร์ / โปรโมชั่นเบียร์ 3 ขวด / เหล้า
-- - แก้ชื่อ/ราคา 5 รายการเดิม, ซ่อน 3 รายการที่ไม่มีในเมนูใหม่ (ไม่ลบ เพราะมีประวัติบิลอ้างอิง)
-- - เพิ่มรายการใหม่ 29 รายการ
-- รันซ้ำได้ (ใช้ code เป็นตัวระบุ ON CONFLICT)
-- วิธีใช้: Supabase Dashboard -> SQL Editor -> วางไฟล์นี้ทั้งไฟล์ -> Run

-- ---------------------------------------------------------------- categories
UPDATE public.menu_categories SET name = 'ทานเล่น', display_order = 1 WHERE name = 'ของทอด/กับแกล้ม';
UPDATE public.menu_categories SET name = 'ยำ / ต้ม', display_order = 2 WHERE name = 'ต้ม/ยำ';
UPDATE public.menu_categories SET name = 'เมนูข้าว', display_order = 3 WHERE name = 'อาหารจานเดียว';
UPDATE public.menu_categories SET name = 'เครื่องดื่มอื่นๆ', display_order = 7 WHERE name = 'เครื่องดื่ม';

INSERT INTO public.menu_categories (name, display_order) VALUES
  ('ทานเล่น', 1),
  ('ยำ / ต้ม', 2),
  ('เมนูข้าว', 3),
  ('เบียร์', 4),
  ('โปรโมชั่นเบียร์ 3 ขวด', 5),
  ('เหล้า', 6),
  ('เครื่องดื่มอื่นๆ', 7)
ON CONFLICT (name) DO UPDATE SET display_order = EXCLUDED.display_order;

-- หมวดที่ไม่มีในเมนูใหม่: ไปไว้ท้าย (ไม่มีรายการที่เปิดขาย จึงไม่แสดงในหน้าลูกค้า)
UPDATE public.menu_categories SET display_order = 91 WHERE name = 'กับข้าว';
UPDATE public.menu_categories SET display_order = 92 WHERE name = 'ปิ้งย่าง';
UPDATE public.menu_categories SET display_order = 93 WHERE name = 'ของหวาน/ผลไม้';

-- ---------------------------------------------------------------- items
WITH c AS (
  SELECT
    (SELECT id FROM public.menu_categories WHERE name = 'ทานเล่น') AS snack,
    (SELECT id FROM public.menu_categories WHERE name = 'ยำ / ต้ม') AS yum,
    (SELECT id FROM public.menu_categories WHERE name = 'เมนูข้าว') AS rice,
    (SELECT id FROM public.menu_categories WHERE name = 'เบียร์') AS beer,
    (SELECT id FROM public.menu_categories WHERE name = 'โปรโมชั่นเบียร์ 3 ขวด') AS promo,
    (SELECT id FROM public.menu_categories WHERE name = 'เหล้า') AS liquor,
    (SELECT id FROM public.menu_categories WHERE name = 'เครื่องดื่มอื่นๆ') AS drink
), v(cat, code, name, price, unit, is_alcohol) AS (
  VALUES
    -- ทานเล่น
    ('snack', 'F02', 'เฟรนช์ฟรายส์', 50, 'จาน', FALSE),
    ('snack', 'F04', 'ไส้กรอกแดงทอด', 50, 'จาน', FALSE),
    ('snack', 'F05', 'หมูยอทอด', 60, 'จาน', FALSE),
    ('snack', 'F03', 'เอ็นข้อไก่ทอด', 60, 'จาน', FALSE),
    ('snack', 'F06', 'นักเก็ต', 60, 'จาน', FALSE),
    ('snack', 'F07', 'ถั่วแระญี่ปุ่น', 50, 'จาน', FALSE),
    ('snack', 'F08', 'กุ้งแช่น้ำปลา', 100, 'จาน', FALSE),
    ('snack', 'F01', 'ปีกไก่ทอดน้ำปลา', 80, 'จาน', FALSE),
    ('snack', 'F09', 'หมูสามชั้นทอดน้ำปลา', 80, 'จาน', FALSE),
    -- ยำ / ต้ม
    ('yum', 'Y02', 'ยำวุ้นเส้น', 85, 'จาน', FALSE),
    ('yum', 'Y03', 'ยำหมูยอ', 80, 'จาน', FALSE),
    ('yum', 'Y04', 'ยำมาม่า', 80, 'จาน', FALSE),
    ('yum', 'Y05', 'ลาบหมู', 80, 'จาน', FALSE),
    ('yum', 'Y06', 'ลาบวุ้นเส้น', 80, 'จาน', FALSE),
    ('yum', 'Y01', 'ต้มยำกุ้ง', 100, 'จาน', FALSE),
    -- เมนูข้าว
    ('rice', 'S03', 'ข้าวหมูสับกระเทียม', 60, 'จาน', FALSE),
    ('rice', 'S01', 'ข้าวกะเพราหมูสับ', 60, 'จาน', FALSE),
    ('rice', 'S04', 'ข้าวผัดแหนม', 60, 'จาน', FALSE),
    ('rice', 'S05', 'ข้าวกะเพรากุ้ง', 70, 'จาน', FALSE),
    ('rice', 'S06', 'ข้าวหมูยอทอด', 60, 'จาน', FALSE),
    ('rice', 'S07', 'ข้าวไข่เจียว', 50, 'จาน', FALSE),
    ('rice', 'S08', 'ข้าวไข่เจียวหมูสับ', 60, 'จาน', FALSE),
    ('rice', 'S09', 'ข้าวไข่เจียวกุ้ง', 70, 'จาน', FALSE),
    ('rice', 'S02', 'ข้าวผัดกุ้ง', 70, 'จาน', FALSE),
    -- เบียร์
    ('beer', 'B04', 'ลีโอ', 80, 'ขวด', TRUE),
    ('beer', 'B01', 'ช้าง', 80, 'ขวด', TRUE),
    ('beer', 'B05', 'สิงห์', 85, 'ขวด', TRUE),
    -- โปรโมชั่นเบียร์ 3 ขวด
    ('promo', 'P01', 'สิงห์ 3 ขวด', 240, 'ชุด', TRUE),
    ('promo', 'P02', 'ช้าง 3 ขวด', 225, 'ชุด', TRUE),
    ('promo', 'P03', 'ลีโอ 3 ขวด', 225, 'ชุด', TRUE),
    -- เหล้า
    ('liquor', 'L01', 'แสงโสม (แบน)', 200, 'ขวด', TRUE),
    ('liquor', 'L02', 'รีเจนซี่ (แบน)', 420, 'ขวด', TRUE),
    ('liquor', 'L03', 'หงส์ทอง (แบน)', 190, 'ขวด', TRUE),
    -- เครื่องดื่มอื่นๆ
    ('drink', 'B06', 'น้ำเปล่า', 15, 'ขวด', FALSE),
    ('drink', 'B02', 'โซดา', 15, 'ขวด', FALSE),
    ('drink', 'B07', 'โค้ก', 20, 'ขวด', FALSE),
    ('drink', 'B03', 'น้ำแข็ง', 20, 'ถัง', FALSE),
    ('drink', 'B08', 'สิงห์เลมอนโซดา', 25, 'กระป๋อง', FALSE),
    ('drink', 'B09', 'สปาย', 50, 'ขวด', TRUE)
)
INSERT INTO public.menu_items (category_id, code, name, price, unit, is_alcohol, is_available)
SELECT
  CASE v.cat
    WHEN 'snack' THEN c.snack WHEN 'yum' THEN c.yum WHEN 'rice' THEN c.rice
    WHEN 'beer' THEN c.beer WHEN 'promo' THEN c.promo WHEN 'liquor' THEN c.liquor
    ELSE c.drink
  END,
  v.code, v.name, v.price, v.unit, v.is_alcohol, TRUE
FROM v, c
ON CONFLICT (code) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  name = EXCLUDED.name,
  price = EXCLUDED.price,
  unit = EXCLUDED.unit,
  is_alcohol = EXCLUDED.is_alcohol,
  is_available = TRUE;

-- ไม่มีในเมนูใหม่: ซ่อน (เปิดกลับได้ด้วย is_available = TRUE)
UPDATE public.menu_items SET is_available = FALSE WHERE code IN ('D01', 'G01', 'W01');
