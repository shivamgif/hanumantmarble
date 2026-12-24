import test from 'node:test';
import assert from 'node:assert/strict';
import { contactEvent, mayTrack } from './analytics.mjs';

const hosts = ['shop.example', 'www.shop.example'];
const at = (pathname, hostname = 'shop.example', cookie = '') => mayTrack({ hostname, pathname }, cookie, hosts);

test('only public storefront pages are tracked', () => {
  for (const p of ['/', '/quote', '/about', '/products/x', '/wishlist', '/instock']) assert.equal(at(p), true, p);
  for (const p of ['/stock', '/stock/invoices', '/login', '/logout', '/admin', '/attendance/kiosk', '/i/secret-token']) assert.equal(at(p), false, p);
});

test('other hosts and staff devices are not tracked', () => {
  assert.equal(at('/', 'stock.shop.example'), false);
  assert.equal(at('/', 'localhost'), false);
  assert.equal(at('/', 'shop.example', 'theme=dark; hm_staff=1'), false);
  assert.equal(at('/', 'shop.example', 'xhm_staff=1'), true);
});

test('contact links', () => {
  assert.equal(contactEvent('https://wa.me/919999999999?text=hi'), 'whatsapp_click');
  assert.equal(contactEvent('tel:+919999999999'), 'call_click');
  assert.equal(contactEvent('mailto:a@shop.example'), 'email_click');
  assert.equal(contactEvent('https://shop.example/quote'), null);
});
