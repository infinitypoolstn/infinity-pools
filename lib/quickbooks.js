// QuickBooks Online integration (optional). When connected via an Intuit app's
// OAuth2 credentials + refresh token, the app can create the customer + invoice
// at contract acceptance and generate payment links per phase. When not
// connected, the UI falls back to manually-pasted payment links.
const https = require('https');
const store = require('./store');

function cfg() { return store.data.settings.quickbooks; }
function connected() {
  const q = cfg();
  return !!(q && q.realmId && q.clientId && q.clientSecret && q.refreshToken);
}

function request(method, host, path, headers, bodyStr) {
  return new Promise((resolve, reject) => {
    const req = https.request({ method, host, path, headers }, res => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(data); } catch (e) { /* leave raw */ }
        resolve({ status: res.statusCode, json, raw: data });
      });
    });
    req.on('error', reject);
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

let accessToken = null;
let accessTokenExp = 0;
let refreshInFlight = null;

// Single-flight: Intuit rotates (and invalidates) the refresh token on each use, so
// two concurrent refreshes with the same token can burn it. Share one in-flight refresh
// among all callers (e.g. the Promise.all in createContractInvoice) to refresh exactly once.
async function getAccessToken() {
  if (accessToken && Date.now() < accessTokenExp - 60000) return accessToken;
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = doRefresh().finally(() => { refreshInFlight = null; });
  return refreshInFlight;
}

async function doRefresh() {
  const q = cfg();
  const body = 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(q.refreshToken);
  const auth = Buffer.from(q.clientId + ':' + q.clientSecret).toString('base64');
  const r = await request('POST', 'oauth.platform.intuit.com', '/oauth2/v1/tokens/bearer', {
    'Authorization': 'Basic ' + auth,
    'Content-Type': 'application/x-www-form-urlencoded',
    'Accept': 'application/json',
    'Content-Length': Buffer.byteLength(body),
  }, body);
  if (r.status !== 200 || !r.json) {
    if (r.json && r.json.error === 'invalid_grant') {
      // Refresh token expired or revoked — clear it so connected() returns false
      q.refreshToken = '';
      store.save();
      throw new Error('QuickBooks authorization has expired or been revoked. Go to Settings → QuickBooks and paste a new Refresh Token to reconnect.');
    }
    throw new Error('QuickBooks token refresh failed: HTTP ' + r.status + ' ' + r.raw.slice(0, 200));
  }
  accessToken = r.json.access_token;
  accessTokenExp = Date.now() + (r.json.expires_in || 3600) * 1000;
  if (r.json.refresh_token && r.json.refresh_token !== q.refreshToken) {
    q.refreshToken = r.json.refresh_token; // Intuit rotates refresh tokens
    store.save();
  }
  return accessToken;
}

function apiHost() { return cfg().environment === 'sandbox' ? 'sandbox-quickbooks.api.intuit.com' : 'quickbooks.api.intuit.com'; }

async function api(method, pathSuffix, payload) {
  const tok = await getAccessToken();
  const body = payload ? JSON.stringify(payload) : null;
  const r = await request(method, apiHost(), `/v3/company/${cfg().realmId}${pathSuffix}`, {
    'Authorization': 'Bearer ' + tok,
    'Accept': 'application/json',
    ...(body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {}),
  }, body);
  if (r.status >= 300) throw new Error('QuickBooks API error HTTP ' + r.status + ': ' + r.raw.slice(0, 300));
  return r.json;
}

/**
 * Sequential transaction numbers. QuickBooks only auto-numbers API-created invoices
 * and estimates when "Custom transaction numbers" is OFF in Sales settings; with it
 * ON (needed to type numbers by hand) a transaction created without a DocNumber
 * comes through blank. So we look up the highest numeric number already in QBO for
 * that transaction type and assign the next one. Invoices and Estimates keep their
 * own sequences, as they do in QBO. Non-numeric numbers (e.g. "INV-7") are ignored.
 */
async function nextDocNumber(entity) {
  const q = `select DocNumber from ${entity} orderby MetaData.CreateTime desc maxresults 200`;
  const r = await api('GET', '/query?query=' + encodeURIComponent(q));
  const nums = (((r || {}).QueryResponse || {})[entity] || [])
    .map(i => /^\d+$/.test(i.DocNumber || '') ? parseInt(i.DocNumber, 10) : NaN)
    .filter(Number.isFinite);
  return nums.length ? String(Math.max(...nums) + 1) : null;
}

/** POST an Invoice or Estimate with the next sequential DocNumber. If QuickBooks
 *  reports the number is already taken (one was written by hand in between), bump
 *  and retry once. If the number lookup itself fails we still create the
 *  transaction — numbering is best-effort and must never block a draw. */
async function createNumbered(entity, payload) {
  let docNumber = null;
  try { docNumber = await nextDocNumber(entity); }
  catch (e) { console.warn(`[quickbooks] could not determine next ${entity.toLowerCase()} number:`, e.message); }
  for (let attempt = 0; ; attempt++) {
    try {
      return await api('POST', '/' + entity.toLowerCase() + '?minorversion=65', docNumber ? { DocNumber: docNumber, ...payload } : payload);
    } catch (e) {
      if (docNumber && attempt === 0 && /Duplicate Document Number/i.test(e.message)) { docNumber = String(Number(docNumber) + 1); continue; }
      throw e;
    }
  }
}
const createInvoice = payload => createNumbered('Invoice', payload);
const createEstimate = payload => createNumbered('Estimate', payload);

/**
 * Recipients for a transaction: the client on BillEmail, plus any invoice-only
 * addresses (Settings → client info) as Cc, so a bookkeeper or office manager gets
 * every invoice without portal access. With no client email the first billing
 * address becomes the primary so QuickBooks still has somewhere to send it.
 */
function billTo(client) {
  const cc = store.billingEmails(client);
  const primary = client.email || cc[0] || '';
  const rest = client.email ? cc : cc.slice(1);
  return {
    ...(primary ? { BillEmail: { Address: primary } } : {}),
    ...(rest.length ? { BillEmailCc: { Address: rest.join(', ') } } : {}),
  };
}

/** Find or create the QBO customer for a client record. Returns customer Id. */
async function ensureCustomer(client) {
  // If this job was attached to an existing QuickBooks customer/Project, bill to it
  // directly (the estimate and progress invoices roll up under that Project).
  if (client.quickbooks && client.quickbooks.qbCustomerId) return client.quickbooks.qbCustomerId;
  const q = `select * from Customer where DisplayName = '${client.name.replace(/'/g, "\\'")}'`;
  const found = await api('GET', '/query?query=' + encodeURIComponent(q));
  if (found.QueryResponse && found.QueryResponse.Customer && found.QueryResponse.Customer.length) {
    return found.QueryResponse.Customer[0].Id;
  }
  const created = await api('POST', '/customer', {
    DisplayName: client.name,
    PrimaryEmailAddr: client.email ? { Address: client.email } : undefined,
    PrimaryPhone: client.phone ? { FreeFormNumber: client.phone } : undefined,
    BillAddr: client.address ? { Line1: client.address } : undefined,
  });
  return created.Customer.Id;
}

/**
 * List QuickBooks Projects (sub-customers with IsProject = true) so the admin can
 * attach a job to an existing one. Falls back to scanning active customers if the
 * IsProject query isn't supported on the account. Returns [{ id, name, parent }].
 */
async function listProjects() {
  let rows = [];
  try {
    const r = await api('GET', '/query?query=' + encodeURIComponent('select * from Customer where IsProject = true'));
    rows = (r.QueryResponse && r.QueryResponse.Customer) || [];
  } catch (e) {
    const r = await api('GET', '/query?query=' + encodeURIComponent('select * from Customer where Active = true maxresults 1000'));
    rows = ((r.QueryResponse && r.QueryResponse.Customer) || []).filter(c => c.IsProject);
  }
  return rows.map(c => ({ id: c.Id, name: c.FullyQualifiedName || c.DisplayName, parent: (c.ParentRef && c.ParentRef.name) || null }));
}

/**
 * Resolve a QuickBooks customer/Project from either an Id or a (fully-qualified or
 * display) name. Used by the "attach project" setup — dropdown passes the Id, the
 * paste fallback passes a name or Id. Returns { id, name } or throws if not found.
 */
async function resolveCustomer(ref) {
  const raw = String(ref || '').trim();
  if (!raw) throw new Error('Enter a QuickBooks Project name or ID.');
  if (/^\d+$/.test(raw)) {
    try {
      const r = await api('GET', `/customer/${raw}`);
      if (r && r.Customer) return { id: r.Customer.Id, name: r.Customer.FullyQualifiedName || r.Customer.DisplayName };
    } catch (e) { /* not a valid Id — fall through to name search */ }
  }
  const r = await api('GET', '/query?query=' + encodeURIComponent(`select * from Customer where DisplayName = '${raw.replace(/'/g, "\\'")}'`));
  let list = (r.QueryResponse && r.QueryResponse.Customer) || [];
  if (!list.length) {
    const r2 = await api('GET', '/query?query=' + encodeURIComponent('select * from Customer where Active = true maxresults 1000'));
    list = ((r2.QueryResponse && r2.QueryResponse.Customer) || []).filter(c => (c.FullyQualifiedName || c.DisplayName) === raw);
  }
  if (!list.length) throw new Error(`No QuickBooks customer or Project found for "${raw}". Use the exact name or its ID.`);
  const c = list[0];
  return { id: c.Id, name: c.FullyQualifiedName || c.DisplayName };
}

let _serviceItemId = null;
/** Find or create the "Pool Construction Services" service item. Returns item Id. */
async function ensureServiceItem() {
  if (_serviceItemId) return _serviceItemId;
  const found = await api('GET', '/query?query=' + encodeURIComponent("select * from Item where Name = 'Pool Construction Services'"));
  if (found.QueryResponse && found.QueryResponse.Item && found.QueryResponse.Item.length) {
    _serviceItemId = found.QueryResponse.Item[0].Id;
    return _serviceItemId;
  }
  // Look up the default income account to attach to the item
  const accts = await api('GET', '/query?query=' + encodeURIComponent("select * from Account where AccountType = 'Income' and Active = true"));
  const incomeAccount = accts.QueryResponse && accts.QueryResponse.Account && accts.QueryResponse.Account[0];
  if (!incomeAccount) throw new Error('No active Income account found in QuickBooks. Please create one and try again.');
  const created = await api('POST', '/item', {
    Name: 'Pool Construction Services',
    Type: 'Service',
    IncomeAccountRef: { value: incomeAccount.Id, name: incomeAccount.Name },
  });
  _serviceItemId = created.Item.Id;
  return _serviceItemId;
}

/**
 * Fetch the invoice's customer-facing shareable pay link (guest pay — no Intuit
 * login required), as opposed to the app.qbo.intuit.com URL which is the merchant
 * dashboard and forces a business login. Returns null if QBO doesn't provide one
 * (e.g. QuickBooks Payments / online payment not yet enabled on the account).
 */
async function getInvoiceShareLink(invoiceId) {
  try {
    const r = await api('GET', `/invoice/${invoiceId}?include=invoiceLink&minorversion=65`);
    return (r && r.Invoice && r.Invoice.InvoiceLink) || null;
  } catch (e) { return null; }
}

/**
 * Create the single master invoice for the full contract amount at acceptance.
 * This is the only invoice for the job: each phase draw is requested as a partial
 * payment against this invoice's guest-pay link — no per-phase invoices are created.
 */
async function createContractInvoice(client, total) {
  const [customerId, itemId] = await Promise.all([ensureCustomer(client), ensureServiceItem()]);
  // Label the invoice with the owner name + address so it's identifiable in QBO:
  // PrivateNote is the internal memo, CustomerMemo shows on the invoice itself.
  const label = [client.name, client.address].filter(Boolean).join(' — ');
  const inv = await createInvoice({
    CustomerRef: { value: customerId },
    AllowOnlineACHPayment: true,
    AllowOnlineCreditCardPayment: true,
    ...billTo(client),
    PrivateNote: label || undefined,
    CustomerMemo: label ? { value: label } : undefined,
    Line: [{
      DetailType: 'SalesItemLineDetail',
      Amount: total,
      Description: `In-ground pool construction — ${client.address}. Per signed contract; collected in phase draws per the Budget & Timeline schedule.`,
      SalesItemLineDetail: { ItemRef: { value: itemId }, Qty: 1, UnitPrice: total },
    }],
  });
  const invoice = inv.Invoice;
  client.quickbooks.invoiceId = invoice.Id;
  client.quickbooks.invoiceUrl = `https://app.qbo.intuit.com/app/invoice?txnId=${invoice.Id}`; // merchant view (needs QBO login)
  client.quickbooks.payLink = await getInvoiceShareLink(invoice.Id); // customer guest-pay link
  store.save();
  return invoice;
}

/**
 * Mark an estimate Closed. QuickBooks exposes progress invoicing only through its
 * own UI — the API allows a single LinkedTxn per estimate and never builds the
 * drawdown relationship — so an estimate left open sits in QuickBooks showing the
 * full contract total as though it were an outstanding quote. Closing it keeps it
 * as the record of the signed contract without it reading as open work.
 * Estimates are non-posting, so this changes no balance, only how it presents.
 * Returns true when QuickBooks accepted the change.
 */
async function closeEstimate(estimateId) {
  const r = await api('GET', `/estimate/${estimateId}`);
  const est = r && r.Estimate;
  if (!est) return false;
  if (est.TxnStatus === 'Closed') return true;
  await api('POST', '/estimate', { Id: est.Id, SyncToken: est.SyncToken, sparse: true, TxnStatus: 'Closed' });
  return true;
}

/**
 * Current balance of each invoice, for payment sync. Returns a Map of
 * Id → { balance, total, updatedAt }. Invoices missing from QuickBooks (deleted)
 * are simply absent from the map.
 */
async function getInvoiceBalances(ids) {
  const out = new Map();
  const uniq = [...new Set(ids.map(String).filter(id => /^\d+$/.test(id)))];
  for (let i = 0; i < uniq.length; i += 30) {
    const chunk = uniq.slice(i, i + 30);
    const q = `select Id, Balance, TotalAmt, MetaData from Invoice where Id in (${chunk.map(id => `'${id}'`).join(',')}) maxresults 30`;
    const r = await api('GET', '/query?query=' + encodeURIComponent(q));
    for (const inv of ((r && r.QueryResponse && r.QueryResponse.Invoice) || [])) {
      out.set(String(inv.Id), { balance: Number(inv.Balance) || 0, total: Number(inv.TotalAmt) || 0, updatedAt: (inv.MetaData && inv.MetaData.LastUpdatedTime) || null });
    }
  }
  return out;
}

/**
 * Re-point the job's QuickBooks transactions — the estimate, every phase draw
 * invoice, change-order and repair invoices — at another customer/Project, e.g. when
 * a draw billed under a customer named after the client instead of the job's
 * existing Project. Each transaction is moved independently; QuickBooks refuses some
 * (one with a payment applied, say), and those are reported back rather than
 * aborting the rest. Returns { moved: [label], failed: [{ label, error }] }.
 */
async function moveTransactionsToCustomer(client, customerId) {
  const txns = [];
  if (client.quickbooks.estimateId) txns.push({ entity: 'Estimate', id: client.quickbooks.estimateId, label: 'Estimate' + (client.quickbooks.estimateNumber ? ' #' + client.quickbooks.estimateNumber : '') });
  if (client.quickbooks.invoiceId) txns.push({ entity: 'Invoice', id: client.quickbooks.invoiceId, label: 'Master invoice' });
  for (const p of client.phases || []) if (p.qbInvoiceId) txns.push({ entity: 'Invoice', id: p.qbInvoiceId, label: p.name + ' draw invoice' });
  for (const co of client.changeOrders || []) if (co.qbInvoiceId) txns.push({ entity: 'Invoice', id: co.qbInvoiceId, label: 'Change order invoice — ' + (co.description || '') });
  if (client.repair && client.repair.qb && client.repair.qb.invoiceId) txns.push({ entity: 'Invoice', id: client.repair.qb.invoiceId, label: 'Repair invoice' });
  const moved = [], failed = [];
  for (const t of txns) {
    try {
      const path = '/' + t.entity.toLowerCase();
      const r = await api('GET', `${path}/${t.id}`);
      const cur = r && r[t.entity];
      if (!cur) throw new Error('not found in QuickBooks');
      if (cur.CustomerRef && String(cur.CustomerRef.value) === String(customerId)) { moved.push(t.label); continue; }
      await api('POST', path + '?minorversion=65', { Id: cur.Id, SyncToken: cur.SyncToken, sparse: true, CustomerRef: { value: String(customerId) } });
      moved.push(t.label);
    } catch (e) { failed.push({ label: t.label, error: e.message }); }
  }
  return { moved, failed };
}

/**
 * Progressive invoicing — create a QuickBooks ESTIMATE for the full contract total
 * at signing. An estimate is non-posting: nothing is "due" yet. Phase draws are then
 * billed as progress invoices linked to this estimate (createProgressInvoice), each
 * for just that draw's amount. Requires Progress Invoicing enabled in QuickBooks
 * (Sales settings; Plus/Advanced plans).
 */
async function createContractEstimate(client, total) {
  const [customerId, itemId] = await Promise.all([ensureCustomer(client), ensureServiceItem()]);
  const label = [client.name, client.address].filter(Boolean).join(' — ');
  const resp = await createEstimate({
    CustomerRef: { value: customerId },
    ...billTo(client),
    PrivateNote: label || undefined,
    CustomerMemo: label ? { value: label } : undefined,
    Line: [{
      DetailType: 'SalesItemLineDetail',
      Amount: total,
      Description: `In-ground pool construction — ${client.address}. Full contract total; each phase draw is billed on its own invoice referencing this estimate.`,
      SalesItemLineDetail: { ItemRef: { value: itemId }, Qty: 1, UnitPrice: total },
    }],
  });
  const est = resp.Estimate;
  client.quickbooks.estimateId = est.Id;
  client.quickbooks.estimateNumber = est.DocNumber || null; // shown on the draw invoices
  client.quickbooks.estimateUrl = `https://app.qbo.intuit.com/app/estimate?txnId=${est.Id}`; // merchant view (needs QBO login)
  // Close it right away — the draws are billed as their own invoices, so an open
  // estimate would just sit there looking like an unbilled quote. Best-effort: a
  // failure here must never cost us the estimate (or block a contract signing).
  try {
    if (await closeEstimate(est.Id)) client.quickbooks.estimateClosedAt = new Date().toISOString();
  } catch (e) { console.warn('[quickbooks] could not close estimate ' + est.Id + ':', e.message); }
  store.save();
  return est;
}

/** Return the job's estimate Id, creating the estimate first if it doesn't exist. */
async function ensureContractEstimate(client, total) {
  if (client.quickbooks.estimateId) return client.quickbooks.estimateId;
  const est = await createContractEstimate(client, total);
  return est.Id;
}

/**
 * Create a progress invoice for one phase draw, LINKED to the contract estimate, for
 * just that draw's amount — so QuickBooks tracks it as progress invoicing and draws
 * down the estimate's remaining balance. Stores the invoice refs + guest-pay link on
 * the phase (phase.qbInvoiceId / qbInvoiceUrl / paymentLink). Creates the estimate
 * first if needed.
 */
async function createProgressInvoice(client, phase, amount) {
  const [customerId, itemId] = await Promise.all([ensureCustomer(client), ensureServiceItem()]);
  // Still ensure the estimate exists — it is the QuickBooks-side record of the
  // signed contract — and name it on the invoice so the tie is visible to a human.
  // Legacy jobs billed on a single master invoice never had an estimate — don't
  // create one now just to bill a missing draw.
  if (!client.quickbooks.invoiceId) await ensureContractEstimate(client, store.quoteTotal(client));
  const estNo = client.quickbooks.estimateNumber;
  const estRef = estNo ? `per signed estimate #${estNo}` : 'per signed contract';
  const label = [client.name, client.address].filter(Boolean).join(' — ');
  const resp = await createInvoice({
    CustomerRef: { value: customerId },
    AllowOnlineACHPayment: true,
    AllowOnlineCreditCardPayment: true,
    ...billTo(client),
    PrivateNote: (label ? label + ' — ' : '') + `${phase.name} draw (${estRef})`,
    CustomerMemo: { value: `${phase.name} — ${phase.drawPct}% progress draw` },
    // No LinkedTxn: QuickBooks accepts only one link per estimate and exposes real
    // progress invoicing through its UI alone, so linking never produced a drawdown
    // — and would now be refused against the closed estimate. The draw invoices
    // stand on their own and name the estimate in their text instead.
    Line: [{
      DetailType: 'SalesItemLineDetail',
      Amount: amount,
      Description: `${phase.name} — ${phase.drawPct}% progress draw of the contract (${estRef}) — ${client.address}`,
      SalesItemLineDetail: { ItemRef: { value: itemId }, Qty: 1, UnitPrice: amount },
    }],
  });
  const invoice = resp.Invoice;
  phase.qbInvoiceId = invoice.Id;
  phase.qbInvoiceUrl = `https://app.qbo.intuit.com/app/invoice?txnId=${invoice.Id}`; // merchant view (needs QBO login)
  phase.paymentLink = await getInvoiceShareLink(invoice.Id); // customer guest-pay link
  store.save();
  return invoice;
}

/**
 * Link an invoice that already exists in QuickBooks (created manually, outside the
 * dashboard) to this project. Accepts either the invoice number (DocNumber — the
 * value shown on the invoice) or the internal QuickBooks Id. Stores the same refs
 * a dashboard-created invoice uses, so the rest of the app treats it identically.
 * Note: this only links the invoice (pay link + "open in QuickBooks"); payment
 * status is still tracked manually — QBO is not polled for paid state.
 */
async function linkExistingInvoice(client, ref) {
  const invoice = await findInvoice(ref);
  client.quickbooks.invoiceId = invoice.Id;
  client.quickbooks.invoiceUrl = `https://app.qbo.intuit.com/app/invoice?txnId=${invoice.Id}`; // merchant view (needs QBO login)
  client.quickbooks.payLink = await getInvoiceShareLink(invoice.Id); // customer guest-pay link
  store.save();
  return { invoiceId: invoice.Id, docNumber: invoice.DocNumber || null, total: invoice.TotalAmt, balance: invoice.Balance, payLink: client.quickbooks.payLink };
}

/** Look up an existing QuickBooks invoice by its number (DocNumber) or internal Id. Throws if not found. */
async function findInvoice(ref) {
  const raw = String(ref || '').trim();
  if (!raw) throw new Error('Enter a QuickBooks invoice number or ID.');
  let invoice = null;
  // Prefer the human-facing invoice number (DocNumber, e.g. "1037").
  const q = `select * from Invoice where DocNumber = '${raw.replace(/'/g, "\\'")}'`;
  const found = await api('GET', '/query?query=' + encodeURIComponent(q));
  const list = (found && found.QueryResponse && found.QueryResponse.Invoice) || [];
  if (list.length > 1) throw new Error(`More than one invoice has number "${raw}" in QuickBooks — link it by its ID instead.`);
  if (list.length === 1) invoice = list[0];
  // Fall back to treating the input as the internal invoice Id.
  if (!invoice) {
    try {
      const r = await api('GET', `/invoice/${encodeURIComponent(raw)}?include=invoiceLink&minorversion=65`);
      invoice = r && r.Invoice;
    } catch (e) { /* not a valid Id either — fall through to the not-found error */ }
  }
  if (!invoice) throw new Error(`No QuickBooks invoice found for "${raw}". Use the invoice number shown in QuickBooks, or its ID.`);
  return invoice;
}

/** Email the QBO invoice (with its Pay Now link) to the client via QuickBooks. */
async function sendInvoice(client) {
  if (!client.quickbooks.invoiceId) throw new Error('No QuickBooks invoice on file for this client');
  return sendInvoiceById(client, client.quickbooks.invoiceId);
}

/**
 * Stamp the job's current recipients onto an existing invoice (sparse update, so
 * nothing else on it changes). Needed before sending an invoice that QuickBooks
 * created earlier or that was linked from QBO, and whenever the invoice-only
 * addresses changed after the invoice was made. Returns true if the invoice now
 * carries a Cc — i.e. QuickBooks can mail it to everyone on its own.
 */
async function setInvoiceRecipients(client, invoiceId) {
  const fields = billTo(client);
  if (!fields.BillEmailCc) return false;
  const r = await api('GET', `/invoice/${invoiceId}?minorversion=65`);
  const inv = r && r.Invoice;
  if (!inv) return false;
  await api('POST', '/invoice?minorversion=65', { Id: inv.Id, SyncToken: inv.SyncToken, sparse: true, ...fields });
  return true;
}

/**
 * Void an invoice (kept in QuickBooks at $0, marked Voided — unlike delete, the
 * record stays). Refuses one with a payment applied: that money has to be
 * refunded or re-applied in QuickBooks first. Returns false if the invoice no
 * longer exists in QuickBooks.
 */
async function voidInvoice(invoiceId) {
  let inv;
  try { inv = (await api('GET', `/invoice/${invoiceId}`)).Invoice; }
  catch (e) { if (/Object Not Found|HTTP 400/i.test(e.message)) return false; throw e; }
  if (!inv) return false;
  const total = Number(inv.TotalAmt) || 0, balance = Number(inv.Balance) || 0;
  if (total === 0) return true; // already voided
  if (balance < total) throw new Error(`QuickBooks invoice #${inv.DocNumber || inv.Id} already has ${'$' + (total - balance).toFixed(2)} paid against it — refund or re-apply that payment in QuickBooks before cancelling.`);
  await api('POST', '/invoice?operation=void&minorversion=65', { Id: inv.Id, SyncToken: inv.SyncToken });
  return true;
}

/** Create a QBO invoice for a change order. Does NOT send — call sendInvoiceById to deliver. */
async function createChangeOrderInvoice(client, changeOrder) {
  const [customerId, itemId] = await Promise.all([ensureCustomer(client), ensureServiceItem()]);
  const inv = await createInvoice({
    CustomerRef: { value: customerId },
    AllowOnlineACHPayment: true,
    AllowOnlineCreditCardPayment: true,
    ...billTo(client),
    Line: [{
      DetailType: 'SalesItemLineDetail',
      Amount: changeOrder.value,
      Description: `Change order — ${client.address}: ${changeOrder.description}`,
      SalesItemLineDetail: { ItemRef: { value: itemId }, Qty: 1, UnitPrice: changeOrder.value },
    }],
  });
  const invoice = inv.Invoice;
  changeOrder.qbInvoiceId = invoice.Id;
  changeOrder.qbInvoiceUrl = `https://app.qbo.intuit.com/app/invoice?txnId=${invoice.Id}`; // merchant view (needs QBO login)
  changeOrder.qbPayLink = await getInvoiceShareLink(invoice.Id); // customer guest-pay link
  return invoice;
}

/** Create a QBO invoice for a repair project's budget. Stores the invoice refs on
 *  client.repair.qb. Does NOT send — call sendInvoiceById to deliver. */
async function createRepairInvoice(client) {
  const amount = Number(client.repair && client.repair.budget) || 0;
  if (!(amount > 0)) throw new Error('Set a repair budget greater than $0 before invoicing');
  const [customerId, itemId] = await Promise.all([ensureCustomer(client), ensureServiceItem()]);
  const items = ((client.repair && client.repair.items) || []).filter(i => (i.description || '').trim());
  const what = items.length ? items.map(i => i.description).join('; ') : 'Pool repair';
  const inv = await createInvoice({
    CustomerRef: { value: customerId },
    AllowOnlineACHPayment: true,
    AllowOnlineCreditCardPayment: true,
    ...billTo(client),
    Line: [{
      DetailType: 'SalesItemLineDetail',
      Amount: amount,
      Description: `Pool repair — ${client.address}: ${what}`,
      SalesItemLineDetail: { ItemRef: { value: itemId }, Qty: 1, UnitPrice: amount },
    }],
  });
  const invoice = inv.Invoice;
  client.repair.qb = {
    invoiceId: invoice.Id,
    invoiceUrl: `https://app.qbo.intuit.com/app/invoice?txnId=${invoice.Id}`, // merchant view (needs QBO login)
    payLink: await getInvoiceShareLink(invoice.Id), // customer guest-pay link
    sentAt: null,
  };
  store.save();
  return invoice;
}

/**
 * Send any QBO invoice by ID to the client — copying the job's invoice-only
 * addresses. QuickBooks' `sendTo` takes a single address and overrides the
 * invoice's own BillEmail, so when there are copies to make we put them on the
 * invoice as Cc and let QuickBooks mail BillEmail + Cc itself. If that update
 * fails we still send, just to the primary address.
 */
async function sendInvoiceById(client, invoiceId) {
  const cc = store.billingEmails(client);
  if (!client.email && !cc.length) throw new Error('Client has no email address on file');
  let ccOnInvoice = false;
  if (cc.length) {
    try { ccOnInvoice = await setInvoiceRecipients(client, invoiceId); }
    catch (e) { console.warn('[quickbooks] could not copy invoice to billing emails:', e.message); }
  }
  if (ccOnInvoice) return api('POST', `/invoice/${invoiceId}/send`);
  if (!client.email) throw new Error('Client has no email address on file');
  return api('POST', `/invoice/${invoiceId}/send?sendTo=${encodeURIComponent(client.email)}`);
}

/**
 * Validate the saved credentials WITHOUT clearing the refresh token on failure,
 * so the Settings "Test Connection" button can be retried without re-pasting.
 * Returns { ok, companyName?, error? } and never throws for credential problems.
 */
async function testConnection() {
  const q = cfg();
  if (!q || !q.clientId || !q.clientSecret) return { ok: false, error: 'Enter a Client ID and Client Secret first.' };
  if (!q.refreshToken) return { ok: false, error: 'Enter a Refresh Token first.' };
  if (!q.realmId) return { ok: false, error: 'Enter a Realm ID (Company ID) first.' };

  // Refresh inline (not via getAccessToken) so a failure does NOT clear the token.
  const body = 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(q.refreshToken);
  const auth = Buffer.from(q.clientId + ':' + q.clientSecret).toString('base64');
  const r = await request('POST', 'oauth.platform.intuit.com', '/oauth2/v1/tokens/bearer', {
    'Authorization': 'Basic ' + auth,
    'Content-Type': 'application/x-www-form-urlencoded',
    'Accept': 'application/json',
    'Content-Length': Buffer.byteLength(body),
  }, body);
  if (r.status !== 200 || !r.json) {
    const code = r.json && r.json.error;
    if (code === 'invalid_client') return { ok: false, error: 'Client ID or Secret rejected (invalid_client). Confirm they match your Intuit app exactly and the Environment is correct. Your token was NOT cleared.' };
    if (code === 'invalid_grant') return { ok: false, error: 'Refresh token rejected (invalid_grant). Generate a fresh token using the SAME Client ID/Secret + environment, and paste it without "refreshing" it in the Playground first. Your token was NOT cleared.' };
    return { ok: false, error: 'Token refresh failed: HTTP ' + r.status + ' ' + r.raw.slice(0, 200) };
  }
  // Success — cache the access token and persist any rotated refresh token.
  accessToken = r.json.access_token;
  accessTokenExp = Date.now() + (r.json.expires_in || 3600) * 1000;
  if (r.json.refresh_token && r.json.refresh_token !== q.refreshToken) {
    q.refreshToken = r.json.refresh_token; // Intuit rotates refresh tokens
    store.save();
  }
  // Confirm realm + API access with a lightweight CompanyInfo read.
  try {
    const info = await api('GET', '/companyinfo/' + q.realmId);
    const name = info && info.CompanyInfo && info.CompanyInfo.CompanyName;
    return { ok: true, companyName: name || null };
  } catch (e) {
    return { ok: false, error: 'Token is valid, but the API call failed — check the Realm ID matches the authorized company. (' + e.message + ')' };
  }
}

module.exports = { connected, setInvoiceRecipients, closeEstimate, moveTransactionsToCustomer, getInvoiceBalances, voidInvoice, findInvoice, getInvoiceShareLink, createContractInvoice, createContractEstimate, createProgressInvoice, linkExistingInvoice, listProjects, resolveCustomer, sendInvoice, createChangeOrderInvoice, createRepairInvoice, sendInvoiceById, ensureCustomer, testConnection };
