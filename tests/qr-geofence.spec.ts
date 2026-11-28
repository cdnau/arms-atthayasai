// Geofence: a phone outside the shop must not be able to order / call staff / request the bill,
// even with the exact table link (e.g. reopened from browser history).
// READ-ONLY: the server rejects the location before anything is written.
import { test, expect } from '@playwright/test';

const TABLE = process.env.E2E_TABLE || 'TBL-01';
const FAR_AWAY = { latitude: 13.7563, longitude: 100.5018 }; // central Bangkok, ~36 km from the shop

test.use({ geolocation: FAR_AWAY, permissions: ['geolocation'] });

test.beforeEach(async ({ page }) => {
  await page.goto(`/?qr=${TABLE}`);
  await expect(page.getByText(/ร้านอัธยาศัย • โต๊ะ/)).toBeVisible({ timeout: 15_000 });
});

test('outsider cannot call staff', async ({ page }) => {
  let svcCalled = false;
  page.on('request', (r) => r.url().includes('/rpc/send_qr_service_request_rpc') && (svcCalled = true));
  await page.getByRole('button', { name: 'เรียกพนักงาน' }).click();
  await expect(page.getByText(/สั่งได้เฉพาะในร้านเท่านั้น/)).toBeVisible({ timeout: 20_000 });
  expect(svcCalled).toBe(false);
});

test('outsider cannot submit an order', async ({ page }) => {
  test.skip(!(await page.getByText('ยอดที่ยืนยันแล้ว').isVisible()), 'table is not OPEN right now');
  let submitCalled = false;
  page.on('request', (r) => r.url().includes('/rpc/submit_qr_order_rpc') && (submitCalled = true));

  await page.getByRole('button', { name: '+ เลือก' }).first().click();
  await page.getByRole('button', { name: 'เพิ่มลงตะกร้า' }).click();
  await page.locator('button.fixed').filter({ hasText: '฿' }).click();
  await page.getByRole('button', { name: /ส่งออเดอร์ให้พนักงานยืนยัน/ }).click();

  await expect(page.getByText(/สั่งได้เฉพาะในร้านเท่านั้น \(ตอนนี้อยู่ห่างร้านประมาณ/)).toBeVisible({ timeout: 20_000 });
  expect(submitCalled, 'order must not even be sent without a pass').toBe(false);
});

test('outsider cannot request the bill', async ({ page }) => {
  test.skip(!(await page.getByText('ยอดที่ยืนยันแล้ว').isVisible()), 'table is not OPEN right now');
  let svcCalled = false;
  page.on('request', (r) => r.url().includes('/rpc/send_qr_service_request_rpc') && (svcCalled = true));

  await page.getByRole('button', { name: 'ขอเช็กบิล' }).click();
  await expect(page.getByText(/สั่งได้เฉพาะในร้านเท่านั้น/)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('ยอดที่ยืนยันแล้ว')).toBeVisible(); // table not locked into billing
  expect(svcCalled).toBe(false);
});

test('direct API call without a pass is rejected', async ({ request }) => {
  const env = await import('node:fs').then((fs) =>
    Object.fromEntries(
      fs
        .readFileSync('.env', 'utf8')
        .split('\n')
        .filter((l) => l.includes('=') && !l.startsWith('#'))
        .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()])
    )
  );
  const headers = { apikey: env.VITE_SUPABASE_ANON_KEY, Authorization: `Bearer ${env.VITE_SUPABASE_ANON_KEY}` };
  const res = await request.post(`${env.VITE_SUPABASE_URL}/rest/v1/rpc/send_qr_service_request_rpc`, {
    headers,
    data: { p_table_code: TABLE, p_request_type: 'ขอเช็กบิล', p_pass: null },
  });
  expect(await res.json()).toMatchObject({ ok: false, error: 'PASS_REQUIRED' });
});
