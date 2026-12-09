// Payment sync: QuickBooks is the source of truth for whether an invoice is paid.
// We poll the balance of every open invoice the app created (phase draws, change
// orders, repair invoices) and mark the matching item paid once its balance hits
// zero, so the client's portal and the admin dashboard update on their own. A
// partial payment just records the remaining balance. The legacy single master
// invoice is not synced — its payments can't be attributed to a particular draw.
const store = require('./store');
const quickbooks = require('./quickbooks');

const fmtMoney = n => '$' + (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Every QuickBooks invoice on a job that can be paid, with how to mark it paid. */
function invoiceRefs(c) {
  const refs = [];
  for (const p of c.phases || []) {
    if (!p.qbInvoiceId) continue;
    refs.push({ id: p.qbInvoiceId, holder: p, label: `${p.name} draw`,
      isPaid: () => !!p.paymentReceivedAt,
      markPaid: at => { p.paymentReceivedAt = at; p.paymentMethod = 'QuickBooks'; } });
  }
  for (const co of c.changeOrders || []) {
    if (!co.qbInvoiceId || co.status === 'cancelled') continue; // cancelled → invoice voided
    refs.push({ id: co.qbInvoiceId, holder: co, label: `Change order "${co.description}"`,
      isPaid: () => !!co.paymentReceivedAt,
      markPaid: at => { co.paymentReceivedAt = at; co.paymentMethod = 'QuickBooks'; } });
  }
  const rq = c.repair && c.repair.qb;
  if (rq && rq.invoiceId) {
    refs.push({ id: rq.invoiceId, holder: rq, label: 'Repair invoice',
      isPaid: () => !!rq.paidAt,
      markPaid: at => { rq.paidAt = at; } });
  }
  return refs;
}

/**
 * Check QuickBooks for payments on the given jobs' open invoices. Returns the
 * number of invoices newly marked paid. No-op when QuickBooks isn't connected.
 */
async function syncPayments(clients) {
  if (!quickbooks.connected()) return 0;
  const open = [];
  for (const c of clients) {
    if (c.testMode) continue;
    for (const ref of invoiceRefs(c)) if (!ref.isPaid()) open.push({ c, ref });
  }
  if (!open.length) return 0;
  const balances = await quickbooks.getInvoiceBalances(open.map(o => o.ref.id));
  let newlyPaid = 0, changed = false;
  for (const { c, ref } of open) {
    const b = balances.get(String(ref.id));
    if (!b) continue; // deleted in QuickBooks — leave it for a human
    if (ref.holder.qbBalance !== b.balance) { ref.holder.qbBalance = b.balance; changed = true; }
    if (b.total > 0 && b.balance <= 0.004) {
      ref.markPaid(b.updatedAt ? new Date(b.updatedAt).toISOString() : new Date().toISOString());
      store.addAlert(`💵 ${c.address}: ${ref.label} paid in QuickBooks — ${fmtMoney(b.total)}`, { clientId: c.id, type: 'payment' });
      newlyPaid++; changed = true;
    }
  }
  if (changed) store.save();
  return newlyPaid;
}

// Portal loads sync just that client, at most once a minute each, so a client who
// pays and comes back sees it marked paid without hammering QuickBooks.
const lastClientSync = new Map();
async function syncClientThrottled(c, { timeoutMs = 4000 } = {}) {
  const last = lastClientSync.get(c.id) || 0;
  if (Date.now() - last < 60000) return 0;
  lastClientSync.set(c.id, Date.now());
  const work = syncPayments([c]).catch(e => { console.warn('[payment-sync]', c.address, e.message); return 0; });
  return Promise.race([work, new Promise(r => setTimeout(() => r(0), timeoutMs))]);
}

module.exports = { syncPayments, syncClientThrottled };
