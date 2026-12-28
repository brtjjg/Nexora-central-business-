// Mount BEFORE your 404 handler:  app.use('/api', require('./submission'));
const express = require('express');
const multer = require('multer');
const path = require('path');
const { randomBytes, createHmac } = require('crypto');
const { Pool } = require('pg');
const router = express.Router();
const db = new Pool({ connectionString: process.env.DATABASE_URL });

const ready = (async () => {
  await db.query(`
    CREATE TABLE IF NOT EXISTS submissions (
      id SERIAL PRIMARY KEY, type TEXT NOT NULL, reference TEXT UNIQUE NOT NULL,
      data JSONB NOT NULL, status TEXT NOT NULL DEFAULT 'new',
      file_name TEXT, file_data BYTEA, created_at TIMESTAMPTZ DEFAULT now());
    CREATE TABLE IF NOT EXISTS vacancies (reference TEXT PRIMARY KEY, data JSONB NOT NULL);`);
  const { rows } = await db.query('SELECT 1 FROM vacancies LIMIT 1');
  if (!rows.length) for (const v of require('./vacancies.seed.json'))
    await db.query('INSERT INTO vacancies VALUES ($1,$2) ON CONFLICT DO NOTHING', [v.reference, v]);
})();
ready.catch(e => console.error('DB setup failed:', e.message));

const wrap = fn => (req, res, next) => ready.then(() => fn(req, res, next)).catch(e => {
  console.error(e); res.status(500).json({ error: 'Please wait a moment and try again.' });
});

// Branded layout for every email. Table layout and inline styles, so Gmail keeps them.
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
function emailHtml(subject, text) {
  const site = 'https://nexora-central-business-frontend.vercel.app/assets/images/';
  const logo = process.env.EMAIL_LOGO_URL || site + 'nexora-logo.png';
  const banner = process.env.EMAIL_BANNER_URL || site + 'nexora-insights-welcome.png';
  const ref = (subject.match(/NX-[A-Z]+-\d{4}-[0-9A-F]+/) || [])[0];
  const font = 'font-family:Inter,Arial,Helvetica,sans-serif;';
  const brand = logo
    ? `<img src="${esc(logo)}" alt="Nexora Central Business" width="150" style="display:block;margin:0 auto;height:auto;border:0;">`
    : `<div style="${font}color:#ffffff;font-size:22px;font-weight:bold;letter-spacing:2px;">NEXORA</div><div style="${font}color:#22D3EE;font-size:13px;">Central Business</div>`;
  const image = banner
    ? `<tr><td><img src="${esc(banner)}" alt="" width="600" style="display:block;width:100%;height:auto;border:0;"></td></tr>` : '';
  const refBox = ref
    ? `<div style="margin-top:24px;padding:16px;background:#F3F6FA;border-left:4px solid #22D3EE;${font}color:#101E38;font-size:13px;">Reference number<br><strong style="font-size:18px;">${esc(ref)}</strong></div>` : '';
  return `<!doctype html><html><body style="margin:0;padding:0;background:#F3F6FA;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F3F6FA;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:12px;overflow:hidden;">
<tr><td align="center" style="text-align:center;background:#101E38;padding:24px 28px;border-bottom:4px solid #22D3EE;">${brand}</td></tr>
<tr><td style="padding:28px;">
<h1 style="margin:0 0 16px;${font}color:#101E38;font-size:21px;line-height:1.35;">${esc(subject)}</h1>
<div style="${font}color:#334155;font-size:15px;line-height:1.7;">${esc(text).replace(/\r?\n/g, '<br>')}</div>${refBox}</td></tr>${image}
<tr><td style="background:#101E38;padding:20px 28px;${font}color:#CBD5E1;font-size:12px;line-height:1.6;"><strong style="color:#ffffff;">Nexora Central Business</strong><br>Innovating today. Empowering tomorrow.<br>&copy; ${new Date().getFullYear()} Nexora Central Business</td></tr>
</table></td></tr></table></body></html>`;
}

// Email goes over HTTPS (Brevo), so it also works where SMTP ports are blocked
async function sendMail(to, subject, text, replyTo) {
  if (!process.env.BREVO_API_KEY || !process.env.MAIL_FROM || !to)
    return console.warn('Email not configured:', subject), false;
  const r = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': process.env.BREVO_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sender: { name: 'Nexora Central Business', email: process.env.MAIL_FROM },
      to: [{ email: to }], replyTo: { email: replyTo || process.env.MAIL_FROM },
      subject, textContent: text, htmlContent: emailHtml(subject, text)
    })
  });
  if (!r.ok) console.error('Email failed:', r.status, await r.text());
  return r.ok;
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 30 },
  fileFilter: (req, file, cb) => cb(null, /\.(pdf|docx?|pptx?|xlsx?|txt|png|jpe?g)$/i.test(file.originalname))
});
const hits = new Map();
setInterval(() => hits.clear(), 15 * 60 * 1000).unref();
const limit = (req, res, next) => {
  const n = (hits.get(req.ip) || 0) + 1; hits.set(req.ip, n);
  n > 10 ? res.status(429).json({ error: 'Too many submissions. Try again later.' }) : next();
};

function submit(type, prefix, required, inbox, needsFile) {
  return wrap(async (req, res) => {
    const data = { ...req.body };
    const missing = required.filter(k => !String(data[k] || '').trim());
    if (needsFile && !req.file) missing.push('file');
    if (missing.length) return res.status(400).json({ error: 'Missing: ' + missing.join(', ') });
    const reference = `NX-${prefix}-${new Date().getFullYear()}-${randomBytes(4).toString('hex').toUpperCase()}`;
    await db.query('INSERT INTO submissions (type,reference,data,file_name,file_data) VALUES ($1,$2,$3,$4,$5)',
      [type, reference, data, req.file && path.basename(req.file.originalname), req.file && req.file.buffer]);
    res.status(201).json({ reference });
    const details = Object.entries(data).map(([k, v]) => `${k}: ${v}`).join('\n');
    Promise.all([
      sendMail(inbox, `New ${type}: ${reference}`, details),
      sendMail(data.email, `We received your submission (${reference})`,
        `Thank you for choosing Nexora Central Business. We have received your ${{ contact: 'message', application: 'job application', partnership: 'partnership proposal' }[type]}.\n\nWhat happens next: our team will review it and contact you where a response is required. Please keep your reference number.\n\nReference: ${reference}`)
    ]).catch(e => console.error('Email error:', e.message));
  });
}
const form = express.urlencoded({ extended: false });
router.post('/contact', limit, upload.single('attachment'), require('./clean'), express.json(), form,
  submit('contact', 'CON', ['email', 'message'], process.env.CONTACT_EMAIL));
router.post('/careers/applications', limit, upload.single('cv'), require('./clean'),
  submit('application', 'APP', ['fullName', 'email', 'position'], process.env.CAREERS_EMAIL, true));
router.post('/partnerships', limit, upload.single('documents'), require('./clean'),
  submit('partnership', 'PRT', ['fullName', 'email', 'proposalTitle'], process.env.PARTNERSHIPS_EMAIL));

router.get('/careers/vacancies', wrap(async (req, res) => {
  const { rows } = await db.query("SELECT data FROM vacancies WHERE data->>'status' <> 'Draft' ORDER BY reference");
  res.json({ vacancies: rows.map(r => r.data) });
}));

// HR only: asks your existing /auth/me who is signed in
const ROLES = (process.env.HR_ROLES || 'admin,hr,hr_manager,super_admin').toLowerCase().split(',');
const requireHR = wrap(async (req, res, next) => {
  const self = process.env.SELF_URL || 'https://nexora-central-business.onrender.com';
  const r = await fetch(`${self}/api/auth/me`, {
    headers: { cookie: req.headers.cookie || '', authorization: req.headers.authorization || '' }
  });
  const user = r.ok ? (await r.json()).user : null;
  if (!user) return res.status(401).json({ error: 'Sign in required' });
  if (!ROLES.includes(String(user.role).toLowerCase())) return res.status(403).json({ error: 'HR access only' });
  next();
});

router.get('/hr/submissions/:type', requireHR, wrap(async (req, res) => {
  const { rows } = await db.query(
    'SELECT id,reference,data,status,file_name,created_at FROM submissions WHERE type=$1 ORDER BY id DESC', [req.params.type]);
  res.json({ items: rows });
}));
router.get('/hr/files/:id', requireHR, wrap(async (req, res) => {
  const { rows } = await db.query('SELECT file_name,file_data FROM submissions WHERE id=$1', [Number(req.params.id) || 0]);
  if (!rows[0]?.file_data) return res.sendStatus(404);
  res.attachment(rows[0].file_name).send(rows[0].file_data);
}));
const jsonOnly = (req, res, next) => req.is('application/json') ? next() : res.sendStatus(415);
router.patch('/hr/submissions/:id', requireHR, jsonOnly, express.json(), wrap(async (req, res) => {
  await db.query('UPDATE submissions SET status=$1 WHERE id=$2', [String(req.body.status), Number(req.params.id) || 0]);
  res.json({ ok: true });
}));
router.post('/hr/submissions/:id/reply', requireHR, jsonOnly, express.json(), wrap(async (req, res) => {
  const subject = String(req.body.subject || '').trim(), message = String(req.body.message || '').trim();
  if (!subject || !message) return res.status(400).json({ error: 'Subject and message are required' });
  const { rows } = await db.query('SELECT type,data FROM submissions WHERE id=$1', [Number(req.params.id) || 0]);
  if (!rows[0]) return res.status(404).json({ error: 'Submission not found' });
  const inbox = { contact: process.env.CONTACT_EMAIL, application: process.env.CAREERS_EMAIL,
    partnership: process.env.PARTNERSHIPS_EMAIL }[rows[0].type];
  if (!await sendMail(rows[0].data.email, subject, message, inbox))
    return res.status(502).json({ error: 'Email was not sent. Check the email settings.' });
  await db.query("UPDATE submissions SET status='replied' WHERE id=$1", [Number(req.params.id)]);
  res.json({ ok: true });
}));
router.delete('/hr/submissions/:id', requireHR, wrap(async (req, res) => {
  await db.query('DELETE FROM submissions WHERE id=$1', [Number(req.params.id) || 0]);
  res.json({ ok: true });
}));
// Job alerts to newsletter subscribers, one email each so addresses stay private
const SELF = process.env.SELF_URL || 'https://nexora-central-business.onrender.com';
const sign = email => createHmac('sha256', process.env.BREVO_API_KEY || '').update(email).digest('hex');
async function jobRecipients() {
  const { rows } = await db.query("SELECT DISTINCT lower(trim(email)) AS email FROM newsletter_subscribers WHERE status='active' AND email IS NOT NULL");
  return rows.map(r => r.email);
}
async function sendJobAlerts(v, emails) {
  let sent = 0;
  for (const email of emails) {
    const stop = `${SELF}/api/careers/unsubscribe?email=${encodeURIComponent(email)}&token=${sign(email)}`;
    const ok = await sendMail(email, `New vacancy: ${v.title}`,
      `Nexora Central Business has a new opening.\n\n${v.title} (${v.reference})\n${v.employmentType}, ${v.location}\nDeadline: ${v.deadline || 'not set'}\n\n${v.description || ''}\n\nApply: https://nexora-central-business-frontend.vercel.app/careers.html\n\nUnsubscribe: ${stop}`,
      process.env.CAREERS_EMAIL).catch(() => false);
    if (ok) sent++;
  }
  console.log(`Job alert ${v.reference}: ${sent} of ${emails.length} sent`);
}
const validLink = q => typeof q.email === 'string' && q.token === sign(q.email);
router.get('/careers/unsubscribe', (req, res) => {
  if (!validLink(req.query)) return res.status(400).send('Invalid link');
  res.send('<meta name="viewport" content="width=device-width"><form method="post"><p>Stop receiving Nexora newsletter and job emails?</p><button>Unsubscribe</button></form>');
});
router.post('/careers/unsubscribe', wrap(async (req, res) => {
  if (!validLink(req.query)) return res.status(400).send('Invalid link');
  await db.query("UPDATE newsletter_subscribers SET status='unsubscribed' WHERE lower(trim(email))=$1", [req.query.email]);
  res.send('You have been unsubscribed.');
}));

router.get('/hr/vacancies', requireHR, wrap(async (req, res) => {
  const { rows } = await db.query('SELECT data FROM vacancies ORDER BY reference');
  res.json({ vacancies: rows.map(r => r.data) });
}));
router.post('/hr/vacancies', requireHR, jsonOnly, express.json(), wrap(async (req, res) => {
  const { notify, ...v } = req.body;
  if (!v.reference || !v.title) return res.status(400).json({ error: 'Reference and title are required' });
  await db.query(`INSERT INTO vacancies VALUES ($1,$2)
    ON CONFLICT (reference) DO UPDATE SET data = vacancies.data || EXCLUDED.data`, [v.reference, v]);
  if (!notify || v.status !== 'Open') return res.json({ ok: true });
  try {
    const all = await jobRecipients();
    const batch = all.slice(0, Number(process.env.NOTIFY_LIMIT) || 200);
    res.json({ ok: true, notifying: batch.length, left: all.length - batch.length });
    sendJobAlerts(v, batch).catch(e => console.error('Job alert error:', e.message));
  } catch (e) {
    console.error('Job alert error:', e.message);
    res.json({ ok: true, warning: 'Saved, but subscribers could not be loaded.' });
  }
}));

router.use((err, req, res, next) =>
  err instanceof multer.MulterError ? res.status(400).json({ error: err.message }) : next(err));
module.exports = router;
