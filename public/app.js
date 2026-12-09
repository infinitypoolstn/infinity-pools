/* Infinity Pools — admin SPA */
'use strict';

let S = null; // bootstrap state
// Dashboard Projects list: current filter / search / sort (persists across re-renders)
const dashUI = { filter: 'all', q: '', sortKey: 'address', sortDir: 1 };
const $ = sel => document.querySelector(sel);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => '$' + (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtDate = d => d ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—';
const fmtDateTime = d => d ? new Date(d).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—';
const stat = (label, value, cls = '') => `<div class="statline"><span class="sl-l">${label}</span><span class="sl-v ${cls}">${value}</span></div>`;
const ago = d => { const m = (Date.now() - new Date(d)) / 60000; if (m < 60) return Math.max(1, m | 0) + 'm ago'; if (m < 1440) return (m / 60 | 0) + 'h ago'; return (m / 1440 | 0) + 'd ago'; };

async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body instanceof FormData ? undefined : { 'Content-Type': 'application/json' },
    body: body instanceof FormData ? body : body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || ('HTTP ' + res.status));
  return json;
}

async function reload() { S = await api('GET', '/api/bootstrap'); }

function toast(msg, err = false) {
  const t = document.createElement('div');
  t.className = 'toast' + (err ? ' err' : '');
  t.textContent = msg;
  $('#toastRoot').appendChild(t);
  setTimeout(() => t.remove(), err ? 6500 : 3500);
}

function modal(html, onMount) {
  const root = $('#modalRoot');
  root.innerHTML = `<div class="modal-bg"><div class="modal">${html}</div></div>`;
  root.querySelector('.modal-bg').addEventListener('click', e => { if (e.target.classList.contains('modal-bg')) closeModal(); });
  if (onMount) onMount(root);
}
function closeModal() { $('#modalRoot').innerHTML = ''; }

const client = id => S.clients.find(c => c.id === id);
const phasePct = c => Math.round(100 * c.phases.filter(p => p.status === 'complete').length / c.phases.length);
const statusLabel = { prospect: 'Prospect', contract_sent: 'Contract Sent', active: 'In Build', completed: 'Completed', lost: 'Lost' };

/* ============================== ROUTER ============================== */
async function route() {
  if (!S) await reload();
  const hash = location.hash.slice(2) || '';
  const [view, id, tab] = hash.split('/');
  document.querySelectorAll('#nav a').forEach(a => {
    const v = a.dataset.view;
    a.classList.toggle('active', v === (view || 'dashboard')
      || (v === 'projects' && (view === 'clients' || view === 'client'))
      || (v === 'contacts' && (view === 'employees' || view === 'contractors')));
  });
  const unread = S.alerts.filter(a => !a.read).length;
  const badge = $('#alertBadge');
  badge.style.display = unread ? '' : 'none';
  badge.textContent = unread;
  // `clients` and `employees`/`contractors` remain as aliases so older links still resolve.
  const views = { '': vDashboard, projects: vProjects, clients: vProjects, client: () => vClient(id, tab), tasks: vTasks, calendar: vCalendar, contacts: vContacts, employees: vContacts, contractors: vContacts, design: vDesign, alerts: vAlerts, settings: vSettings, eula: vEula, privacy: vPrivacy };
  (views[view || ''] || vDashboard)();
}
window.addEventListener('hashchange', route);

/* ============================== DASHBOARD ============================== */
function vDashboard() {
  // Test jobs are excluded from the metric totals below (they still show in the Projects list).
  const real = S.clients.filter(c => !c.testMode);
  const active = real.filter(c => c.status === 'active');
  const prospects = real.filter(c => ['prospect', 'contract_sent'].includes(c.status));
  const signed = real.filter(c => ['active', 'completed'].includes(c.status));
  const pipeline = prospects.reduce((a, c) => a + c._quote, 0);
  const contracted = signed.reduce((a, c) => a + c._quote + c._coTotal, 0);
  const collectedTotal = signed.reduce((a, c) => a + c._collected, 0);
  const outstanding = active.reduce((a, c) => a + c.phases.filter(p => p.paymentRequestedAt && !p.paymentReceivedAt).reduce((x, p) => x + c._quote * p.drawPct / 100, 0), 0);
  const costs = signed.reduce((a, c) => a + c._costs, 0);
  const profit = contracted - costs;
  const today = new Date().toISOString().slice(0, 10);
  const testIds = new Set(S.clients.filter(c => c.testMode).map(c => c.id));
  const overdueTasks = S.tasks.filter(t => t.status !== 'done' && t.dueDate && t.dueDate < today && !testIds.has(t.clientId));
  const soon = new Date(); soon.setDate(soon.getDate() + 7);
  const phasesDueSoon = active.flatMap(c => c.phases.filter(p => p.status === 'active' && p.dueDate && p.dueDate <= soon.toISOString().slice(0, 10)).map(p => ({ c, p })))
    .sort((a, b) => String(a.p.dueDate).localeCompare(String(b.p.dueDate)));
  const coTotal = signed.reduce((a, c) => a + c._coTotal, 0);
  const completed = real.filter(c => c.status === 'completed');
  const overdueSorted = overdueTasks.slice().sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)));
  const cById = Object.fromEntries(S.clients.map(c => [c.id, c]));

  $('#main').innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">
      <h1 style="margin:0">Dashboard</h1>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn secondary" onclick="createTestJob()" title="Create a sample project you can step through end to end — no QuickBooks invoice is ever created">🧪 Create Test Job</button>
        <a class="btn secondary" href="/api/forms/pool-spec-intake.pdf" target="_blank" title="Blank, fillable Pool Specs form to send to a sales rep">⬇ Sales Rep Form</a>
        <a class="btn secondary" href="/employee/${(S.settings && S.settings.employeeToken) || ''}" target="_blank" title="Read-only schedule & project status for field crews — no financials, no login required">👷 Employee View</a>
        <button class="btn secondary" onclick="copyEmployeeLink()" title="Copy the shareable Employee View link">🔗 Copy Link</button>
        <button class="btn" onclick="addProspect()">＋ Add New Prospect</button>
      </div>
    </div>
    ${!S.gmailConfigured ? '<div class="banner warn" style="margin-top:14px">📧 Gmail is not connected yet — emails are logged but not sent. Set it up in <a href="#/settings">Settings → Email</a>.</div>' : ''}
    <div class="row" style="margin-top:16px;align-items:flex-start">
    <div class="card grow" style="background:var(--blue-pale);min-width:330px;margin-bottom:0">
      <h2>Builds &amp; Prospects</h2>
      <div class="statgrid">
        ${stat('Active Builds', active.length)}
        ${stat('Prospects', prospects.length)}
        ${stat('Completed', completed.length)}
        ${stat('Total Projects', real.length)}
      </div>
    </div>
    <div class="card grow" style="background:var(--blue-pale);min-width:330px;margin-bottom:0">
      <h2>Financials</h2>
      <div class="statgrid">
        ${stat('Pipeline Value', money(pipeline))}
        ${stat('Contracted + COs', money(contracted))}
        ${stat('Collected', money(collectedTotal), 'good')}
        ${stat('Outstanding Draws', money(outstanding), 'warn')}
        ${stat('Change Orders', money(coTotal))}
        ${stat('Est. Profit (signed)', money(profit), profit >= 0 ? 'good' : 'bad')}
      </div>
    </div>
    <div class="card grow" style="background:var(--blue-pale);min-width:330px;margin-bottom:0">
      <h2>Tasks &amp; Deadlines</h2>
      <div class="statgrid">
        ${stat('Overdue Tasks', overdueTasks.length, overdueTasks.length ? 'bad' : '')}
        ${stat('Phases Due ≤ 7d', phasesDueSoon.length, phasesDueSoon.length ? 'warn' : '')}
      </div>
      <div class="row" style="margin-top:12px">
        <div class="card grow" style="margin:0;min-width:200px;padding:12px">
          <h3 style="margin-top:0">⚠ Overdue Tasks</h3>
          ${overdueSorted.length ? `<ul style="margin:0;padding-left:18px;font-size:13px">${overdueSorted.slice(0, 6).map(t => {
            const cl = cById[t.clientId];
            return `<li style="margin:3px 0">${cl ? `<a href="#/client/${t.clientId}">${esc(t.title)}</a>` : esc(t.title)} <span class="muted">· ${cl ? esc(cl.address || cl.name) + ' · ' : ''}due ${fmtDate(t.dueDate)}</span></li>`;
          }).join('')}</ul>${overdueSorted.length > 6 ? `<p class="muted" style="margin:6px 0 0">+ ${overdueSorted.length - 6} more — see <a href="#/tasks">Tasks</a></p>` : ''}` : '<p class="muted" style="margin:0">Nothing overdue 🎉</p>'}
        </div>
        <div class="card grow" style="margin:0;min-width:200px;padding:12px">
          <h3 style="margin-top:0">📅 Phases Due ≤ 7 Days</h3>
          ${phasesDueSoon.length ? `<ul style="margin:0;padding-left:18px;font-size:13px">${phasesDueSoon.slice(0, 6).map(({ c, p }) =>
            `<li style="margin:3px 0"><a href="#/client/${c.id}">${esc(c.address || c.name)}</a> <span class="muted">· ${esc(p.name)} · due ${fmtDate(p.dueDate)}</span></li>`).join('')}</ul>${phasesDueSoon.length > 6 ? `<p class="muted" style="margin:6px 0 0">+ ${phasesDueSoon.length - 6} more</p>` : ''}` : '<p class="muted" style="margin:0">Nothing due this week.</p>'}
        </div>
      </div>
    </div>
    </div>
    <div class="row">
      <div class="card grow" style="min-width:380px">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
          <h2 style="margin:0">Projects</h2>
          ${S.clients.length ? `<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            <input class="input" id="dashSearch" placeholder="Search address or name…" value="${esc(dashUI.q)}" oninput="dashSearch(this.value)" style="max-width:200px">
            <select class="input" id="dashFilter" onchange="dashSetFilter(this.value)" style="max-width:150px">
              ${DASH_FILTERS.map(([v, l]) => `<option value="${v}" ${dashUI.filter === v ? 'selected' : ''}>${l}</option>`).join('')}
            </select>
          </div>` : ''}
        </div>
        <div id="dashProjects" style="margin-top:10px">${S.clients.length ? dashProjectsHTML() : '<p class="muted">No clients yet — click <b>Add New Prospect</b> to create your first one.</p>'}</div>
      </div>
    </div>`;
}

window.copyEmployeeLink = function () {
  const url = location.origin + '/employee/' + ((S.settings && S.settings.employeeToken) || '');
  navigator.clipboard.writeText(url);
  toast('Employee link copied');
};

// Dashboard Projects — filter options and sortable columns.
const DASH_FILTERS = [['all', 'All statuses'], ['prospect', 'Prospect'], ['contract_sent', 'Contract Sent'], ['active', 'In Build'], ['completed', 'Completed'], ['lost', 'Lost']];
const DASH_STATUS_ORDER = { prospect: 0, contract_sent: 1, active: 2, completed: 3, lost: 4 };
// [sortKey, header label, alignment]
const DASH_COLS = [
  ['address', 'Address', ''], ['status', 'Status', ''], ['phase', 'Current Phase', ''], ['progress', 'Progress', ''],
  ['quote', 'Quote', 'right'], ['co', 'Change Orders', 'right'], ['costs', 'Costs', 'right'], ['profit', 'Profit', 'right'],
];
function dashSortVal(c, key) {
  switch (key) {
    case 'address': return (c.address || c.name || '').toLowerCase();
    case 'status': return DASH_STATUS_ORDER[c.status] ?? 99;
    case 'phase': return (c._currentPhase ? c._currentPhase.name : '').toLowerCase();
    case 'progress': return phasePct(c);
    case 'quote': return c._quote;
    case 'co': return c._coTotal;
    case 'costs': return c._costs;
    case 'profit': return c._quote + c._coTotal - c._costs;
    default: return 0;
  }
}
function dashProjectsHTML() {
  const q = dashUI.q.trim().toLowerCase();
  let list = S.clients.filter(c =>
    (dashUI.filter === 'all' || c.status === dashUI.filter) &&
    (!q || (c.address || '').toLowerCase().includes(q) || (c.name || '').toLowerCase().includes(q)));
  const dir = dashUI.sortDir;
  list = list.slice().sort((a, b) => {
    const va = dashSortVal(a, dashUI.sortKey), vb = dashSortVal(b, dashUI.sortKey);
    const cmp = typeof va === 'string' ? va.localeCompare(vb) : (va - vb);
    return cmp * dir || (a.address || '').localeCompare(b.address || '');
  });
  const arrow = k => dashUI.sortKey === k ? (dashUI.sortDir > 0 ? ' ▲' : ' ▼') : '';
  const head = DASH_COLS.map(([k, label, align]) =>
    `<th class="${align}" style="cursor:pointer;white-space:nowrap" onclick="dashSort('${k}')" title="Sort by ${label}">${label}${arrow(k)}</th>`).join('');
  if (!list.length) return `<table class="tbl"><thead><tr>${head}</tr></thead></table><p class="muted" style="margin-top:8px">No projects match this filter.</p>`;
  const rows = list.map(c => {
    const profit = c._quote + c._coTotal - c._costs;
    const modChip = (m, total, emoji, label) => {
      if (!m || !m.included) return '';
      const st = m.status === 'active' ? 'In progress' : m.status === 'complete' ? 'Done' : 'Not started';
      return `<span class="chip" style="background:#eef3f8;color:#33506b;margin-right:8px">${emoji} ${label} · ${money(total)} · ${st}</span>`;
    };
    const sub = c.projectType !== 'repair'
      ? modChip(c.siteExcavation, c._siteExcavationTotal, '🏗', 'Site Excavation') + modChip(c.landscaping, c._landscapingTotal, '🌳', 'Landscaping')
      : '';
    const subRow = sub
      ? `<tr class="subrow" style="cursor:pointer" onclick="location.hash='#/client/${c.id}/overview'"><td colspan="${DASH_COLS.length}" style="padding-top:0;border-top:0"><div class="muted" style="font-size:12px">↳ ${sub}</div></td></tr>`
      : '';
    return `<tr style="cursor:pointer" onclick="location.hash='#/client/${c.id}'">
      <td>${c.testMode ? '<span class="chip" style="background:#fde8c8;color:#8a5a10;margin-right:6px">🧪 TEST</span>' : ''}<b>${esc(c.address) || '<i>no address</i>'}</b><div class="muted">${esc(c.name)}</div></td>
      <td><span class="chip ${c.status}">${statusLabel[c.status]}</span>${c.targetFinishDate ? `<div class="muted">🎯 finish ${fmtDate(c.targetFinishDate)}</div>` : ''}</td>
      <td>${c._currentPhase ? `<span class="chip phase">${esc(c._currentPhase.name)}</span>${c._currentPhase.dueDate ? `<div class="muted">due ${fmtDate(c._currentPhase.dueDate)}</div>` : ''}` : c.status === 'completed' ? '🏁 Done' : '—'}</td>
      <td><div class="progress"><div style="width:${phasePct(c)}%"></div></div></td>
      <td class="right money">${money(c._quote)}</td>
      <td class="right money">${c._coTotal ? money(c._coTotal) : '—'}</td>
      <td class="right money">${c._costs ? money(c._costs) : '—'}</td>
      <td class="right money" style="color:${profit >= 0 ? 'var(--green)' : 'var(--red)'};font-weight:700">${money(profit)}</td>
    </tr>${subRow}`;
  }).join('');
  return `<table class="tbl"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>
    <p class="muted" style="margin-top:8px;font-size:12px">Showing ${list.length} of ${S.clients.length} project${S.clients.length === 1 ? '' : 's'}.</p>`;
}
function renderDashProjects() { const el = $('#dashProjects'); if (el) el.innerHTML = dashProjectsHTML(); }
window.dashSearch = function (v) { dashUI.q = v; renderDashProjects(); };
window.dashSetFilter = function (v) { dashUI.filter = v; renderDashProjects(); };
window.dashSort = function (key) {
  if (dashUI.sortKey === key) dashUI.sortDir *= -1;
  else { dashUI.sortKey = key; dashUI.sortDir = 1; }
  renderDashProjects();
};

window.createTestJob = async function () {
  if (!confirm('Create a TEST job?\n\nIt comes pre-filled with sample specs so you can step through the whole workflow — send/sign the contract, run phases, request payments. No QuickBooks invoice is ever created for a test job. Emails go to your company address. Delete it any time.')) return;
  try {
    const c = await api('POST', '/api/clients/test-job', {});
    await reload();
    location.hash = '#/client/' + c.id;
    toast('🧪 Test job created — invoicing is disabled for it');
  } catch (e) { toast(e.message, true); }
};

window.addProspect = function () {
  modal(`<h2>Add New Prospect</h2>
    <div class="card" style="background:var(--blue-pale);margin-bottom:14px">
      <b>Have a filled Sales Rep Form?</b>
      <p class="muted" style="margin:4px 0 8px">Upload the completed PDF to create the project with its contact info and Pool Specs pre-filled — you can review and edit everything after.</p>
      <div class="row" style="align-items:center;gap:8px">
        <input type="file" id="pIntake" accept="application/pdf" class="grow">
        <button class="btn secondary small" id="pIntakeBtn">⬆ Upload &amp; Create</button>
      </div>
    </div>
    <p class="muted" style="margin:0 0 8px">…or enter the details manually:</p>
    <label class="fld">Project type<select id="pType">
      <option value="new_pool">🏊 New Pool — full build workflow</option>
      <option value="repair">🔧 Repair — scope, deadline, budget & invoice</option>
    </select></label>
    <label class="fld">Client Name<input type="text" id="pName" placeholder="John & Jane Smith"></label>
    <label class="fld">Address<input type="text" id="pAddr" placeholder="1533 Harding Pl, Nashville TN"></label>
    <label class="fld">Email<input type="email" id="pEmail"></label>
    <label class="fld">Phone<input type="tel" id="pPhone"></label>
    <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:14px">
      <button class="btn secondary" onclick="closeModal()">Cancel</button>
      <button class="btn" id="pSave">Save & Open Client Page</button>
    </div>`, root => {
    root.querySelector('#pIntakeBtn').onclick = async () => {
      const f = $('#pIntake').files[0];
      if (!f) return toast('Choose a completed PDF first', true);
      const btn = root.querySelector('#pIntakeBtn');
      btn.disabled = true; btn.textContent = 'Reading form…';
      try {
        const fd = new FormData(); fd.append('file', f);
        const c = await api('POST', '/api/prospects/from-intake', fd);
        await reload(); closeModal();
        location.hash = '#/client/' + c.id;
        toast('Project created from form — review the Pool Specs');
      } catch (e) { toast(e.message, true); btn.disabled = false; btn.textContent = '⬆ Upload & Create'; }
    };
    root.querySelector('#pSave').onclick = async () => {
      const name = $('#pName').value.trim();
      if (!name) return toast('Client name is required', true);
      try {
        const c = await api('POST', '/api/clients', { name, address: $('#pAddr').value.trim(), email: $('#pEmail').value.trim(), phone: $('#pPhone').value.trim(), projectType: $('#pType').value });
        await reload(); closeModal();
        location.hash = '#/client/' + c.id;
        toast(c.projectType === 'repair' ? 'Repair project created' : 'Prospect created');
      } catch (e) { toast(e.message, true); }
    };
    $('#pName').focus();
  });
};

/* ============================== CLIENTS LIST ============================== */
function vProjects() {
  $('#main').innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center">
      <h1 style="margin:0">Projects</h1>
      <button class="btn" onclick="addProspect()">＋ Add New Prospect</button>
    </div>
    <div class="card" style="margin-top:16px">
      <table class="tbl"><thead><tr><th>Client</th><th>Address</th><th>Email / Phone</th><th>Status</th><th class="right">Quote + COs</th><th></th></tr></thead><tbody>
      ${S.clients.map(c => `<tr>
        <td><b>${esc(c.name)}</b>${c.projectType === 'repair' ? ' <span class="chip" style="background:#e6d8f5;color:#5b2a86">🔧 Repair</span>' : ''}</td><td>${esc(c.address)}</td>
        <td>${esc(c.email)}<div class="muted">${esc(c.phone)}</div></td>
        <td><span class="chip ${c.status}">${statusLabel[c.status]}</span></td>
        <td class="right money">${c.projectType === 'repair' ? money(Number(c.repair && c.repair.budget) || 0) : money(c._quote + c._coTotal)}</td>
        <td class="right"><a class="btn small" href="#/client/${c.id}">Open</a></td>
      </tr>`).join('') || '<tr><td colspan="6" class="muted">No clients yet.</td></tr>'}
      </tbody></table>
    </div>`;
}

/* ============================== CLIENT DETAIL ============================== */
const TABS = [['overview', 'Overview'], ['siteExcavation', 'Site Excavation'], ['specs', 'Pool Specs'], ['scope', 'Scope of Work'], ['disclosures', 'Disclosures'], ['design', 'Design'], ['finance', 'Finance'], ['files', 'Files'], ['contract', 'Contract & Phases'], ['tasks', 'Tasks'], ['changes', 'Change Orders'], ['landscaping', 'Landscaping'], ['costs', 'Costs (Internal)'], ['portal', 'Client Portal']];
// Repair projects skip the new-pool build tabs and lead with the Repair tab.
const REPAIR_TABS = [['repair', 'Repair'], ['files', 'Files'], ['tasks', 'Tasks'], ['costs', 'Costs (Internal)'], ['portal', 'Client Portal']];

function vClient(id, tab) {
  const c = client(id);
  if (!c) { $('#main').innerHTML = '<p>Project not found. <a href="#/projects">Back</a></p>'; return; }
  const isRepair = c.projectType === 'repair';
  const tabs = isRepair ? REPAIR_TABS : TABS;
  if (!tabs.some(([k]) => k === tab)) tab = tabs[0][0]; // default / guard invalid tab for this type
  $('#main').innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:10px">
      <div>
        <h1 style="margin:0 0 2px">${c.testMode ? '<span class="chip" style="background:#fde8c8;color:#8a5a10;vertical-align:middle;margin-right:8px">🧪 TEST</span>' : ''}${isRepair ? '<span class="chip" style="background:#e6d8f5;color:#5b2a86;vertical-align:middle;margin-right:8px">🔧 REPAIR</span>' : ''}${esc(c.address) || esc(c.name)}</h1>
        <div class="muted">${esc(c.name)} · ${esc(c.email)} · ${esc(c.phone)} &nbsp; <span class="chip ${c.status}">${statusLabel[c.status]}</span>
        ${c._currentPhase ? ` <span class="chip phase">${esc(c._currentPhase.name)}</span>` : ''}</div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn secondary small" onclick="editClientInfo('${c.id}')">✏️ Edit Info</button>
        ${isRepair ? '' : `<a class="btn secondary small" href="/api/clients/${c.id}/contract.pdf" target="_blank">⬇ Contract PDF</a>`}
      </div>
    </div>
    ${c.testMode ? '<div class="banner" style="margin-top:12px;background:#fef4dc;border:1px solid #f3e3b5;color:#8a5a10">🧪 <b>Test job.</b> Step through any part of the workflow freely — <b>no QuickBooks invoice is ever created</b> for this project. Delete it when you\'re done.</div>' : ''}
    ${!isRepair && c.specsLocked ? '<div class="banner lock" style="margin-top:12px">🔒 Contract signed — pool specs and pricing are locked. All changes must be entered as <a href="#/client/' + c.id + '/changes">Change Orders</a>.</div>' : ''}
    <div class="tabs" style="margin-top:14px">
      ${tabs.map(([k, l]) => `<button class="${k === tab ? 'active' : ''}" onclick="location.hash='#/client/${c.id}/${k}'">${l}</button>`).join('')}
    </div>
    <div id="tabBody"></div>`;
  ({ overview: tOverview, siteExcavation: c => tModule(c, 'siteExcavation'), landscaping: c => tModule(c, 'landscaping'), specs: tSpecs, scope: tScope, disclosures: tDisclosures, design: tDesign, finance: tFinance, files: tFiles, contract: tContract, tasks: tTasks, changes: tChanges, costs: tCosts, portal: tPortal, repair: tRepair }[tab] || (isRepair ? tRepair : tOverview))(c);
}

window.editClientInfo = function (id) {
  const c = client(id);
  modal(`<h2>Edit Client Info</h2>
    <label class="fld">Client Name<input type="text" id="eName" value="${esc(c.name)}"></label>
    <label class="fld">Address<input type="text" id="eAddr" value="${esc(c.address)}"></label>
    <label class="fld">Email <span class="muted" style="font-weight:400;font-size:12px">— primary authorized signer</span><input type="email" id="eEmail" value="${esc(c.email)}"></label>
    <label class="fld">Second authorized signer email<input type="email" id="eSigner2" value="${esc(c.secondSignerEmail || '')}" placeholder="cosigner@email.com"><span class="muted" style="font-weight:400;font-size:12px">Optional. This person can log in and sign the contract too — either signer can sign.</span></label>
    <label class="fld">Additional portal emails<input type="text" id="eAddlEmails" value="${esc((c.additionalEmails || []).join(', '))}" placeholder="spouse@email.com, builder@email.com"><span class="muted" style="font-weight:400;font-size:12px">Comma-separated. They also receive the portal link and can log in, but view-only (cannot sign).</span></label>
    <label class="fld">Invoice-only emails<input type="text" id="eBillingEmails" value="${esc((c.billingEmails || []).join(', '))}" placeholder="bookkeeper@email.com, office@builder.com"><span class="muted" style="font-weight:400;font-size:12px">Comma-separated. Copied on every QuickBooks invoice and phase payment request. No portal access and cannot sign.</span></label>
    <label class="fld">Phone<input type="tel" id="ePhone" value="${esc(c.phone)}"></label>
    <label class="fld">Status<select id="eStatus">${Object.entries(statusLabel).map(([k, v]) => `<option value="${k}" ${c.status === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
    <label class="fld">Target Finish Date<input type="date" id="eFinish" value="${c.targetFinishDate || ''}"></label>
    <div style="display:flex;gap:10px;justify-content:space-between;margin-top:14px">
      <span><button class="btn danger" onclick="deleteClient('${c.id}')">Delete</button>
      <button class="btn secondary" onclick="startOverProject('${c.id}')">Cancel / Start Over</button></span>
      <span><button class="btn secondary" onclick="closeModal()">Close</button>
      <button class="btn" onclick="saveClientInfo('${c.id}')">Save</button></span>
    </div>`);
};
window.saveClientInfo = async function (id) {
  const splitEmails = v => (v || '').split(/[,;\n]/).map(s => s.trim()).filter(Boolean);
  const additionalEmails = splitEmails($('#eAddlEmails').value);
  const billingEmails = splitEmails($('#eBillingEmails').value);
  try {
    await api('PUT', '/api/clients/' + id, { name: $('#eName').value, address: $('#eAddr').value, email: $('#eEmail').value, secondSignerEmail: ($('#eSigner2').value || '').trim(), additionalEmails, billingEmails, phone: $('#ePhone').value, status: $('#eStatus').value, targetFinishDate: $('#eFinish').value || null });
    await reload(); closeModal(); route(); toast('Saved');
  } catch (e) { toast(e.message, true); }
};
window.deleteClient = async function (id) {
  if (!confirm('Delete this client and all their data? This cannot be undone.')) return;
  await api('DELETE', '/api/clients/' + id); await reload(); closeModal(); location.hash = '#/projects';
};
window.startOverProject = async function (id) {
  if (!confirm('Cancel / Start Over this build?\n\nClears: all phases, the contract (un-signs it), payments, change orders, and QuickBooks links.\nKeeps: the client, contact info, address, quote/pricing, specs, finishes, and files.\n\nThis cannot be undone. Note: any QuickBooks estimate or invoices already created are NOT deleted — void those in QuickBooks if needed.')) return;
  try {
    await api('POST', '/api/clients/' + id + '/reset');
    await reload(); closeModal(); route(); toast('Build reset — ready to start over');
  } catch (e) { toast(e.message, true); }
};

/* ---------- Specs tab ---------- */
function tSpecs(c) {
  const s = c.specs;
  // After the contract is signed, build DETAILS stay editable (specs-only — the
  // server records a change history and does not re-price), but PRICE inputs lock;
  // pricing changes go through Change Orders.
  const dis = '';
  const pdis = c.specsLocked ? 'disabled' : '';
  window._specsLocked = !!c.specsLocked;
  const pb = s.poolBase || {}, spa = s.spaBase || {}, fl = s.fireLounge || {}, wf = s.waterFeature || {}, cp = s.coldPlunge || {}, ff = s.fireFeature || {};
  const ss = pb.sunShelf || {}, ls = pb.ledgeSeating || {}, sp = pb.spillover || {};
  const sumItems = arr => (arr || []).reduce((a, x) => a + (Number(x.price) || 0), 0);
  // live running total of every priced section that's included (plus its line items)
  const initial = (Number(pb.price) || 0) + sumItems(pb.items)
    + (spa.included ? (Number(spa.price) || 0) + sumItems(spa.items) : 0)
    + (fl.included ? (Number(fl.price) || 0) + sumItems(fl.items) : 0)
    + (wf.included ? (Number(wf.price) || 0) : 0)
    + (cp.included ? (Number(cp.price) || 0) + sumItems(cp.items) : 0)
    + (ff.included ? (Number(ff.price) || 0) : 0)
    + sumItems(s.addOns);
  const price = (idAttr, val) => `<label class="fld" style="max-width:170px">Price ($)<input type="number" step="0.01" min="0" id="${idAttr}" value="${val || ''}" ${pdis} oninput="spQuote()"></label>`;
  const incHead = (incId, label, priceId, inc, val) => `
    <div class="row" style="justify-content:space-between;align-items:center">
      <label class="check" style="margin:0"><input type="checkbox" id="${incId}" ${inc ? 'checked' : ''} ${dis} onchange="spQuote()"> Include ${label}</label>
      ${price(priceId, val)}
    </div>`;
  const detailSection = (incId, label, priceId, inc, val, detId, det) => `
    <div class="card">
      ${incHead(incId, label, priceId, inc, val)}
      <div class="row"><label class="fld grow">Size and Details<input type="text" id="${detId}" value="${esc(det)}" ${dis}></label></div>
    </div>`;
  // A section's extra priced line items (label + details + price) that roll into the
  // quote. `secKey` prefixes the container id (spa_items / fl_items / cp_items).
  const subItemRow = it => `
    <div class="row" data-subitem style="align-items:flex-end">
      <label class="fld grow">Item<input type="text" class="subitem-label" value="${esc(it.label)}" placeholder="e.g. Heater" ${dis}></label>
      <label class="fld grow">Details<input type="text" class="subitem-value" value="${esc(it.value)}" ${dis}></label>
      <label class="fld" style="max-width:160px">Price ($)<input type="number" step="0.01" min="0" class="subitem-price" value="${it.price || ''}" ${pdis} oninput="spQuote()"></label>
      ${!c.specsLocked ? '<button class="btn danger small" style="margin-bottom:12px" onclick="this.closest(\'[data-subitem]\').remove();spQuote()">✕</button>' : ''}
    </div>`;
  const subItemsBlock = (secKey, items) => `
    <div style="margin-top:6px">
      <div id="${secKey}_items">${(items || []).map(subItemRow).join('')}</div>
      ${!c.specsLocked ? `<button class="btn secondary small" onclick="addSubItemRow('${secKey}_items')">＋ Add priced item</button>` : ''}
    </div>`;
  $('#tabBody').innerHTML = `
    <div class="card" style="display:flex;justify-content:space-between;align-items:center;background:var(--blue-soft)">
      <h2 style="margin:0">Price Quote</h2>
      <span class="total-line" id="spQuoteEl">${money(c.specsLocked ? (c._quote || 0) : initial)}</span>
    </div>
    ${c.specsLocked ? `<div class="banner info" style="margin-top:12px">🔒 Contract signed — you can edit <b>build details</b> here (they update the Overview, crew view and portal), but the <b>contract total is locked</b>. Enter pricing changes as <a href="#/client/${c.id}/changes">Change Orders</a>. Every detail change is logged below.</div>
    ${specHistoryCard(c)}` : ''}

    <div class="row" style="align-items:flex-start">
    <div style="flex:2.2;min-width:440px">
    <div class="card">
      <div class="row" style="justify-content:space-between;align-items:center">
        <h2 style="margin:0">Pool Base</h2>
        ${price('pb_price', pb.price)}
      </div>
      <div class="row">
        <label class="fld" style="max-width:200px">Shape<select id="pb_shape" ${dis} onchange="document.getElementById('pb_freeformWrap').style.display=this.value==='freeform'?'':'none'">
          <option value="geometric" ${pb.shape === 'geometric' ? 'selected' : ''}>Geometric</option>
          <option value="freeform" ${pb.shape === 'freeform' ? 'selected' : ''}>Freeform</option></select></label>
        <label class="fld grow" id="pb_freeformWrap" style="${pb.shape === 'freeform' ? '' : 'display:none'}">Freeform details<input type="text" id="pb_freeform" value="${esc(pb.freeform)}" ${dis}></label>
      </div>
      <div class="row">
        <label class="fld grow">Size<input type="text" id="pb_size" value="${esc(pb.size)}" ${dis}></label>
      </div>
      <div class="row">
        <label class="fld grow">Depth<input type="text" id="pb_depth" value="${esc(pb.depth)}" ${dis}></label>
      </div>
      <div class="row">
        <label class="fld grow">Number of Jets<input type="text" id="pb_jets" value="${esc(pb.jets)}" ${dis}></label>
        <label class="fld grow">Hayward Colorlogic 320 LED Lights<input type="text" id="pb_led" value="${esc(pb.ledLights)}" ${dis}></label>
      </div>
      <div class="row">
        <label class="fld grow">Equipment pad location<input type="text" id="pb_equippad" value="${esc(s.equipmentPad)}" ${dis}></label>
      </div>
      <div class="row">
        <label class="fld grow">Additional Details<textarea id="pb_details" ${dis} placeholder="Any extra notes about the pool base…">${esc(pb.details)}</textarea></label>
      </div>
      <div style="margin-top:6px">
        <label class="check"><input type="checkbox" id="pb_sunshelf_inc" ${ss.included ? 'checked' : ''} ${dis} onchange="document.getElementById('pb_sunshelf_wrap').style.display=this.checked?'':'none'"> Sun Shelf</label>
        <div id="pb_sunshelf_wrap" class="row" style="${ss.included ? '' : 'display:none'}"><label class="fld grow">Sun Shelf details<input type="text" id="pb_sunshelf_det" value="${esc(ss.details)}" ${dis}></label></div>
      </div>
      <div style="margin-top:6px">
        <label class="check"><input type="checkbox" id="pb_spillover_inc" ${sp.included ? 'checked' : ''} ${dis} onchange="document.getElementById('pb_spillover_wrap').style.display=this.checked?'':'none'"> Spillover</label>
        <div id="pb_spillover_wrap" class="row" style="${sp.included ? '' : 'display:none'}"><label class="fld grow">Spillover details<input type="text" id="pb_spillover_det" value="${esc(sp.details)}" ${dis}></label></div>
      </div>
      <div style="margin-top:6px">
        <label class="check"><input type="checkbox" id="pb_ledge_inc" ${ls.included ? 'checked' : ''} ${dis} onchange="document.getElementById('pb_ledge_wrap').style.display=this.checked?'':'none'"> Ledge / Seating</label>
        <div id="pb_ledge_wrap" class="row" style="${ls.included ? '' : 'display:none'}"><label class="fld grow">Ledge / Seating details<input type="text" id="pb_ledge_det" value="${esc(ls.details)}" ${dis}></label></div>
      </div>
      ${subItemsBlock('pb', pb.items)}
    </div>

    <div class="card">
      ${incHead('spa_inc', 'Spa Base', 'spa_price', spa.included, spa.price)}
      <div class="row">
        <label class="fld grow">Size<input type="text" id="spa_size" value="${esc(spa.size)}" ${dis}></label>
        <label class="fld grow">Number of Jets<input type="text" id="spa_jets" value="${esc(spa.jets)}" ${dis}></label>
        <label class="fld grow">Hayward Colorlogic 320 LED Lights<input type="text" id="spa_led" value="${esc(spa.ledLights)}" ${dis}></label>
      </div>
      <div class="row"><label class="fld grow">Additional Details<textarea id="spa_det" ${dis} placeholder="Any extra notes about the spa…">${esc(spa.details)}</textarea></label></div>
      ${subItemsBlock('spa', spa.items)}
    </div>

    <div class="card">
      ${incHead('fl_inc', 'Fire Lounge', 'fl_price', fl.included, fl.price)}
      <div class="row">
        <label class="fld grow">Size<input type="text" id="fl_size" value="${esc(fl.size)}" ${dis}></label>
      </div>
      <div class="row"><label class="fld grow">Additional Details<input type="text" id="fl_det" value="${esc(fl.details)}" ${dis}></label></div>
      ${subItemsBlock('fl', fl.items)}
    </div>

    ${detailSection('wf_inc', 'Water Feature', 'wf_price', wf.included, wf.price, 'wf_det', wf.details)}
    <div class="card">
      ${incHead('cp_inc', 'Cold Plunge', 'cp_price', cp.included, cp.price)}
      <div class="row">
        <label class="fld grow">Size and Details<input type="text" id="cp_det" value="${esc(cp.details)}" ${dis}></label>
        <label class="fld grow">Hayward Colorlogic 320 LED Lights<input type="text" id="cp_led" value="${esc(cp.ledLights)}" ${dis}></label>
      </div>
      <div class="row"><label class="fld grow">Additional Details<input type="text" id="cp_addl" value="${esc(cp.additionalDetails)}" ${dis}></label></div>
      ${subItemsBlock('cp', cp.items)}
    </div>
    ${detailSection('ff_inc', 'Fire Feature', 'ff_price', ff.included, ff.price, 'ff_det', ff.details)}

    <div class="card">
      <h2>Add-Ons</h2>
      <div id="addOnList">${(s.addOns || []).map(a => `
        <div class="row" data-addon style="align-items:flex-end">
          <label class="fld grow">Add-on<input type="text" class="ao-label" value="${esc(a.label)}" ${dis}></label>
          <label class="fld grow">Details<input type="text" class="ao-value" value="${esc(a.value)}" ${dis}></label>
          <label class="fld" style="max-width:160px">Price ($)<input type="number" step="0.01" min="0" class="ao-price" value="${a.price || ''}" ${pdis} oninput="spQuote()"></label>
          ${!c.specsLocked ? '<button class="btn danger small" style="margin-bottom:12px" onclick="this.closest(\'[data-addon]\').remove();spQuote()">✕</button>' : ''}
        </div>`).join('')}</div>
      ${!c.specsLocked ? '<button class="btn secondary small" onclick="addAddonRow()">＋ Add new field</button>' : ''}
    </div>
    <button class="btn" onclick="saveSpecs('${c.id}')">💾 ${c.specsLocked ? 'Save Spec Changes' : 'Save Pool Specs'}</button>
    </div>
    <div style="flex:1;min-width:280px">${specNotesCard(c)}</div>
    </div>`;
}
// Change history shown on the Pool Specs tab after signing: every post-signing
// build-detail edit (from -> to), plus the original spec summary snapshotted at
// signing. Pricing changes are not here — those are Change Orders.
function specHistoryCard(c) {
  const orig = c.specsSignedSummary || [];
  const hist = c.specHistory || [];
  return `<div class="card">
    <h2 style="margin:0 0 4px">📜 Spec Change History</h2>
    <p class="muted" style="font-size:12px;margin:0 0 10px">Build-detail changes since the contract was signed.</p>
    ${hist.length ? hist.map(h => `
      <div style="border-left:3px solid var(--blue-soft);padding:0 0 6px 10px;margin-bottom:10px">
        <div style="font-size:12px;font-weight:700;color:var(--blue-dark)">${fmtDate(h.at)}</div>
        ${(h.changes || []).map(ch => `<div style="font-size:13px">${esc(ch.label)}: <span class="muted" style="text-decoration:line-through">${esc(ch.from)}</span> → <b>${esc(ch.to)}</b></div>`).join('')}
      </div>`).join('') : '<p class="muted" style="margin:0 0 10px">No build-detail changes since signing.</p>'}
    ${orig.length ? `<details style="margin-top:4px"><summary style="cursor:pointer;font-size:13px;color:var(--mid)">Original specs at signing</summary>
      <div style="margin-top:8px;display:grid;grid-template-columns:auto 1fr;gap:4px 16px;font-size:13px">
        ${orig.map(([k, v]) => `<div class="muted">${esc(k)}</div><div style="font-weight:600">${esc(v)}</div>`).join('')}
      </div></details>` : ''}
  </div>`;
}
// Second column of the Pool Specs tab: a dated notes log. Adding/deleting a note
// saves immediately and works even after the specs are locked (it's a running
// build log, kept separate from the priced specs).
function specNotesCard(c) {
  const notes = c.specNotes || [];
  return `<div class="card" style="position:sticky;top:70px">
    <h2 style="margin-bottom:4px">📝 Notes</h2>
    <p class="muted" style="margin:0 0 10px;font-size:12px">Dated notes for this pool — team-only, not shown to the client.</p>
    <label class="fld">Add a note<textarea id="specNoteInput" placeholder="Type a note and click Add…"></textarea></label>
    <button class="btn small" onclick="addSpecNote('${c.id}')">＋ Add note</button>
    <div style="margin-top:14px">
      ${notes.length ? notes.map(n => `
        <div style="border-left:3px solid var(--blue-soft);padding:0 0 6px 10px;margin-bottom:10px">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
            <span style="font-size:12px;font-weight:700;color:var(--blue-dark)">${fmtDate(n.at)}</span>
            <button class="btn danger small" title="Delete note" onclick="delSpecNote('${c.id}','${n.id}')">✕</button>
          </div>
          <div style="white-space:pre-wrap;margin-top:2px">${esc(n.text)}</div>
        </div>`).join('') : '<p class="muted" style="margin:0">No notes yet.</p>'}
    </div>
  </div>`;
}
window.addSpecNote = async function (id) {
  const el = document.getElementById('specNoteInput');
  const text = (el ? el.value : '').trim();
  if (!text) return toast('Type a note first', true);
  const c = client(id);
  const note = { id: 'n' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), at: new Date().toISOString(), text };
  try { await api('PUT', '/api/clients/' + id, { specNotes: [note, ...(c.specNotes || [])] }); await reload(); route(); toast('Note added'); }
  catch (e) { toast(e.message, true); }
};
window.delSpecNote = async function (id, noteId) {
  const c = client(id);
  try { await api('PUT', '/api/clients/' + id, { specNotes: (c.specNotes || []).filter(n => n.id !== noteId) }); await reload(); route(); }
  catch (e) { toast(e.message, true); }
};
window.spQuote = function () {
  // After signing the contract total is locked (pricing goes through Change Orders),
  // so don't let live edits rewrite the displayed total.
  if (window._specsLocked) return;
  const v = i => { const el = document.getElementById(i); return el ? Number(el.value) || 0 : 0; };
  const on = i => { const el = document.getElementById(i); return el ? el.checked : false; };
  const sub = id => { const el = document.getElementById(id); return el ? [...el.querySelectorAll('.subitem-price')].reduce((a, i) => a + (Number(i.value) || 0), 0) : 0; };
  let t = v('pb_price') + sub('pb_items');
  if (on('spa_inc')) t += v('spa_price') + sub('spa_items');
  if (on('fl_inc')) t += v('fl_price') + sub('fl_items');
  if (on('wf_inc')) t += v('wf_price');
  if (on('cp_inc')) t += v('cp_price') + sub('cp_items');
  if (on('ff_inc')) t += v('ff_price');
  t += [...document.querySelectorAll('.ao-price')].reduce((a, i) => a + (Number(i.value) || 0), 0);
  const el = document.getElementById('spQuoteEl'); if (el) el.textContent = money(t);
};
window.addSubItemRow = function (containerId) {
  const el = document.getElementById(containerId); if (!el) return;
  el.insertAdjacentHTML('beforeend', `
    <div class="row" data-subitem style="align-items:flex-end">
      <label class="fld grow">Item<input type="text" class="subitem-label" placeholder="e.g. Heater"></label>
      <label class="fld grow">Details<input type="text" class="subitem-value"></label>
      <label class="fld" style="max-width:160px">Price ($)<input type="number" step="0.01" min="0" class="subitem-price" oninput="spQuote()"></label>
      <button class="btn danger small" style="margin-bottom:12px" onclick="this.closest('[data-subitem]').remove();spQuote()">✕</button>
    </div>`);
};
window.addAddonRow = function () {
  $('#addOnList').insertAdjacentHTML('beforeend', `
    <div class="row" data-addon style="align-items:flex-end">
      <label class="fld grow">Add-on<input type="text" class="ao-label" placeholder="e.g. Automatic cover"></label>
      <label class="fld grow">Details<input type="text" class="ao-value"></label>
      <label class="fld" style="max-width:160px">Price ($)<input type="number" step="0.01" min="0" class="ao-price" oninput="spQuote()"></label>
      <button class="btn danger small" style="margin-bottom:12px" onclick="this.closest('[data-addon]').remove();spQuote()">✕</button>
    </div>`);
};
window.saveSpecs = async function (id) {
  const val = i => { const el = document.getElementById(i); return el ? el.value : ''; };
  const num = i => Number(val(i)) || 0;
  const chk = i => { const el = document.getElementById(i); return el ? el.checked : false; };
  const subItems = containerId => {
    const el = document.getElementById(containerId); if (!el) return [];
    return [...el.querySelectorAll('[data-subitem]')]
      .map(r => ({ label: r.querySelector('.subitem-label').value, value: r.querySelector('.subitem-value').value, price: Number(r.querySelector('.subitem-price').value) || 0 }))
      .filter(x => x.label.trim());
  };
  const specs = {
    poolBase: {
      price: num('pb_price'), shape: val('pb_shape'), freeform: val('pb_freeform'),
      size: val('pb_size'), depth: val('pb_depth'),
      jets: val('pb_jets'), ledLights: val('pb_led'), details: val('pb_details'),
      sunShelf: { included: chk('pb_sunshelf_inc'), details: val('pb_sunshelf_det') },
      spillover: { included: chk('pb_spillover_inc'), details: val('pb_spillover_det') },
      ledgeSeating: { included: chk('pb_ledge_inc'), details: val('pb_ledge_det') },
      items: subItems('pb_items'),
    },
    spaBase: { included: chk('spa_inc'), price: num('spa_price'), size: val('spa_size'), jets: val('spa_jets'), ledLights: val('spa_led'), details: val('spa_det'), items: subItems('spa_items') },
    fireLounge: { included: chk('fl_inc'), price: num('fl_price'), size: val('fl_size'), details: val('fl_det'), items: subItems('fl_items') },
    waterFeature: { included: chk('wf_inc'), price: num('wf_price'), details: val('wf_det') },
    coldPlunge: { included: chk('cp_inc'), price: num('cp_price'), details: val('cp_det'), ledLights: val('cp_led'), additionalDetails: val('cp_addl'), items: subItems('cp_items') },
    fireFeature: { included: chk('ff_inc'), price: num('ff_price'), details: val('ff_det') },
    equipmentPad: val('pb_equippad'),
    addOns: [...document.querySelectorAll('[data-addon]')].map(r => ({ label: r.querySelector('.ao-label').value, value: r.querySelector('.ao-value').value, price: Number(r.querySelector('.ao-price').value) || 0 })).filter(a => a.label.trim()),
  };
  const wasLocked = (client(id) || {}).specsLocked;
  try { await api('PUT', '/api/clients/' + id, { specs }); await reload(); toast(wasLocked ? 'Spec changes saved — build details updated (contract total unchanged)' : 'Pool specs saved — quote updated on Finance'); route(); }
  catch (e) { toast(e.message, true); }
};

/* ---------- Scope tab ---------- */
// A scope item is a plain string, or { text, indent } for indented sub-lines.
const scopeText = it => typeof it === 'string' ? it : (it && it.text) || '';
const scopeIndentOf = it => typeof it === 'string' ? 0 : ((it && it.indent) || 0);
const SCOPE_MAX_INDENT = 2;
function tScope(c) {
  $('#tabBody').innerHTML = `
    <div class="banner info">Pre-populated from your standard contract. General descriptions only — sizes and dollar values live in Pool Specs and Finance. ${c.specsLocked ? 'Contract is signed: log substantive changes as Change Orders.' : 'Editable until the contract is signed.'} Use ⇥ to indent a line as a sub-item.</div>
    ${c.scope.map((sec, i) => `
      <div class="card">
        <div class="row" style="align-items:center;margin-bottom:8px">
          <input class="input grow scope-title" data-scopetitle="${i}" value="${esc(sec.title)}" style="font-size:18px;font-weight:700">
          <button class="btn danger small" onclick="scopeSecDel('${c.id}',${i})">Delete Section</button>
        </div>
        ${sec.items.map((it, j) => { const ind = scopeIndentOf(it); return `<div class="row" style="align-items:center;margin-bottom:6px;padding-left:${ind * 28}px">
          ${ind ? '<span style="color:var(--mid)">↳</span>' : ''}
          <input class="input grow" data-scope="${i}:${j}" data-indent="${ind}" value="${esc(scopeText(it))}">
          <button class="btn secondary small" title="Outdent" onclick="scopeIndent('${c.id}',${i},${j},-1)" ${ind === 0 ? 'disabled' : ''}>⇤</button>
          <button class="btn secondary small" title="Indent as sub-item" onclick="scopeIndent('${c.id}',${i},${j},1)" ${ind >= SCOPE_MAX_INDENT ? 'disabled' : ''}>⇥</button>
          <button class="btn secondary small" title="Move up" onclick="scopeMoveLine('${c.id}',${i},${j},-1)" ${j === 0 ? 'disabled' : ''}>↑</button>
          <button class="btn secondary small" title="Move down" onclick="scopeMoveLine('${c.id}',${i},${j},1)" ${j === sec.items.length - 1 ? 'disabled' : ''}>↓</button>
          <button class="btn danger small" onclick="scopeDel('${c.id}',${i},${j})">✕</button></div>`; }).join('')}
        <button class="btn secondary small" onclick="scopeAdd('${c.id}',${i})">＋ Add line</button>
      </div>`).join('')}
    <div class="card">
      <h2>Project Overview</h2>
      <p class="muted" style="margin-top:0">This paragraph appears on the contract, below the pool sections. Edit it for this client, or leave the standard text.</p>
      <textarea class="input" id="scopeOverview" style="min-height:150px">${esc(c.projectOverview || '')}</textarea>
    </div>
    <div class="row" style="gap:10px">
      <button class="btn secondary" onclick="scopeSecAdd('${c.id}')">＋ Add Section</button>
      <button class="btn" onclick="scopeSave('${c.id}')">💾 Save Scope of Work</button>
    </div>`;
}
window.scopeSave = async function (id, thenRoute = true) {
  const c = client(id);
  const scope = JSON.parse(JSON.stringify(c.scope));
  document.querySelectorAll('[data-scopetitle]').forEach(inp => {
    const i = Number(inp.dataset.scopetitle);
    if (scope[i]) scope[i].title = inp.value;
  });
  document.querySelectorAll('[data-scope]').forEach(inp => {
    const [i, j] = inp.dataset.scope.split(':').map(Number);
    const indent = Number(inp.dataset.indent) || 0;
    scope[i].items[j] = indent ? { text: inp.value, indent } : inp.value;
  });
  const ov = $('#scopeOverview');
  const body = { scope };
  if (ov) body.projectOverview = ov.value;
  await api('PUT', '/api/clients/' + id, body);
  await reload(); if (thenRoute) { toast('Scope saved'); route(); }
};
window.scopeAdd = async function (id, i) { await scopeSave(id, false); const c = client(id); c.scope[i].items.push(''); await api('PUT', '/api/clients/' + id, { scope: c.scope }); await reload(); route(); };
window.scopeDel = async function (id, i, j) { await scopeSave(id, false); const c = client(id); c.scope[i].items.splice(j, 1); await api('PUT', '/api/clients/' + id, { scope: c.scope }); await reload(); route(); };
window.scopeIndent = async function (id, i, j, dir) {
  await scopeSave(id, false); // persist in-progress edits (incl. current indents)
  const items = client(id).scope[i].items;
  const level = Math.max(0, Math.min(SCOPE_MAX_INDENT, scopeIndentOf(items[j]) + dir));
  const text = scopeText(items[j]);
  items[j] = level ? { text, indent: level } : text;
  await api('PUT', '/api/clients/' + id, { scope: client(id).scope });
  await reload(); route();
};
window.scopeMoveLine = async function (id, i, j, dir) {
  const nj = j + dir;
  const c = client(id);
  if (nj < 0 || nj >= c.scope[i].items.length) return;
  await scopeSave(id, false); // persist any in-progress text edits first
  const items = client(id).scope[i].items;
  [items[j], items[nj]] = [items[nj], items[j]];
  await api('PUT', '/api/clients/' + id, { scope: client(id).scope });
  await reload(); route();
};
window.scopeSecAdd = async function (id) {
  await scopeSave(id, false);
  const c = client(id);
  c.scope.push({ key: 'custom_' + Date.now().toString(36), title: 'New Section', items: [''] });
  await api('PUT', '/api/clients/' + id, { scope: c.scope }); await reload(); route();
};
window.scopeSecDel = async function (id, i) {
  if (!confirm('Delete this scope section and all its lines?')) return;
  await scopeSave(id, false);
  const c = client(id);
  c.scope.splice(i, 1);
  await api('PUT', '/api/clients/' + id, { scope: c.scope }); await reload(); route();
};

/* ---------- Disclosures tab ---------- */
// Per-project Disclosures, Exclusions & Site Conditions. Seeded from the master
// (Settings) and editable here; the contract PDF uses this project's copy. Reuses
// the same #discList / [data-disc] structure as the Settings master editor so the
// discAdd / discMove / discRenumber helpers work unchanged.
function tDisclosures(c) {
  const discs = c.disclosures || [];
  $('#tabBody').innerHTML = `
    <div class="banner info">These Disclosures, Exclusions & Site Conditions appear on this project's contract PDF. Pre-filled from your standard set (edit the master in <a href="#/settings">Settings</a>). Edits here apply to this project only.${c.specsLocked ? ' The contract is signed — the already-signed PDF is unchanged; edits affect only newly generated copies.' : ''}</div>
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
        <h2 style="margin:0">Disclosures, Exclusions & Site Conditions</h2>
        <button class="btn secondary small" onclick="resetDisclosures('${c.id}')">↺ Reset to standard</button>
      </div>
      <div id="discList" style="margin-top:10px">
      ${discs.map((d, i) => `
        <div class="card" style="background:var(--blue-pale)" data-disc>
          <div class="row" style="align-items:center">
            <b class="disc-num" style="color:var(--blue-dark)">${i + 1}.</b>
            <input class="input grow disc-title" value="${esc(d.title)}">
            <button class="btn secondary small" title="Move up" onclick="discMove(this,-1)">↑</button>
            <button class="btn secondary small" title="Move down" onclick="discMove(this,1)">↓</button>
            <button class="btn danger small" onclick="this.closest('[data-disc]').remove();discRenumber()">✕</button>
          </div>
          <textarea class="input disc-body" style="margin-top:8px;min-height:110px">${esc(d.body)}</textarea>
        </div>`).join('')}
      </div>
      <button class="btn secondary small" onclick="discAdd()">＋ Add disclosure section</button>
      <div style="margin-top:14px"><button class="btn" onclick="saveDisclosures('${c.id}')">💾 Save Disclosures</button></div>
    </div>`;
}
window.saveDisclosures = async function (id) {
  const disclosures = [...document.querySelectorAll('#discList [data-disc]')].map(d => ({
    id: d.dataset.id || ('d' + Math.random().toString(36).slice(2, 10)),
    title: d.querySelector('.disc-title').value, body: d.querySelector('.disc-body').value,
  })).filter(d => d.title.trim() || d.body.trim());
  try { await api('PUT', '/api/clients/' + id, { disclosures }); await reload(); route(); toast('Disclosures saved'); }
  catch (e) { toast(e.message, true); }
};
window.resetDisclosures = async function (id) {
  if (!confirm('Reset this project\'s disclosures to your standard set? This replaces the current disclosures on this project.')) return;
  const master = JSON.parse(JSON.stringify(S.settings.disclosures || []));
  try { await api('PUT', '/api/clients/' + id, { disclosures: master }); await reload(); route(); toast('Reset to standard disclosures'); }
  catch (e) { toast(e.message, true); }
};

/* ---------- Design tab ---------- */
function tDesign(c) {
  const sel = new Set(c.selectedFinishes || []);
  const tierOrder = ['Standard', 'Upgrade', 'Premium', 'Extra Premium', 'Brilliance'];
  const brands = ['PebbleTec', 'PebbleSheen', 'PebbleFina', 'PebbleBrilliance'];
  const plasterVal = c.contract.plasterColor || (c.selectedFinishes || [])[0] || '';
  const cfc = c.clientFinishChoice;
  const clientPickBanner = cfc
    ? `<div class="banner" style="background:#e7f6ec;border:1px solid #bfe6cc;color:#1f8a4c;margin-bottom:14px">
        🟦 <b>Client selected from the portal:</b> ${esc(cfc.brand ? cfc.brand + ' ' : '')}${esc(cfc.name)}${cfc.at ? ' · ' + fmtDate(cfc.at) : ''}</div>`
    : '';
  $('#tabBody').innerHTML = `
    ${clientPickBanner}
    <div class="card" style="max-width:760px;margin-bottom:14px">
      <h2>Project Selections</h2>
      <div class="row">
        <label class="fld grow">Plaster Color (Pebble Tec)<input type="text" id="selPlaster" value="${esc(plasterVal)}" placeholder="e.g. Caribbean Blue"></label>
        <label class="fld grow">Waterline Tile<input type="text" id="selTile" value="${esc(c.contract.waterlineTile || '')}" placeholder="e.g. 4×4 glass mosaic — blue blend"></label>
        <label class="fld grow">Coping<input type="text" id="selCoping" value="${esc(c.contract.coping || '')}" placeholder="e.g. brushed travertine"></label>
      </div>
      <p class="muted" style="margin:-4px 0 10px;font-size:12px">🔄 Waterline Tile &amp; Coping sync with the client portal — the client (and anyone with the view-only link) can share their preferences here from their page.</p>
      <button class="btn" onclick="saveSelections('${c.id}')">💾 Save Selections</button>
    </div>
    <div class="banner info">Click swatches to record the client's finish selections (these appear on the contract and the portal; the client can also choose their own finish from the portal). Grouped by pricing tier — prices are never shown to the client.</div>
    ${brands.map(brand => {
      const tiers = tierOrder.filter(t => S.finishes.some(f => f.active && f.brand === brand && f.tier === t));
      if (!tiers.length) return '';
      return `<div class="card"><h2>${brand}</h2>${tiers.map(t => `
        <h3>${t === 'Brilliance' ? 'All Colors' : t}</h3>
        <div class="swatch-grid">${S.finishes.filter(f => f.active && f.brand === brand && f.tier === t).map(f => `
          <div class="swatch ${sel.has(f.name) ? 'selected' : ''}" onclick="toggleFinish('${c.id}','${esc(f.name)}')">
            ${f.localImage || f.imageUrl ? `<img loading="lazy" src="${f.localImage || f.imageUrl}" alt="${esc(f.name)}">` : `<div class="colorblock" style="background:${f.color}"></div>`}
            <div class="nm">${esc(f.name)}${f.shimmer ? ' ✨' : ''}<small>${brand}</small></div>
          </div>`).join('')}</div>`).join('')}</div>`;
    }).join('')}`;
}
window.toggleFinish = async function (id, name) {
  const c = client(id);
  const sel = new Set(c.selectedFinishes || []);
  sel.has(name) ? sel.delete(name) : sel.add(name);
  await api('PUT', '/api/clients/' + id, { selectedFinishes: [...sel] });
  await reload(); route();
};

/* ---------- Finance tab ---------- */
function tFinance(c) {
  const total = c.finance.items.reduce((a, i) => a + (Number(i.amount) || 0), 0);
  $('#tabBody').innerHTML = `
    <div class="card" style="max-width:680px">
      <h2>Price Quote</h2>
      <div class="banner info">Pricing is set on the <a href="#/client/${c.id}/specs">Pool Specs</a> tab — each priced section feeds this quote. ${c.specsLocked ? 'Contract is signed: price changes go through Change Orders.' : ''}</div>
      <table class="tbl"><tbody>
        ${c.finance.items.length ? c.finance.items.map(it => `<tr><td>${esc(it.label)}</td><td class="right money">${money(it.amount)}</td></tr>`).join('')
          : '<tr><td class="muted">No priced sections yet — add them on Pool Specs.</td><td></td></tr>'}
      </tbody></table>
      <hr style="border:none;border-top:2px solid var(--blue-soft);margin:16px 0">
      <div style="display:flex;justify-content:space-between;align-items:center">
        <span class="total-line">Total Quote</span><span class="total-line">${money(total)}</span>
      </div>
      ${c._coTotal ? `<div style="display:flex;justify-content:space-between;margin-top:6px" class="muted"><span>+ Change orders</span><span class="money">${money(c._coTotal)}</span></div>
      <div style="display:flex;justify-content:space-between;font-weight:800;color:var(--blue-dark)"><span>Contract total</span><span class="money">${money(total + c._coTotal)}</span></div>` : ''}
    </div>
    <div class="card" style="max-width:680px">
      <h2>Amount Due at Each Phase</h2>
      <table class="tbl"><thead><tr><th>Phase</th><th>Draw</th><th class="right">Amount</th></tr></thead><tbody>
        ${c.phases.map(p => `<tr><td>${esc(p.name)}</td><td>${p.drawPct}%</td><td class="right money">${p.drawPct ? money(total * p.drawPct / 100) : '—'}</td></tr>`).join('')}
      </tbody></table>
    </div>`;
}

/* ---------- Files tab ---------- */
const IMG_RE = /\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i;
function tFiles(c) {
  $('#tabBody').innerHTML = `
    <div class="card">
      <h2>Upload Files</h2>
      <div class="row" style="align-items:flex-end">
        <label class="fld grow">Category<select id="upCat" onchange="upCatChanged()">${S.settings.fileCategories.map(x => `<option>${x}</option>`).join('')}</select></label>
        <label class="fld grow" style="flex:2">Files (multiple allowed)<input type="file" id="upFiles" multiple class="input"></label>
        <label class="fld" id="upAmtWrap" style="display:none;max-width:190px">Invoice total $ (optional)<input type="number" step="0.01" min="0" id="upAmt" placeholder="auto-read from PDF"></label>
        <label class="fld" id="upOptWrap" style="display:none;max-width:170px">Design option<select id="upOpt"><option value="A">Option A</option><option value="B">Option B</option></select></label>
        <button class="btn" style="margin-bottom:12px" onclick="doUpload('${c.id}')">⬆ Upload</button>
      </div>
      <p class="muted">Plans, pool renderings, permits, material & labor invoices. Check ⭐ on a rendering to use it as the contract cover photo.
      Renderings are <b>Option A</b> unless you tag them <b>Option B</b> — once any Option B rendering exists, the client portal shows the two designs as separate tabs.
      Invoice uploads automatically add a line to <b>Costs (Internal)</b> — the amount is read from the PDF (or use the box above), and you can adjust it on the Costs tab.</p>
    </div>
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center"><h2 style="margin:0">Documents (${c.files.length})</h2>
        <button class="btn secondary small" onclick="emailFiles('${c.id}')">📧 Email selected…</button></div>
      <p class="muted" style="margin:0 0 6px">👁 <b>Client portal:</b> Pool Renderings show automatically once the contract is signed. For any other file, check <b>Show to client</b> to add it to the collapsible files menu on their portal.</p>
      <table class="tbl" style="margin-top:10px"><thead><tr><th></th><th>File</th><th>Category</th><th>Uploaded</th><th>Rendering</th><th>Client Portal</th><th></th></tr></thead><tbody>
      ${c.files.map(f => {
        const src = `/uploads/${c.id}/${encodeURIComponent(f.storedName)}`;
        const thumb = IMG_RE.test(f.originalName)
          ? `<img src="${src}" alt="" loading="lazy" title="Click to preview" onclick="previewImg('${c.id}','${f.id}')" style="height:46px;width:64px;object-fit:cover;border-radius:6px;border:1px solid var(--blue-soft);cursor:pointer;flex:none">`
          : `<span style="height:46px;width:64px;display:flex;align-items:center;justify-content:center;border-radius:6px;border:1px solid var(--blue-soft);background:var(--blue-pale);flex:none">📄</span>`;
        const visCell = f.category === 'Pool Renderings'
          ? '<span class="muted" title="Renderings show automatically after signing">🎨 Auto after signing</span>'
          : f.category === 'Signed Contract'
            ? '<span class="muted">On contract card</span>'
            : `<label class="check" style="margin:0"><input type="checkbox" ${f.clientVisible ? 'checked' : ''} onchange="setVisibility('${c.id}','${f.id}',this.checked)"> 👁 Show to client</label>`;
        return `<tr>
        <td><input type="checkbox" class="fileSel" value="${f.id}"></td>
        <td><div style="display:flex;align-items:center;gap:10px"><div>${thumb}</div><div><b>${esc(f.originalName)}</b><div class="muted">${(f.size / 1024 / 1024).toFixed(1)} MB</div></div></div></td>
        <td>${esc(f.category)}</td>
        <td class="muted">${fmtDate(f.uploadedAt)}</td>
        <td>${f.category === 'Pool Renderings' ? `
          <select class="input" style="max-width:120px;margin:0 0 6px" onchange="setRenderOption('${c.id}','${f.id}',this.value)">
            <option value="A" ${f.renderOption !== 'B' ? 'selected' : ''}>Option A</option><option value="B" ${f.renderOption === 'B' ? 'selected' : ''}>Option B</option>
          </select>
          <label class="check" style="margin:0"><input type="checkbox" ${f.isCoverPhoto ? 'checked' : ''} onchange="setCover('${c.id}','${f.id}',this.checked)"> ⭐ Contract Cover Photo</label>` : ''}</td>
        <td>${visCell}</td>
        <td class="right" style="white-space:nowrap">
          <a class="btn secondary small" href="/api/clients/${c.id}/files/${f.id}/download">⬇</a>
          <button class="btn danger small" onclick="delFile('${c.id}','${f.id}')">✕</button>
        </td></tr>`;
      }).join('') || '<tr><td colspan="7" class="muted">No files uploaded yet.</td></tr>'}
      </tbody></table>
    </div>`;
}
window.upCatChanged = function () {
  const cat = $('#upCat').value;
  const isInvoice = ['Material Invoices', 'Labor Invoices'].includes(cat);
  $('#upAmtWrap').style.display = isInvoice ? '' : 'none';
  $('#upOptWrap').style.display = cat === 'Pool Renderings' ? '' : 'none';
};
window.doUpload = async function (id) {
  const files = $('#upFiles').files;
  if (!files.length) return toast('Choose files first', true);
  const fd = new FormData();
  fd.append('category', $('#upCat').value);
  if ($('#upAmt') && $('#upAmt').value) fd.append('invoiceAmount', $('#upAmt').value);
  if ($('#upCat').value === 'Pool Renderings') fd.append('renderOption', $('#upOpt').value);
  for (const f of files) fd.append('files', f);
  try {
    const r = await api('POST', `/api/clients/${id}/files`, fd);
    await reload();
    const added = r._costsAdded || [];
    toast(files.length + ' file(s) uploaded' + (added.length ? ` — ${added.length} cost line(s) added: ` + added.map(a => money(a.amount)).join(', ') : ''));
    route();
  }
  catch (e) { toast(e.message, true); }
};
// In-window image gallery. Opens the clicked image and lets you page through all
// of the client's images (prev/next, thumbnail strip, ← → keys) and toggle
// between fit-to-window and full (actual) size — no new tab.
let galleryState = null; // { id, imgs: [file], idx, fit }
window.previewImg = function (id, fid) {
  const c = client(id); if (!c) return;
  const imgs = c.files.filter(f => IMG_RE.test(f.originalName));
  const idx = imgs.findIndex(f => f.id === fid);
  if (idx < 0) return;
  galleryState = { id, imgs, idx, fit: true };
  renderGallery();
};
function renderGallery() {
  const g = galleryState; if (!g) return;
  const f = g.imgs[g.idx];
  const src = i => `/uploads/${g.id}/${encodeURIComponent(g.imgs[i].storedName)}`;
  const multi = g.imgs.length > 1;
  const imgStyle = g.fit ? 'max-height:64vh;max-width:100%' : 'max-width:none;max-height:none';
  modal(`<div class="gallery">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:8px">
      <h2 style="margin:0;font-size:16px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(f.originalName)}</h2>
      <span class="muted" style="white-space:nowrap">${g.idx + 1} of ${g.imgs.length}</span>
    </div>
    <div class="gallery-stage ${g.fit ? 'fit' : 'full'}">
      ${multi ? '<button class="gallery-nav prev" title="Previous (←)" onclick="galleryNav(-1)">‹</button>' : ''}
      <img src="${src(g.idx)}" alt="${esc(f.originalName)}" style="${imgStyle}">
      ${multi ? '<button class="gallery-nav next" title="Next (→)" onclick="galleryNav(1)">›</button>' : ''}
    </div>
    ${multi ? `<div class="gallery-strip">${g.imgs.map((im, i) =>
      `<img src="${src(i)}" class="${i === g.idx ? 'active' : ''}" title="${esc(im.originalName)}" onclick="galleryJump(${i})">`).join('')}</div>` : ''}
    <div style="display:flex;gap:10px;justify-content:flex-end;align-items:center;margin-top:12px">
      <button class="btn secondary" onclick="galleryToggleFit()">${g.fit ? '⤢ Full size' : '⤡ Fit to window'}</button>
      <a class="btn secondary" href="/api/clients/${g.id}/files/${f.id}/download">⬇ Download</a>
      <button class="btn" onclick="closeModal()">Close</button>
    </div>
  </div>`, root => {
    const m = root.querySelector('.modal');
    if (m) { m.style.width = 'min(1120px, 96vw)'; m.style.maxWidth = '96vw'; }
    const act = root.querySelector('.gallery-strip img.active');
    if (act && act.scrollIntoView) act.scrollIntoView({ inline: 'center', block: 'nearest' });
  });
}
window.galleryNav = function (d) { const g = galleryState; if (!g) return; const n = g.imgs.length; g.idx = (g.idx + d + n) % n; renderGallery(); };
window.galleryJump = function (i) { if (!galleryState) return; galleryState.idx = i; renderGallery(); };
window.galleryToggleFit = function () { if (!galleryState) return; galleryState.fit = !galleryState.fit; renderGallery(); };
document.addEventListener('keydown', e => {
  if (!galleryState || !document.querySelector('#modalRoot .gallery')) return;
  if (e.key === 'ArrowLeft') { e.preventDefault(); galleryNav(-1); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); galleryNav(1); }
  else if (e.key === 'Escape') { closeModal(); }
});
window.setCover = async function (id, fid, on) { await api('POST', `/api/clients/${id}/files/${fid}/cover`, { isCoverPhoto: on }); await reload(); route(); toast(on ? 'Set as contract cover photo' : 'Cover photo removed'); };
window.setRenderOption = async function (id, fid, opt) { await api('POST', `/api/clients/${id}/files/${fid}/option`, { option: opt }); await reload(); route(); toast(`Rendering moved to Option ${opt}`); };
window.setVisibility = async function (id, fid, on) { await api('POST', `/api/clients/${id}/files/${fid}/visibility`, { clientVisible: on }); await reload(); route(); toast(on ? 'File is now visible on the client portal' : 'File hidden from the client portal'); };
window.delFile = async function (id, fid) { if (!confirm('Delete this file?')) return; await api('DELETE', `/api/clients/${id}/files/${fid}`); await reload(); route(); };
window.emailFiles = function (id) {
  const c = client(id);
  const ids = [...document.querySelectorAll('.fileSel:checked')].map(x => x.value);
  if (!ids.length) return toast('Check at least one file first', true);
  modal(`<h2>Email ${ids.length} file(s)</h2>
    <label class="fld">Send to<select id="efTo">
      <option value="${esc(c.email)}">Client — ${esc(c.name)} (${esc(c.email) || 'no email'})</option>
      ${S.employees.map(e => `<option value="${esc(e.email)}">Employee — ${esc(e.name)} (${esc(e.email)})</option>`).join('')}
      <option value="__other">Other address…</option></select></label>
    <label class="fld" id="efOtherWrap" style="display:none">Email address<input type="email" id="efOther"></label>
    <label class="fld">Note (optional)<textarea id="efNote"></textarea></label>
    <div style="display:flex;gap:10px;justify-content:flex-end"><button class="btn secondary" onclick="closeModal()">Cancel</button>
    <button class="btn" id="efSend">Send</button></div>`, root => {
    $('#efTo').onchange = () => $('#efOtherWrap').style.display = $('#efTo').value === '__other' ? '' : 'none';
    $('#efSend').onclick = async () => {
      const to = $('#efTo').value === '__other' ? $('#efOther').value : $('#efTo').value;
      if (!to) return toast('Recipient required', true);
      try {
        const r = await api('POST', `/api/clients/${id}/files/email`, { fileIds: ids, to, note: $('#efNote').value });
        closeModal(); toast(r.email.status === 'sent' ? 'Email sent' : 'Logged (Gmail not configured)');
      } catch (e) { toast(e.message, true); }
    };
  });
};

/* ---------- Contract & Phases tab ---------- */
function tContract(c) {
  const total = c._quote;

  // DocuSeal in-portal signing section
  let docusealSection;
  if (!S.docusealConfigured) {
    docusealSection = `<p class="muted" style="margin-top:10px"><a href="#/settings">Configure DocuSeal in Settings</a> to let clients sign right inside their portal.</p>`;
  } else if (c.contract.signedAt && c.contract.signedMethod === 'docuseal') {
    docusealSection = `<div class="banner info">✅ Signed in the client portal (DocuSeal).</div>`;
  } else if (c.contract.docusealStatus === 'pending') {
    const sent = c.contract.docusealSentAt ? `Ready since ${fmtDate(c.contract.docusealSentAt)}` : '';
    docusealSection = `<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:10px">
        <span class="chip prospect">Awaiting Signature (in portal)</span><span class="muted">${sent}</span>
        <button class="btn secondary small" onclick="checkDocusealStatus('${c.id}')">↻ Check Signing Status</button></div>
      <p class="muted" style="margin-top:6px">The client signs from their portal link. You'll be notified automatically when it's done.</p>`;
  } else {
    const dis = c.email ? '' : 'disabled title="Client has no email address"';
    docusealSection = `<div style="margin-top:10px"><button class="btn" onclick="sendViaDocuseal('${c.id}')" ${dis}>🖊️ Enable In-Portal Signing (DocuSeal)</button>
      <p class="muted" style="margin-top:6px">Prepares the contract for the client to review and sign directly in their portal — no email round-trip. The signed PDF is saved to Files automatically.</p></div>`;
  }

  const _today = new Date().toISOString().slice(0, 10);
  const _hasSignedPdf = (c.files || []).some(f => f.category === 'Signed Contract');
  const signedSection = c.contract.signedAt
    ? `<div class="banner info">✓ Signed. Specs locked; manage the build below.</div>${_hasSignedPdf ? '' : `
        <div class="row" style="align-items:flex-end;margin-top:10px">
          <label class="fld grow">Attach the signed PDF (optional)<input type="file" id="signPdfLate" accept="application/pdf"></label>
          <button class="btn secondary" style="margin-bottom:12px" onclick="attachSignedPdf('${c.id}')">⬆ Upload</button>
        </div>`}`
    : `<details style="margin-top:14px"><summary style="cursor:pointer;color:var(--mid);font-size:13px">Manual fallback — mark as signed outside the portal</summary>
        <div style="margin-top:10px">
          <div class="row" style="align-items:flex-end">
            <label class="fld grow">How was it signed?<select id="signMethod"><option value="digital">Digital signature (emailed back)</option><option value="paper">Paper (in person)</option></select></label>
            <label class="fld grow">Deposit taken now?<select id="depMethod"><option value="">No — send payment link</option><option value="check">Yes — check</option><option value="cash">Yes — cash</option></select></label>
          </div>
          <div class="row" style="align-items:flex-end">
            <label class="fld grow">Date signed<input type="date" id="signDate" value="${_today}"></label>
            <label class="fld grow">Deposit received date<input type="date" id="depDate" value="${_today}"></label>
          </div>
          <label class="fld">Signed PDF (optional)<input type="file" id="signPdf" accept="application/pdf"></label>
          <div style="margin-top:10px"><button class="btn green" onclick="markSigned('${c.id}')">✓ Contract Signed</button></div>
          <p class="muted">Signing locks specs & pricing, starts the Design phase, alerts the team, ${c.testMode ? '<b>(test job — no invoice is created)</b>' : S.quickbooksConnected ? 'creates the QuickBooks invoice for the full amount,' : ''} and sends the 10% design draw request.</p>
        </div></details>`;

  // Per-phase draw invoices. Shown under the estimate and under a legacy master
  // invoice alike — legacy jobs get draw invoices too, and hiding them there made
  // a draw look like it never reached QuickBooks.
  const qbDrawInvoices = (c.phases || []).filter(p => p.qbInvoiceUrl);
  const progressInvoicesHtml = qbDrawInvoices.length
    ? `<div style="margin-top:8px"><b style="font-size:13px">Progress invoices</b>${qbDrawInvoices.map(p => `<div style="font-size:13px;margin-top:3px">${esc(p.name)} <span class="muted">· ${p.drawPct}%</span> — <a href="${p.qbInvoiceUrl}" target="_blank">open ↗</a>${p.paymentReceivedAt ? ' <span style="color:var(--good,#1f8a4c)">✓ paid</span>' : ''}</div>`).join('')}</div>`
    : '<p class="muted" style="font-size:12px;margin-top:6px">No progress invoices yet — the first is created when a phase draw is requested.</p>';
  // Once billed, the customer/Project can't simply be re-picked — this moves the
  // estimate and existing invoices along with it.
  const qbMoveProjectHtml = S.quickbooksConnected ? `
    <div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--blue-soft)">
      <p style="font-size:13px;margin:0 0 6px">Bills to: <b>${c.quickbooks.qbCustomerName ? esc(c.quickbooks.qbCustomerName) : 'Customer "' + esc(c.name) + '" (no Project attached)'}</b></p>
      <div class="row" style="align-items:center;gap:8px">
        <select class="input grow" id="qbProjSel_${c.id}" style="max-width:220px"><option value="">— Load your Projects —</option></select>
        <button class="btn secondary small" onclick="loadQbProjects('${c.id}')">↻ Load</button>
      </div>
      <div class="row" style="align-items:center;gap:8px;margin-top:6px">
        <input class="input grow" id="qbProjRef_${c.id}" placeholder="…or paste Project name / ID" style="max-width:220px">
        <button class="btn secondary small" onclick="moveQbProject('${c.id}')">Move to Project</button>
      </div>
      <p class="muted" style="font-size:12px;margin:6px 0 0">Moves this job's estimate and invoices in QuickBooks to the chosen Project; future draws bill there too.</p>
    </div>` : '';

  $('#tabBody').innerHTML = `
    <div class="card">
      <h2>Estimate</h2>
      <p class="muted">A line-item price estimate to send the customer for review before their contract. Copies ${esc((S.settings && S.settings.companyEmail) || 'the office')} on the email.</p>
      <p class="muted">Sent: ${c.estimateSentAt ? fmtDate(c.estimateSentAt) : 'not yet'}</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <a class="btn secondary" href="/api/clients/${c.id}/estimate.pdf" target="_blank">⬇ Preview Estimate PDF</a>
        <button class="btn secondary" onclick="sendEstimate('${c.id}')">📧 Email Estimate to Client</button>
      </div>
    </div>
    <div class="row">
      <div class="card grow" style="min-width:340px">
        <h2>Contract</h2>
        <p>Quote total: <b class="money">${money(total)}</b>${c._coTotal ? ` &nbsp;+ COs <b class="money">${money(c._coTotal)}</b> = <b class="money">${money(total + c._coTotal)}</b>` : ''}</p>
        <p class="muted">Sent: ${c.contract.sentAt ? fmtDate(c.contract.sentAt) : 'not yet'} · Signed: ${c.contract.signedAt ? fmtDate(c.contract.signedAt) + ' (' + c.contract.signedMethod + (c.contract.depositMethod ? ', deposit by ' + c.contract.depositMethod : '') + ')' : 'not yet'}</p>
        <p class="muted" style="font-size:12px">Authorized signer${c.secondSignerEmail ? 's' : ''}: ${[c.email, c.secondSignerEmail].filter(Boolean).map(esc).join(' · ') || '<span style="color:var(--bad,#c0392b)">no email on file</span>'} — <a href="#" onclick="editClientInfo('${c.id}');return false;">edit</a>. Either can sign in the portal.</p>
        <p class="muted" style="font-size:12px">Invoices &amp; payment requests go to ${esc(c.email || 'no email on file')}${(c.billingEmails || []).length ? ', copying <b>' + (c.billingEmails || []).map(esc).join(', ') + '</b>' : ''} — <a href="#" onclick="editClientInfo('${c.id}');return false;">edit</a>.</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <a class="btn secondary" href="/api/clients/${c.id}/contract.pdf" target="_blank">⬇ Preview Contract PDF</a>
          <button class="btn secondary" onclick="sendContract('${c.id}')">📧 Email PDF to Client</button>
          ${(() => { const sf = (c.files || []).find(f => f.category === 'Signed Contract'); return c.contract.signedAt && sf ? `<a class="btn secondary" href="/api/clients/${c.id}/files/${sf.id}/download" target="_blank">📄 View Signed PDF</a>` : ''; })()}
        </div>
        ${docusealSection}
        ${signedSection}
      </div>
      <div class="card grow" style="min-width:300px;max-width:430px">
        <h2>QuickBooks</h2>
        ${c.testMode ? '<div class="banner" style="background:#fef4dc;border:1px solid #f3e3b5;color:#8a5a10">🧪 Test job — QuickBooks invoicing is disabled. You can still paste practice payment links per phase below.</div>' : `
        ${S.quickbooksConnected ? '<span class="chip active">Connected</span>' : '<p class="muted">Not connected — payment links can still be pasted per phase below. Connect in <a href="#/settings">Settings</a>.</p>'}
        ${c.quickbooks.invoiceUrl
          ? `<p style="margin-top:10px">Master invoice: ${c.quickbooks.masterMissingAt
               ? `<span style="color:var(--bad,#c0392b)">deleted or voided in QuickBooks</span> <span class="muted" style="font-size:12px">(found ${fmtDate(c.quickbooks.masterMissingAt)} — its pay link was removed from the portal)</span>`
               : `<a href="${c.quickbooks.invoiceUrl}" target="_blank">open in QuickBooks ↗</a>`}</p>
             <p class="muted" style="font-size:12px">Legacy single invoice for the full contract; phase draws are partial payments against it.</p>
             ${progressInvoicesHtml}
             ${qbMoveProjectHtml}`
          : c.quickbooks.estimateUrl
            ? `<p style="margin-top:10px">Estimate: <a href="${c.quickbooks.estimateUrl}" target="_blank">open in QuickBooks ↗</a>${c.quickbooks.qbCustomerName ? ` <span class="muted">· under Project <b>${esc(c.quickbooks.qbCustomerName)}</b></span>` : ''}</p>
               <p class="muted" style="font-size:12px">The QuickBooks record of the signed contract total. Each phase draw is billed on its own invoice naming this estimate — QuickBooks only builds true progress invoicing through its own screens, not the API.</p>
               ${c.quickbooks.estimateClosedAt
                 ? `<p class="muted" style="font-size:12px">Estimate closed ${fmtDate(c.quickbooks.estimateClosedAt)} so it doesn't read as an open quote.</p>`
                 : `<div class="banner warn" style="margin-top:8px;font-size:12px">This estimate is still open in QuickBooks, so it shows the full contract as though unbilled. Closing it changes no balance — estimates are non-posting.</div>
                    <button class="btn secondary small" style="margin-top:6px" onclick="closeQbEstimate('${c.id}')">Close estimate in QuickBooks</button>`}
               ${progressInvoicesHtml}
               ${qbMoveProjectHtml}`
            : S.quickbooksConnected
              ? `<div style="margin-top:10px">
                   <h3 style="margin:0 0 4px;font-size:14px">QuickBooks Project</h3>
                   <p class="muted" style="font-size:12px;margin:0 0 6px">Attach this job to an existing QuickBooks Project so the estimate &amp; phase invoices roll up under it. Set this <b>before</b> the estimate is created. Otherwise a new customer named "${esc(c.name)}" is created.</p>
                   <p style="font-size:13px;margin:0 0 8px">Currently: <b>${c.quickbooks.qbCustomerName ? esc(c.quickbooks.qbCustomerName) : 'New customer (' + esc(c.name) + ')'}</b></p>
                   <div class="row" style="align-items:center;gap:8px">
                     <select class="input grow" id="qbProjSel_${c.id}" style="max-width:220px"><option value="">— Load your Projects —</option></select>
                     <button class="btn secondary small" onclick="loadQbProjects('${c.id}')">↻ Load</button>
                     <button class="btn small" onclick="attachQbProject('${c.id}')">Attach</button>
                   </div>
                   <div class="row" style="align-items:center;gap:8px;margin-top:6px">
                     <input class="input grow" id="qbProjRef_${c.id}" placeholder="…or paste Project name / ID" style="max-width:220px">
                     ${c.quickbooks.qbCustomerId ? `<button class="btn secondary small" onclick="detachQbProject('${c.id}')">Use new customer</button>` : ''}
                   </div>
                 </div>
                 ${c.contract.signedAt
                  ? `<div class="banner warn" style="margin-top:12px">No QuickBooks estimate yet.</div>
                     <button class="btn" style="margin-top:8px" onclick="createQbEstimate('${c.id}')">Create QB Estimate</button>`
                  : ''}
                 <div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--blue-soft)">
                   <h3 style="margin:0 0 4px;font-size:14px">Already invoiced in QuickBooks?</h3>
                   <p class="muted" style="font-size:12px;margin:0 0 8px">For older jobs invoiced directly in QuickBooks, paste the invoice number (or its ID) to link it here. Phase draws use its pay link; payments are marked manually.</p>
                   <div class="row" style="align-items:center">
                     <input class="input grow" id="qbLink_${c.id}" placeholder="Invoice # (e.g. 1037)" style="max-width:190px">
                     <button class="btn secondary" onclick="linkQbInvoice('${c.id}')">🔗 Link invoice</button>
                   </div>
                 </div>`
              : ''}`}
      </div>
    </div>
    <div class="card">
      <h2>Build Phases</h2>
      <table class="tbl"><thead><tr><th>Phase</th><th>Proposed Timeline</th><th>Draw</th><th class="right">Amount</th><th>Due Date</th><th>Status</th><th>Payment</th><th></th></tr></thead><tbody>
      ${c.phases.map(p => {
        const amt = total * p.drawPct / 100;
        return `<tr style="${p.status === 'active' ? 'background:var(--blue-pale)' : ''}">
          <td><b>${esc(p.name)}</b></td>
          <td><input type="text" class="input" style="width:130px;padding:5px" value="${esc(p.time)}" placeholder="e.g. Weeks 3-5" onchange="setPhaseTime('${c.id}','${p.key}',this.value)"></td>
          <td>${p.drawPct}%</td>
          <td class="right money">${p.drawPct ? money(amt) : '—'}</td>
          <td><input type="date" class="input" style="width:150px;padding:5px" value="${p.dueDate || ''}" onchange="setPhaseDue('${c.id}','${p.key}',this.value)"></td>
          <td>${p.status === 'complete' ? '✅ ' + fmtDate(p.completedAt) : p.status === 'active' ? '<span class="chip active">In Progress</span>' : '<span class="chip lost">Pending</span>'}</td>
          <td>${p.drawPct === 0 ? '—' : p.paymentReceivedAt ? '💰 Paid ' + fmtDate(p.paymentReceivedAt) + ' (' + (p.paymentMethod || '') + ')'
            : p.paymentRequestedAt ? `<span class="chip prospect">Requested ${fmtDate(p.paymentRequestedAt)}</span><br><button class="btn small green" style="margin-top:4px" onclick="payReceived('${c.id}','${p.key}')">Mark received</button>`
            : `<button class="btn small secondary" onclick="requestPay('${c.id}','${p.key}')">Send payment request</button> <button class="btn small secondary" onclick="payReceived('${c.id}','${p.key}')">Mark received</button>`}
            ${p.drawPct > 0 && !p.paymentReceivedAt && !c.testMode
              ? (p.qbInvoiceUrl
                  ? `<div style="margin-top:4px"><a href="${esc(p.qbInvoiceUrl)}" target="_blank" style="font-size:12px">📄 QB invoice ↗</a></div>`
                  : (p.paymentRequestedAt && S.quickbooksConnected ? `<div style="margin-top:4px"><button class="btn small secondary" onclick="phaseQbInvoice('${c.id}','${p.key}')">＋ QuickBooks invoice</button></div>` : ''))
              : ''}</td>
          <td class="right">${p.status === 'active' ? `<button class="btn small green" onclick="completePhase('${c.id}','${p.key}')">✓ Complete Phase</button>` : ''}</td>
        </tr>`;
      }).join('')}
      </tbody></table>
      <p class="muted">Completing a phase automatically: activates the next phase, emails all employees, posts a dashboard alert, and emails the client the next draw's payment request.</p>
    </div>`;
}
window.sendContract = async function (id) {
  try {
    const r = await api('POST', `/api/clients/${id}/contract/send`);
    await reload(); route();
    toast(r.email.status === 'sent' ? 'Contract emailed to client' : 'Contract generated; email logged (Gmail not configured)');
  } catch (e) { toast(e.message, true); }
};
window.sendEstimate = async function (id) {
  try {
    const r = await api('POST', `/api/clients/${id}/estimate/send`);
    await reload(); route();
    toast(r.email.status === 'sent' ? 'Estimate emailed to client (copy to office)' : 'Estimate generated; email logged (Gmail not configured)');
  } catch (e) { toast(e.message, true); }
};
window.markSigned = async function (id) {
  if (!confirm('Mark contract as signed? This locks specs and pricing.')) return;
  try {
    const dep = ($('#depMethod').value || '');
    const fd = new FormData();
    fd.append('method', $('#signMethod').value);
    fd.append('depositMethod', dep);
    if ($('#signDate') && $('#signDate').value) fd.append('signedAt', $('#signDate').value);
    if (dep && $('#depDate') && $('#depDate').value) fd.append('depositReceivedAt', $('#depDate').value);
    const pdf = $('#signPdf') && $('#signPdf').files[0];
    if (pdf) fd.append('signedPdf', pdf);
    const r = await api('POST', `/api/clients/${id}/contract/mark-signed`, fd);
    await reload(); route();
    toast('Contract signed — Design phase started' + (r.quickbooksError ? ' (QuickBooks error: ' + r.quickbooksError + ')' : ''));
  } catch (e) { toast(e.message, true); }
};
// Attach the actual signed PDF after a contract was already marked signed. Reuses
// the files route with the out-of-band 'Signed Contract' category the contract
// card's "View Signed PDF" button looks for.
window.attachSignedPdf = async function (id) {
  const el = document.getElementById('signPdfLate');
  const pdf = el && el.files[0];
  if (!pdf) { toast('Choose a PDF first', true); return; }
  try {
    const fd = new FormData();
    fd.append('category', 'Signed Contract');
    fd.append('files', pdf);
    await api('POST', `/api/clients/${id}/files`, fd);
    await reload(); route();
    toast('Signed PDF attached');
  } catch (e) { toast(e.message, true); }
};
/* ---------- Shared "which QuickBooks Project?" step ----------
   Every create-invoice dialog opens with this block. It defaults to whatever the
   job is already pointed at; choosing a different Project re-points the job just
   before the invoice is created, so the draws and change orders that follow roll
   up under the same one. */
function qbProjectPickerHTML(c) {
  if (!S.quickbooksConnected || c.testMode) return '';
  const cur = c.quickbooks.qbCustomerName;
  const curLabel = cur ? esc(cur) : 'new customer (' + esc(c.name) + ')';
  // Once the estimate exists the customer is locked — the progress invoices drawn
  // against it have to stay with it — so show where it bills instead of a picker.
  if (c.quickbooks.estimateId) {
    return `<p class="muted" style="font-size:12px;margin:10px 0 0">Bills under <b>${curLabel}</b> — locked to the existing QuickBooks estimate.</p>`;
  }
  return `<div class="fld" style="display:block;margin-top:12px">
    <b>QuickBooks Project</b>
    <p class="muted" style="font-weight:400;font-size:12px;margin:2px 0 6px">This invoice — and every draw after it — bills under this Project.</p>
    <select class="input" id="qbPickSel" style="margin-bottom:6px">
      <option value="__keep__">Keep: ${curLabel}</option>
      <option value="">Create a new customer named "${esc(c.name)}"</option>
    </select>
    <div class="row" style="align-items:center;gap:8px">
      <button type="button" class="btn secondary small" onclick="loadQbPickerProjects()">↻ Reload Projects</button>
      <input class="input grow" id="qbPickRef" placeholder="…or paste Project name / ID">
    </div>
  </div>`;
}
// Load the account's Projects into the picker, keeping the two fixed choices on top.
window.loadQbPickerProjects = async function () {
  const sel = document.getElementById('qbPickSel');
  if (!sel) return;
  const fixed = Array.from(sel.options).slice(0, 2).map(o => o.outerHTML).join('');
  sel.innerHTML = fixed + '<option disabled>Loading…</option>';
  try {
    const r = await api('GET', '/api/quickbooks/projects');
    const list = r.projects || [];
    sel.innerHTML = fixed + (list.length
      ? list.map(p => `<option value="${p.id}">${esc(p.name || '')}</option>`).join('')
      : '<option disabled>No Projects found — paste a name/ID below</option>');
  } catch (e) { sel.innerHTML = fixed; toast(e.message, true); }
};
// Body fields for the create call: {} keeps the job's current Project, otherwise
// qbCustomerId carries the new choice ('' meaning "make a new customer").
function qbProjectChoice() {
  const ref = ((document.getElementById('qbPickRef') || {}).value || '').trim();
  if (ref) return { qbCustomerId: ref };
  const sel = document.getElementById('qbPickSel');
  if (!sel || sel.value === '__keep__') return {};
  return { qbCustomerId: sel.value };
}
// Who QuickBooks will email this invoice to — the client plus any invoice-only copies.
function billingRecipientsNote(c) {
  const cc = (c.billingEmails || []).filter(Boolean);
  return `<p class="muted" style="font-size:12px;margin:8px 0 0">Emails ${esc(c.email || 'the client')}${cc.length ? ' and copies ' + cc.map(esc).join(', ') : ''}. <a href="#" onclick="closeModal();editClientInfo('${c.id}');return false;">Edit recipients</a></p>`;
}

window.createQbInvoice = function (id) {
  const c = client(id);
  modal(`<h2>Create Master Invoice</h2>
    <p class="muted">One QuickBooks invoice for the full contract total (${money(c._quote)}); phase draws are partial payments against it.</p>
    ${qbProjectPickerHTML(c)}
    ${billingRecipientsNote(c)}
    <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:14px">
      <button class="btn secondary" onclick="closeModal()">Cancel</button>
      <button class="btn" onclick="confirmCreateQbInvoice('${id}')">Create Invoice</button>
    </div>`, () => loadQbPickerProjects());
};
window.confirmCreateQbInvoice = async function (id) {
  try {
    await api('POST', `/api/clients/${id}/quickbooks/create-invoice`, qbProjectChoice());
    await reload(); closeModal(); route();
    toast('QuickBooks customer and master invoice created successfully');
  } catch (e) { toast(e.message, true); }
};
window.createQbEstimate = function (id) {
  const c = client(id);
  modal(`<h2>Create QuickBooks Estimate</h2>
    <p class="muted">Puts the full contract total (${money(c._quote)}) on a QuickBooks estimate. Each phase draw is then billed as a progress invoice against it.</p>
    ${qbProjectPickerHTML(c)}
    <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:14px">
      <button class="btn secondary" onclick="closeModal()">Cancel</button>
      <button class="btn" onclick="confirmCreateQbEstimate('${id}')">Create Estimate</button>
    </div>`, () => loadQbPickerProjects());
};
window.confirmCreateQbEstimate = async function (id) {
  try {
    await api('POST', `/api/clients/${id}/quickbooks/create-estimate`, qbProjectChoice());
    await reload(); closeModal(); route();
    toast('QuickBooks estimate created — phase draws will invoice against it');
  } catch (e) { toast(e.message, true); }
};
window.loadQbProjects = async function (id) {
  const sel = document.getElementById('qbProjSel_' + id);
  if (!sel) return;
  sel.innerHTML = '<option value="">Loading…</option>';
  try {
    const r = await api('GET', '/api/quickbooks/projects');
    const list = r.projects || [];
    sel.innerHTML = list.length
      ? '<option value="">— Select a Project —</option>' + list.map(p => `<option value="${p.id}">${esc(p.name || '')}</option>`).join('')
      : '<option value="">No Projects found — paste one below</option>';
  } catch (e) { sel.innerHTML = '<option value="">— Load your Projects —</option>'; toast(e.message, true); }
};
window.attachQbProject = async function (id) {
  const sel = document.getElementById('qbProjSel_' + id);
  const ref = document.getElementById('qbProjRef_' + id);
  const customerId = (sel && sel.value) || '';
  const paste = ((ref && ref.value) || '').trim();
  if (!customerId && !paste) { toast('Pick a Project or paste its name/ID', true); return; }
  try {
    const r = await api('POST', `/api/clients/${id}/quickbooks/attach-project`, customerId ? { customerId } : { ref: paste });
    await reload(); route();
    toast(r.attached ? ('Attached to ' + r.attached.name) : 'Attached');
  } catch (e) { toast(e.message, true); }
};
window.moveQbProject = async function (id) {
  const sel = document.getElementById('qbProjSel_' + id);
  const ref = document.getElementById('qbProjRef_' + id);
  const customerId = (sel && sel.value) || '';
  const paste = ((ref && ref.value) || '').trim();
  if (!customerId && !paste) { toast('Pick a Project or paste its name/ID', true); return; }
  const name = customerId ? sel.options[sel.selectedIndex].text : paste;
  if (!confirm(`Move this job's QuickBooks estimate and invoices to "${name}"?\n\nFuture phase draws will bill to it too. Anything QuickBooks won't move (e.g. an invoice with a payment applied) is listed in an alert to fix by hand.`)) return;
  try {
    const r = await api('POST', `/api/clients/${id}/quickbooks/move-to-project`, customerId ? { customerId } : { ref: paste });
    await reload(); route();
    toast(r.failed && r.failed.length
      ? `Moved ${r.moved.length}; ${r.failed.length} not moved — see alerts`
      : `Moved to ${r.attached.name}${r.moved.length ? ' (' + r.moved.join(', ') + ')' : ''}`, !!(r.failed && r.failed.length));
  } catch (e) { toast(e.message, true); }
};
window.detachQbProject = async function (id) {
  try {
    await api('POST', `/api/clients/${id}/quickbooks/attach-project`, {});
    await reload(); route();
    toast('Reverted to a new QuickBooks customer');
  } catch (e) { toast(e.message, true); }
};
window.closeQbEstimate = async function (id) {
  if (!confirm('Close this estimate in QuickBooks?\n\nIt stays on file as the record of the signed contract, but stops showing as an open quote for the full amount. No invoice, payment or balance is affected — estimates are non-posting.')) return;
  try {
    await api('POST', `/api/clients/${id}/quickbooks/close-estimate`);
    await reload(); route();
    toast('Estimate closed in QuickBooks');
  } catch (e) { toast(e.message, true); }
};
window.linkQbInvoice = async function (id) {
  const el = document.getElementById('qbLink_' + id);
  const ref = ((el && el.value) || '').trim();
  if (!ref) { toast('Enter the QuickBooks invoice number or ID', true); return; }
  try {
    const r = await api('POST', `/api/clients/${id}/quickbooks/link-invoice`, { invoice: ref });
    await reload(); route();
    toast('Linked QuickBooks invoice' + (r && r.invoice && r.invoice.docNumber ? ' #' + r.invoice.docNumber : ''));
  } catch (e) { toast(e.message, true); }
};
window.sendViaDocuseal = async function (id) {
  try {
    toast('Preparing contract for in-portal signing…');
    await api('POST', `/api/clients/${id}/contract/docuseal-send`);
    await reload(); route();
    toast('Ready — the client can now sign from their portal');
  } catch (e) { toast(e.message, true); }
};
window.checkDocusealStatus = async function (id) {
  try {
    const r = await api('POST', `/api/clients/${id}/contract/docuseal-status`);
    await reload(); route();
    toast(r.status === 'completed' ? 'Signed! Design phase started' : 'Status: ' + r.status);
  } catch (e) { toast(e.message, true); }
};
window.completePhase = async function (id, key) {
  if (!confirm('Mark this phase complete? The next phase will activate and notifications will go out.')) return;
  try { await api('POST', `/api/clients/${id}/phases/${key}/complete`); await reload(); route(); toast('Phase completed — team & client notified'); }
  catch (e) { toast(e.message, true); }
};
window.payReceived = function (id, key) {
  modal(`<h2>Payment received</h2>
    <label class="fld">Method<select id="payM"><option>QuickBooks ACH</option><option>QuickBooks card</option><option>check</option><option>cash</option></select></label>
    <div style="display:flex;gap:10px;justify-content:flex-end"><button class="btn secondary" onclick="closeModal()">Cancel</button>
    <button class="btn green" onclick="payReceived2('${id}','${key}')">Record</button></div>`);
};
window.payReceived2 = async function (id, key) {
  await api('POST', `/api/clients/${id}/phases/${key}/payment-received`, { method: $('#payM').value });
  await reload(); closeModal(); route(); toast('Payment recorded');
};
window.requestPay = function (id, key) {
  const c = client(id);
  const p = c.phases.find(p => p.key === key);
  modal(`<h2>Send payment request</h2>
    <p>Emails ${esc(c.name)} the ${p.drawPct}% draw request (${money(c._quote * p.drawPct / 100)}) with a secure pay button.</p>
    <label class="fld">QuickBooks payment link (paste, or leave blank to use the invoice link)<input type="text" id="payLink" value="${esc(p.paymentLink || '')}" placeholder="https://connect.intuit.com/pay/..."></label>
    <div style="display:flex;gap:10px;justify-content:flex-end"><button class="btn secondary" onclick="closeModal()">Cancel</button>
    <button class="btn" onclick="requestPay2('${id}','${key}')">📧 Send</button></div>`);
};
window.requestPay2 = async function (id, key) {
  try {
    const r = await api('POST', `/api/clients/${id}/phases/${key}/request-payment`, { paymentLink: $('#payLink').value });
    await reload(); closeModal(); route();
    toast(r.email && r.email.status === 'sent' ? 'Payment request sent' : 'Logged (Gmail not configured)');
  } catch (e) { toast(e.message, true); }
};
// Give a requested-but-uninvoiced draw its QuickBooks invoice (none was created, or
// it was deleted in QuickBooks): link one that exists, or create one. No email
// unless ticked.
window.phaseQbInvoice = function (id, key) {
  const c = client(id);
  const p = c.phases.find(p => p.key === key);
  const billsTo = c.quickbooks.qbCustomerName || `customer "${c.name}"`;
  modal(`<h2>QuickBooks invoice — ${esc(p.name)} draw</h2>
    <p>${p.drawPct}% draw · <b>${money(c._quote * p.drawPct / 100)}</b> · bills to <b>${esc(billsTo)}</b>${c.quickbooks.qbCustomerName ? '' : ' <span class="muted">(no Project attached — attach one on the Contract tab first if it belongs under a Project)</span>'}</p>
    <div class="banner info" style="font-size:13px">Was it already paid? Use <b>Mark received</b> instead — don't bill it again.</div>
    <label class="fld">Already re-created it in QuickBooks? Invoice #<input id="pqInv" placeholder="leave blank to create a new invoice"></label>
    <label style="display:flex;gap:8px;align-items:center;margin:8px 0"><input type="checkbox" id="pqEmail"> Email the client a payment request with the new pay link</label>
    <div style="display:flex;gap:10px;justify-content:flex-end"><button class="btn secondary" onclick="closeModal()">Cancel</button>
    <button class="btn" onclick="phaseQbInvoice2('${id}','${key}')">Save</button></div>`);
};
window.phaseQbInvoice2 = async function (id, key) {
  const invoice = $('#pqInv').value.trim(), email = $('#pqEmail').checked;
  try {
    await api('POST', `/api/clients/${id}/phases/${key}/qb-invoice`, { invoice, email });
    await reload(); closeModal(); route();
    toast((invoice ? 'Invoice linked' : 'QuickBooks invoice created') + (email ? ' — client emailed' : ''));
  } catch (e) { toast(e.message, true); }
};
window.setPhaseDue = async function (id, key, val) {
  const c = client(id);
  await api('PUT', '/api/clients/' + id, { phases: c.phases.map(p => p.key === key ? { ...p, dueDate: val } : p) });
  await reload(); toast('Due date saved');
};
window.setPhaseTime = async function (id, key, val) {
  const c = client(id);
  await api('PUT', '/api/clients/' + id, { phases: c.phases.map(p => p.key === key ? { ...p, time: val } : p) });
  await reload(); toast('Proposed timeline saved');
};
window.saveSelections = async function (id) {
  try {
    await api('PUT', `/api/clients/${id}/selections`, {
      plasterColor: ($('#selPlaster') || {}).value || '',
      waterlineTile: ($('#selTile') || {}).value || '',
      coping: ($('#selCoping') || {}).value || '',
    });
    await reload(); toast('Selections saved');
  } catch (e) { toast(e.message, true); }
};
window.adjustHaul = async function (id, type, delta) {
  const c = client(id);
  const h = c.hauls || { triAxle: 0, gravel: 0 };
  try {
    await api('PUT', `/api/clients/${id}/hauls`, { [type]: Math.max(0, (h[type] || 0) + delta) });
    await reload(); route();
  } catch (e) { toast(e.message, true); }
};
window.createHaulCO = async function (id, type) {
  const c = client(id);
  const h = c.hauls || { triAxle: 0, gravel: 0 };
  const isTriAxle = type === 'triAxle';
  const over = Math.max(0, (h[type] || 0) - 5);
  if (over === 0) return;
  const rateInput = isTriAxle ? $('#haulRateTriAxle') : $('#haulRateGravel');
  const defaultRate = ((S.settings.haulRates || {})[type]) || (isTriAxle ? 500 : 1000);
  const rate = rateInput ? (Number(rateInput.value) || defaultRate) : defaultRate;
  const desc = isTriAxle
    ? `Tri-axle haul-off overage: ${over} extra truck(s) at ${money(rate)} each`
    : `Gravel load overage: ${over} extra load(s) at ${money(rate)} each`;
  const amount = over * rate;
  if (!confirm(`Create change order for ${over} extra ${isTriAxle ? 'haul-off truck(s)' : 'gravel load(s)'} = ${money(amount)}?`)) return;
  try {
    await api('POST', `/api/clients/${id}/change-orders`, { description: desc, value: amount });
    await reload(); route();
    toast('Change order sent to the client for approval on their portal');
  } catch (e) { toast(e.message, true); }
};

/* ---------- Tasks tab (per client) ---------- */
function tTasks(c) {
  const today = new Date().toISOString().slice(0, 10);
  const tasks = S.tasks.filter(t => t.clientId === c.id).sort((a, b) => (a.status === 'done') - (b.status === 'done') || String(a.dueDate || '9999').localeCompare(String(b.dueDate || '9999')));
  const open = tasks.filter(t => t.status !== 'done').length;
  $('#tabBody').innerHTML = `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">
        <h2 style="margin:0">Tasks for ${esc(c.address)} <span class="muted" style="font-weight:500">(${open} open)</span></h2>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn secondary" onclick="openEvent('${c.id}')">📅 Add Event</button>
          <button class="btn" onclick="addTask('${c.id}')">＋ Assign Task</button>
        </div>
      </div>
      <p class="muted">Phase-workflow tasks appear here automatically when each phase starts (tagged <span class="chip phase">auto</span>). Templates are editable in <a href="#/settings">Settings</a>.</p>
      <table class="tbl"><thead><tr><th>Task</th><th>Assigned To</th><th>Due</th><th>Status</th><th></th></tr></thead><tbody>
      ${tasks.map(t => {
        const emp = S.employees.find(e => e.id === t.employeeId);
        const overdue = t.status !== 'done' && t.dueDate && t.dueDate < today;
        return `<tr style="${t.status === 'done' ? 'opacity:.55' : ''}">
          <td><b>${esc(t.title)}</b>${t.source === 'auto' ? ' <span class="chip phase" title="Created automatically when the phase started">auto</span>' : ''}${t.details ? `<div class="muted">${esc(t.details)}</div>` : ''}</td>
          <td>${emp ? esc(emp.name) : '<i class="muted">unassigned</i>'}</td>
          <td style="${overdue ? 'color:var(--red);font-weight:700' : ''}">${fmtDate(t.dueDate)}${overdue ? ' ⚠' : ''}</td>
          <td>${t.status === 'done' ? '✅ Done' : '<span class="chip prospect">Open</span>'}</td>
          <td class="right" style="white-space:nowrap">
            ${t.status !== 'done' ? `<button class="btn small green" onclick="taskDone('${t.id}')">✓ Done</button>
            <button class="btn small secondary" onclick="taskRemind('${t.id}')">📧 Remind</button>` : ''}
            <button class="btn danger small" onclick="taskDel('${t.id}')">✕</button></td>
        </tr>`;
      }).join('') || '<tr><td colspan="5" class="muted">No tasks for this project yet — tasks appear automatically as phases start, or assign one now.</td></tr>'}
      </tbody></table>
    </div>`;
}

/* ---------- Overview tab + optional modules (Site Excavation / Landscaping) ---------- */
const MODULE_META = {
  siteExcavation: { label: 'Site Excavation', emoji: '🏗' },
  landscaping: { label: 'Landscaping', emoji: '🌳' },
};
const moduleSum = m => (m && m.items || []).reduce((a, i) => a + (Number(i.price) || 0), 0);
const modStatusChip = st => st === 'active'
  ? '<span class="chip phase">In progress</span>'
  : st === 'complete' ? '<span class="chip completed">✅ Done</span>' : '<span class="chip prospect">Not started</span>';

// The project homepage: which components are in play (Site Excavation → Pool →
// Landscaping), each with pricing and the current step. Include toggles live here.
function tOverview(c) {
  const se = c.siteExcavation || {}, ls = c.landscaping || {};
  // Full Pool Specs summary (every populated field, no pricing), computed server-side
  // in _specsSummary so the Overview, client portal, and Employee View all match.
  const sizeRows = c._specsSummary || [];
  const sizeSummary = `
    <div style="margin-top:10px;display:grid;grid-template-columns:auto 1fr;gap:4px 16px;font-size:13px;max-width:560px">
      ${sizeRows.map(([k, v]) => `<div class="muted">${esc(k)}</div><div style="font-weight:600;white-space:pre-line">${esc(v)}</div>`).join('')}
    </div>
    ${!sizeRows.length ? `<p class="muted" style="margin:8px 0 0;font-size:12px">No specs entered yet — add them on <a href="#/client/${c.id}/specs">Pool Specs</a>.</p>` : ''}`;
  const poolQuote = Number(c._quote) || 0;
  const seTotal = moduleSum(se), lsTotal = moduleSum(ls);
  const grand = poolQuote + (se.included ? seTotal : 0) + (ls.included ? lsTotal : 0);
  const cur = c._currentPhase;
  // Which overall stage is live: site excavation, the pool build, or landscaping.
  const stage = se.status === 'active' ? 'site' : ls.status === 'active' ? 'land' : (cur ? 'pool' : (c.status === 'completed' ? 'done' : 'pool'));
  const stepPill = (on, label, sub) => `
    <div style="flex:1;min-width:130px;text-align:center;padding:10px 8px;border-radius:10px;border:2px solid ${on ? 'var(--blue-mid)' : 'var(--line,#e3e8ee)'};background:${on ? 'var(--blue-soft)' : '#fff'}">
      <div style="font-weight:700;color:${on ? 'var(--blue-dark)' : 'var(--mid)'}">${label}</div>
      ${sub ? `<div class="muted" style="font-size:12px;margin-top:2px">${sub}</div>` : ''}
    </div>`;
  const moduleCard = (key) => {
    const m = c[key] || {}, meta = MODULE_META[key], total = moduleSum(m);
    return `<div class="card">
      <div class="row" style="justify-content:space-between;align-items:center">
        <h2 style="margin:0">${meta.emoji} ${meta.label}</h2>
        <label class="check" style="margin:0"><input type="checkbox" ${m.included ? 'checked' : ''} onchange="toggleModule('${c.id}','${key}',this.checked)"> Include in this project</label>
      </div>
      ${m.included ? `
        <div class="row" style="justify-content:space-between;align-items:center;margin-top:8px">
          <div>${modStatusChip(m.status)} <span class="muted" style="margin-left:6px">Subtotal</span> <b>${money(total)}</b></div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <a class="btn secondary small" href="#/client/${c.id}/${key}">✏️ Edit details & pricing</a>
            ${m.status === 'pending' ? `<button class="btn small green" onclick="moduleStart('${c.id}','${key}')">▶ Start stage</button>` : ''}
            ${m.status === 'active' ? `<button class="btn small" onclick="moduleComplete('${c.id}','${key}')">✓ Mark complete</button>` : ''}
          </div>
        </div>`
      : '<p class="muted" style="margin:8px 0 0">Not included. Toggle on to add pricing and show this stage to the client.</p>'}
    </div>`;
  };
  $('#tabBody').innerHTML = `
    <div class="card" style="display:flex;justify-content:space-between;align-items:center;background:var(--blue-soft);flex-wrap:wrap;gap:8px">
      <h2 style="margin:0">Project Total</h2>
      <span class="total-line">${money(grand)}</span>
    </div>
    <div class="card" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">
      <div>
        <h2 style="margin:0 0 2px">📐 Plans Spec Sheet</h2>
        <p class="muted" style="margin:0;font-size:12px">Scope of work &amp; pool specs for your plans/permit designer — no pricing, photos, or disclosures.</p>
      </div>
      <a class="btn secondary" href="/api/clients/${c.id}/plans.pdf" target="_blank">⬇ Download Plans Spec Sheet</a>
    </div>
    <div class="card">
      <h2 style="margin:0 0 10px">Where we are</h2>
      <div class="row" style="gap:10px;align-items:stretch">
        ${se.included ? stepPill(stage === 'site', '🏗 Site Excavation', modStatusChip(se.status).replace(/<[^>]+>/g, '')) : ''}
        ${stepPill(stage === 'pool', '🏊 Pool', cur ? esc(cur.name) : (c.status === 'completed' ? 'Complete' : 'Not started'))}
        ${ls.included ? stepPill(stage === 'land', '🌳 Landscaping', modStatusChip(ls.status).replace(/<[^>]+>/g, '')) : ''}
      </div>
      ${!se.included && !ls.included ? '<p class="muted" style="margin:10px 0 0">Pool only. Turn on Site Excavation or Landscaping below to add those stages.</p>' : ''}
    </div>
    <div class="card">
      <div class="row" style="justify-content:space-between;align-items:center">
        <h2 style="margin:0">✅ Project Checklist</h2>
        <button class="btn small" onclick="checklistSave('${c.id}')">💾 Save Checklist</button>
      </div>
      <p class="muted" style="margin:4px 0 8px;font-size:12px">Team milestones for this project — also shown (read-only) on the Employee View.</p>
      <div id="checklist">${(c.checklist || []).map(checklistRow).join('')}</div>
      <button class="btn secondary small" onclick="checklistAdd()">＋ Add item</button>
    </div>
    <div class="card">
      <div class="row" style="justify-content:space-between;align-items:center">
        <h2 style="margin:0">📇 Contacts</h2>
        <button class="btn small" onclick="saveContacts('${c.id}')">💾 Save Contacts</button>
      </div>
      <p class="muted" style="margin:4px 0 8px;font-size:12px">Team-only — name, phone, and email for the people on this project.</p>
      <div class="row">
        <label class="fld grow">Builder<textarea id="ct_builder" placeholder="Name · phone · email">${esc((c.contacts || {}).builder)}</textarea></label>
        <label class="fld grow">Contractor<textarea id="ct_contractor" placeholder="Name · phone · email">${esc((c.contacts || {}).contractor)}</textarea></label>
        <label class="fld grow">Other<textarea id="ct_other" placeholder="Name · role · phone · email">${esc((c.contacts || {}).other)}</textarea></label>
      </div>
    </div>
    ${moduleCard('siteExcavation')}
    <div class="card">
      <div class="row" style="justify-content:space-between;align-items:center">
        <h2 style="margin:0">🏊 Pool</h2>
        <div>${cur ? `<span class="chip phase">${esc(cur.name)}</span>` : c.status === 'completed' ? '🏁 Done' : '<span class="chip prospect">Not started</span>'} <span class="muted" style="margin-left:6px">Quote</span> <b>${money(poolQuote)}</b></div>
      </div>
      ${sizeSummary}
      <p class="muted" style="margin:10px 0 0">Sizes and pricing come from <a href="#/client/${c.id}/specs">Pool Specs</a>; build phases are on <a href="#/client/${c.id}/contract">Contract & Phases</a>.</p>
    </div>
    ${moduleCard('landscaping')}`;
}

// One editable row of the project checklist (Overview tab).
function checklistRow(it) {
  it = it || { id: '', label: '', done: false, completedAt: null };
  return `<div class="row" data-chk data-id="${esc(it.id || '')}" style="align-items:center;margin-bottom:6px">
    <label class="check" style="margin:0"><input type="checkbox" class="chk-done" ${it.done ? 'checked' : ''}></label>
    <input class="input grow chk-label" value="${esc(it.label || '')}" placeholder="e.g. Final inspection scheduled">
    ${it.done && it.completedAt ? `<span class="muted" style="font-size:12px;white-space:nowrap">✓ ${fmtDate(it.completedAt)}</span>` : ''}
    <button class="btn danger small" onclick="this.closest('[data-chk]').remove()">✕</button>
  </div>`;
}
window.checklistAdd = function () {
  $('#checklist').insertAdjacentHTML('beforeend', checklistRow());
};
window.checklistSave = async function (id) {
  const checklist = [...document.querySelectorAll('[data-chk]')].map(r => ({
    id: r.getAttribute('data-id') || null,
    label: r.querySelector('.chk-label').value,
    done: r.querySelector('.chk-done').checked,
  })).filter(it => it.label.trim());
  try {
    await api('PUT', `/api/clients/${id}/checklist`, { checklist });
    await reload(); toast('Checklist saved'); route();
  } catch (e) { toast(e.message, true); }
};

// Site Excavation / Landscaping tab: details + priced line items (add/remove).
// The include toggle lives on the Overview tab; here we just show its state.
const moduleItemRow = it => {
  it = it || {};
  return `<div class="row" data-moditem style="align-items:flex-end">
    <label class="fld grow">Item<input type="text" class="mi-label" value="${esc(it.label)}" placeholder="e.g. Rock removal"></label>
    <label class="fld grow">Details<input type="text" class="mi-value" value="${esc(it.value)}"></label>
    <label class="fld" style="max-width:160px">Price ($)<input type="number" step="0.01" min="0" class="mi-price" value="${it.price || ''}" oninput="moduleRecalc()"></label>
    <button class="btn danger small" style="margin-bottom:12px" onclick="this.closest('[data-moditem]').remove();moduleRecalc()">✕</button>
  </div>`;
};
function tModule(c, key) {
  const m = c[key] || {}, meta = MODULE_META[key];
  const items = m.items || [];
  // Site Excavation can pull its costs from a linked Dirtworks Ledger job.
  const dwCount = (c.costs.items || []).filter(it => it.source === 'dirtworks').length;
  const dwConfigured = !!(S.settings.dirtworks && S.settings.dirtworks.exportToken);
  const dwCard = key !== 'siteExcavation' ? '' : `
    <div class="card">
      <h3 style="margin:0 0 6px">🔗 Dirtworks Ledger</h3>
      ${dwConfigured ? `
        <p class="muted" style="margin:0 0 10px">Link a Dirtworks job and pull its expenses in as Site Excavation costs (on the Costs tab, tagged 🏗 Site Excavation). Re-pulling refreshes them.</p>
        <div class="row" style="align-items:flex-end">
          <label class="fld grow">Dirtworks job
            <select id="dwJobSelect" class="input">
              <option value="${esc(m.dirtworksJobId || '')}">${m.dirtworksJobName ? esc(m.dirtworksJobName) : (m.dirtworksJobId ? 'Saved job ' + esc(m.dirtworksJobId) : '— none linked —')}</option>
            </select>
          </label>
          <button class="btn secondary small" style="margin-bottom:12px" onclick="dwLoadJobs()">Load jobs</button>
          <button class="btn small" style="margin-bottom:12px" onclick="dwPull('${c.id}')">⬇ Pull expenses</button>
        </div>
        ${m.dirtworksPulledAt ? `<p class="muted" style="font-size:12px;margin:0">Last pulled ${fmtDateTime(m.dirtworksPulledAt)} · ${dwCount} line(s) from Dirtworks.</p>` : '<p class="muted" style="font-size:12px;margin:0">Not pulled yet. Click <b>Load jobs</b>, pick the matching job, then <b>Pull expenses</b>.</p>'}`
      : `<p class="muted" style="margin:0">Not configured. Add your Dirtworks URL and export token in <a href="#/settings">Settings</a> to link a job here.</p>`}
    </div>`;
  // Landscaping shows any files uploaded under the "Landscape Plans" category.
  const planFiles = key !== 'landscaping' ? [] : (c.files || []).filter(f => f.category === 'Landscape Plans');
  const plansCard = key !== 'landscaping' ? '' : `
    <div class="card">
      <div class="row" style="justify-content:space-between;align-items:center">
        <h3 style="margin:0">🗺 Landscape Plans</h3>
        <a class="btn secondary small" href="#/client/${c.id}/files">⬆ Upload on Files tab</a>
      </div>
      ${planFiles.length ? `<div class="row" style="flex-wrap:wrap;gap:12px;margin-top:10px">${planFiles.map(f => {
        const src = `/uploads/${c.id}/${encodeURIComponent(f.storedName)}`;
        const thumb = IMG_RE.test(f.originalName)
          ? `<img src="${src}" alt="" loading="lazy" title="Click to preview" onclick="previewImg('${c.id}','${f.id}')" style="height:90px;width:120px;object-fit:cover;border-radius:8px;border:1px solid var(--blue-soft);cursor:pointer">`
          : `<span style="height:90px;width:120px;display:flex;align-items:center;justify-content:center;border-radius:8px;border:1px solid var(--blue-soft);background:var(--blue-pale)">📄</span>`;
        return `<div style="width:120px">
          ${thumb}
          <div style="font-size:12px;font-weight:600;margin-top:4px;word-break:break-word">${esc(f.originalName)}</div>
          <a class="btn secondary small" style="margin-top:4px" href="/api/clients/${c.id}/files/${f.id}/download">⬇ Download</a>
        </div>`;
      }).join('')}</div>`
      : `<p class="muted" style="margin:10px 0 0">No landscape plans uploaded yet. Upload files under the <b>Landscape Plans</b> category on the <a href="#/client/${c.id}/files">Files</a> tab and they'll appear here.</p>`}
    </div>`;
  $('#tabBody').innerHTML = `
    <div class="card">
      <div class="row" style="justify-content:space-between;align-items:center">
        <h2 style="margin:0">${meta.emoji} ${meta.label}</h2>
        <div>${modStatusChip(m.status)} ${m.included ? '<span class="chip active" style="margin-left:6px">Included</span>' : ''}</div>
      </div>
      ${!m.included ? `<div class="banner info" style="margin-top:10px">Not included on this project yet. <a href="#/client/${c.id}/overview">Enable it on the Overview tab</a> to count its pricing and show the stage to the client. You can still enter details and pricing below.</div>` : ''}
      <div class="row" style="margin-top:8px">
        <label class="fld grow">Details<textarea id="mod_details" placeholder="Scope notes for ${meta.label.toLowerCase()}…">${esc(m.details)}</textarea></label>
      </div>
      <h3 style="margin:12px 0 4px">Priced line items</h3>
      <div id="mod_items">${items.map(moduleItemRow).join('')}</div>
      <button class="btn secondary small" onclick="addModuleItemRow()">＋ Add priced item</button>
      <div class="row" style="justify-content:space-between;align-items:center;margin-top:12px">
        <span class="muted">Subtotal: <b id="modSubtotal">${money(moduleSum(m))}</b></span>
        <button class="btn" onclick="saveModule('${c.id}','${key}')">💾 Save ${meta.label}</button>
      </div>
    </div>
    <div class="card">
      <h3 style="margin:0 0 6px">Stage progress</h3>
      <p class="muted" style="margin:0 0 10px">Starting the stage spawns its task list and shows it to the client. Draws/invoicing are unaffected.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        ${modStatusChip(m.status)}
        ${m.included && m.status === 'pending' ? `<button class="btn small green" onclick="moduleStart('${c.id}','${key}')">▶ Start stage</button>` : ''}
        ${m.status === 'active' ? `<button class="btn small" onclick="moduleComplete('${c.id}','${key}')">✓ Mark complete</button>` : ''}
        ${m.status !== 'pending' ? `<button class="btn secondary small" onclick="moduleReset('${c.id}','${key}')">↺ Reset stage</button>` : ''}
      </div>
    </div>
    ${plansCard}
    ${dwCard}`;
}
window.moduleReset = async function (id, key) {
  if (!confirm('Reset this stage back to Not started? Its auto-generated tasks are removed; details and pricing are kept.')) return;
  try {
    const r = await api('POST', `/api/clients/${id}/modules/${key}/reset`, {});
    await reload(); route();
    toast(MODULE_META[key].label + ' stage reset' + (r.removed ? ` · ${r.removed} task(s) removed` : ''));
  } catch (e) { toast(e.message, true); }
};
window.dwLoadJobs = async function () {
  const sel = document.getElementById('dwJobSelect'); if (!sel) return;
  const cur = sel.value;
  try {
    const r = await api('GET', '/api/dirtworks/jobs');
    const jobs = r.jobs || [];
    sel.innerHTML = '<option value="">— none linked —</option>' + jobs.map(j =>
      `<option value="${esc(j.id)}" ${j.id === cur ? 'selected' : ''}>${esc(j.name)}${j.customer ? ' · ' + esc(j.customer) : ''} (${money(j.spent || 0)})</option>`).join('');
    toast(`${jobs.length} Dirtworks job(s) loaded`);
  } catch (e) { toast(e.message, true); }
};
window.dwPull = async function (id) {
  const sel = document.getElementById('dwJobSelect');
  const jobId = sel ? sel.value : '';
  if (!jobId) return toast('Pick a Dirtworks job first — click “Load jobs”.', true);
  try {
    const r = await api('POST', `/api/clients/${id}/modules/siteExcavation/pull-dirtworks`, { jobId });
    await reload(); route(); toast(`Pulled ${r.added} cost line(s) · ${money(r.total)}`);
  } catch (e) { toast(e.message, true); }
};
window.moduleRecalc = function () {
  const total = [...document.querySelectorAll('.mi-price')].reduce((a, i) => a + (Number(i.value) || 0), 0);
  const el = document.getElementById('modSubtotal'); if (el) el.textContent = money(total);
};
window.addModuleItemRow = function () {
  const el = document.getElementById('mod_items'); if (!el) return;
  el.insertAdjacentHTML('beforeend', moduleItemRow({}));
};
window.toggleModule = async function (id, key, included) {
  const c = client(id);
  const module = Object.assign({}, c[key] || {}, { included: !!included });
  try { await api('PUT', '/api/clients/' + id, { [key]: module }); await reload(); route(); }
  catch (e) { toast(e.message, true); }
};
window.saveModule = async function (id, key) {
  const c = client(id);
  const items = [...document.querySelectorAll('[data-moditem]')]
    .map(r => ({ label: r.querySelector('.mi-label').value, value: r.querySelector('.mi-value').value, price: Number(r.querySelector('.mi-price').value) || 0 }))
    .filter(x => x.label.trim());
  const details = (document.getElementById('mod_details') || {}).value || '';
  const module = Object.assign({}, c[key] || {}, { details, items });
  try { await api('PUT', '/api/clients/' + id, { [key]: module }); await reload(); route(); toast(MODULE_META[key].label + ' saved'); }
  catch (e) { toast(e.message, true); }
};
window.moduleStart = async function (id, key) {
  try { await api('POST', `/api/clients/${id}/modules/${key}/start`, {}); await reload(); route(); toast(MODULE_META[key].label + ' started — tasks created'); }
  catch (e) { toast(e.message, true); }
};
window.moduleComplete = async function (id, key) {
  try { await api('POST', `/api/clients/${id}/modules/${key}/complete`, {}); await reload(); route(); toast(MODULE_META[key].label + ' marked complete'); }
  catch (e) { toast(e.message, true); }
};
window.saveContacts = async function (id) {
  const v = i => { const el = document.getElementById(i); return el ? el.value.trim() : ''; };
  const contacts = { builder: v('ct_builder'), contractor: v('ct_contractor'), other: v('ct_other') };
  try { await api('PUT', '/api/clients/' + id, { contacts }); await reload(); toast('Contacts saved'); }
  catch (e) { toast(e.message, true); }
};

/* ---------- Repair tab ---------- */
function repairItemRow(it) {
  it = it || {};
  return `<div class="row" data-repairitem style="align-items:flex-end">
    <label class="fld grow">What needs repair<input type="text" class="ri-desc" value="${esc(it.description || '')}" placeholder="e.g. Replace pump motor"></label>
    <label class="fld" style="max-width:160px">Est. cost ($)<input type="number" step="0.01" min="0" class="ri-cost" value="${it.cost || ''}" oninput="repairRecalc()"></label>
    <button class="btn danger small" style="margin-bottom:12px" onclick="this.closest('[data-repairitem]').remove();repairRecalc()">✕</button>
  </div>`;
}
function repairInvoiceHTML(c) {
  const r = c.repair || {}, qb = r.qb || {};
  const budget = Number(r.budget) || 0;
  if (qb.invoiceId) {
    return `<h2 style="margin:0 0 8px">Client Invoice</h2>
      <p style="margin:0 0 8px"><span class="chip active">Invoice created</span>${qb.sentAt ? ` · sent ${fmtDate(qb.sentAt)}` : ''}${qb.paidAt ? ` · <b style="color:var(--good,#1f8a4c)">✓ paid ${fmtDate(qb.paidAt)}</b>` : ''}</p>
      <p style="margin:0 0 8px;font-size:20px;font-weight:800;color:var(--blue-dark)">${money(budget)}</p>
      ${qb.payLink ? `<a class="btn small" href="${esc(qb.payLink)}" target="_blank">Open Pay Link ↗</a> ` : ''}
      ${qb.invoiceUrl ? `<a class="btn small secondary" href="${esc(qb.invoiceUrl)}" target="_blank">View in QuickBooks ↗</a>` : ''}
      <div style="margin-top:10px"><button class="btn secondary small" onclick="sendRepairInvoice('${c.id}')">↻ Recreate &amp; Resend</button></div>`;
  }
  if (!S.quickbooksConnected) {
    return `<h2 style="margin:0 0 8px">Client Invoice</h2>
      <p class="muted" style="margin:0 0 8px">QuickBooks isn't connected — paste a payment link to share with the client, or connect it in <a href="#/settings">Settings</a>.</p>
      <label class="fld">Payment link<input type="text" id="rp_paylink" value="${esc(r.paymentLink || '')}" placeholder="https://…"></label>
      <button class="btn small" onclick="saveRepair('${c.id}')">💾 Save link</button>
      ${r.paymentLink ? ` <a class="btn small secondary" href="${esc(r.paymentLink)}" target="_blank">Open ↗</a>` : ''}`;
  }
  return `<h2 style="margin:0 0 8px">Client Invoice</h2>
    <p class="muted" style="margin:0 0 10px">Bill the client for this repair — creates a QuickBooks invoice and emails them a Pay Now link.</p>
    ${c.testMode ? '<p class="muted">🧪 Test job — no invoice is created.</p>'
      : budget > 0 ? `<button class="btn" onclick="sendRepairInvoice('${c.id}')">📧 Create &amp; Send Invoice (${money(budget)})</button>`
      : '<p class="muted">Set a budget and click <b>Save Repair</b> to enable invoicing.</p>'}`;
}
function tRepair(c) {
  const r = c.repair || {};
  const items = r.items || [];
  const itemsTotal = items.reduce((a, x) => a + (Number(x.cost) || 0), 0);
  const isClient = r.responsible !== 'infinity';
  $('#tabBody').innerHTML = `
    <div class="row" style="align-items:flex-start">
      <div class="grow" style="flex:2;min-width:440px">
        <div class="card">
          <div class="chd"><h2 style="margin:0">🔧 Repair Scope</h2>
            <span class="muted" style="font-size:12px">Items total: <b id="repairItemsTotal">${money(itemsTotal)}</b></span></div>
          <p class="muted" style="margin-top:0">What needs to be repaired — one line per item. Costs are optional and roll up as an estimate.</p>
          <div id="repairItems">${items.map(repairItemRow).join('')}</div>
          <button class="btn secondary small" onclick="addRepairItemRow()">＋ Add repair item</button>
        </div>
        <div class="card">
          <h2>Timeline & Budget</h2>
          <div class="row">
            <label class="fld grow">Deadline<input type="date" id="rp_deadline" value="${r.deadline || ''}"></label>
            <label class="fld grow">Budget ($)<input type="number" step="0.01" min="0" id="rp_budget" value="${r.budget || ''}" placeholder="${itemsTotal || ''}"></label>
          </div>
          <label class="fld">Who is responsible for payment?
            <select id="rp_responsible" onchange="repairRespChanged()">
              <option value="client" ${isClient ? 'selected' : ''}>Client responsible — invoice them</option>
              <option value="infinity" ${!isClient ? 'selected' : ''}>Infinity Pools covers it</option>
            </select></label>
          <button class="btn" onclick="saveRepair('${c.id}')">💾 Save Repair</button>
        </div>
      </div>
      <div class="grow" style="flex:1;min-width:300px">
        <div class="card" id="repairInvoiceCard" style="${isClient ? '' : 'display:none'}">${repairInvoiceHTML(c)}</div>
        <div class="card" id="repairInfinityNote" style="background:var(--blue-pale);${isClient ? 'display:none' : ''}">
          <h2 style="margin:0 0 4px">Infinity Pools covers this</h2>
          <p class="muted" style="margin:0">No client invoice — this repair is on us (warranty / goodwill). Track internal costs on the <b>Costs (Internal)</b> tab.</p>
        </div>
      </div>
    </div>`;
}
window.repairRecalc = function () {
  const total = [...document.querySelectorAll('.ri-cost')].reduce((a, i) => a + (Number(i.value) || 0), 0);
  const el = document.getElementById('repairItemsTotal'); if (el) el.textContent = money(total);
  const b = document.getElementById('rp_budget'); if (b && !b.value) b.placeholder = total || '';
};
window.addRepairItemRow = function () {
  const el = document.getElementById('repairItems'); if (el) el.insertAdjacentHTML('beforeend', repairItemRow({}));
};
window.repairRespChanged = function () {
  const client = document.getElementById('rp_responsible').value === 'client';
  const inv = document.getElementById('repairInvoiceCard'), note = document.getElementById('repairInfinityNote');
  if (inv) inv.style.display = client ? '' : 'none';
  if (note) note.style.display = client ? 'none' : '';
};
window.saveRepair = async function (id) {
  const c = client(id);
  const val = i => { const el = document.getElementById(i); return el ? el.value : ''; };
  const items = [...document.querySelectorAll('[data-repairitem]')]
    .map(r => ({ id: 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), description: r.querySelector('.ri-desc').value, cost: Number(r.querySelector('.ri-cost').value) || 0 }))
    .filter(x => x.description.trim());
  const paylinkEl = document.getElementById('rp_paylink');
  const repair = {
    items,
    deadline: val('rp_deadline') || null,
    budget: Number(val('rp_budget')) || 0,
    responsible: val('rp_responsible') || 'client',
    paymentLink: paylinkEl ? paylinkEl.value.trim() : ((c.repair && c.repair.paymentLink) || ''),
    qb: (c.repair && c.repair.qb) || { invoiceId: null, invoiceUrl: null, payLink: null, sentAt: null },
  };
  try { await api('PUT', '/api/clients/' + id, { repair }); await reload(); route(); toast('Repair saved'); }
  catch (e) { toast(e.message, true); }
};
window.sendRepairInvoice = function (id) {
  const c = client(id);
  modal(`<h2>Create &amp; Send Repair Invoice</h2>
    <p class="muted">Creates a QuickBooks invoice for ${money(Number((c.repair || {}).budget) || 0)} and emails a Pay Now link.</p>
    ${qbProjectPickerHTML(c)}
    ${billingRecipientsNote(c)}
    <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:14px">
      <button class="btn secondary" onclick="closeModal()">Cancel</button>
      <button class="btn" onclick="confirmSendRepairInvoice('${id}')">Create &amp; Send</button>
    </div>`, () => loadQbPickerProjects());
};
window.confirmSendRepairInvoice = async function (id) {
  try { await api('POST', `/api/clients/${id}/repair/invoice`, qbProjectChoice()); await reload(); closeModal(); route(); toast('Repair invoice created & sent'); }
  catch (e) { toast(e.message, true); }
};

/* ---------- Change Orders tab ---------- */
function tChanges(c) {
  if (!c.contract.signedAt) {
    $('#tabBody').innerHTML = '<div class="banner info">Change Orders open once the client has signed the contract. Until then, edit Pool Specs and Finance directly.</div>';
    return;
  }
  // Only approved change orders change the contract — the same rule as the
  // server's changeOrderTotal (c._coTotal). Pending, declined and cancelled
  // ones stay on the list but don't count.
  const total = c._coTotal || 0;
  const approvedCount = c.changeOrders.filter(co => (co.status || 'approved') === 'approved').length;
  const pendingCount = c.changeOrders.filter(co => co.status === 'pending').length;
  const hauls = c.hauls || { triAxle: 0, gravel: 0 };
  const defaultRates = S.settings.haulRates || { triAxle: 500, gravel: 1000 };
  const triOver = Math.max(0, hauls.triAxle - 5);
  const gravOver = Math.max(0, hauls.gravel - 5);
  const triOverHtml = triOver > 0
    ? `<span class="chip lost">${triOver} over</span> <button class="btn small" onclick="createHaulCO('${c.id}','triAxle')">Create Change Order</button>`
    : '<span class="chip active" style="font-size:11px">Within limit</span>';
  const gravOverHtml = gravOver > 0
    ? `<span class="chip lost">${gravOver} over</span> <button class="btn small" onclick="createHaulCO('${c.id}','gravel')">Create Change Order</button>`
    : '<span class="chip active" style="font-size:11px">Within limit</span>';
  $('#tabBody').innerHTML = `
    <div class="row" style="margin-bottom:14px">
      <div class="metric"><div class="v">${money(total)}</div><div class="l">Approved Change Orders</div></div>
      <div class="metric"><div class="v">${approvedCount}</div><div class="l">Approved${pendingCount ? ` · ${pendingCount} awaiting client` : ''}</div></div>
      <div class="metric"><div class="v">${money(c._quote + total)}</div><div class="l">Revised Contract Total</div></div>
      <div style="flex:1;display:flex;align-items:center;justify-content:flex-end"><button class="btn secondary" style="margin-right:8px" onclick="restoreCO('${c.id}')">↺ Re-enter a past change order</button><button class="btn" onclick="addCO('${c.id}')">＋ Add Change Order</button></div>
    </div>
    <div class="card" style="max-width:680px;margin-bottom:14px">
      <h2>Haul Tracking</h2>
      <p class="muted" style="margin-top:0">5 tri-axle haul-offs and 5 gravel loads included. Edit the per-unit rates below (pre-filled from Settings) before creating a change order.</p>
      <div class="row" style="margin-bottom:16px">
        <label class="fld grow">Rate per extra haul-off truck ($)<input type="number" id="haulRateTriAxle" min="0" step="25" value="${defaultRates.triAxle}"></label>
        <label class="fld grow">Rate per extra gravel load ($)<input type="number" id="haulRateGravel" min="0" step="25" value="${defaultRates.gravel}"></label>
      </div>
      <div style="display:flex;flex-direction:column;gap:16px">
        <div>
          <b style="display:block;margin-bottom:6px">Tri-Axle Haul-Off</b>
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
            <button class="btn secondary small" onclick="adjustHaul('${c.id}','triAxle',-1)">−</button>
            <span style="font-size:24px;font-weight:700;min-width:32px;text-align:center">${hauls.triAxle}</span>
            <button class="btn secondary small" onclick="adjustHaul('${c.id}','triAxle',1)">＋</button>
            <span class="muted">of 5 included</span>
            ${triOverHtml}
          </div>
        </div>
        <div>
          <b style="display:block;margin-bottom:6px">Gravel Loads</b>
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
            <button class="btn secondary small" onclick="adjustHaul('${c.id}','gravel',-1)">−</button>
            <span style="font-size:24px;font-weight:700;min-width:32px;text-align:center">${hauls.gravel}</span>
            <button class="btn secondary small" onclick="adjustHaul('${c.id}','gravel',1)">＋</button>
            <span class="muted">of 5 included</span>
            ${gravOverHtml}
          </div>
        </div>
      </div>
    </div>
    <div class="card">
      <p class="muted" style="margin:0 0 8px">Change orders are sent to the client for <b>final approval on their portal</b>. Only after they approve is the QuickBooks invoice created and the payment requested. You can also approve on their behalf if they OK it by phone.</p>
      <table class="tbl"><thead><tr><th>Date</th><th>Change Requested</th><th class="right">Value</th><th>Status</th><th>Invoice / Payment</th><th></th></tr></thead><tbody>
      ${c.changeOrders.map(co => {
        const status = co.status || 'approved';
        const statusCell = status === 'pending'
          ? '<span class="chip prospect">🕓 Awaiting client approval</span>'
          : status === 'declined'
            ? `<span class="chip lost">✕ Declined</span><div class="muted">${fmtDate(co.declinedAt)}</div>`
          : status === 'cancelled'
            ? `<span class="chip lost">⊘ Cancelled</span><div class="muted">${fmtDate(co.cancelledAt)}</div>`
            : `<span class="chip active">✓ Approved</span>${co.approvedAt ? `<div class="muted">${fmtDate(co.approvedAt)}</div>` : ''}`;
        const invCell = status === 'cancelled'
          ? (co.qbInvoiceId ? `<a class="btn small secondary" href="${esc(co.qbInvoiceUrl)}" target="_blank">📄 View</a> <span class="muted" style="font-size:12px">voided</span>` : '<span class="muted">—</span>')
          : co.qbInvoiceId
          ? `<a class="btn small secondary" href="${esc(co.qbInvoiceUrl)}" target="_blank">📄 View</a>
             ${co.paymentReceivedAt ? `<span style="color:var(--good,#1f8a4c);font-size:12px">✓ paid ${fmtDate(co.paymentReceivedAt)}</span>` : c.email ? `<button class="btn small" onclick="sendCOInvoice('${c.id}','${co.id}')">📧 Resend</button>` : ''}`
          : status === 'approved'
            ? (c.testMode ? '<span class="muted">test job — no invoice</span>' : co.value <= 0 ? '<span class="muted">credit — no invoice</span>' : S.quickbooksConnected ? '<span class="muted">not created — check QB</span>' : '<span class="muted">paste a link per phase</span>')
            : '<span class="muted">—</span>';
        const cancelBtn = (status === 'pending' || status === 'approved') && !co.paymentReceivedAt
          ? `<button class="btn secondary small" onclick="cancelCO('${c.id}','${co.id}')">Cancel</button> ` : '';
        // No Delete: a change order stays on the list for the record — Cancel is
        // how one comes off the job (shown as Cancelled here and on the portal).
        const actionCell = status === 'pending'
          ? `<button class="btn small green" onclick="approveCO('${c.id}','${co.id}')">Approve on behalf</button> ${cancelBtn}`
          : cancelBtn;
        return `<tr>
        <td class="muted" style="white-space:nowrap">${fmtDate(co.createdAt)}</td>
        <td>${esc(co.description)}</td>
        <td class="right money">${money(co.value)}</td>
        <td>${statusCell}</td>
        <td>${invCell}</td>
        <td class="right" style="white-space:nowrap">${actionCell}</td>
      </tr>`;
      }).join('') || '<tr><td colspan="6" class="muted">No change orders logged.</td></tr>'}
      </tbody></table>
      ${(c.deletedChangeOrders || []).length ? `
        <details style="margin-top:10px">
          <summary class="muted">Recently deleted (${c.deletedChangeOrders.length})</summary>
          ${c.deletedChangeOrders.map(co => `
            <div style="display:flex;align-items:center;gap:10px;margin-top:6px;font-size:13px">
              <span style="flex:1">${esc(co.description)} <span class="muted">· ${money(co.value)} · deleted ${fmtDate(co.deletedAt)}</span></span>
              <button class="btn secondary small" onclick="undeleteCO('${c.id}','${co.id}')">↺ Restore</button>
            </div>`).join('')}
        </details>` : ''}
    </div>`;
}
window.addCO = function (id) {
  modal(`<h2>Add Change Order</h2>
    <label class="fld">Change Requested<textarea id="coDesc" placeholder="e.g. Upgrade to Pebble Sheen Ocean Blue finish"></textarea></label>
    <label class="fld">Value ($ — use negative for credits)<input type="number" step="0.01" id="coVal" placeholder="0.00"></label>
    <div style="display:flex;gap:10px;justify-content:flex-end"><button class="btn secondary" onclick="closeModal()">Cancel</button>
    <button class="btn" onclick="addCO2('${id}')">Log Change Order</button></div>`);
};
window.addCO2 = async function (id) {
  try {
    await api('POST', `/api/clients/${id}/change-orders`, { description: $('#coDesc').value, value: $('#coVal').value });
    await reload(); closeModal(); route();
    toast('Change order sent to the client for approval on their portal');
  } catch (e) { toast(e.message, true); }
};
window.approveCO = async function (clientId, coId) {
  if (!confirm('Approve this change order on the client\'s behalf?\n\nFor a positive charge this creates the QuickBooks invoice and requests payment — exactly as if the client approved it on their portal.')) return;
  try {
    const r = await api('POST', `/api/clients/${clientId}/change-orders/${coId}/approve`);
    await reload(); route();
    toast('Change order approved' + (r.quickbooksError ? ' (QB error: ' + r.quickbooksError + ')' : ''));
  } catch (e) { toast(e.message, true); }
};
window.cancelCO = async function (clientId, coId) {
  const c = S.clients.find(x => x.id === clientId);
  const co = c && (c.changeOrders || []).find(x => x.id === coId);
  if (!confirm(`Cancel this change order${co ? ` — "${co.description}"` : ''}?\n\nIt stays on the list marked Cancelled (here and on the client's portal) and comes off the contract total${co && co.qbInvoiceId ? '. Its QuickBooks invoice is VOIDED so the client no longer owes it' : ''}.`)) return;
  try {
    const r = await api('POST', `/api/clients/${clientId}/change-orders/${coId}/cancel`);
    await reload(); route();
    toast('Change order cancelled' + (r.voided ? ' — QuickBooks invoice voided' : ''));
  } catch (e) { toast(e.message, true); }
};
window.sendCOInvoice = async function (clientId, coId) {
  try {
    await api('POST', `/api/clients/${clientId}/change-orders/${coId}/send-invoice`);
    toast('Change order invoice sent to client via QuickBooks');
  } catch (e) { toast(e.message, true); }
};
window.undeleteCO = async function (id, coId) {
  try { await api('POST', `/api/clients/${id}/change-orders/${coId}/undelete`); await reload(); route(); toast('Change order restored'); }
  catch (e) { toast(e.message, true); }
};
// Re-enter a change order that already happened (deleted earlier, or approved
// outside the app). No email, no new invoice — optionally link its existing one.
window.restoreCO = function (id) {
  modal(`<h2>Re-enter a Past Change Order</h2>
    <p class="muted">Adds it back to the job as it was. <b>The client is not emailed</b> and no new invoice is created.</p>
    <label class="fld">Change Requested<textarea id="rcoDesc"></textarea></label>
    <div class="row">
      <label class="fld grow">Status<select id="rcoStatus"><option value="approved">Approved</option><option value="pending">Awaiting client approval</option></select></label>
      <label class="fld grow">Approved / invoiced date<input type="date" id="rcoDate"></label>
    </div>
    <div class="row">
      <label class="fld grow">QuickBooks invoice # (optional)<input id="rcoInv" placeholder="e.g. 1037"></label>
      <label class="fld grow">Amount ($)<input type="number" step="0.01" id="rcoVal" placeholder="from the invoice if linked"></label>
    </div>
    <p class="muted" style="font-size:12px">With an invoice # the amount and paid status come from QuickBooks, and the payment check keeps it current.</p>
    <div style="display:flex;gap:10px;justify-content:flex-end"><button class="btn secondary" onclick="closeModal()">Cancel</button>
    <button class="btn" onclick="restoreCO2('${id}')">Re-enter Change Order</button></div>`);
};
window.restoreCO2 = async function (id) {
  try {
    await api('POST', `/api/clients/${id}/change-orders/restore`, {
      description: $('#rcoDesc').value, status: $('#rcoStatus').value, approvedAt: $('#rcoDate').value,
      qbInvoice: $('#rcoInv').value, value: $('#rcoVal').value,
    });
    await reload(); closeModal(); route();
    toast('Change order re-entered — client not emailed');
  } catch (e) { toast(e.message, true); }
};

/* ---------- Costs tab (internal) ---------- */
// Which part of the project a cost belongs to, so profit can be read per
// component (Pool vs Site Excavation vs Landscaping).
const COST_SCOPES = [['pool', '🏊 Pool'], ['siteExcavation', '🏗 Site Excavation'], ['landscaping', '🌳 Landscaping']];
const costScopeLabel = v => (COST_SCOPES.find(([k]) => k === v) || COST_SCOPES[0])[1];
const costScopeSelect = sel => `<select class="input cost-scope" style="max-width:160px">${COST_SCOPES.map(([v, l]) => `<option value="${v}" ${(sel || 'pool') === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
const CAT_OPTS = ['Materials', 'Labor', 'Subcontractor', 'Permits', 'Equipment', 'Other'];
function tCosts(c) {
  const total = c.costs.items.reduce((a, i) => a + (Number(i.amount) || 0), 0);
  const rev = c._quote + c._coTotal;
  // Costs grouped by project component.
  const costByScope = { pool: 0, siteExcavation: 0, landscaping: 0 };
  c.costs.items.forEach(it => { const k = costByScope[it.scope] !== undefined ? it.scope : 'pool'; costByScope[k] += Number(it.amount) || 0; });
  // Revenue per component: the pool quote (+ change orders) vs each module's subtotal.
  const revByScope = {
    pool: c._quote + c._coTotal,
    siteExcavation: (c.siteExcavation && c.siteExcavation.included) ? moduleSum(c.siteExcavation) : 0,
    landscaping: (c.landscaping && c.landscaping.included) ? moduleSum(c.landscaping) : 0,
  };
  // Show a component row when it carries revenue or any cost (Pool always shows).
  const scopeRows = COST_SCOPES.filter(([k]) => k === 'pool' || revByScope[k] || costByScope[k]).map(([k, label]) => {
    const r = revByScope[k], co = costByScope[k], p = r - co;
    return `<tr>
      <td>${label}</td>
      <td class="right money">${money(r)}</td>
      <td class="right money">${money(co)}</td>
      <td class="right money" style="color:${p >= 0 ? 'var(--green)' : 'var(--red)'};font-weight:700">${money(p)}</td>
      <td class="right">${r ? Math.round(p / r * 100) : 0}%</td>
    </tr>`;
  }).join('');
  $('#tabBody').innerHTML = `
    <div class="banner lock">🔒 INTERNAL ONLY — costs never appear on contracts, the client portal, or any client email.</div>
    <div class="row" style="margin-bottom:14px">
      <div class="metric"><div class="v">${money(rev)}</div><div class="l">Revenue (quote + COs)</div></div>
      <div class="metric bad"><div class="v">${money(total)}</div><div class="l">Costs to Date</div></div>
      <div class="metric ${rev - total >= 0 ? 'good' : 'bad'}"><div class="v">${money(rev - total)}</div><div class="l">Profit</div></div>
      <div class="metric"><div class="v">${rev ? Math.round((rev - total) / rev * 100) : 0}%</div><div class="l">Margin</div></div>
    </div>
    <div class="card" style="max-width:680px">
      <h2>Profit by Component</h2>
      <p class="muted" style="margin-top:0">Revenue vs. cost for each part of the project. Assign each cost below to a component.</p>
      <table class="tbl"><thead><tr><th>Component</th><th class="right">Revenue</th><th class="right">Cost</th><th class="right">Profit</th><th class="right">Margin</th></tr></thead>
        <tbody>${scopeRows}</tbody></table>
    </div>
    <div class="card" style="max-width:680px">
      <h2>Build Costs</h2>
      <div id="costRows">${c.costs.items.map(it => `
        <div class="row" style="align-items:center;margin-bottom:8px" data-cost data-fileid="${it.fileId || ''}" data-source="${it.source || ''}" data-sourceid="${it.sourceId || ''}" data-dwjobid="${it.dwJobId || ''}" title="${it.source === 'dirtworks' ? 'Pulled from Dirtworks — refreshed on next pull' : it.fileId ? 'Created automatically from an uploaded invoice' : ''}">
          ${it.source === 'dirtworks' ? '<span title="Pulled from Dirtworks Ledger">🏗</span>' : it.fileId ? '<span title="From uploaded invoice">🧾</span>' : ''}
          <input class="input grow cost-label" value="${esc(it.label)}" placeholder="e.g. Shotcrete crew">
          ${costScopeSelect(it.scope)}
          <select class="input cost-cat" style="max-width:150px">${CAT_OPTS.map(x => `<option ${it.category === x ? 'selected' : ''}>${x}</option>`).join('')}</select>
          <span style="font-weight:700;color:var(--mid)">$</span>
          <input class="input cost-amount" type="number" step="0.01" style="max-width:140px;text-align:right" value="${it.amount || ''}">
          <button class="btn danger small" onclick="this.closest('[data-cost]').remove()">✕</button>
        </div>`).join('')}</div>
      <button class="btn secondary small" onclick="costAdd()">＋ Add cost</button>
      <div style="margin-top:14px"><button class="btn" onclick="costSave('${c.id}')">💾 Save Costs</button></div>
    </div>`;
}
window.costAdd = function () {
  $('#costRows').insertAdjacentHTML('beforeend', `
    <div class="row" style="align-items:center;margin-bottom:8px" data-cost>
      <input class="input grow cost-label" placeholder="e.g. Rebar package">
      ${costScopeSelect('pool')}
      <select class="input cost-cat" style="max-width:150px">${CAT_OPTS.map(x => `<option>${x}</option>`).join('')}</select>
      <span style="font-weight:700;color:var(--mid)">$</span>
      <input class="input cost-amount" type="number" step="0.01" style="max-width:140px;text-align:right">
      <button class="btn danger small" onclick="this.closest('[data-cost]').remove()">✕</button>
    </div>`);
};
window.costSave = async function (id) {
  const items = [...document.querySelectorAll('[data-cost]')].map(r => ({
    label: r.querySelector('.cost-label').value, category: r.querySelector('.cost-cat').value,
    scope: r.querySelector('.cost-scope').value,
    amount: Number(r.querySelector('.cost-amount').value) || 0,
    ...(r.dataset.fileid ? { fileId: r.dataset.fileid } : {}),
    ...(r.dataset.source ? { source: r.dataset.source, sourceId: r.dataset.sourceid, dwJobId: r.dataset.dwjobid } : {}),
  })).filter(i => i.label.trim());
  await api('PUT', '/api/clients/' + id, { costs: { items } });
  await reload(); toast('Costs saved'); route();
};

/* ---------- Portal tab ---------- */
// Whether/when the client has opened their portal, with a short visit log.
function portalAccessHTML(c) {
  const pa = c.portalAccess || {};
  if (!pa.lastAt) {
    return `<div class="banner info" style="margin-top:8px">👁 The client hasn't opened their portal yet.${c.contract.portalLinkSentAt ? '' : ' Email them the link above so they can.'}</div>`;
  }
  const times = pa.count === 1 ? 'once' : `${pa.count} times`;
  const rows = (pa.log || []).map(v =>
    `<li style="margin:2px 0">${fmtDateTime(v.at)} <span class="muted">· ${ago(v.at)}${v.ip ? ' · ' + esc(v.ip) : ''}</span></li>`).join('');
  return `<div class="card" style="background:var(--blue-soft);margin-top:8px">
      <p style="margin:0 0 4px"><b>👁 Client has opened their portal</b> — ${times}.</p>
      <p class="muted" style="margin:0 0 6px">First: ${fmtDateTime(pa.firstAt)} · Last: ${fmtDateTime(pa.lastAt)} (${ago(pa.lastAt)})</p>
      ${rows ? `<details><summary class="muted" style="cursor:pointer">Recent visits</summary><ul style="margin:6px 0 0;padding-left:18px;font-size:13px">${rows}</ul></details>` : ''}
    </div>`;
}
function tPortal(c) {
  const url = location.origin + '/portal/' + c.portalToken;
  const viewUrl = location.origin + '/portal/view/' + c.viewToken;
  const recipients = [...new Set([c.email, ...(c.additionalEmails || [])].map(e => (e || '').trim()).filter(Boolean))];
  $('#tabBody').innerHTML = `
    <div class="card" style="max-width:760px">
      <h2>Client-Facing Project Page</h2>
      <p>Share this private link with ${esc(c.name)} — it shows build progress (with the animated pool tracker), the current phase's deposit due with a pay button, chosen design finishes, and any items they need to complete. Costs and internal pricing are never shown.</p>
      <div class="row" style="align-items:center">
        <input class="input grow" readonly value="${url}" onclick="this.select()">
        <button class="btn secondary" onclick="navigator.clipboard.writeText('${url}');toast('Link copied')">Copy</button>
        <a class="btn secondary" href="${url}" target="_blank">Open Preview</a>
        ${recipients.length
          ? `<button class="btn" onclick="sendPortalLink('${c.id}')">📧 Email to ${recipients.length > 1 ? recipients.length + ' Recipients' : 'Client'}</button>`
          : `<button class="btn" disabled title="No email address on file for this client">📧 Email to Client</button>`}
      </div>
      <p class="muted" style="margin-top:6px">
        ${recipients.length ? `Recipients: ${recipients.map(esc).join(', ')} · <a href="#" onclick="editClientInfo('${c.id}');return false;">edit</a>` : `No email on file · <a href="#" onclick="editClientInfo('${c.id}');return false;">add one</a>`}
        ${c.contract.portalLinkSentAt ? ` — last emailed ${fmtDate(c.contract.portalLinkSentAt)}` : ''}
      </p>
      <div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--blue-soft)">
        <h3 style="margin:0 0 4px">👁 View-only share link</h3>
        <p class="muted" style="margin:0 0 8px;font-size:13px">Share with anyone (spouse, builder, agent). Opens with no login and shows everything, but they <b>cannot sign the contract</b>, approve change orders, or change finish selections. Only the main contact signs.</p>
        <div class="row" style="align-items:center">
          <input class="input grow" readonly value="${viewUrl}" onclick="this.select()">
          <button class="btn secondary" onclick="navigator.clipboard.writeText('${viewUrl}');toast('View link copied')">Copy</button>
          <a class="btn secondary" href="${viewUrl}" target="_blank">Open</a>
          <button class="btn secondary" onclick="regenViewLink('${c.id}')" title="Invalidate the old link and create a new one">↻ Regenerate</button>
        </div>
      </div>
      ${portalAccessHTML(c)}
      <h3>Client To-Do Items (shown as alerts on their page)</h3>
      <div id="todoList">${(c.clientTodos || []).map(t => `
        <div class="row" data-todo style="align-items:center;margin-bottom:6px">
          <input class="input grow todo-text" value="${esc(t.text)}">
          <label class="check" style="margin:0"><input type="checkbox" class="todo-done" ${t.done ? 'checked' : ''}> done</label>
          <button class="btn danger small" onclick="this.closest('[data-todo]').remove()">✕</button>
        </div>`).join('')}</div>
      <button class="btn secondary small" onclick="todoAdd()">＋ Add client to-do</button>
      <div style="margin-top:12px"><button class="btn" onclick="todoSave('${c.id}')">💾 Save</button></div>
    </div>`;
}
window.todoAdd = function () {
  $('#todoList').insertAdjacentHTML('beforeend', `
    <div class="row" data-todo style="align-items:center;margin-bottom:6px">
      <input class="input grow todo-text" placeholder="e.g. Provide gas line to heater location by May 1">
      <label class="check" style="margin:0"><input type="checkbox" class="todo-done"> done</label>
      <button class="btn danger small" onclick="this.closest('[data-todo]').remove()">✕</button>
    </div>`);
};
window.todoSave = async function (id) {
  const todos = [...document.querySelectorAll('[data-todo]')].map(r => ({
    text: r.querySelector('.todo-text').value, done: r.querySelector('.todo-done').checked,
  })).filter(t => t.text.trim());
  await api('PUT', '/api/clients/' + id, { clientTodos: todos });
  await reload(); toast('Saved'); route();
};
window.regenViewLink = async function (id) {
  if (!confirm('Regenerate the view-only link? The current link will stop working immediately.')) return;
  try { await api('POST', `/api/clients/${id}/portal/regenerate-view-link`); await reload(); route(); toast('View link regenerated — old link revoked'); }
  catch (e) { toast(e.message, true); }
};
window.sendPortalLink = async function (id) {
  try {
    const r = await api('POST', `/api/clients/${id}/portal/send-link`);
    await reload(); route();
    const n = (r.recipients || []).length;
    toast(`Portal link emailed to ${n > 1 ? n + ' recipients' : 'client'}`);
  } catch (e) { toast('Email failed: ' + e.message, true); }
};

/* ============================== TASKS ============================== */
/* ============================== CALENDAR ============================== */
let calUI = { month: null, clientFilter: 'all' };
const ymNow = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); };
// Every YYYY-MM-DD from start..end inclusive (for multi-day events).
function calDatesInRange(start, end) {
  const pad = n => String(n).padStart(2, '0');
  const fmt = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const out = []; let d = new Date(start + 'T00:00:00'); const last = new Date((end || start) + 'T00:00:00');
  let guard = 0;
  while (d <= last && guard++ < 400) { out.push(fmt(d)); d.setDate(d.getDate() + 1); }
  return out.length ? out : [start];
}
function vCalendar() {
  if (!calUI.month) calUI.month = ymNow();
  const [y, m] = calUI.month.split('-').map(Number);
  const today = new Date().toISOString().slice(0, 10);
  const clientName = id => { const c = S.clients.find(x => x.id === id); return c ? (c.address || c.name) : ''; };
  const empName = id => { const e = S.employees.find(x => x.id === id); return e ? e.name : ''; };
  const pass = cid => calUI.clientFilter === 'all' || cid === calUI.clientFilter;
  // Unified items: calendar events (excluding completed) + open dated tasks.
  const items = [];
  for (const ev of (S.events || [])) if (!ev.done && clientName(ev.clientId) && pass(ev.clientId)) items.push({ kind: 'event', id: ev.id, date: ev.date, endDate: ev.endDate || ev.date, title: ev.title, clientId: ev.clientId, employeeId: ev.employeeId, time: ev.time });
  for (const t of (S.tasks || [])) if (t.dueDate && t.status !== 'done' && pass(t.clientId)) items.push({ kind: 'task', id: t.id, date: t.dueDate, endDate: t.dueDate, title: t.title, clientId: t.clientId, employeeId: t.employeeId, time: '' });
  const byDate = {};
  for (const it of items) for (const ds of calDatesInRange(it.date, it.endDate)) (byDate[ds] = byDate[ds] || []).push(it);
  // Overdue = the whole item is in the past (end date before today) and not done.
  const overdue = items.filter(it => (it.endDate || it.date) < today).sort((a, b) => (a.endDate || a.date).localeCompare(b.endDate || b.date));

  const first = new Date(y, m - 1, 1);
  const startDow = first.getDay();
  const daysInMonth = new Date(y, m, 0).getDate();
  const monthLabel = first.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

  const chip = it => {
    const nm = clientName(it.clientId);
    const style = it.kind === 'event' ? 'background:#ece0f7;color:#5b2a86' : 'background:#d9edf7;color:#0a5470';
    const click = it.kind === 'event' ? `editEvent('${it.id}')` : `location.hash='#/client/${it.clientId}/tasks'`;
    return `<div onclick="event.stopPropagation();${click}" title="${esc(it.title)}${nm ? ' · ' + esc(nm) : ''}${it.time ? ' · ' + esc(it.time) : ''}" style="cursor:pointer;${style};border-radius:5px;padding:2px 5px;margin-top:3px;font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${it.kind === 'event' ? '🗓' : '✅'} ${it.time ? esc(it.time) + ' ' : ''}${esc(it.title)}${nm ? ` · ${esc(nm)}` : ''}</div>`;
  };
  const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  let cells = '';
  for (let i = 0; i < startDow; i++) cells += '<div style="background:var(--blue-pale);border-radius:8px"></div>';
  for (let d = 1; d <= daysInMonth; d++) {
    const ds = calUI.month + '-' + String(d).padStart(2, '0');
    const dayItems = (byDate[ds] || []).sort((a, b) => (a.time || '').localeCompare(b.time || ''));
    const isToday = ds === today;
    cells += `<div onclick="openEvent('', '${ds}')" title="Add event on ${ds}" style="cursor:pointer;min-height:96px;border:1px solid ${isToday ? 'var(--blue-mid)' : 'var(--blue-soft)'};background:${isToday ? 'var(--blue-soft)' : '#fff'};border-radius:8px;padding:5px">
      <div style="font-weight:700;font-size:12px;color:${isToday ? 'var(--blue-dark)' : 'var(--mid)'}">${d}</div>
      ${dayItems.map(chip).join('')}
    </div>`;
  }
  $('#main').innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">
      <h1 style="margin:0">📅 Calendar</h1>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <select class="input" onchange="calSetFilter(this.value)" style="max-width:220px"><option value="all">All projects</option>${S.clients.map(c => `<option value="${c.id}" ${calUI.clientFilter === c.id ? 'selected' : ''}>${esc(c.address || c.name)}</option>`).join('')}</select>
        <button class="btn" onclick="openEvent()">＋ Add Event</button>
      </div>
    </div>
    <div class="card" style="margin-top:14px">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
        <button class="btn secondary small" onclick="calNav(-1)">◀</button>
        <h2 style="margin:0">${monthLabel}</h2>
        <div style="display:flex;gap:8px"><button class="btn secondary small" onclick="calToday()">Today</button><button class="btn secondary small" onclick="calNav(1)">▶</button></div>
      </div>
      <p class="muted" style="margin:0 0 8px;font-size:12px"><span style="background:#ece0f7;color:#5b2a86;border-radius:4px;padding:1px 6px">🗓 Event</span> &nbsp; <span style="background:#d9edf7;color:#0a5470;border-radius:4px;padding:1px 6px">✅ Task</span> &nbsp; Click a day to add an event; click a task to open its project.</p>
      ${overdue.length ? `<div class="banner" style="background:#fdecea;border:1px solid #f5c6c2;color:#8a1c13;margin-bottom:10px">
        <b>⚠ Overdue (${overdue.length}):</b>
        <div style="margin-top:6px;display:flex;flex-direction:column;gap:5px">
          ${overdue.slice(0, 15).map(it => `<div style="display:flex;align-items:center;justify-content:space-between;gap:10px">
            <span style="cursor:pointer" onclick="${it.kind === 'event' ? `editEvent('${it.id}')` : `location.hash='#/client/${it.clientId}/tasks'`}">${it.kind === 'event' ? '🗓' : '✅'} ${esc(it.title)}${clientName(it.clientId) ? ' — ' + esc(clientName(it.clientId)) : ''} <span style="opacity:.8">(${fmtDate(it.endDate || it.date)})</span></span>
            <button class="btn small green" style="white-space:nowrap" onclick="calItemDone('${it.kind}','${it.id}')">✓ Done</button>
          </div>`).join('')}
          ${overdue.length > 15 ? `<span style="opacity:.8">…and ${overdue.length - 15} more</span>` : ''}
        </div>
      </div>` : ''}
      <div style="display:grid;grid-template-columns:repeat(7,1fr);gap:6px">
        ${dow.map(d => `<div style="text-align:center;font-weight:700;font-size:12px;color:var(--mid);padding:2px 0">${d}</div>`).join('')}
        ${cells}
      </div>
    </div>`;
}
window.calNav = function (delta) {
  let [y, m] = calUI.month.split('-').map(Number);
  m += delta; if (m < 1) { m = 12; y--; } if (m > 12) { m = 1; y++; }
  calUI.month = y + '-' + String(m).padStart(2, '0'); vCalendar();
};
window.calToday = function () { calUI.month = ymNow(); vCalendar(); };
window.calSetFilter = function (v) { calUI.clientFilter = v; vCalendar(); };
window.openEvent = function (preClient, preDate) { eventModal({ clientId: preClient || (calUI.clientFilter !== 'all' ? calUI.clientFilter : ''), date: preDate || '' }); };
window.editEvent = function (id) { const ev = (S.events || []).find(e => e.id === id); if (ev) eventModal(ev); };
// Mark a calendar item complete straight from the calendar (task or event).
window.calItemDone = async function (kind, id) {
  try {
    if (kind === 'task') await api('PUT', '/api/tasks/' + id, { status: 'done' });
    else await api('PUT', '/api/events/' + id, { done: true, completedAt: new Date().toISOString() });
    await reload(); route(); toast('Marked complete');
  } catch (e) { toast(e.message, true); }
};
window.eventDone = async function (id, done) {
  try {
    await api('PUT', '/api/events/' + id, done ? { done: true, completedAt: new Date().toISOString() } : { done: false, completedAt: null });
    await reload(); closeModal(); route(); toast(done ? 'Event completed' : 'Event reopened');
  } catch (e) { toast(e.message, true); }
};
function eventModal(ev) {
  ev = ev || {};
  modal(`<h2>${ev.id ? 'Edit' : 'Add'} Event</h2>
    ${ev.done ? '<div class="banner info" style="margin-bottom:10px">✅ Completed' + (ev.completedAt ? ' on ' + fmtDate(ev.completedAt) : '') + '</div>' : ''}
    <label class="fld">Title<input type="text" id="evTitle" value="${esc(ev.title || '')}" placeholder="e.g. Final inspection"></label>
    <label class="fld">Details<textarea id="evDetails">${esc(ev.details || '')}</textarea></label>
    <label class="fld">Project<select id="evClient"><option value="">— choose project —</option>${S.clients.map(c => `<option value="${c.id}" ${c.id === ev.clientId ? 'selected' : ''}>${esc(c.address || c.name)}</option>`).join('')}</select></label>
    <label class="fld">Assign to (optional)<select id="evEmp"><option value="">— unassigned —</option>${S.employees.map(e => `<option value="${e.id}" ${e.id === ev.employeeId ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}</select></label>
    <div class="row">
      <label class="fld grow">Start date<input type="date" id="evDate" value="${esc(ev.date || '')}"></label>
      <label class="fld grow">End date (optional)<input type="date" id="evEnd" value="${esc(ev.endDate || '')}"></label>
      <label class="fld" style="max-width:130px">Time (optional)<input type="time" id="evTime" value="${esc(ev.time || '')}"></label>
    </div>
    <p class="muted" style="font-size:12px;margin:0 0 8px">Set an end date to span multiple days. Reminders go to the assignee and the admin the day before and the morning of the start date.</p>
    <div style="display:flex;gap:10px;justify-content:space-between;align-items:center;margin-top:6px;flex-wrap:wrap">
      <div style="display:flex;gap:8px">
        ${ev.id ? `<button class="btn danger" onclick="delEvent('${ev.id}')">Delete</button>` : ''}
        ${ev.id ? (ev.done ? `<button class="btn secondary" onclick="eventDone('${ev.id}',false)">↺ Reopen</button>` : `<button class="btn green" onclick="eventDone('${ev.id}',true)">✓ Mark Complete</button>`) : ''}
      </div>
      <div style="display:flex;gap:10px"><button class="btn secondary" onclick="closeModal()">Cancel</button>
      <button class="btn" onclick="saveEvent('${ev.id || ''}')">${ev.id ? 'Save' : 'Add Event'}</button></div>
    </div>`);
}
window.saveEvent = async function (id) {
  const title = $('#evTitle').value.trim();
  const clientId = $('#evClient').value;
  const date = $('#evDate').value;
  let endDate = $('#evEnd').value || '';
  if (!title) return toast('Event title required', true);
  if (!clientId) return toast('Choose a project', true);
  if (!date) return toast('Choose a start date', true);
  if (endDate && endDate < date) return toast('End date must be on or after the start date', true);
  if (endDate === date) endDate = ''; // single-day
  const existing = id ? (S.events || []).find(e => e.id === id) : null;
  // Reset reminders when the start date moves (or for new events) so it re-triggers.
  const remindersSent = (existing && existing.date === date && existing.remindersSent) || { dayBefore: null, morningOf: null };
  const body = {
    title, details: $('#evDetails').value.trim(), clientId,
    employeeId: $('#evEmp').value || '', date, endDate, time: $('#evTime').value || '',
    remindersSent, createdAt: (existing && existing.createdAt) || new Date().toISOString(),
  };
  try {
    if (id) await api('PUT', '/api/events/' + id, body);
    else await api('POST', '/api/events', body);
    await reload(); closeModal(); route(); toast('Event saved');
  } catch (e) { toast(e.message, true); }
};
window.delEvent = async function (id) {
  if (!confirm('Delete this event?')) return;
  try { await api('DELETE', '/api/events/' + id); await reload(); closeModal(); route(); toast('Event deleted'); }
  catch (e) { toast(e.message, true); }
};

function vTasks() {
  const today = new Date().toISOString().slice(0, 10);
  $('#main').innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center">
      <h1 style="margin:0">Tasks</h1><button class="btn" onclick="addTask()">＋ Assign Task</button>
    </div>
    <div class="card" style="margin-top:16px">
      <table class="tbl"><thead><tr><th>Task</th><th>Assigned To</th><th>Project</th><th>Due</th><th>Status</th><th></th></tr></thead><tbody>
      ${S.tasks.map(t => {
        const emp = S.employees.find(e => e.id === t.employeeId);
        const cl = S.clients.find(c => c.id === t.clientId);
        const overdue = t.status !== 'done' && t.dueDate && t.dueDate < today;
        return `<tr>
          <td><b>${esc(t.title)}</b>${t.source === 'auto' ? ' <span class="chip phase" title="Created automatically when the phase started">auto</span>' : ''}${t.details ? `<div class="muted">${esc(t.details)}</div>` : ''}</td>
          <td>${emp ? esc(emp.name) : '<i class="muted">unassigned</i>'}</td>
          <td>${cl ? `<a href="#/client/${cl.id}">${esc(cl.address)}</a>` : '—'}</td>
          <td style="${overdue ? 'color:var(--red);font-weight:700' : ''}">${fmtDate(t.dueDate)}${overdue ? ' ⚠' : ''}</td>
          <td>${t.status === 'done' ? '✅ Done' : '<span class="chip prospect">Open</span>'}</td>
          <td class="right" style="white-space:nowrap">
            ${t.status !== 'done' ? `<button class="btn small green" onclick="taskDone('${t.id}')">✓ Done</button>
            <button class="btn small secondary" onclick="taskRemind('${t.id}')">📧 Remind</button>` : ''}
            <button class="btn danger small" onclick="taskDel('${t.id}')">✕</button></td>
        </tr>`;
      }).join('') || '<tr><td colspan="6" class="muted">No tasks. Assign one!</td></tr>'}
      </tbody></table>
    </div>`;
}
window.addTask = function (preselectClientId) {
  modal(`<h2>Assign Task</h2>
    <label class="fld">Task<input type="text" id="tTitle" placeholder="Order rebar package"></label>
    <label class="fld">Details<textarea id="tDetails"></textarea></label>
    <label class="fld">Assign to<select id="tEmp"><option value="">— choose employee —</option>${S.employees.map(e => `<option value="${e.id}">${esc(e.name)}</option>`).join('')}</select></label>
    <label class="fld">Project (optional)<select id="tClient"><option value="">—</option>${S.clients.map(c => `<option value="${c.id}" ${c.id === preselectClientId ? 'selected' : ''}>${esc(c.address)}</option>`).join('')}</select></label>
    <label class="fld">Due date<input type="date" id="tDue"></label>
    <label class="check"><input type="checkbox" id="tEmail" checked> Email assignment to employee now (Gmail)</label>
    <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:10px"><button class="btn secondary" onclick="closeModal()">Cancel</button>
    <button class="btn" onclick="addTask2()">Assign</button></div>`);
};
window.addTask2 = async function () {
  if (!$('#tTitle').value.trim()) return toast('Task title required', true);
  const t = await api('POST', '/api/tasks', {
    title: $('#tTitle').value, details: $('#tDetails').value, employeeId: $('#tEmp').value || null,
    clientId: $('#tClient').value || null, dueDate: $('#tDue').value || null, status: 'open', createdAt: new Date().toISOString(),
  });
  if ($('#tEmail').checked && t.employeeId) {
    try { await api('POST', `/api/tasks/${t.id}/remind`); } catch (e) { toast('Task saved; email failed: ' + e.message, true); }
  }
  await reload(); closeModal(); route(); toast('Task assigned');
};
window.taskDone = async function (id) { await api('PUT', '/api/tasks/' + id, { status: 'done' }); await reload(); route(); };
window.taskDel = async function (id) { await api('DELETE', '/api/tasks/' + id); await reload(); route(); };
window.taskRemind = async function (id) {
  try { const r = await api('POST', `/api/tasks/${id}/remind`); toast(r.email.status === 'sent' ? 'Reminder sent' : 'Logged (Gmail not configured)'); }
  catch (e) { toast(e.message, true); }
};

/* ============================== EMPLOYEES / CONTRACTORS ============================== */
// Contacts: three side-by-side columns — Clients, Employees, Contractors.
function vContacts() {
  const clients = [...S.clients].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  const emps = S.employees;
  const cons = [...S.contractors].sort((a, b) => (a.category || '').localeCompare(b.category || '') || (a.name || '').localeCompare(b.name || ''));
  const sub = parts => parts.filter(Boolean).map(esc).join(' · ');
  $('#main').innerHTML = `
    <h1 style="margin:0 0 16px">Contacts</h1>
    <div class="row" style="align-items:flex-start">
      <div class="card grow" style="min-width:300px">
        <div class="chd"><h2 style="margin:0">Clients (${clients.length})</h2><button class="btn small" onclick="addProspect()">＋ Add</button></div>
        <div class="clist">${clients.map(c => `
          <div class="ci">
            <div><div class="nm">${esc(c.name) || '<i>no name</i>'}</div>
              <div class="sub">${sub([c.address, c.email, c.phone])}</div>
              <div style="margin-top:3px"><span class="chip ${c.status}">${statusLabel[c.status]}</span></div></div>
            <div class="act"><a class="btn small" href="#/client/${c.id}">Open</a></div>
          </div>`).join('') || '<p class="muted" style="margin:0">No clients yet.</p>'}</div>
      </div>
      <div class="card grow" style="min-width:300px">
        <div class="chd"><h2 style="margin:0">Employees (${emps.length})</h2><button class="btn small" onclick="empEdit()">＋ Add</button></div>
        <p class="muted" style="margin:0 0 10px;font-size:12px">Receive automatic phase-completion and due-date alert emails.</p>
        <div class="clist">${emps.map(e => `
          <div class="ci">
            <div><div class="nm">${esc(e.name)}</div><div class="sub">${sub([e.role, e.email, e.phone])}</div></div>
            <div class="act"><button class="btn small secondary" onclick="empEdit('${e.id}')">Edit</button><button class="btn danger small" onclick="empDel('${e.id}')">✕</button></div>
          </div>`).join('') || '<p class="muted" style="margin:0">No employees yet — add your team so they get alerts.</p>'}</div>
      </div>
      <div class="card grow" style="min-width:300px">
        <div class="chd"><h2 style="margin:0">Contractors (${cons.length})</h2><button class="btn small" onclick="conEdit()">＋ Add</button></div>
        <div class="clist">${cons.map(x => `
          <div class="ci">
            <div><div class="nm">${esc(x.name)}</div>
              <div style="margin:1px 0 2px"><span class="chip phase">${esc(x.category || '')}</span></div>
              <div class="sub">${sub([x.company, x.phone, x.email])}</div></div>
            <div class="act"><button class="btn small secondary" onclick="conEdit('${x.id}')">Edit</button><button class="btn danger small" onclick="conDel('${x.id}')">✕</button></div>
          </div>`).join('') || '<p class="muted" style="margin:0">No contractors yet.</p>'}</div>
      </div>
    </div>`;
}
window.empEdit = function (id) {
  const e = S.employees.find(x => x.id === id) || { name: '', role: '', email: '', phone: '' };
  modal(`<h2>${id ? 'Edit' : 'Add'} Employee</h2>
    <label class="fld">Name<input type="text" id="emName" value="${esc(e.name)}"></label>
    <label class="fld">Role<input type="text" id="emRole" value="${esc(e.role || '')}" placeholder="Project Manager"></label>
    <label class="fld">Email (Gmail alerts go here)<input type="email" id="emEmail" value="${esc(e.email)}"></label>
    <label class="fld">Phone<input type="tel" id="emPhone" value="${esc(e.phone || '')}"></label>
    <div style="display:flex;gap:10px;justify-content:flex-end"><button class="btn secondary" onclick="closeModal()">Cancel</button>
    <button class="btn" onclick="empSave('${id || ''}')">Save</button></div>`);
};
window.empSave = async function (id) {
  const body = { name: ($('#emName') || {}).value || '', role: ($('#emRole') || {}).value || '', email: ($('#emEmail') || {}).value || '', phone: ($('#emPhone') || {}).value || '' };
  if (!body.name) return toast('Name required', true);
  try {
    await api(id ? 'PUT' : 'POST', '/api/employees' + (id ? '/' + id : ''), body);
    await reload(); closeModal(); route(); toast('Saved');
  } catch (e) { toast('Save failed: ' + e.message, true); }
};
window.empDel = async function (id) {
  if (!confirm('Remove employee?')) return;
  try { await api('DELETE', '/api/employees/' + id); await reload(); route(); }
  catch (e) { toast('Delete failed: ' + e.message, true); }
};

window.conEdit = function (id) {
  const x = S.contractors.find(c => c.id === id) || { name: '', company: '', category: S.settings.contractorCategories[0], phone: '', email: '' };
  modal(`<h2>${id ? 'Edit' : 'Add'} Contractor</h2>
    <label class="fld">Name<input type="text" id="cnName" value="${esc(x.name)}"></label>
    <label class="fld">Company<input type="text" id="cnCo" value="${esc(x.company || '')}"></label>
    <label class="fld">Category of service<select id="cnCat">${S.settings.contractorCategories.map(c => `<option ${x.category === c ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
    <label class="fld">Phone<input type="tel" id="cnPhone" value="${esc(x.phone || '')}"></label>
    <label class="fld">Email<input type="email" id="cnEmail" value="${esc(x.email || '')}"></label>
    <div style="display:flex;gap:10px;justify-content:flex-end"><button class="btn secondary" onclick="closeModal()">Cancel</button>
    <button class="btn" onclick="conSave('${id || ''}')">Save</button></div>`);
};
window.conSave = async function (id) {
  const body = { name: $('#cnName').value, company: $('#cnCo').value, category: $('#cnCat').value, phone: $('#cnPhone').value, email: $('#cnEmail').value };
  if (!body.name) return toast('Name required', true);
  await api(id ? 'PUT' : 'POST', '/api/contractors' + (id ? '/' + id : ''), body);
  await reload(); closeModal(); route(); toast('Saved');
};
window.conDel = async function (id) { if (!confirm('Remove contractor?')) return; await api('DELETE', '/api/contractors/' + id); await reload(); route(); };

/* ============================== DESIGN LIBRARY ============================== */
function vDesign() {
  const tierOrder = ['Standard', 'Upgrade', 'Premium', 'Extra Premium', 'Brilliance'];
  const brands = ['PebbleTec', 'PebbleSheen', 'PebbleFina', 'PebbleBrilliance'];
  const pc = S.pebbleCheck;
  $('#main').innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">
      <h1 style="margin:0">Design Library — Pebble Finishes</h1>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn" onclick="addColor()">＋ Add Color</button>
        <button class="btn secondary" onclick="runPebbleCheck()">🔄 Check pebbletec.com now</button>
      </div>
    </div>
    <p class="muted">Tiers follow the 2026 Pool Builder Rates sheet (pricing kept internal). Automatically verified against
      <a href="https://pebbletec.com/products/all-finishes/" target="_blank">pebbletec.com/products/all-finishes</a> every Monday at 7:00 AM CST —
      you'll get an email if a finish was added or removed. Last check: <b>${pc.lastRun ? fmtDate(pc.lastRun) : 'never'}</b>
      ${pc.lastResult ? (pc.lastResult.ok ? `(${pc.lastResult.added.length} new, ${pc.lastResult.missing.length} removed)` : '(failed: ' + esc(pc.lastResult.error) + ')') : ''}.
      <b>Click any color to edit it</b> — change its tier (Standard / Upgrade / Premium…), retire it, or update its swatch.</p>
    ${brands.map(brand => {
      const tiers = tierOrder.filter(t => S.finishes.some(f => f.brand === brand && f.tier === t));
      if (!tiers.length) return '';
      return `<div class="card"><h2>${brand}</h2>${tiers.map(t => `
        <h3>${t === 'Brilliance' ? 'All Colors' : t + ' Tier'}</h3>
        <div class="swatch-grid">${S.finishes.filter(f => f.brand === brand && f.tier === t).map(f => `
          <div class="swatch ${f.active ? '' : 'inactive'}" title="Click to edit tier, retire, or update this color" onclick="editColor('${f.id}')">
            ${f.localImage || f.imageUrl ? `<img loading="lazy" src="${f.localImage || f.imageUrl}" alt="${esc(f.name)}">` : `<div class="colorblock" style="background:${f.color}"></div>`}
            <div class="nm">${esc(f.name)}${f.shimmer ? ' ✨' : ''}<small>${esc(f.tier)} · ${f.active ? 'active' : 'retired'}</small></div>
          </div>`).join('')}</div>`).join('')}</div>`;
    }).join('')}`;
}
const FINISH_TIERS = ['Standard', 'Upgrade', 'Premium', 'Extra Premium', 'Brilliance'];
const FINISH_BRANDS = ['PebbleTec', 'PebbleSheen', 'PebbleFina', 'PebbleBrilliance'];
function colorFormFields(f) {
  f = f || {};
  return `
    <div class="row">
      <label class="fld grow">Brand<select id="cfBrand">${FINISH_BRANDS.map(b => `<option ${f.brand === b ? 'selected' : ''}>${b}</option>`).join('')}</select></label>
      <label class="fld grow">Tier (upgrade level)<select id="cfTier">${FINISH_TIERS.map(t => `<option ${f.tier === t ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
    </div>
    <label class="fld">Color Name<input type="text" id="cfName" value="${esc(f.name || '')}" placeholder="e.g. Egyptian Sands"></label>
    <div class="row">
      <label class="fld">Swatch Color<input type="color" id="cfColor" value="${esc(f.color || '#8fb8d4')}" style="height:42px;padding:2px"></label>
      <label class="fld grow">Swatch Image URL (optional)<input type="text" id="cfImage" value="${esc(f.imageUrl || '')}" placeholder="https://…jpg — leave blank to use the color"></label>
    </div>
    <div style="display:flex;gap:18px;margin-top:6px">
      <label class="check"><input type="checkbox" id="cfShimmer" ${f.shimmer ? 'checked' : ''}> ✨ Shimmer finish</label>
      <label class="check"><input type="checkbox" id="cfActive" ${f.active !== false ? 'checked' : ''}> Active (clients can choose it on the portal)</label>
    </div>`;
}
function colorFormValues() {
  return {
    brand: $('#cfBrand').value, tier: $('#cfTier').value, name: $('#cfName').value.trim(),
    color: $('#cfColor').value, imageUrl: $('#cfImage').value.trim() || null,
    shimmer: $('#cfShimmer').checked, active: $('#cfActive').checked,
  };
}
window.addColor = function () {
  modal(`<h2>Add Color to Design Library</h2>
    ${colorFormFields({ tier: 'Upgrade', active: true })}
    <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:14px">
      <button class="btn secondary" onclick="closeModal()">Cancel</button>
      <button class="btn" id="cfSave">Add Color</button></div>`, root => {
    root.querySelector('#cfSave').onclick = async () => {
      const v = colorFormValues();
      if (!v.name) return toast('Color name is required', true);
      try { await api('POST', '/api/finishes', v); await reload(); closeModal(); route(); toast('Color added to the library'); }
      catch (e) { toast(e.message, true); }
    };
    $('#cfName').focus();
  });
};
window.editColor = function (id) {
  const f = S.finishes.find(x => x.id === id); if (!f) return;
  modal(`<h2>Edit Color</h2>
    ${colorFormFields(f)}
    <div style="display:flex;gap:10px;justify-content:space-between;align-items:center;margin-top:14px">
      <button class="btn danger" id="cfDel">Delete</button>
      <div style="display:flex;gap:10px">
        <button class="btn secondary" onclick="closeModal()">Cancel</button>
        <button class="btn" id="cfSave">Save Changes</button>
      </div>
    </div>`, root => {
    root.querySelector('#cfSave').onclick = async () => {
      const v = colorFormValues();
      if (!v.name) return toast('Color name is required', true);
      try { await api('PUT', '/api/finishes/' + id, v); await reload(); closeModal(); route(); toast('Color updated'); }
      catch (e) { toast(e.message, true); }
    };
    root.querySelector('#cfDel').onclick = async () => {
      if (!confirm(`Delete "${f.name}" from the library?\n\nTo just hide it from clients, uncheck Active instead.`)) return;
      try { await api('DELETE', '/api/finishes/' + id); await reload(); closeModal(); route(); toast('Color deleted'); }
      catch (e) { toast(e.message, true); }
    };
  });
};
window.runPebbleCheck = async function () {
  toast('Checking pebbletec.com…');
  try {
    const r = await api('POST', '/api/pebble-check/run', { sendEmail: false });
    await reload(); route();
    toast(r.ok ? `Check done: ${r.added.length} new on site, ${r.missing.length} missing from site` : 'Check failed: ' + r.error, !r.ok);
  } catch (e) { toast(e.message, true); }
};

/* ============================== ALERTS ============================== */
async function vAlerts() {
  $('#main').innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center">
      <h1 style="margin:0">Alerts</h1>
      <button class="btn secondary" onclick="api('POST','/api/alerts/read').then(reload).then(route)">Mark all read</button>
    </div>
    <div class="card" style="margin-top:16px">
      ${S.alerts.map(a => {
        const c = a.clientId ? S.clients.find(x => x.id === a.clientId) : null;
        return `<div class="alert-row" style="${a.read ? 'opacity:.65' : 'font-weight:600'}">
          <span class="alert-dot ${a.type}"></span>
          <span style="flex:1">${esc(a.message)} ${c ? `<a href="#/client/${c.id}">open</a>` : ''}</span>
          <span class="when">${ago(a.createdAt)}</span></div>`;
      }).join('') || '<p class="muted">No alerts yet.</p>'}
    </div>
    <div class="card">
      <h2>Email Log (Gmail)</h2>
      <table class="tbl"><thead><tr><th>When</th><th>To</th><th>Subject</th><th>Status</th></tr></thead><tbody>
      ${S.outbox.map(o => `<tr><td class="muted" style="white-space:nowrap">${ago(o.createdAt)}</td><td>${esc(o.to)}${o.cc ? `<div class="muted" style="font-size:11px">cc ${esc(o.cc)}</div>` : ''}</td><td>${esc(o.subject)}</td>
        <td>${o.status === 'sent' ? '<span class="chip active">sent</span>' : `<span class="chip prospect" title="${esc(o.error || '')}">${esc(o.status)}</span>`}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">No emails yet.</td></tr>'}
      </tbody></table>
    </div>
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
        <h2 style="margin:0">Error Log</h2>
        ${(S.errorLog || []).length ? `<button class="btn danger small" onclick="clearErrorLog()">Clear Log</button>` : ''}
      </div>
      ${(S.errorLog || []).length ? `
      <table class="tbl"><thead><tr><th>When</th><th>Method</th><th>Path</th><th>Error</th></tr></thead><tbody>
      ${(S.errorLog).map(e => `<tr>
        <td class="muted" style="white-space:nowrap">${ago(e.createdAt)}</td>
        <td><span class="chip phase">${esc(e.method)}</span></td>
        <td class="muted">${esc(e.path)}</td>
        <td style="font-size:13px">${esc(e.message)}${e.stack ? `<details style="margin-top:4px"><summary style="cursor:pointer;color:var(--mid);font-size:11px">stack trace</summary><pre style="font-size:10px;overflow:auto;max-height:120px;margin:4px 0 0">${esc(e.stack)}</pre></details>` : ''}</td>
      </tr>`).join('')}
      </tbody></table>` : '<p class="muted">No errors logged — all systems running cleanly.</p>'}
    </div>`;
}
window.clearErrorLog = async function () {
  if (!confirm('Clear all error log entries?')) return;
  await api('DELETE', '/api/error-log');
  await reload(); route();
  toast('Error log cleared');
};

/* ============================== SETTINGS ============================== */
function vSettings() {
  const st = S.settings;
  $('#main').innerHTML = `
    <h1>Settings</h1>
    <div class="card" style="max-width:760px">
      <h2>Company</h2>
      <div class="row">
        <label class="fld grow">Company name<input type="text" id="stName" value="${esc(st.companyName)}"></label>
        <label class="fld grow">Company email<input type="email" id="stEmail" value="${esc(st.companyEmail)}"></label>
      </div>
      <div class="row">
        <label class="fld grow">Phone<input type="text" id="stPhone" value="${esc(st.companyPhone || '')}"></label>
        <label class="fld grow">Address<input type="text" id="stAddr" value="${esc(st.companyAddress || '')}"></label>
      </div>
    </div>
    <div class="card" style="max-width:760px">
      <h2>Email (Gmail) ${S.gmailConfigured ? '<span class="chip active">connected</span>' : '<span class="chip prospect">not configured</span>'}</h2>
      <p class="muted">Uses a Gmail <b>App Password</b>: Google Account → Security → 2-Step Verification → App passwords → create one for "Mail". Paste the 16-character code below.</p>
      <div class="row">
        <label class="fld grow">Gmail address<input type="email" id="stGUser" value="${esc(st.gmail.user || '')}"></label>
        <label class="fld grow">App password<input type="text" id="stGPass" value="${esc(st.gmail.appPassword || '')}" placeholder="xxxx xxxx xxxx xxxx"></label>
      </div>
      <button class="btn secondary small" onclick="testEmail()">Send test email</button>
    </div>
    <div class="card" style="max-width:760px">
      <h2>QuickBooks ${S.quickbooksConnected ? '<span class="chip active">connected</span>' : '<span class="chip prospect">not connected</span>'}</h2>
      <p class="muted">Optional automation: with an Intuit developer app's credentials, signing a contract auto-creates the invoice and phase emails carry live payment links. Without it, paste QuickBooks payment links per phase (Contract & Phases tab) — everything else still works.</p>
      <div class="row">
        <label class="fld grow">Realm ID (Company ID)<input type="text" id="qbRealm" value="${esc(st.quickbooks.realmId || '')}"></label>
        <label class="fld grow">Environment<select id="qbEnv"><option ${st.quickbooks.environment === 'production' ? 'selected' : ''}>production</option><option ${st.quickbooks.environment === 'sandbox' ? 'selected' : ''}>sandbox</option></select></label>
      </div>
      <div class="row">
        <label class="fld grow">Client ID<input type="text" id="qbCid" value="${esc(st.quickbooks.clientId || '')}"></label>
        <label class="fld grow">Client Secret<input type="text" id="qbSec" value="${esc(st.quickbooks.clientSecret || '')}"></label>
      </div>
      <label class="fld">Refresh Token<input type="text" id="qbTok" value="${esc(st.quickbooks.refreshToken || '')}"></label>
      <div class="row">
        <label class="fld grow">ACH fee note (shown to client)<input type="text" id="qbAch" value="${esc(st.quickbooks.achFeeNote)}"></label>
        <label class="fld grow">Card fee note (shown to client)<input type="text" id="qbCc" value="${esc(st.quickbooks.ccFeeNote)}"></label>
      </div>
      <label class="check"><input type="checkbox" id="qbPass" ${st.quickbooks.passFeesToClient ? 'checked' : ''}> Show processing-fee notes on payment request emails</label>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
        <button class="btn secondary small" onclick="testQuickBooks()">Test Connection</button>
        <span class="muted" style="font-size:12px;align-self:center">Saves settings, then verifies the token with Intuit. Your token is not cleared if the test fails.</span>
      </div>
    </div>
    <div class="card" style="max-width:760px">
      <h2>DocuSeal (In-Portal Signing) ${S.docusealConfigured ? '<span class="chip active">configured</span>' : '<span class="chip prospect">not configured</span>'}</h2>
      <p class="muted">When configured, the Contract & Phases tab shows an <b>Enable In-Portal Signing</b> button. The contract is sent to DocuSeal and the client signs it directly inside their portal — no email round-trip. The signed PDF is saved to the client's Files automatically.</p>
      <p class="muted" style="margin-top:0">Get your API key: DocuSeal → Settings → API. For self-hosted DocuSeal, set the base URL to your instance (e.g. https://sign.yourdomain.com/api).</p>
      <div class="row">
        <label class="fld grow" style="flex:2">API Key<input type="text" id="dsKey" value="${esc((st.docuseal || {}).apiKey || '')}" placeholder="Paste your DocuSeal API key"></label>
        <label class="fld grow">API Base URL<input type="text" id="dsBase" value="${esc((st.docuseal || {}).apiBaseUri || 'https://api.docuseal.com')}" placeholder="https://api.docuseal.com"></label>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn secondary small" onclick="testDocuseal()">Test Connection</button>
        <span class="muted" style="font-size:12px;align-self:center">Add a webhook in DocuSeal pointing to <code>${location.origin}/api/webhooks/docuseal</code> for the <b>form.completed</b> event to auto-finalize. Without it, signing still completes when the client finishes in the portal.</span>
      </div>
    </div>
    <div class="card" style="max-width:760px">
      <h2>Dirtworks Ledger (Site Excavation costs) ${(st.dirtworks || {}).exportToken ? '<span class="chip active">configured</span>' : '<span class="chip prospect">not configured</span>'}</h2>
      <p class="muted">Link a Dirtworks Ledger job to a project's <b>Site Excavation</b> tab and pull its expenses in as costs. Set the export token here to match <code>EXPORT_TOKEN</code> on the Dirtworks service.</p>
      <div class="row">
        <label class="fld grow" style="flex:2">Dirtworks URL<input type="text" id="dwUrl" value="${esc((st.dirtworks || {}).url || 'https://dirtworks-ledger.onrender.com')}" placeholder="https://dirtworks-ledger.onrender.com"></label>
        <label class="fld grow">Export Token<input type="text" id="dwToken" value="${esc((st.dirtworks || {}).exportToken || '')}" placeholder="Shared secret (EXPORT_TOKEN)"></label>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn secondary small" onclick="testDirtworks()">Test Connection</button>
        <span class="muted" style="font-size:12px;align-self:center">On the Dirtworks Render service, set <code>EXPORT_TOKEN</code> to the same value (requires Upstash sync configured there).</span>
      </div>
    </div>
    <div class="card" style="max-width:760px">
      <h2>Haul-Off &amp; Gravel Rates</h2>
      <p class="muted">Default per-unit rates for haul-off and gravel change orders. Pre-filled on each client's Change Orders page and editable per job.</p>
      ${S.marketRates ? `<div class="banner info" style="margin-bottom:12px">
        <b>Daily market research — Middle Tennessee</b> (updated ${S.marketRates.updatedAt ? S.marketRates.updatedAt.slice(0,10) : 'recently'})<br>
        Tri-axle haul-off: <b>${money(S.marketRates.triAxle.low)}–${money(S.marketRates.triAxle.high)}</b> · suggested <b>${money(S.marketRates.triAxle.suggested)}</b>${S.marketRates.triAxle.note ? ' · ' + esc(S.marketRates.triAxle.note) : ''}<br>
        Gravel delivery: <b>${money(S.marketRates.gravel.low)}–${money(S.marketRates.gravel.high)}</b> · suggested <b>${money(S.marketRates.gravel.suggested)}</b>${S.marketRates.gravel.note ? ' · ' + esc(S.marketRates.gravel.note) : ''}
      </div>` : '<p class="muted" style="font-style:italic">Daily market rate data not yet available — will appear after the first scheduled search runs.</p>'}
      <div class="row">
        <label class="fld grow">Extra Tri-Axle Haul-Off rate ($/truck)<input type="number" id="hrTriAxle" min="0" step="25" value="${esc(String((st.haulRates || {}).triAxle ?? 500))}"></label>
        <label class="fld grow">Extra Gravel Load rate ($/load)<input type="number" id="hrGravel" min="0" step="25" value="${esc(String((st.haulRates || {}).gravel ?? 1000))}"></label>
      </div>
    </div>
    <div class="card" style="max-width:860px">
      <h2>Automatic Phase Task Workflows</h2>
      <p class="muted">When a phase begins (or the contract is signed, for Design), these tasks are created automatically with due dates counted from the phase start. Assign a default owner per task — they'll get an email listing their new tasks the moment the phase kicks off.</p>
      <div id="ttWorkflows">
      ${S.settings.phaseTemplate.map(ph => `
        <h3 style="color:var(--blue-dark)">${esc(ph.name)}</h3>
        <div data-ttphase="${ph.key}">
        ${((S.settings.taskTemplates || {})[ph.key] || []).map(t => `
          <div class="row" data-ttrow style="align-items:center;margin-bottom:6px">
            <input class="input grow tt-title" value="${esc(t.title)}" placeholder="Task">
            <select class="input tt-emp" style="max-width:170px"><option value="">unassigned</option>${S.employees.map(e => `<option value="${e.id}" ${t.employeeId === e.id ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}</select>
            <span class="muted" style="white-space:nowrap">due +</span>
            <input class="input tt-off" type="number" min="0" style="max-width:70px" value="${Number(t.dueOffsetDays) || 0}">
            <span class="muted">days</span>
            <button class="btn danger small" onclick="this.closest('[data-ttrow]').remove()">✕</button>
          </div>`).join('')}
        </div>
        <button class="btn secondary small" style="margin-bottom:10px" onclick="ttAdd('${ph.key}')">＋ Add task to ${esc(ph.name)}</button>`).join('')}
      </div>
      <button class="btn secondary" onclick="ttAddPhase()">＋ Add Phase Section</button>
      <p class="muted" style="font-size:12px;margin-top:6px">New phase sections are added to your standard phase list at a 0% draw (no change to the payment schedule) and apply to newly created projects.</p>
    </div>
    <div class="card" style="max-width:860px">
      <h2>Site Excavation & Landscaping Task Lists</h2>
      <p class="muted">Master task lists for the optional Site Excavation and Landscaping stages. When a project's stage is started (on its Overview tab), these tasks are created with due dates counted from the start day, and assignees are emailed.</p>
      <div id="moduleWorkflows">
      ${[['siteExcavation', '🏗 Site Excavation'], ['landscaping', '🌳 Landscaping']].map(([key, name]) => `
        <h3 style="color:var(--blue-dark)">${name}</h3>
        <div data-mtmodule="${key}">
        ${((S.settings.moduleTaskTemplates || {})[key] || []).map(t => `
          <div class="row" data-mtrow style="align-items:center;margin-bottom:6px">
            <input class="input grow mt-title" value="${esc(t.title)}" placeholder="Task">
            <select class="input mt-emp" style="max-width:170px"><option value="">unassigned</option>${S.employees.map(e => `<option value="${e.id}" ${t.employeeId === e.id ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}</select>
            <span class="muted" style="white-space:nowrap">due +</span>
            <input class="input mt-off" type="number" min="0" style="max-width:70px" value="${Number(t.dueOffsetDays) || 0}">
            <span class="muted">days</span>
            <button class="btn danger small" onclick="this.closest('[data-mtrow]').remove()">✕</button>
          </div>`).join('')}
        </div>
        <button class="btn secondary small" style="margin-bottom:10px" onclick="mtAdd('${key}')">＋ Add task to ${name}</button>`).join('')}
      </div>
    </div>
    <div class="card" style="max-width:860px">
      <h2>Scope of Work (master template)</h2>
      <p class="muted">The default Scope of Work copied into every new project's contract. You can still edit any individual client's scope on their <b>Scope of Work</b> tab without changing this master.</p>
      <div id="scopeMaster">
      ${(st.scopeTemplate || []).map(sec => `
        <div class="card" style="background:var(--blue-pale)" data-scopesec data-key="${esc(sec.key || '')}">
          <div class="row" style="align-items:center">
            <input class="input grow sm-title" value="${esc(sec.title)}" style="font-weight:700">
            <button class="btn danger small" onclick="this.closest('[data-scopesec]').remove()">Delete Section</button>
          </div>
          <div class="sm-items" style="margin-top:8px">
          ${(sec.items || []).map(it => smLineRowHTML(scopeText(it), scopeIndentOf(it))).join('')}
          </div>
          <button class="btn secondary small" onclick="smAddLine(this)">＋ Add line</button>
        </div>`).join('')}
      </div>
      <button class="btn secondary" onclick="smAddSection()">＋ Add Section</button>
    </div>
    <div class="card" style="max-width:860px">
      <h2>Disclosures, Exclusions & Site Conditions (universal — applies to ALL contracts)</h2>
      <div id="discList">
      ${st.disclosures.map((d, i) => `
        <div class="card" style="background:var(--blue-pale)" data-disc>
          <div class="row" style="align-items:center">
            <b class="disc-num" style="color:var(--blue-dark)">${i + 1}.</b>
            <input class="input grow disc-title" value="${esc(d.title)}">
            <button class="btn secondary small" title="Move up" onclick="discMove(this,-1)">↑</button>
            <button class="btn secondary small" title="Move down" onclick="discMove(this,1)">↓</button>
            <button class="btn danger small" onclick="this.closest('[data-disc]').remove();discRenumber()">✕</button>
          </div>
          <textarea class="input disc-body" style="margin-top:8px;min-height:90px">${esc(d.body)}</textarea>
        </div>`).join('')}
      </div>
      <button class="btn secondary small" onclick="discAdd()">＋ Add disclosure section</button>
    </div>
    <button class="btn" onclick="settingsSave()">💾 Save All Settings</button>
    <p class="muted" style="margin-top:8px">Weekly Pebble Tec check email goes to: <b>${esc(st.pebbleCheckEmail)}</b> (Mondays 7:00 AM CST while the app is running).</p>`;
  initSettingsCollapse();
}
// Collapse each Settings section to just its header; clicking the header expands
// it. Inputs stay in the DOM while collapsed, so Save reads them all as normal.
window.initSettingsCollapse = function () {
  document.querySelectorAll('#main > .card').forEach(card => {
    const h2 = card.querySelector(':scope > h2');
    if (!h2) return;
    const body = document.createElement('div');
    body.className = 'card-body';
    for (let n = h2.nextSibling; n; n = h2.nextSibling) body.appendChild(n);
    card.appendChild(body);
    body.style.display = 'none';
    h2.style.cursor = 'pointer';
    h2.style.userSelect = 'none';
    const caret = document.createElement('span');
    caret.textContent = '▸ ';
    caret.style.color = 'var(--blue)';
    h2.insertBefore(caret, h2.firstChild);
    h2.addEventListener('click', () => {
      const open = body.style.display !== 'none';
      body.style.display = open ? 'none' : '';
      caret.textContent = open ? '▸ ' : '▾ ';
    });
  });
};
window.discAdd = function () {
  $('#discList').insertAdjacentHTML('beforeend', `
    <div class="card" style="background:var(--blue-pale)" data-disc>
      <div class="row" style="align-items:center"><b class="disc-num" style="color:var(--blue-dark)">＋</b>
        <input class="input grow disc-title" placeholder="Section title">
        <button class="btn secondary small" title="Move up" onclick="discMove(this,-1)">↑</button>
        <button class="btn secondary small" title="Move down" onclick="discMove(this,1)">↓</button>
        <button class="btn danger small" onclick="this.closest('[data-disc]').remove();discRenumber()">✕</button></div>
      <textarea class="input disc-body" style="margin-top:8px;min-height:90px"></textarea>
    </div>`);
  discRenumber();
};
window.discMove = function (btn, dir) {
  const card = btn.closest('[data-disc]');
  if (dir < 0 && card.previousElementSibling) card.parentNode.insertBefore(card, card.previousElementSibling);
  else if (dir > 0 && card.nextElementSibling) card.parentNode.insertBefore(card.nextElementSibling, card);
  discRenumber();
};
window.discRenumber = function () {
  [...document.querySelectorAll('#discList [data-disc] .disc-num')].forEach((n, i) => { n.textContent = (i + 1) + '.'; });
};
window.ttAdd = function (phaseKey) {
  document.querySelector(`[data-ttphase="${phaseKey}"]`).insertAdjacentHTML('beforeend', `
    <div class="row" data-ttrow style="align-items:center;margin-bottom:6px">
      <input class="input grow tt-title" placeholder="Task">
      <select class="input tt-emp" style="max-width:170px"><option value="">unassigned</option>${S.employees.map(e => `<option value="${e.id}">${esc(e.name)}</option>`).join('')}</select>
      <span class="muted" style="white-space:nowrap">due +</span>
      <input class="input tt-off" type="number" min="0" style="max-width:70px" value="1">
      <span class="muted">days</span>
      <button class="btn danger small" onclick="this.closest('[data-ttrow]').remove()">✕</button>
    </div>`);
};
window.mtAdd = function (moduleKey) {
  document.querySelector(`[data-mtmodule="${moduleKey}"]`).insertAdjacentHTML('beforeend', `
    <div class="row" data-mtrow style="align-items:center;margin-bottom:6px">
      <input class="input grow mt-title" placeholder="Task">
      <select class="input mt-emp" style="max-width:170px"><option value="">unassigned</option>${S.employees.map(e => `<option value="${e.id}">${esc(e.name)}</option>`).join('')}</select>
      <span class="muted" style="white-space:nowrap">due +</span>
      <input class="input mt-off" type="number" min="0" style="max-width:70px" value="1">
      <span class="muted">days</span>
      <button class="btn danger small" onclick="this.closest('[data-mtrow]').remove()">✕</button>
    </div>`);
};
// One master-template line row (DOM-based) with the same move/indent/delete
// abilities as the per-client Scope tab.
function smLineRowHTML(text, indent) {
  indent = indent || 0;
  return `<div class="row sm-line" data-indent="${indent}" style="align-items:center;margin-bottom:6px;padding-left:${indent * 28}px">
    ${indent ? '<span class="sm-mark" style="color:var(--mid)">↳</span>' : ''}
    <input class="input grow sm-item" value="${esc(text)}">
    <button class="btn secondary small sm-out" title="Outdent" onclick="smIndent(this,-1)" ${indent === 0 ? 'disabled' : ''}>⇤</button>
    <button class="btn secondary small sm-in" title="Indent as sub-item" onclick="smIndent(this,1)" ${indent >= SCOPE_MAX_INDENT ? 'disabled' : ''}>⇥</button>
    <button class="btn secondary small" title="Move up" onclick="smMoveLine(this,-1)">↑</button>
    <button class="btn secondary small" title="Move down" onclick="smMoveLine(this,1)">↓</button>
    <button class="btn danger small" onclick="this.closest('.sm-line').remove()">✕</button></div>`;
}
window.smMoveLine = function (btn, dir) {
  const row = btn.closest('.sm-line');
  if (dir < 0 && row.previousElementSibling) row.parentNode.insertBefore(row, row.previousElementSibling);
  else if (dir > 0 && row.nextElementSibling) row.parentNode.insertBefore(row.nextElementSibling, row);
};
window.smIndent = function (btn, dir) {
  const row = btn.closest('.sm-line');
  const ind = Math.max(0, Math.min(SCOPE_MAX_INDENT, (Number(row.dataset.indent) || 0) + dir));
  row.dataset.indent = ind;
  row.style.paddingLeft = (ind * 28) + 'px';
  let mark = row.querySelector('.sm-mark');
  if (ind && !mark) {
    mark = document.createElement('span'); mark.className = 'sm-mark'; mark.style.color = 'var(--mid)'; mark.textContent = '↳';
    row.insertBefore(mark, row.firstChild);
  } else if (!ind && mark) { mark.remove(); }
  const out = row.querySelector('.sm-out'), inb = row.querySelector('.sm-in');
  if (out) out.disabled = ind === 0;
  if (inb) inb.disabled = ind >= SCOPE_MAX_INDENT;
};
window.smAddLine = function (btn) {
  btn.previousElementSibling.insertAdjacentHTML('beforeend', smLineRowHTML('', 0));
};
window.smAddSection = function () {
  const key = 'custom_' + Date.now().toString(36);
  $('#scopeMaster').insertAdjacentHTML('beforeend', `
    <div class="card" style="background:var(--blue-pale)" data-scopesec data-key="${key}">
      <div class="row" style="align-items:center">
        <input class="input grow sm-title" placeholder="Section title" style="font-weight:700">
        <button class="btn danger small" onclick="this.closest('[data-scopesec]').remove()">Delete Section</button>
      </div>
      <div class="sm-items" style="margin-top:8px">${smLineRowHTML('', 0)}</div>
      <button class="btn secondary small" onclick="smAddLine(this)">＋ Add line</button>
    </div>`);
};
window.ttAddPhase = function () {
  const key = 'custom_' + Date.now().toString(36);
  $('#ttWorkflows').insertAdjacentHTML('beforeend', `
    <h3 style="color:var(--blue-dark)">＋ New Phase</h3>
    <div data-ttphase="${key}" data-newphase="1">
      <input class="input tt-phasename" placeholder="Phase name (e.g. Permitting, Warranty)" style="font-weight:700;max-width:320px;margin-bottom:8px">
    </div>
    <button class="btn secondary small" style="margin-bottom:10px" onclick="ttAdd('${key}')">＋ Add task</button>`);
};
window.settingsSave = async function () {
  const disclosures = [...document.querySelectorAll('[data-disc]')].map(d => ({
    title: d.querySelector('.disc-title').value, body: d.querySelector('.disc-body').value,
  })).filter(d => d.title.trim());
  const taskTemplates = {};
  const existingPhase = Object.fromEntries((S.settings.phaseTemplate || []).map(p => [p.key, p]));
  const phaseTemplate = [];
  document.querySelectorAll('[data-ttphase]').forEach(ph => {
    const key = ph.dataset.ttphase;
    taskTemplates[key] = [...ph.querySelectorAll('[data-ttrow]')].map(r => ({
      title: r.querySelector('.tt-title').value,
      employeeId: r.querySelector('.tt-emp').value || null,
      dueOffsetDays: Number(r.querySelector('.tt-off').value) || 0,
    })).filter(t => t.title.trim());
    if (ph.dataset.newphase) {
      const name = (ph.querySelector('.tt-phasename')?.value || '').trim() || 'New Phase';
      phaseTemplate.push({ key, name, drawPct: 0, time: '', clientSummary: '', clientLabel: name });
    } else if (existingPhase[key]) {
      phaseTemplate.push(existingPhase[key]);
    }
  });
  const moduleTaskTemplates = {};
  document.querySelectorAll('[data-mtmodule]').forEach(mod => {
    moduleTaskTemplates[mod.dataset.mtmodule] = [...mod.querySelectorAll('[data-mtrow]')].map(r => ({
      title: r.querySelector('.mt-title').value,
      employeeId: r.querySelector('.mt-emp').value || null,
      dueOffsetDays: Number(r.querySelector('.mt-off').value) || 0,
    })).filter(t => t.title.trim());
  });
  const scopeTemplate = [...document.querySelectorAll('[data-scopesec]')].map(sec => ({
    key: sec.dataset.key || ('custom_' + Math.random().toString(36).slice(2, 8)),
    title: sec.querySelector('.sm-title').value,
    items: [...sec.querySelectorAll('.sm-line')].map(row => {
      const text = row.querySelector('.sm-item').value;
      const indent = Number(row.dataset.indent) || 0;
      return indent ? { text, indent } : text;
    }).filter(it => (typeof it === 'string' ? it : it.text).trim()),
  })).filter(s => s.title.trim());
  await api('PUT', '/api/settings', {
    taskTemplates,
    moduleTaskTemplates,
    phaseTemplate,
    scopeTemplate,
    companyName: $('#stName').value, companyEmail: $('#stEmail').value,
    companyPhone: $('#stPhone').value, companyAddress: $('#stAddr').value,
    gmail: { user: $('#stGUser').value.trim(), appPassword: $('#stGPass').value.trim() },
    quickbooks: { ...S.settings.quickbooks, realmId: $('#qbRealm').value.trim(), environment: $('#qbEnv').value, clientId: $('#qbCid').value.trim(), clientSecret: $('#qbSec').value.trim(), refreshToken: $('#qbTok').value.trim(), achFeeNote: $('#qbAch').value, ccFeeNote: $('#qbCc').value, passFeesToClient: $('#qbPass').checked },
    docuseal: { apiKey: $('#dsKey').value.trim(), apiBaseUri: $('#dsBase').value.trim() || 'https://api.docuseal.com' },
    dirtworks: { url: $('#dwUrl').value.trim() || 'https://dirtworks-ledger.onrender.com', exportToken: $('#dwToken').value.trim() },
    haulRates: { triAxle: Number($('#hrTriAxle').value) || 500, gravel: Number($('#hrGravel').value) || 1000 },
    disclosures,
  });
  await reload(); toast('Settings saved'); route();
};
window.testDocuseal = async function () {
  await settingsSave();
  try {
    await api('POST', '/api/settings/docuseal/test');
    toast('DocuSeal connected ✓');
  } catch (e) { toast(e.message, true); }
};
window.testDirtworks = async function () {
  await settingsSave();
  try {
    const r = await api('GET', '/api/dirtworks/jobs');
    toast(`Dirtworks connected ✓ · ${(r.jobs || []).length} job(s) found`);
  } catch (e) { toast(e.message, true); }
};
window.testQuickBooks = async function () {
  await settingsSave();
  try {
    const r = await api('POST', '/api/settings/quickbooks/test');
    if (r.ok) toast('QuickBooks connected ✓' + (r.companyName ? ' · ' + r.companyName : ''));
    else toast(r.error, true);
  } catch (e) { toast(e.message, true); }
};
window.testEmail = async function () {
  await settingsSave();
  try { const r = await api('POST', '/api/test-email', {}); toast(r.email.status === 'sent' ? 'Test email sent — check your inbox' : 'Not sent: ' + (r.email.error || r.email.status), r.email.status !== 'sent'); }
  catch (e) { toast(e.message, true); }
};

/* ============================== EULA ============================== */
function vEula() {
  $('#main').innerHTML = `
    <div style="max-width:760px">
      <h1>End User License Agreement</h1>
      <p class="muted">Last Updated: May 4, 2026</p>
      <div class="card">
        <p>This End User License Agreement ("Agreement") is a legal agreement between you ("User") and Infinity Pools ("Company") governing your use of the Infinity Pools Build Manager application ("App"). By accessing or using the App, you agree to be bound by this Agreement.</p>

        <h2>1. License Grant</h2>
        <p>Subject to the terms of this Agreement, Infinity Pools grants you a limited, non-exclusive, non-transferable, revocable license to use the App solely for internal pool construction scheduling and job management activities.</p>

        <h2>2. Restrictions</h2>
        <p>You may not: copy, modify, or distribute the App; reverse engineer or attempt to extract the source code; rent, lease, or lend the App; use the App for any unlawful purpose; or remove any proprietary notices or labels.</p>

        <h2>3. QuickBooks Integration</h2>
        <p>The App may connect to QuickBooks Online via OAuth 2.0 to sync invoicing and customer data. This data is used solely for display and operational purposes within the App. You may revoke this access at any time through your QuickBooks account settings.</p>

        <h2>4. DocuSeal Integration</h2>
        <p>The App may connect to DocuSeal to facilitate electronic contract signing. Documents transmitted through this integration are governed by DocuSeal's terms of service. Infinity Pools is not responsible for DocuSeal's availability or performance.</p>

        <h2>5. No Warranty</h2>
        <p>THE APP IS PROVIDED "AS IS" AND "AS AVAILABLE" WITHOUT WARRANTIES OF ANY KIND. INFINITY POOLS DOES NOT WARRANT THAT THE APP WILL BE UNINTERRUPTED, ERROR-FREE, OR SECURE.</p>

        <h2>6. Limitation of Liability</h2>
        <p>TO THE MAXIMUM EXTENT PERMITTED BY LAW, INFINITY POOLS SHALL NOT BE LIABLE FOR ANY INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL DAMAGES, OR LOST PROFITS ARISING FROM YOUR USE OF THE APP.</p>

        <h2>7. Termination</h2>
        <p>Infinity Pools may terminate this Agreement and your access to the App at any time for non-compliance with these terms. Upon termination, you must immediately cease all use of the App.</p>

        <h2>8. Governing Law</h2>
        <p>This Agreement is governed by the laws of the State of Tennessee. Any disputes arising under this Agreement shall be resolved in the courts of Tennessee.</p>

        <h2>9. Contact</h2>
        <p>For questions regarding this Agreement, contact us at <a href="mailto:admin@infinitypoolstn.com">admin@infinitypoolstn.com</a>.</p>
      </div>
      <p style="margin-top:12px"><a href="#/" class="btn secondary">← Back to Dashboard</a></p>
    </div>`;
}

/* ============================== Privacy Policy ============================== */
function vPrivacy() {
  $('#main').innerHTML = `
    <div style="max-width:760px">
      <h1>Privacy Policy</h1>
      <p class="muted">Last Updated: May 4, 2026</p>
      <div class="card">
        <p>This Privacy Policy describes how Infinity Pools ("we," "us," or "our") collects, uses, and protects information when you use the Infinity Pools Build Manager application ("App").</p>

        <h2>1. Information We Collect</h2>
        <p>We collect information you provide directly, including client names, email addresses, project details, and job scheduling data. If you connect QuickBooks Online, we also access invoicing and customer data from that service.</p>

        <h2>2. How We Use Your Information</h2>
        <p>Information is used exclusively for internal scheduling, job management, and invoicing operations. We do not sell, share, or disclose your data to third parties for marketing or any other purpose.</p>

        <h2>3. Data Storage &amp; Security</h2>
        <p>Your data is stored in encrypted cloud storage and transmitted over HTTPS. Access is restricted to authorized personnel only. While we take reasonable precautions, no system is completely secure and we cannot guarantee absolute security.</p>

        <h2>4. Data Retention</h2>
        <p>Active project data is retained for the duration of use. Archived job records are retained for up to 7 years for record-keeping and legal compliance purposes.</p>

        <h2>5. QuickBooks Integration</h2>
        <p>When you authorize QuickBooks Online access, we retrieve invoicing and customer data via OAuth 2.0. This data is used solely for display within the App and is not stored beyond operational needs. You may disconnect QuickBooks at any time through your QuickBooks account settings.</p>

        <h2>6. Your Rights</h2>
        <p>You may request access to, correction of, or deletion of your data at any time by contacting us. You may also revoke any third-party integration permissions (QuickBooks, DocuSeal) through those services directly.</p>

        <h2>7. Third-Party Services</h2>
        <p>The App integrates with Intuit QuickBooks and DocuSeal. These services have their own privacy policies that govern their data practices independently of this policy.</p>

        <h2>8. Policy Updates</h2>
        <p>We may update this Privacy Policy from time to time. Changes take effect upon posting. Continued use of the App after changes are posted constitutes acceptance of the updated policy.</p>

        <h2>9. Contact</h2>
        <p>For privacy questions or requests, contact us at <a href="mailto:admin@infinitypoolstn.com">admin@infinitypoolstn.com</a>.</p>
      </div>
      <p style="margin-top:12px"><a href="#/" class="btn secondary">← Back to Dashboard</a></p>
    </div>`;
}

/* ============================== boot ============================== */
window.toast = toast; window.closeModal = closeModal; window.api = api; window.reload = reload; window.route = route;
route();
