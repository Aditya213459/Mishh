'use strict';
/* First-run migration: reads the ORIGINAL Mishhh HTML (SITE block + MD menu block)
   and turns it into database records. Nothing is typed in by hand. */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const store = require('./store');
const auth = require('./auth');

const ORIGINAL = path.join(__dirname, '..', 'mishhh-restaurant-standalone.html');

function extractOriginal() {
  const html = fs.readFileSync(ORIGINAL, 'utf8');
  const sm = html.match(/const\s+SITE\s*=\s*(\{[\s\S]*?\n\});/);
  const mm = html.match(/const\s+MD\s*=\s*`([\s\S]*?)`;/);
  if (!sm || !mm) throw new Error('Could not find the SITE or MD block in mishhh-restaurant-standalone.html');
  const box = {};
  vm.createContext(box);
  vm.runInContext('SITE = ' + sm[1], box, { timeout: 1000 });
  return { site: JSON.parse(JSON.stringify(box.SITE)), md: mm[1] };
}

function parseMenu(md) {
  const secs = []; let cur = null;
  for (const raw of String(md).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line[0] === '#') {
      const [group, title, note] = line.slice(1).split('|');
      cur = { group: group || 'S', title: title || '', note: note || '', items: [] };
      secs.push(cur);
    } else if (cur) {
      const [name, price, flags = ''] = line.split('|');
      cur.items.push({ name, price, flags });
    }
  }
  return secs;
}

const pad = (n, w) => String(n).padStart(w, '0');
function newCodes(db) {
  let seq, code, uniq;
  do {
    seq = store.nextSeq('dish');
    code = 'M' + pad(seq, 3);
    uniq = 'MISH-' + pad(seq, 4);
  } while (db.dishes.some((d) => d.code === code || d.uniqueCode === uniq));
  return { code, uniqueCode: uniq };
}

function seed() {
  const o = extractOriginal();
  const db = {
    schema: 2, createdAt: store.now(), updatedAt: store.now(), version: 1,
    counters: { dish: 0, category: 0, order: 0, bill: 0, offer: 0, table: 0, daily: {} },
    site: o.site, categories: [], dishes: [], offers: [], tables: [], orders: [], bills: [],
    users: [], sessions: {}, audit: [],
    settings: {
      name: 'Mishhh Cafe & Restaurant', address: o.site.address, phone: o.site.phoneDisplay || o.site.phone,
      gstin: '', fssai: '', taxPct: 5, serviceChargePct: 0, billHeaderNote: '',
      billFooter: 'Thank you for dining with us. Please visit again!', upiId: '', onlineOrdering: false, tableOrderingEnabled: true,
      minOrderValue: 0, maxBillingDiscountPct: 25
    }
  };
  store.setDb(db);
  parseMenu(o.md).forEach((s) => {
    const variants = s.note.includes('·') ? s.note.split('·').map((x) => x.trim()) : [];
    const cat = { id: 'c' + store.nextSeq('category'), group: s.group, title: s.title, note: s.note, variants, active: true };
    db.categories.push(cat);
    s.items.forEach((it) => {
      const prices = it.price.split('/').map((p) => (p === '–' || p === '-' || p === '' ? null : Number(p)));
      const { code, uniqueCode } = newCodes(db);
      db.dishes.push({
        id: 'd' + pad(db.counters.dish, 4), categoryId: cat.id, name: it.name.trim(), prices, code, uniqueCode,
        spicy: it.flags.includes('s'), chef: it.flags.includes('c'), popular: it.flags.includes('p'),
        available: true, deleted: false, createdAt: store.now()
      });
    });
  });
  for (let i = 1; i <= 10; i++) db.tables.push({ id: 't' + store.nextSeq('table'), name: 'T' + i, seats: i <= 6 ? 4 : 6, area: 'Dining' });

  const env = process.env;
  [['owner', 'Owner', 'OWNER_PASSWORD', 'owner@mishhh'], ['admin', 'Manager', 'ADMIN_PASSWORD', 'admin@mishhh'],
   ['waiter', 'Waiter', 'WAITER_PASSWORD', 'waiter@mishhh'], ['billing', 'Cashier', 'BILLING_PASSWORD', 'billing@mishhh'], ['kitchen', 'Kitchen', 'KITCHEN_PASSWORD', 'kitchen@mishhh']]
    .forEach(([role, name, envKey, def]) => db.users.push({
      username: role, name, role, active: true, passwordHash: auth.hashPassword(env[envKey] || def), mustChange: !env[envKey], createdAt: store.now()
    }));
  console.log('\n  First run: migrated ' + db.dishes.length + ' dishes in ' + db.categories.length + ' categories from your Mishhh HTML.');
  return db;
}
module.exports = { seed, extractOriginal, newCodes, ORIGINAL };
