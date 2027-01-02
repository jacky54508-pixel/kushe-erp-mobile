'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const baseline = process.argv.includes('--baseline');
const jan = '2027-01', dec = '2026-12';
const midnight = Date.parse('2026-12-31T16:00:00Z'); // Taipei New Year
const february = Date.parse('2027-01-31T16:00:00Z');
const first = {id:'SYN-DEC', date:'2026-12-31', amount:10000};
const second = {id:'SYN-JAN', date:'2027-01-01', amount:8000};

function freeze(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}
function snapshot(changes) {
  return freeze({
    billings:[first], banks:[], receipts:[], bankTransactions:[], receivables:[], retentionReceipts:[],
    payroll:[], salaryPayments:[], projects:[], employees:[], customers:[], vendors:[], invoices:[],
    payables:[], payments:[], dailyLogs:[], attendance:[], commissionSettlements:[], materialUsages:[],
    ...changes
  });
}
function target() {
  const events = new Map();
  return {
    addEventListener(type, fn) {
      if (!events.has(type)) events.set(type, []);
      events.get(type).push(fn);
    },
    fire(type, detail) {
      assert.ok(events.has(type), 'Missing handler for '+type);
      for (const fn of events.get(type)) fn({target:this, type, ...detail});
    }
  };
}
function session(time = midnight-1, changes = {}) {
  let data = snapshot(changes);
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [time])); }
    static now() { return time; }
  }
  const select = {
    ...target(), setAttribute(){}, options:[],
    set innerHTML(html) {
      this.options = Array.from(html.matchAll(/<option\b([^>]*)>/g), m => ({
        value:m[1].match(/\bvalue="([^"]+)"/)[1], selected:/\bselected\b/.test(m[1])
      }));
      this.value = (this.options.find(o => o.selected) || this.options[0])?.value;
    },
    get value() { return this.options.find(o => o.selected)?.value || ''; },
    set value(key) { for (const option of this.options) option.selected = option.value === key; }
  };
  const window = {...target(), KusheKpi:{register(){}}, KuSheERPStore:{getState:()=>data}};
  const label = {};
  const document = {
    ...target(), readyState:'loading', hidden:false, querySelectorAll:()=>[],
    querySelector:q => q === '#dashboardMonth' ? select
      : q === '#todayLabel' ? label : {...target(), options:[], setAttribute(){}}
  };
  const context = vm.createContext({
    window, document, Date:Clock,
    setInterval(fn, ms) { if (ms === 10000) window.addEventListener('tick', fn); }
  });
  // Load from cwd for parent comparison. Expose only the startup hook and
  // capture the actual derived dashboard model immediately before painting.
  for (const file of ['assets/js/dashboard.js','assets/js/app.js']) {
    const source = fs.readFileSync(file, 'utf8')
      .replace('function setupPeriod()', 'window.setupPeriod = setupPeriod; function setupPeriod()')
      .replace('function render(vm) {', 'function render(vm) { window.painted=vm; return;');
    vm.runInContext(source, context, {filename:file, timeout:3000});
  }
  window.setupPeriod();
  const home = window.KusheDashboard;
  home.init();
  const options = () => select.options.map(o => o.value);
  return {
    options, document, home, select, label,
    at(t) { time=t; },
    update(next) { data=snapshot(next); window.fire('kushe:data-updated'); },
    event(name, detail) { (name==='visibilitychange' ? document : window).fire(name,detail); },
    choose(key) { assert.ok(options().includes(key),key); select.value=key; select.fire('change'); },
    check(month, amount) {
      const keys=options();
      assert.ok(keys.includes(month),month);
      assert.ok(keys.every(m=>/^\d{4}-(0[1-9]|1[0-2])$/.test(m)));
      assert.deepEqual(keys,[...new Set(keys)].sort().reverse());
      assert.deepEqual([select.value,window.painted.month,window.painted.verifiedRevenue],[month,month,amount]);
    }
  };
}

function turnover() {
  const events=['focus','tick','storage','visibilitychange','kushe:data-updated'];
  if (!baseline) events.push('pageshow');
  for (const event of events) {
    const u = session();
    u.check(dec,10000);
    assert.equal(u.options().length,24);
    assert.ok(!u.options().includes(jan));
    u.at(midnight);
    if (event==='pageshow') {
      u.event(event,{persisted:false});
      u.check(dec,10000);
    }
    u.event(event,{persisted:true});
    if (baseline) {
      u.check(dec,10000);
      assert.ok(!u.options().includes(jan));
      assert.equal(u.home.readSnapshot().month,jan);
      continue;
    }
    u.check(jan,0);
    assert.match(u.label.title,/2027.+01.+01/);
    assert.equal(u.options().length,24);
    u.update({billings:[first,second]});
    u.check(jan,8000);
    u.at(february);
    u.home.refresh();
    u.check('2027-02',0);
  }
}
function manual() {
  const u=session();
  const oldest=u.options().at(-1);
  u.choose(oldest);
  u.at(midnight);
  u.event('focus');
  u.check(oldest,0);
  assert.equal(u.options().length,25);
  assert.ok(u.options().includes(jan));
  u.update({billings:[first,second]});
  u.check(oldest,0);
  u.choose(dec);
  assert.equal(u.options().length,24);
  assert.ok(!u.options().includes(oldest));
  u.event('tick');
  u.check(dec,10000);
  assert.equal(u.home.readSnapshot().verifiedRevenue,8000);
  u.choose(jan);
  u.check(jan,8000);
  u.at(february);
  u.event('tick');
  u.check('2027-02',0);
  // A user can select the previous month just after midnight, before
  // the first timer or visibility event has had a chance to refresh.
  const v=session();
  v.choose('2026-11');
  v.at(midnight);
  v.choose(dec);
  v.check(dec,10000);
  v.event('tick');
  v.check(dec,10000);
}
function choices() {
  const u=session(midnight-1,{billings:[first,second]});
  u.check(dec,10000);
  assert.equal(u.options().length,25);
  assert.ok(u.options().includes(jan));
  u.document.hidden=true;
  u.at(midnight);
  u.event('tick');
  u.check(dec,10000);
  u.document.hidden=false;
  u.event('visibilitychange');
  u.check(jan,8000);
  assert.equal(u.options().length,24);
  u.update({payroll:[{month:'2027-03'}]});
  u.check(jan,0);
  assert.ok(u.options().includes('2027-03'));
  u.choose('2027-03');
  u.update({});
  u.check('2027-03',0);
  assert.equal(u.options().length,25);
  const unchanged=u.select.options;
  for (const event of ['focus','tick','kushe:data-updated']) {
    u.event(event);
    assert.equal(u.select.options,unchanged,'Unchanged options must keep their DOM identity');
  }
  u.choose(jan);
  assert.equal(u.options().length,24);
  assert.ok(!u.options().includes('2027-03'));
  u.update({invoices:[{date:'2028-02-29'}]});
  u.check(jan,0);
  assert.ok(u.options().includes('2028-02'));
  u.update({payroll:[{month:'2028-12'},{month:'2027-13'}],invoices:[{date:'2099-10-31'}]});
  u.check(jan,0);
  assert.equal(u.options().length,47);
  assert.equal(u.options()[0],'2028-12');
  for (const date of ['2026-13-01','2027-13-01','2028-00-01','2027-02-29','2028-04-31',
    '2028-05-00','2028-06-32','2028/07/01','2028-08-01bad','2029-01-01']) {
    const since=session(midnight,{invoices:[{date}],payroll:[{month:'2027-13'}]});
    since.check(jan,0);
    assert.equal(since.options().length,24,date);
    assert.equal(since.options()[0],jan,date);
  }
}
turnover();
if (baseline) {
  assert.ok(!session(midnight,{invoices:[{date:'2029-01-01'}]}).options().includes(jan));
  console.log('BASELINE stale December across Taipei midnight and missing current month for outlier');
} else {
  manual();
  choices();
  console.log('PASS Taipei rollover, dashboard values, manual history, data refresh, calendar bounds');
}
