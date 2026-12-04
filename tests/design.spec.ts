import { test, expect, type Page } from '@playwright/test';

// Isolated fixtures: these checks never read or write the restaurant database.
const tables = Array.from({length: 10}, (_, i) => ({ id: `table-${i + 1}`, table_number: String(i + 1).padStart(2, '0'), table_code: `TBL-${String(i + 1).padStart(2, '0')}`, is_active: true }));
const sessions = [{ id: 'session-1', status: 'OPEN', opened_at: new Date().toISOString(), session_tables: [{ table_id: 'table-1', released_at: null }] }];
const orders = [{ id: 'order-1', session_id: 'session-1', source_table_id: 'table-1', status: 'CONFIRMED', created_at: new Date().toISOString(), order_items: [{id: 'item-1', menu_name_snapshot: 'เอ็นไก่ทอด', ordered_qty: 2, served_qty: 0, cancelled_qty: 0, unit_price: 120, order_item_modifiers: []}] }];
const menus = [{ id: 'menu-1', category_id: 'cat-1', name: 'เอ็นไก่ทอด', price: 120, is_available: true, image_url: '/menus/f01.jpg', menu_modifiers: [{ id: 'mod-1', name: 'เพิ่มพิเศษ', extra_price: 20, is_available: true }] }];
async function isolate(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route(/https:\/\/[^/]+\.supabase\.co\//, async route => {
    const url = new URL(route.request().url());
    const json = (data: unknown) => route.fulfill({json: data});
    if (url.pathname.includes('/auth/v1/token')) {
      const user = { id: 'staff-test', email: 'staff@example.test', aud: 'authenticated' };
      const payload = Buffer.from(JSON.stringify({sub: user.id, exp: Math.floor(Date.now()/1000)+3600, role: 'authenticated'})).toString('base64url');
      return json({access_token: `eyJhbGciOiJIUzI1NiJ9.${payload}.test`, refresh_token: 'fixture', expires_in: 3600, token_type: 'bearer', user});
    }
    if (url.pathname.includes('/auth/v1/')) return json({id:'staff-test',email:'staff@example.test'});
    if (url.pathname.endsWith('/rpc/get_qr_session_orders')) return json({ok:true, table_number:'01', session_status:'OPEN', orders:[], pass_valid:false});
    if (route.request().method() !== 'GET') return route.abort();
    const resources: Record<string, unknown> = {restaurant_tables: tables, table_sessions: sessions, orders, menu_items: menus, menu_categories: [{id:'cat-1',name:'กับแกล้ม',display_order:1}], bills: [], service_requests: []};
    return json(resources[url.pathname.split('/').pop()!] || []);
  });
  return errors;
}
async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
}
async function login(page: Page) {
  await page.goto('/');
  await page.getByPlaceholder('อีเมลผู้ดูแล').fill('staff@example.test');
  await page.getByPlaceholder('รหัสผ่าน').fill('fixture-only');
  await page.getByRole('button',{name:'เข้าสู่ระบบ',exact:true}).click();
  await expect(page.locator('.table-tile, [data-phone-table]')).toHaveCount(10);
}

test('staff navigation, table drawer, keyboard close and both themes', async ({page}, info) => {
  const errors = await isolate(page);
  await login(page);
  await noOverflow(page);
  await page.screenshot({path:info.outputPath('staff.png'),fullPage:true});
  await page.locator('.table-tile, [data-phone-table]').first().click();
  const drawer=page.getByRole('dialog');
  await expect(drawer).toBeVisible();
  if (info.project.name === 'mobile') {
    await expect(page.locator('.staff-classic')).toBeVisible();
    await page.setViewportSize({ width: 768, height: 1024 });
    await expect(page.locator('.staff-sidebar')).toBeVisible();
    await expect(drawer).toBeVisible();
    await page.setViewportSize({ width: 1024, height: 768 });
    await expect(page.locator('.staff-sidebar')).toBeVisible();
  }
  await expect(drawer.getByText('เอ็นไก่ทอด')).toBeVisible();
  await expect(drawer.getByText('฿240')).toBeVisible();
  await noOverflow(page);
  await page.screenshot({path:info.outputPath('drawer.png'),fullPage:true});
  await page.keyboard.press('Escape');
  await expect(drawer).not.toBeVisible();
  if (info.project.name === 'desktop') await expect(page.locator('.table-tile').first()).toBeFocused();
  for (const [tab, heading] of [['ภาพรวม','ภาพรวมยอดขาย'],['รอยืนยัน','ออเดอร์รอยืนยัน'],['คิวครัว','คิวครัวรวม'],['เช็กบิล','เช็กบิล']]) {
    await page.getByRole('navigation').getByRole('button',{name:new RegExp(tab)}).click();
    await expect(page.getByRole('heading',{name:heading,exact:true})).toBeVisible();
    await noOverflow(page);
  }
  await page.getByRole('button',{name:'สลับโหมดมืด/สว่าง'}).click();
  await expect(page.locator('html')).not.toHaveClass(/dark/);
  await noOverflow(page);
  expect(errors).toEqual([]);
});

test('customer menu, quantity/modifier pricing and cart removal', async ({page},info) => {
  const errors = await isolate(page);
  await page.goto('/?qr=TBL-01');
  await expect(page.getByText('ร้านอัธยาศัย • โต๊ะ 01')).toBeVisible();
  await expect(page.locator('.customer-cart')).toHaveCount(0);
  await noOverflow(page);
  await page.screenshot({path:info.outputPath('customer.png'),fullPage:true});
  await page.getByRole('button',{name:'+ เลือก',exact:true}).click();
  await page.locator('input[type=checkbox]').first().check();
  await page.locator('input[type=number]').fill('3');
  await page.getByRole('button',{name:'เพิ่มลงตะกร้า',exact:true}).click();
  await expect(page.locator('.customer-cart')).toContainText('฿420');
  await page.locator('.customer-cart').click();
  await expect(page.getByText('ตะกร้าของคุณ (3 รายการ)')).toBeVisible();
  await noOverflow(page);
  await page.getByRole('button',{name:'นำ เอ็นไก่ทอด ออกจากตะกร้า'}).click();
  await expect(page.getByText('ตะกร้าของคุณ (3 รายการ)')).not.toBeVisible();
  await expect(page.locator('.customer-cart')).toHaveCount(0);
  await page.getByRole('button',{name:/ประวัติออเดอร์/}).click();
  await expect(page.getByRole('button',{name:'ยืนยันตำแหน่ง',exact:true})).toBeVisible();
  expect(errors).toEqual([]);
});

test('login has labelled inputs and required validation', async ({page}) => {
  await isolate(page);
  await page.goto('/');
  await page.getByRole('button',{name:'เข้าสู่ระบบ',exact:true}).click();
  expect(await page.getByLabel('อีเมลผู้ดูแล').evaluate((el: HTMLInputElement)=>el.validity.valueMissing)).toBeTruthy();
  await expect(page.getByLabel('รหัสผ่าน')).toHaveAttribute('type','password');
  await noOverflow(page);
});

test('closed bill opens line prices and saves its owner name across reopening', async ({page}) => {
  await isolate(page);
  let owner = '';
  const bill = {id:'bill-closed',session_id:'session-1',bill_number:'ARMS-legacy',subtotal:240,discount_amount:20,total:220,paid_at:new Date().toISOString(),status:'PAID',payments:[]};
  await page.route(/https:\/\/[^/]+\.supabase\.co\/rest\/v1\/bills\?/,async route => {
    const request = route.request();
    if(request.method()==='PATCH') {
      owner=request.postDataJSON().customer_name || '';
      return route.fulfill({json:{id:bill.id}});
    }
    const single=request.headers().accept?.includes('vnd.pgrst.object');
    return route.fulfill({json:single ? {...bill,customer_name:owner} : [{...bill,customer_name:owner}]});
  });
  await login(page);
  await page.getByRole('navigation').getByRole('button',{name:/ภาพรวม/}).click();
  await page.getByRole('button',{name:/ARMS-legacy/}).click();
  const details=page.getByRole('dialog',{name:bill.bill_number});
  await expect(details.getByText('เอ็นไก่ทอด')).toBeVisible();
  await expect(details.getByText('2 × ฿120')).toBeVisible();
  await expect(details.getByText('฿220')).toBeVisible();
  await details.getByLabel('ชื่อเจ้าของบิล').fill('คุณทดสอบ');
  await details.getByRole('button',{name:'บันทึกชื่อ',exact:true}).click();
  await expect(details.getByRole('status')).toHaveText('บันทึกชื่อแล้ว');
  await details.getByRole('button',{name:'ปิด',exact:true}).click();
  await page.getByRole('button',{name:/ARMS-legacy/}).click();
  await expect(details.getByLabel('ชื่อเจ้าของบิล')).toHaveValue('คุณทดสอบ');
  await noOverflow(page);
});

test('table cancellation requires a reason and sends the waste choice only after confirmation',async ({page}) => {
  await isolate(page);
  let payload: Record<string,unknown> | undefined;
  await page.route('**/rest/v1/rpc/cancel_table_session',route => {
    payload=route.request().postDataJSON();
    return route.fulfill({json:{ok:true}});
  });
  await login(page);
  await page.locator('.table-tile, [data-phone-table]').first().click();
  await page.getByRole('button',{name:'ยกเลิกโต๊ะ',exact:true}).click();
  await expect(page.getByRole('button',{name:'ยืนยันยกเลิกโต๊ะ',exact:true})).toBeDisabled();
  expect(payload).toBeUndefined();
  await page.getByLabel('เหตุผลการยกเลิก').fill('ลูกค้าเปลี่ยนใจ');
  await page.getByRole('checkbox').check();
  await page.getByRole('button',{name:'ยืนยันยกเลิกโต๊ะ',exact:true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(payload).toEqual({p_session_id:'session-1',p_reason:'ลูกค้าเปลี่ยนใจ',p_is_waste:true});
});

test('customer can erase quantity and type a replacement single digit', async ({page}) => {
  await isolate(page);
  await page.goto('/?qr=TBL-01');
  await page.getByRole('button',{name:'+ เลือก',exact:true}).click();
  const quantity = page.getByLabel('จำนวนสินค้า');
  await expect(quantity).toHaveAttribute('inputmode','numeric');
  await quantity.fill('12');
  await quantity.fill('');
  await expect(quantity).toHaveValue('');
  await quantity.pressSequentially('3');
  await expect(quantity).toHaveValue('3');
  await page.getByRole('button',{name:'เพิ่มลงตะกร้า',exact:true}).click();
  await expect(page.locator('.customer-cart')).toContainText('฿360');
  await page.getByRole('button',{name:'+ เลือก',exact:true}).click();
  await quantity.fill('');
  await quantity.blur();
  await expect(quantity).toHaveValue('1');
  await quantity.fill('999');
  await expect(quantity).toHaveValue('99');
});
