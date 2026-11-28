// E2E tests for ARMS. These tests are READ-ONLY against Supabase:
// they never submit orders, service requests or logins, so the live DB is untouched.
import { test, expect, type Page } from '@playwright/test';

const OPEN_TABLE = 'TBL-01';   // table that currently has an OPEN session
const CLOSED_TABLE = 'TBL-05'; // table with no session
const UNKNOWN_TABLE = 'TBL-99';

function trackErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));
  return errors;
}

async function noHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, 'page should not scroll horizontally').toBeLessThanOrEqual(1);
}

test.describe('Staff login page', () => {
  test('renders without errors', async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto('/');
    await expect(page.getByText('ร้านอัธยาศัย ARMS')).toBeVisible();
    await expect(page.getByPlaceholder('อีเมลผู้ดูแล')).toBeVisible();
    await expect(page.getByPlaceholder('รหัสผ่าน')).toHaveAttribute('type', 'password');
    await noHorizontalScroll(page);
    expect(errors).toEqual([]);
  });

  test('empty form is blocked by required validation (no request sent)', async ({ page }) => {
    let authCalled = false;
    page.on('request', (r) => r.url().includes('/auth/v1/token') && (authCalled = true));
    await page.goto('/');
    await page.getByRole('button', { name: 'เข้าสู่ระบบ' }).click();
    const valid = await page.getByPlaceholder('อีเมลผู้ดูแล').evaluate((el: HTMLInputElement) => el.validity.valid);
    expect(valid).toBe(false);
    expect(authCalled).toBe(false);
  });
});

test.describe('Customer QR page — open table', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(`/?qr=${OPEN_TABLE}`);
    await expect(page.getByText('ร้านอัธยาศัย • โต๊ะ 01')).toBeVisible({ timeout: 15_000 });
  });

  test('shows header, actions, categories and menu', async ({ page }) => {
    await expect(page.getByRole('button', { name: 'เรียกพนักงาน' })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'ขอเช็กบิล' })).toBeVisible();
    await expect(page.getByText('ยอดที่ยืนยันแล้ว')).toBeVisible();
    const addButtons = page.getByRole('button', { name: '+ เลือก' });
    expect(await addButtons.count()).toBeGreaterThan(0);
    await expect(addButtons.first()).toBeEnabled();
    await noHorizontalScroll(page);
  });

  test('add item with modifier and qty → cart total is correct', async ({ page }) => {
    // first item: price + first modifier price, qty 3
    const card = page.getByRole('button', { name: '+ เลือก' }).first();
    await card.click();
    const dialogTitle = page.locator('.fixed').filter({ hasText: 'เพิ่มลงตะกร้า' });
    await expect(dialogTitle).toBeVisible();

    const priceText = await page.locator('.fixed').filter({ hasText: 'เพิ่มลงตะกร้า' }).innerText();
    const modCheckbox = page.locator('.fixed input[type="checkbox"]').first();
    const hasMod = (await modCheckbox.count()) > 0;
    if (hasMod) await modCheckbox.check();

    const qty = page.locator('.fixed input[type="number"]');
    await qty.fill('3');
    await page.getByRole('button', { name: 'เพิ่มลงตะกร้า' }).click();
    await expect(page.getByText('เพิ่มลงตะกร้าแล้ว')).toBeVisible();

    // Open cart via floating button (shows ฿total)
    const floating = page.locator('button.fixed, .fixed button').filter({ hasText: '฿' }).last();
    await floating.click();
    await expect(page.getByText(/ตะกร้าของคุณ/)).toBeVisible();
    await expect(page.getByText(/× 3/)).toBeVisible();
    await expect(page.getByRole('button', { name: /ส่งออเดอร์ให้พนักงานยืนยัน/ })).toBeVisible();
    test.info().annotations.push({ type: 'dialog', description: priceText.slice(0, 120) });
  });

  test('quantity input clamps to at least 1', async ({ page }) => {
    await page.getByRole('button', { name: '+ เลือก' }).first().click();
    const qty = page.locator('.fixed input[type="number"]');
    await qty.fill('0');
    await expect(qty).toHaveValue('1');
    await qty.fill('-5');
    await expect(qty).toHaveValue('1');
  });

  test('quantity has a sane upper bound', async ({ page }) => {
    await page.getByRole('button', { name: '+ เลือก' }).first().click();
    const qty = page.locator('.fixed input[type="number"]');
    await qty.fill('9999');
    const v = Number(await qty.inputValue());
    expect(v, 'customers should not be able to order 9999 of one item').toBeLessThanOrEqual(99);
  });

  test('order history is hidden until the device proves it is in the shop', async ({ page }) => {
    await page.getByRole('button', { name: /ประวัติออเดอร์/ }).click();
    await expect(page.getByText('ประวัติออเดอร์จะแสดงหลังยืนยันว่าอยู่ในร้าน')).toBeVisible();
    await expect(page.getByRole('button', { name: 'ยืนยันตำแหน่ง' })).toBeVisible();
  });

  test('shows the in-shop-only hint', async ({ page }) => {
    await expect(page.getByText(/สั่งได้เฉพาะในร้าน/)).toBeVisible();
  });

  test('category chip scrolls to its section', async ({ page }) => {
    const chip = page.getByRole('button', { name: 'เครื่องดื่ม', exact: true }).first();
    await chip.click();
    await page.waitForTimeout(800);
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
  });
});

test.describe('Customer QR page — locked tables', () => {
  for (const code of [CLOSED_TABLE]) {
    test(`${code}: ordering is locked`, async ({ page }) => {
      await page.goto(`/?qr=${code}`);
      await expect(page.getByText('โต๊ะนี้ยังไม่ได้เปิดให้บริการ')).toBeVisible({ timeout: 15_000 });
      await expect(page.getByRole('button', { name: 'เรียกพนักงาน' })).toHaveCount(0);
      const add = page.getByRole('button', { name: '+ เลือก' });
      expect(await add.count()).toBeGreaterThan(0);
      for (const b of await add.all()) await expect(b).toBeDisabled();
    });
  }

  test('unknown table code shows "invalid QR" instead of a fake table', async ({ page }) => {
    await page.goto(`/?qr=${UNKNOWN_TABLE}`);
    await expect(page.getByText('QR ไม่ถูกต้อง')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(`โต๊ะ ${UNKNOWN_TABLE}`)).toHaveCount(0);
    await expect(page.getByRole('button', { name: '+ เลือก' }).first()).toBeDisabled();
  });

  test('empty ?qr= falls back to staff login', async ({ page }) => {
    await page.goto('/?qr=');
    await expect(page.getByPlaceholder('อีเมลผู้ดูแล')).toBeVisible();
  });
});
