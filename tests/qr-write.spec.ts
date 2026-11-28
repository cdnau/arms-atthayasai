// WRITE tests: these create real rows in Supabase (an order, a service request)
// and the last one moves the table session to BILLING (ordering stays locked until staff closes the bill).
// They only run when E2E_WRITE=1 is set:   $env:E2E_WRITE='1'; npx playwright test qr-write --project=desktop
import { test, expect } from '@playwright/test';

const TABLE = process.env.E2E_TABLE || 'TBL-01';

test.describe.configure({ mode: 'serial' });
// inside the shop (migration 006 geofence)
test.use({ geolocation: { latitude: 13.6962, longitude: 100.8277 }, permissions: ['geolocation'] });
test.skip(process.env.E2E_WRITE !== '1', 'set E2E_WRITE=1 to run tests that write to the live database');

test.beforeEach(async ({ page }) => {
  await page.goto(`/?qr=${TABLE}`);
  await expect(page.getByText(/ร้านอัธยาศัย • โต๊ะ/)).toBeVisible({ timeout: 15_000 });
});

test('customer can submit an order', async ({ page }) => {
  await expect(page.getByText('ยอดที่ยืนยันแล้ว'), 'table must be OPEN for this test').toBeVisible();
  const historyBtn = page.getByRole('button', { name: /ประวัติออเดอร์/ });
  const before = Number((await historyBtn.innerText()).match(/\((\d+)\)/)?.[1] ?? 0);

  // cheapest drink, qty 1, tagged note so staff can spot it
  const sodaCard = page.locator('div.rounded-2xl').filter({ hasText: 'โซดา / น้ำอัดลม' }).last();
  await sodaCard.getByRole('button', { name: '+ เลือก' }).click();
  await page.getByPlaceholder('หมายเหตุถึงครัว').fill('E2E TEST - ไม่ต้องทำ');
  await page.getByRole('button', { name: 'เพิ่มลงตะกร้า' }).click();

  await page.locator('button.fixed').filter({ hasText: '฿' }).click();
  const submit = page.getByRole('button', { name: /ส่งออเดอร์ให้พนักงานยืนยัน/ });
  await submit.click();
  await expect(page.getByText('ส่งออเดอร์ให้พนักงานยืนยันเรียบร้อยแล้ว!')).toBeVisible({ timeout: 15_000 });

  await expect(historyBtn).toHaveText(new RegExp(`\\(${before + 1}\\)`), { timeout: 15_000 });
  await historyBtn.click();
  await expect(page.getByText('หมายเหตุ: E2E TEST - ไม่ต้องทำ').first()).toBeVisible();
});

test('customer can call staff', async ({ page }) => {
  await page.getByRole('button', { name: 'เรียกพนักงาน' }).click();
  await expect(page.getByText('แจ้งพนักงานเรียบร้อยแล้ว')).toBeVisible({ timeout: 15_000 });
});

test('customer can request the bill, which locks ordering', async ({ page }) => {
  const billBtn = page.getByRole('button', { name: 'ขอเช็กบิล' });
  await expect(billBtn).toBeEnabled();
  await billBtn.click();
  await expect(page.getByText('ส่งคำขอเช็กบิลให้พนักงานแล้ว')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('กำลังเช็กบิล — ล็อกการสั่งเพิ่ม')).toBeVisible({ timeout: 15_000 });
  await expect(billBtn).toBeDisabled();
  await expect(page.getByRole('button', { name: '+ เลือก' }).first()).toBeDisabled();
});
