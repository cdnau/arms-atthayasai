-- [TAG: MENU_IMAGES_2026_11] ใส่รูปเมนู (รูปที่ AI สร้างจากชื่อเมนู) ไฟล์อยู่ใน public/menus/<code>.jpg
-- path แบบ relative ใช้ได้ทั้ง dev (/) และ GitHub Pages (/arms-atthayasai/)
-- ถ้าจะเปลี่ยนเป็นรูปจริง: แทนที่ไฟล์ public/menus/<code>.jpg ชื่อเดิมแล้ว push ได้เลย ไม่ต้องรัน SQL อีก
UPDATE public.menu_items
SET image_url = 'menus/' || lower(code) || '.jpg'
WHERE code IN (
  'F01','F02','F03','F04','F05','F06','F07','F08','F09',
  'Y01','Y02','Y03','Y04','Y05','Y06',
  'S01','S02','S03','S04','S05','S06','S07','S08','S09',
  'B01','B02','B03','B04','B05','B06','B07','B08','B09',
  'P01','P02','P03',
  'L01','L02','L03'
);
