// Phase-lifecycle automation: phase completion -> next phase activates,
// dashboard alerts + Gmail to all employees, payment request to the client.
// Daily 7 AM digest covers approaching/overdue phase due dates and tasks.
const store = require('./store');
const mailer = require('./mailer');
const quickbooks = require('./quickbooks');
const { buildEventIcs, googleCalendarUrl } = require('./ics');

// "Add to your calendar" button (Google) + an .ics attachment for a scheduled
// event. Returns { html, attachments } to splice into a mailer.send() call so the
// recipient can add it to any calendar app (the .ics) or Google (the button).
function calendarExtras(event, client) {
  const gUrl = googleCalendarUrl(event, client);
  const html = `<p style="margin:16px 0">
    <a href="${gUrl}" style="display:inline-block;background:#0a5ea8;color:#fff;text-decoration:none;padding:11px 24px;border-radius:8px;font-weight:600;">➕ Add to your calendar</a>
    <span style="display:block;color:#4a6b85;font-size:12px;margin-top:6px">Google Calendar opens from the button; Apple Calendar &amp; Outlook can use the attached <b>event.ics</b> file.</span>
  </p>`;
  const attachments = [{
    filename: 'event.ics',
    content: buildEventIcs(event, client),
    contentType: 'text/calendar; method=PUBLISH; charset=UTF-8',
  }];
  return { html, attachments };
}

const fmtMoney = n => '$' + (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtDate = d => d ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—';

function phaseWeeksSpan(time) {
  // "Weeks 3-5" -> 3 weeks, "Week 9" -> 1 week
  const m = (time || '').match(/(\d+)\s*-\s*(\d+)/);
  return m ? (Number(m[2]) - Number(m[1]) + 1) : 1;
}

function paymentSecurityBlurb() {
  return `<p style="font-size:13px;color:#4a6b85;background:#eef6fc;border:1px solid #d7e8f5;border-radius:8px;padding:10px 14px;">
    <b>About this payment link:</b> payments are processed securely by Intuit QuickBooks — the same company behind TurboTax.
    Infinity Pools never sees or stores your card or bank details. The link opens your invoice on QuickBooks' secure (https) payment page,
    where you can pay by bank transfer (ACH) or card and download a receipt. If you'd rather pay by check, just reply to this email.</p>`;
}

function feeNote() {
  const q = store.data.settings.quickbooks;
  if (!q.passFeesToClient) return '';
  return `<p style="font-size:13px;color:#4a6b85;">Processing fees: ${q.achFeeNote}; ${q.ccFeeNote}. Checks incur no fee.</p>`;
}

/**
 * Create this draw's QuickBooks progress invoice unless one already exists or it's a
 * test job. This populates phase.paymentLink. Failures are non-fatal, but never
 * silent: a disconnected QuickBooks or an API error raises a dashboard alert so the
 * draw doesn't quietly go un-invoiced.
 */
async function ensurePhaseInvoice(client, phase, amount) {
  if (phase.qbInvoiceId || client.testMode || amount <= 0) return;
  if (!quickbooks.connected()) {
    store.addAlert(`QuickBooks is not connected — no invoice was created for the ${phase.name} draw at ${client.address}. Reconnect QuickBooks in Settings, then use Request Payment on that phase.`, { clientId: client.id, type: 'error' });
    return;
  }
  try { await quickbooks.createProgressInvoice(client, phase, amount); }
  catch (e) { store.addAlert('QuickBooks progress invoice failed for ' + client.address + ' (' + phase.name + '): ' + e.message, { clientId: client.id, type: 'error' }); }
}

/** Email the client a payment request for a phase draw. */
async function sendPaymentRequest(client, phase) {
  const amount = store.phaseAmount(client, phase);
  if (amount <= 0) return null;
  // Progressive invoicing: this draw is being requested (its phase has gone active),
  // so create its own QuickBooks invoice for just this draw's amount. If that fails
  // the email degrades to "your link is on its way."
  await ensurePhaseInvoice(client, phase, amount);
  // Prefer this phase's own progress-invoice pay link; fall back to a manually pasted
  // per-phase link, or (legacy jobs) the single master invoice's guest-pay link.
  const link = phase.paymentLink || (client.quickbooks && client.quickbooks.payLink) || phase.payLink || '';
  const portal = `/portal/${client.portalToken}`;
  const rec = await mailer.send({
    to: client.email,
    // Invoice-only recipients (bookkeeper, office manager) get every payment request.
    cc: store.billingEmails(client),
    subject: `Infinity Pools — ${phase.name} payment due for ${client.address}`,
    html: `<p>Hi ${client.name.split(' ')[0]},</p>
      <p>Your pool build at <b>${client.address}</b> is moving into the <b>${phase.name}</b> phase.
      Per your contract's Budget &amp; Timeline, the draw for this phase is:</p>
      <p style="font-size:26px;font-weight:700;color:#0a5ea8;margin:10px 0;">${fmtMoney(amount)} <span style="font-size:13px;color:#6b8aa5;font-weight:400;">(${phase.drawPct}% of contract total)</span></p>
      ${link ? `<p><a href="${link}" style="display:inline-block;background:#0a5ea8;color:#fff;text-decoration:none;padding:12px 28px;border-radius:8px;font-weight:600;">Pay securely with QuickBooks</a></p>` : '<p>We will follow up with your secure QuickBooks payment link shortly. You may also pay by check.</p>'}
      ${feeNote()}
      ${paymentSecurityBlurb()}
      <p>You can follow your build progress any time on your <a href="${portal}">project page</a>.</p>
      <p>Thank you!<br>Infinity Pools</p>`,
  });
  phase.paymentRequestedAt = new Date().toISOString();
  store.save();
  return rec;
}

/**
 * Auto-create the configured task workflow for a phase that just became
 * active. Due dates are offset from today; assignees get one email each
 * listing their new tasks.
 */
async function spawnPhaseTasks(client, phase) {
  const templates = (store.data.settings.taskTemplates || {})[phase.key] || [];
  const created = [];
  for (const t of templates) {
    if (!t.title || !String(t.title).trim()) continue;
    const due = new Date();
    due.setDate(due.getDate() + (Number(t.dueOffsetDays) || 0));
    const task = {
      id: store.id(), title: t.title, details: t.details || '',
      employeeId: t.employeeId || null, clientId: client.id,
      dueDate: due.toISOString().slice(0, 10), status: 'open',
      createdAt: new Date().toISOString(), source: 'auto',
    };
    store.data.tasks.push(task);
    created.push(task);
  }
  if (!created.length) return created;
  store.addAlert(`${client.address}: ${created.length} task(s) auto-created for ${phase.name}`, { clientId: client.id, type: 'info' });

  // one email per assignee with their new tasks
  const byEmp = {};
  for (const t of created) if (t.employeeId) (byEmp[t.employeeId] = byEmp[t.employeeId] || []).push(t);
  for (const [empId, tasks] of Object.entries(byEmp)) {
    const emp = store.data.employees.find(e => e.id === empId);
    if (!emp || !emp.email) continue;
    await mailer.send({
      to: emp.email,
      subject: `New tasks — ${phase.name} at ${client.address}`,
      html: `<p>Hi ${emp.name.split(' ')[0]},</p>
        <p>The <b>${phase.name}</b> phase just started at <b>${client.address}</b>. Your tasks:</p>
        <ul>${tasks.map(t => `<li><b>${t.title}</b> — due ${fmtDate(t.dueDate)}</li>`).join('')}</ul>`,
    });
  }
  store.save();
  return created;
}

/**
 * Remove a module's auto-generated tasks for a client (used when a stage is
 * reset to Not started, and before re-spawning on start so there are no
 * duplicates). Matches tasks tagged with this module, plus legacy auto tasks
 * whose title matches the module's template (so tasks created before tagging
 * are cleaned up too). Returns how many were removed.
 */
function clearModuleTasks(client, moduleKey) {
  const titles = new Set(((store.data.settings.moduleTaskTemplates || {})[moduleKey] || []).map(t => t.title));
  const before = store.data.tasks.length;
  store.data.tasks = store.data.tasks.filter(t =>
    !(t.clientId === client.id && (t.module === moduleKey || (t.source === 'auto' && titles.has(t.title)))));
  return before - store.data.tasks.length;
}

/**
 * Auto-create the configured task workflow for an optional project module
 * (Site Excavation / Landscaping) whose stage was just started. Mirrors
 * spawnPhaseTasks: due dates offset from today; assignees each get one email.
 * Clears any prior tasks for this module first so re-starting never duplicates.
 */
async function spawnModuleTasks(client, moduleKey) {
  const label = moduleKey === 'siteExcavation' ? 'Site Excavation' : 'Landscaping';
  clearModuleTasks(client, moduleKey);
  const templates = (store.data.settings.moduleTaskTemplates || {})[moduleKey] || [];
  const created = [];
  for (const t of templates) {
    if (!t.title || !String(t.title).trim()) continue;
    const due = new Date();
    due.setDate(due.getDate() + (Number(t.dueOffsetDays) || 0));
    const task = {
      id: store.id(), title: t.title, details: t.details || '',
      employeeId: t.employeeId || null, clientId: client.id,
      dueDate: due.toISOString().slice(0, 10), status: 'open',
      createdAt: new Date().toISOString(), source: 'auto', module: moduleKey,
    };
    store.data.tasks.push(task);
    created.push(task);
  }
  if (!created.length) return created;
  store.addAlert(`${client.address}: ${created.length} task(s) auto-created for ${label}`, { clientId: client.id, type: 'info' });

  const byEmp = {};
  for (const t of created) if (t.employeeId) (byEmp[t.employeeId] = byEmp[t.employeeId] || []).push(t);
  for (const [empId, tasks] of Object.entries(byEmp)) {
    const emp = store.data.employees.find(e => e.id === empId);
    if (!emp || !emp.email) continue;
    await mailer.send({
      to: emp.email,
      subject: `New tasks — ${label} at ${client.address}`,
      html: `<p>Hi ${emp.name.split(' ')[0]},</p>
        <p>The <b>${label}</b> stage just started at <b>${client.address}</b>. Your tasks:</p>
        <ul>${tasks.map(t => `<li><b>${t.title}</b> — due ${fmtDate(t.dueDate)}</li>`).join('')}</ul>`,
    });
  }
  store.save();
  return created;
}

/** Mark a phase complete, activate the next, alert everyone. */
async function completePhase(client, phaseKey) {
  const idx = client.phases.findIndex(p => p.key === phaseKey);
  if (idx === -1) throw new Error('Unknown phase');
  const phase = client.phases[idx];
  phase.status = 'complete';
  phase.completedAt = new Date().toISOString();

  const next = client.phases[idx + 1] || null;
  let nextMsg = '';
  if (next) {
    next.status = 'active';
    next.startedAt = new Date().toISOString();
    if (!next.dueDate) {
      const due = new Date();
      due.setDate(due.getDate() + 7 * phaseWeeksSpan(next.time));
      next.dueDate = due.toISOString().slice(0, 10);
    }
    nextMsg = `Next phase: <b>${next.name}</b>, target completion ${fmtDate(next.dueDate)}.`;
  } else {
    client.status = 'completed';
    nextMsg = 'This was the final phase — the build is complete! 🎉';
  }

  store.addAlert(`${client.address}: ${phase.name} complete. ${next ? 'Now in ' + next.name + ' (due ' + fmtDate(next.dueDate) + ')' : 'BUILD COMPLETE'}`, { clientId: client.id, type: 'phase' });

  // Email every employee
  const emails = mailer.allEmployeeEmails();
  if (emails.length) {
    await mailer.send({
      to: emails,
      subject: `[${client.address}] ${phase.name} complete${next ? ' → ' + next.name + ' now active' : ' — BUILD COMPLETE'}`,
      html: `<p><b>${client.address}</b> (${client.name})</p>
        <p>The <b>${phase.name}</b> phase was marked complete on ${fmtDate(phase.completedAt)}.</p>
        <p>${nextMsg}</p>
        ${next && next.drawPct > 0 ? `<p>The ${next.drawPct}% draw (${fmtMoney(store.phaseAmount(client, next))}) payment request ${client.email ? 'has been emailed to the client' : 'needs to be sent'}.</p>` : ''}`,
    });
  }

  // Payment request to client for the next phase draw
  if (next && next.drawPct > 0) {
    if (client.email) await sendPaymentRequest(client, next);
    // No client email to request it from — still bill the draw in QuickBooks
    // (invoice-only recipients, if any, go on it) so it's not lost.
    else await ensurePhaseInvoice(client, next, store.phaseAmount(client, next));
  }
  // Auto-create the next phase's task workflow
  if (next) await spawnPhaseTasks(client, next);
  store.save();
  return { phase, next };
}

/** Daily digest: phases due soon/overdue + tasks due soon/overdue. */
async function dailyDigest() {
  const today = new Date().toISOString().slice(0, 10);
  const soon = new Date(); soon.setDate(soon.getDate() + (store.data.settings.alertDaysBefore || 3));
  const soonStr = soon.toISOString().slice(0, 10);

  const phaseItems = [];
  for (const c of store.data.clients) {
    if (c.status !== 'active') continue;
    for (const p of c.phases) {
      if (p.status === 'active' && p.dueDate) {
        if (p.dueDate < today) phaseItems.push({ c, p, label: 'OVERDUE' });
        else if (p.dueDate <= soonStr) phaseItems.push({ c, p, label: 'due soon' });
      }
    }
  }
  const taskItems = store.data.tasks.filter(t => t.status !== 'done' && t.dueDate && t.dueDate <= soonStr);

  if (!phaseItems.length && !taskItems.length) return null;

  for (const i of phaseItems) {
    store.addAlert(`${i.c.address}: ${i.p.name} is ${i.label} (due ${fmtDate(i.p.dueDate)})`, { clientId: i.c.id, type: i.label === 'OVERDUE' ? 'error' : 'warning' });
  }
  for (const t of taskItems) {
    const emp = store.data.employees.find(e => e.id === t.employeeId);
    store.addAlert(`Task "${t.title}" (${emp ? emp.name : 'unassigned'}) due ${fmtDate(t.dueDate)}`, { clientId: t.clientId, type: 'warning' });
  }

  const emails = mailer.allEmployeeEmails();
  if (emails.length) {
    const phaseRows = phaseItems.map(i => `<li><b>${i.c.address}</b> — ${i.p.name} <span style="color:${i.label === 'OVERDUE' ? '#b00020' : '#9a6700'}">${i.label}</span> (due ${fmtDate(i.p.dueDate)})</li>`).join('');
    const taskRows = taskItems.map(t => {
      const emp = store.data.employees.find(e => e.id === t.employeeId);
      const cl = store.data.clients.find(c => c.id === t.clientId);
      return `<li>"${t.title}" — ${emp ? emp.name : 'unassigned'}${cl ? ' @ ' + cl.address : ''} (due ${fmtDate(t.dueDate)})</li>`;
    }).join('');
    await mailer.send({
      to: emails,
      subject: `Infinity Pools daily alert — ${phaseItems.length} phase(s), ${taskItems.length} task(s) need attention`,
      html: `${phaseRows ? '<p><b>Build phases:</b></p><ul>' + phaseRows + '</ul>' : ''}
             ${taskRows ? '<p><b>Tasks:</b></p><ul>' + taskRows + '</ul>' : ''}`,
    });
  }
  return { phases: phaseItems.length, tasks: taskItems.length };
}

/**
 * Day-before and morning-of reminders for scheduled dates (calendar events +
 * open dated tasks). Run daily at 7am: an item dated tomorrow gets its
 * "dayBefore" reminder, an item dated today gets its "morningOf" reminder.
 * Each slot is sent at most once (tracked on item.remindersSent). Recipients are
 * the assigned employee (if any) plus the admin email.
 */
async function sendScheduleReminders() {
  const today = new Date().toISOString().slice(0, 10);
  const t = new Date(); t.setDate(t.getDate() + 1);
  const tomorrow = t.toISOString().slice(0, 10);
  const adminEmail = (store.data.settings.companyEmail || '').trim();

  // Unified scheduled items: calendar events + open tasks that have a due date.
  const items = [];
  for (const ev of (store.data.events || [])) {
    items.push({ ref: ev, kind: 'event', date: ev.date, title: ev.title, details: ev.details, time: ev.time, employeeId: ev.employeeId, clientId: ev.clientId });
  }
  for (const tk of (store.data.tasks || [])) {
    if (tk.status === 'done' || !tk.dueDate) continue;
    items.push({ ref: tk, kind: 'task', date: tk.dueDate, title: tk.title, details: tk.details, time: '', employeeId: tk.employeeId, clientId: tk.clientId });
  }

  let sent = 0;
  for (const it of items) {
    const slot = it.date === tomorrow ? 'dayBefore' : it.date === today ? 'morningOf' : null;
    if (!slot) continue;
    it.ref.remindersSent = it.ref.remindersSent || {};
    if (it.ref.remindersSent[slot]) continue; // already reminded for this slot

    const emp = store.data.employees.find(e => e.id === it.employeeId);
    const cl = store.data.clients.find(c => c.id === it.clientId);
    const to = [...new Set([emp && emp.email, adminEmail].filter(Boolean))];
    const when = slot === 'dayBefore' ? 'tomorrow' : 'today';
    if (to.length) {
      // Offer "add to your calendar" for calendar events (and dated tasks too).
      const calEvent = { id: it.ref.id, title: it.title, details: it.details, date: it.date, endDate: it.ref.endDate || '', time: it.time };
      const cal = calendarExtras(calEvent, cl);
      await mailer.send({
        to,
        subject: `Reminder: ${it.title}${cl ? ' — ' + cl.address : ''} (${when})`,
        html: `<p><b>${it.kind === 'event' ? '🗓 Scheduled event' : '✅ Task'} ${when}:</b></p>
          <p style="font-size:17px;font-weight:600;color:#0a5ea8;">${it.title}</p>
          ${it.details ? `<p>${it.details}</p>` : ''}
          <p>Date: <b>${fmtDate(it.date)}</b>${it.time ? ` at <b>${it.time}</b>` : ''}${cl ? `<br>Project: <b>${cl.address}</b>` : ''}${emp ? `<br>Assigned to: ${emp.name}` : ''}</p>
          ${cal.html}`,
        attachments: cal.attachments,
      });
    }
    it.ref.remindersSent[slot] = new Date().toISOString();
    store.addAlert(`${when === 'tomorrow' ? 'Day-before' : 'Morning-of'} reminder: "${it.title}"${cl ? ' @ ' + cl.address : ''} (${fmtDate(it.date)})`, { clientId: it.clientId || null, type: 'info' });
    sent++;
  }
  if (sent) store.save();
  return { sent };
}

/**
 * Email alert when a calendar event is added — to the assigned employee (if any)
 * and the admin email. Also records a dashboard alert.
 */
async function notifyEventAdded(event) {
  const emp = store.data.employees.find(e => e.id === event.employeeId);
  const cl = store.data.clients.find(c => c.id === event.clientId);
  const adminEmail = (store.data.settings.companyEmail || '').trim();
  store.addAlert(`📅 Calendar event added: "${event.title}"${cl ? ' @ ' + cl.address : ''}${event.date ? ' on ' + fmtDate(event.date) : ''}`, { clientId: event.clientId || null, type: 'info' });
  const to = [...new Set([emp && emp.email, adminEmail].filter(Boolean))];
  if (!to.length) return null;
  const cal = calendarExtras(event, cl);
  return mailer.send({
    to,
    subject: `New calendar event: ${event.title}${cl ? ' — ' + cl.address : ''}`,
    html: `<p>A new event was added to the calendar:</p>
      <p style="font-size:17px;font-weight:600;color:#0a5ea8;">${event.title}</p>
      ${event.details ? `<p>${event.details}</p>` : ''}
      <p>Date: <b>${fmtDate(event.date)}</b>${event.time ? ` at <b>${event.time}</b>` : ''}${cl ? `<br>Project: <b>${cl.address}</b>` : ''}${emp ? `<br>Assigned to: ${emp.name}` : ''}</p>
      ${cal.html}
      <p style="color:#4a6b85;font-size:13px">You'll also get a reminder the day before and the morning of.</p>`,
    attachments: cal.attachments,
  });
}

/** Reminder email for one task. */
async function taskReminder(task) {
  const emp = store.data.employees.find(e => e.id === task.employeeId);
  if (!emp || !emp.email) throw new Error('Task has no assignee with an email address');
  const cl = store.data.clients.find(c => c.id === task.clientId);
  return mailer.send({
    to: emp.email,
    subject: `Task reminder: ${task.title}${cl ? ' — ' + cl.address : ''}`,
    html: `<p>Hi ${emp.name.split(' ')[0]},</p>
      <p>Reminder about your task${cl ? ` for <b>${cl.address}</b>` : ''}:</p>
      <p style="font-size:17px;font-weight:600;color:#0a5ea8;">${task.title}</p>
      ${task.details ? `<p>${task.details}</p>` : ''}
      <p>Due: <b>${fmtDate(task.dueDate)}</b></p>`,
  });
}

module.exports = { completePhase, sendPaymentRequest, dailyDigest, sendScheduleReminders, notifyEventAdded, taskReminder, spawnPhaseTasks, spawnModuleTasks, clearModuleTasks, fmtMoney, fmtDate };
