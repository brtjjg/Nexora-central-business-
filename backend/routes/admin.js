const express = require('express');
const router = express.Router();
const { createClient } = require('@supabase/supabase-js');
const jwt = require('jsonwebtoken');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

// ============================================================
// AUTH MIDDLEWARE
// ============================================================
const requireAuth = (req, res, next) => {
    const token = req.cookies.nx_session;
    if (!token) return res.status(401).json({ error: 'Unauthorized' });
    try {
        req.user = jwt.verify(token, process.env.JWT_SECRET);
        next();
    } catch (e) { res.status(401).json({ error: 'Invalid session' }); }
};

const requireRole = (...roles) => (req, res, next) => {
    const token = req.cookies.nx_session;
    if (!token) return res.status(401).json({ error: 'Unauthorized' });
    try {
        const u = jwt.verify(token, process.env.JWT_SECRET);
        if (!roles.includes(u.role) && u.roleLevel > 2) return res.status(403).json({ error: 'Forbidden' });
        req.user = u;
        next();
    } catch (e) { res.status(401).json({ error: 'Invalid session' }); }
};

// ============================================================
// BREVO EMAIL HELPER
// ============================================================
async function sendBrevoEmail({ to, subject, htmlContent }) {
    const apiKey = process.env.BREVO_API_KEY;
    const senderEmail = process.env.BREVO_SENDER_EMAIL;
    const senderName = process.env.BREVO_SENDER_NAME || 'NEXORA Human Resources';

    if (!apiKey) throw new Error('BREVO_API_KEY is missing');
    if (!senderEmail) throw new Error('BREVO_SENDER_EMAIL is missing');

    let recipients;
    if (Array.isArray(to)) {
        recipients = to.map(r => typeof r === 'string' ? { email: r } : { email: r.email, name: r.name });
    } else if (typeof to === 'string') {
        recipients = [{ email: to }];
    } else if (to && to.email) {
        recipients = [{ email: to.email, name: to.name }];
    } else {
        throw new Error('Invalid recipient');
    }

    for (const r of recipients) {
        if (!r.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email)) {
            throw new Error(`Invalid email: ${r.email}`);
        }
    }

    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
            'Accept': 'application/json',
            'Content-Type': 'application/json',
            'api-key': apiKey
        },
        body: JSON.stringify({
            sender: { name: senderName, email: senderEmail },
            to: recipients,
            subject,
            htmlContent
        })
    });

    if (!res.ok) {
        let errBody = null;
        try { errBody = await res.json(); } catch (e) {}
        const msg = errBody?.message || errBody?.error || `Brevo error ${res.status}`;
        console.error('[Brevo Error]', errBody || msg);
        throw new Error(msg);
    }
    try { return await res.json(); } catch (e) { return { ok: true }; }
}

// ============================================================
// HELPERS
// ============================================================
async function getEmployeeByEmail(email) {
    const { data } = await supabase.from('employees')
        .select('id, full_name, email, role_id, business_id, department_id, reports_to')
        .eq('email', email).single();
    return data;
}

async function logAudit(employeeId, action, entityType, entityId, details) {
    try {
        await supabase.from('audit_logs').insert([{
            employee_id: employeeId, action,
            entity_type: entityType, entity_id: entityId,
            details: details || {}
        }]);
    } catch (e) { /* silent */ }
}

async function getHRTeam() {
    const { data } = await supabase.from('employees')
        .select('email, full_name, roles(name)')
        .eq('status', 'active');
    return (data || []).filter(e => ['HR Manager', 'HR Assistant'].includes(e.roles?.name));
}

// ============================================================
// TASKS
// ============================================================
router.get('/tasks', requireAuth, async (req, res) => {
    try {
        const { data } = await supabase.from('tasks').select('*').order('created_at', { ascending: false });
        res.json({ tasks: data || [] });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/tasks', requireRole('CEO','Director','Department Manager','HR Manager'), async (req, res) => {
    const { title, description, assigned_to, priority, deadline } = req.body;
    try {
        const me = await getEmployeeByEmail(req.user.email);
        const { data, error } = await supabase.from('tasks').insert([{
            title, description, assigned_to, assigned_by: me?.id,
            priority: priority || 'medium', deadline, status: 'pending'
        }]).select().single();
        if (error) throw error;

        await logAudit(me?.id, 'task_created', 'task', data.id, { title });

        // 📧 Notify assignee
        try {
            const { data: assignee } = await supabase.from('employees')
                .select('email, full_name').eq('id', assigned_to).single();
            if (assignee?.email) {
                await sendBrevoEmail({
                    to: { email: assignee.email, name: assignee.full_name },
                    subject: `New Task Assigned: ${title}`,
                    htmlContent: `
                        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #333;">
                            <div style="background:#101E38; padding:20px; text-align:center;">
                                <h1 style="color:#fff; margin:0; letter-spacing:2px;">NEXORA</h1>
                            </div>
                            <div style="padding:30px; border:1px solid #e2e8f0; border-top:none;">
                                <h2 style="color:#101E38; margin-top:0;">New Task Assigned</h2>
                                <p>Hi ${assignee.full_name},</p>
                                <p><strong>${me?.full_name || 'A manager'}</strong> has assigned you a new task:</p>
                                <div style="background:#F1F5F9; border-left:4px solid #2563EB; padding:15px; margin:20px 0;">
                                    <p style="margin:0 0 6px 0;"><strong>${title}</strong></p>
                                    <p style="margin:0; font-size:14px; color:#475569;">${description || ''}</p>
                                    <p style="margin:10px 0 0 0; font-size:13px; color:#64748b;">
                                        <strong>Priority:</strong> ${priority || 'medium'}<br>
                                        <strong>Deadline:</strong> ${deadline || 'No deadline'}
                                    </p>
                                </div>
                                <div style="text-align:center; margin:30px 0;">
                                    <a href="https://nexora-central-business-frontend.vercel.app/" style="background:#2563EB; color:#fff; padding:12px 24px; text-decoration:none; border-radius:6px; font-weight:bold;">Open Dashboard</a>
                                </div>
                            </div>
                        </div>
                    `
                });
            }
        } catch (e) { console.error('Task assign email failed:', e.message); }

        res.status(201).json({ task: data });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.patch('/tasks/:id', requireAuth, async (req, res) => {
    try {
        const { data, error } = await supabase.from('tasks').update(req.body).eq('id', req.params.id).select().single();
        if (error) throw error;
        res.json({ task: data });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.delete('/tasks/:id', requireRole('CEO','Director','Department Manager'), async (req, res) => {
    try {
        await supabase.from('tasks').delete().eq('id', req.params.id);
        res.json({ success: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ============================================================
// PROJECTS
// ============================================================
router.get('/projects', requireAuth, async (req, res) => {
    try {
        const { data } = await supabase.from('projects').select('*').order('created_at', { ascending: false });
        res.json({ projects: data || [] });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/projects', requireRole('CEO','Director','Department Manager'), async (req, res) => {
    const { name, description, status, start_date, end_date, progress } = req.body;
    try {
        const me = await getEmployeeByEmail(req.user.email);
        const { data, error } = await supabase.from('projects').insert([{
            name, description, status: status || 'active',
            manager_id: me?.id, start_date, end_date, progress: progress || 0
        }]).select().single();
        if (error) throw error;
        res.status(201).json({ project: data });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.patch('/projects/:id', requireAuth, async (req, res) => {
    try {
        const { data, error } = await supabase.from('projects').update(req.body).eq('id', req.params.id).select().single();
        if (error) throw error;
        res.json({ project: data });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ============================================================
// BUSINESSES
// ============================================================
router.get('/businesses', requireAuth, async (req, res) => {
    try {
        const { data } = await supabase.from('businesses').select('*').order('name');
        res.json({ businesses: data || [] });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/businesses', requireRole('CEO'), async (req, res) => {
    try {
        const { data, error } = await supabase.from('businesses').insert([req.body]).select().single();
        if (error) throw error;
        res.status(201).json({ business: data });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ============================================================
// DEPARTMENTS
// ============================================================
router.get('/departments', requireAuth, async (req, res) => {
    try {
        const { data } = await supabase.from('departments').select('*').order('name');
        res.json({ departments: data || [] });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/departments', requireRole('CEO','HR Manager'), async (req, res) => {
    try {
        const { data, error } = await supabase.from('departments').insert([req.body]).select().single();
        if (error) throw error;
        res.status(201).json({ department: data });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ============================================================
// ROLES
// ============================================================
router.get('/roles', requireAuth, async (req, res) => {
    try {
        const { data } = await supabase.from('roles').select('*').order('level');
        res.json({ roles: data || [] });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ============================================================
// ANNOUNCEMENTS (📧 Emails all active employees)
// ============================================================
router.get('/announcements', requireAuth, async (req, res) => {
    try {
        const { data } = await supabase.from('announcements').select('*').order('created_at', { ascending: false });
        res.json({ announcements: data || [] });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/announcements', requireRole('CEO','HR Manager','Director'), async (req, res) => {
    try {
        const me = await getEmployeeByEmail(req.user.email);
        const { data, error } = await supabase.from('announcements').insert([{
            title: req.body.title, content: req.body.content,
            department: req.body.department || 'All', created_by: me?.id
        }]).select().single();
        if (error) throw error;

        // 📧 Email all active employees
        const { data: employees } = await supabase.from('employees')
            .select('email, full_name').eq('status', 'active');

        let sent = 0, failed = 0;
        for (const emp of employees || []) {
            if (!emp.email) continue;
            try {
                await sendBrevoEmail({
                    to: { email: emp.email, name: emp.full_name },
                    subject: `NEXORA Announcement: ${req.body.title}`,
                    htmlContent: `
                        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #333;">
                            <div style="background:#101E38; padding:20px; text-align:center;">
                                <h1 style="color:#fff; margin:0; letter-spacing:2px;">NEXORA</h1>
                                <p style="color:#94a3b8; margin:5px 0 0 0; font-size:11px; letter-spacing:4px;">ANNOUNCEMENT</p>
                            </div>
                            <div style="padding:30px; border:1px solid #e2e8f0; border-top:none;">
                                <h2 style="color:#101E38; margin-top:0;">${req.body.title}</h2>
                                <p style="white-space:pre-wrap; line-height:1.7;">${req.body.content}</p>
                                <p style="color:#64748b; font-size:12px; margin-top:24px;">Posted by ${me?.full_name || 'Nexora Management'} on ${new Date().toLocaleDateString('en-GB')}</p>
                                <div style="text-align:center; margin:30px 0;">
                                    <a href="https://nexora-central-business-frontend.vercel.app/" style="background:#2563EB; color:#fff; padding:12px 24px; text-decoration:none; border-radius:6px; font-weight:bold;">Open Dashboard</a>
                                </div>
                            </div>
                        </div>
                    `
                });
                sent++;
                await new Promise(r => setTimeout(r, 400));
            } catch (e) { failed++; console.error(`Announcement email failed for ${emp.email}:`, e.message); }
        }

        res.status(201).json({ announcement: data, emailSummary: { sent, failed } });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ============================================================
// MESSAGES (📧 Emails recipient)
// ============================================================
router.get('/messages', requireAuth, async (req, res) => {
    try {
        const me = await getEmployeeByEmail(req.user.email);
        const { data } = await supabase.from('messages').select('*')
            .or(`sender_id.eq.${me.id},recipient_id.eq.${me.id}`)
            .order('created_at', { ascending: false });
        res.json({ messages: data || [] });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/messages', requireAuth, async (req, res) => {
    try {
        const me = await getEmployeeByEmail(req.user.email);
        const { recipient_id, subject, body } = req.body;

        const { data: message, error } = await supabase.from('messages').insert([{
            sender_id: me.id, recipient_id, subject, body
        }]).select().single();
        if (error) throw error;

        // 📧 Notify recipient
        try {
            const { data: recipient } = await supabase.from('employees')
                .select('email, full_name').eq('id', recipient_id).single();
            if (recipient?.email) {
                await sendBrevoEmail({
                    to: { email: recipient.email, name: recipient.full_name },
                    subject: `NEXORA Message: ${subject || '(no subject)'}`,
                    htmlContent: `
                        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #333;">
                            <div style="background:#101E38; padding:20px; text-align:center;">
                                <h1 style="color:#fff; margin:0; letter-spacing:2px;">NEXORA</h1>
                            </div>
                            <div style="padding:30px; border:1px solid #e2e8f0; border-top:none;">
                                <h2 style="color:#101E38; margin-top:0;">New Internal Message</h2>
                                <p>Hi ${recipient.full_name},</p>
                                <p>You have received a new message from <strong>${me.full_name}</strong>.</p>
                                <div style="background:#F1F5F9; border-left:4px solid #2563EB; padding:15px; margin:20px 0;">
                                    <p style="margin:0 0 8px 0; font-size:13px; color:#64748b;"><strong>Subject:</strong> ${subject || '(no subject)'}</p>
                                    <p style="margin:0; white-space:pre-wrap;">${body}</p>
                                </div>
                                <div style="text-align:center; margin:30px 0;">
                                    <a href="https://nexora-central-business-frontend.vercel.app/" style="background:#2563EB; color:#fff; padding:12px 24px; text-decoration:none; border-radius:6px; font-weight:bold;">Reply in Dashboard</a>
                                </div>
                            </div>
                        </div>
                    `
                });
            }
        } catch (e) { console.error('Message email failed:', e.message); }

        res.status(201).json({ message });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ============================================================
// FINANCIAL TRANSACTIONS (📧 Email on approval)
// ============================================================
router.get('/transactions', requireRole('CEO','Finance Manager','Accountant'), async (req, res) => {
    try {
        const { data } = await supabase.from('transactions').select('*').order('created_at', { ascending: false });
        res.json({ transactions: data || [] });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/transactions', requireRole('CEO','Finance Manager','Accountant'), async (req, res) => {
    try {
        const me = await getEmployeeByEmail(req.user.email);
        const { data, error } = await supabase.from('transactions').insert([{
            type: req.body.type, amount: req.body.amount,
            category: req.body.category, description: req.body.description,
            status: req.body.status || 'pending',
            business_name: req.body.business_name,
            created_by: me?.id
        }]).select().single();
        if (error) throw error;
        await logAudit(me?.id, 'transaction_created', 'transaction', data.id, { amount: data.amount, type: data.type });
        res.status(201).json({ transaction: data });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.patch('/transactions/:id', requireRole('CEO','Finance Manager','Accountant'), async (req, res) => {
    try {
        const { data, error } = await supabase.from('transactions').update(req.body).eq('id', req.params.id).select().single();
        if (error) throw error;

        // 📧 Notify creator on approval/rejection
        if (req.body.status && ['approved','rejected','paid'].includes(req.body.status)) {
            try {
                const { data: txn } = await supabase.from('transactions')
                    .select('created_by, amount, category').eq('id', req.params.id).single();
                if (txn?.created_by) {
                    const { data: creator } = await supabase.from('employees')
                        .select('email, full_name').eq('id', txn.created_by).single();
                    if (creator?.email) {
                        await sendBrevoEmail({
                            to: { email: creator.email, name: creator.full_name },
                            subject: `Transaction ${req.body.status.toUpperCase()}: ${txn.category}`,
                            htmlContent: `
                                <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                                    <h2 style="color:#101E38;">Transaction Update</h2>
                                    <p>Hi ${creator.full_name},</p>
                                    <p>Your transaction has been marked <strong>${req.body.status}</strong>:</p>
                                    <ul>
                                        <li><strong>Category:</strong> ${txn.category}</li>
                                        <li><strong>Amount:</strong> KES ${Number(txn.amount).toLocaleString()}</li>
                                        <li><strong>New Status:</strong> ${req.body.status}</li>
                                    </ul>
                                </div>
                            `
                        });
                    }
                }
            } catch (e) { console.error('Transaction approval email failed:', e.message); }
        }

        res.json({ transaction: data });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ============================================================
// BUDGETS
// ============================================================
router.get('/budgets', requireRole('CEO','Finance Manager'), async (req, res) => {
    try {
        const { data } = await supabase.from('budgets').select('*').order('created_at', { ascending: false });
        res.json({ budgets: data || [] });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/budgets', requireRole('CEO','Finance Manager'), async (req, res) => {
    try {
        const { data, error } = await supabase.from('budgets').insert([req.body]).select().single();
        if (error) throw error;
        res.status(201).json({ budget: data });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ============================================================
// INVOICES
// ============================================================
router.get('/invoices', requireRole('CEO','Finance Manager','Accountant'), async (req, res) => {
    try {
        const { data } = await supabase.from('invoices').select('*').order('created_at', { ascending: false });
        res.json({ invoices: data || [] });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/invoices', requireRole('CEO','Finance Manager','Accountant'), async (req, res) => {
    try {
        const invoiceNumber = `INV-${Date.now().toString().slice(-8)}`;
        const { data, error } = await supabase.from('invoices').insert([{
            invoice_number: invoiceNumber,
            client_name: req.body.client_name, client_email: req.body.client_email,
            amount: req.body.amount, status: req.body.status || 'draft',
            due_date: req.body.due_date, items: req.body.items || []
        }]).select().single();
        if (error) throw error;

        // 📧 Send invoice email to client
        if (req.body.client_email) {
            try {
                await sendBrevoEmail({
                    to: { email: req.body.client_email, name: req.body.client_name },
                    subject: `Invoice ${invoiceNumber} from NEXORA Technologies`,
                    htmlContent: `
                        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                            <div style="background:#101E38; padding:20px; text-align:center;">
                                <h1 style="color:#fff; margin:0; letter-spacing:2px;">NEXORA</h1>
                            </div>
                            <div style="padding:30px; border:1px solid #e2e8f0; border-top:none;">
                                <h2 style="color:#101E38;">Invoice ${invoiceNumber}</h2>
                                <p>Dear ${req.body.client_name},</p>
                                <p>Please find details of your invoice below:</p>
                                <div style="background:#F1F5F9; border-left:4px solid #0D9488; padding:15px; margin:20px 0;">
                                    <p style="margin:0 0 6px 0;"><strong>Amount Due:</strong> KES ${Number(req.body.amount).toLocaleString()}</p>
                                    <p style="margin:0; font-size:14px; color:#475569;"><strong>Due Date:</strong> ${req.body.due_date || 'On receipt'}</p>
                                </div>
                                <p>Regards,<br><strong>NEXORA Technologies</strong></p>
                            </div>
                        </div>
                    `
                });
            } catch (e) { console.error('Invoice email failed:', e.message); }
        }

        res.status(201).json({ invoice: data });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.patch('/invoices/:id', requireRole('CEO','Finance Manager','Accountant'), async (req, res) => {
    try {
        const { data, error } = await supabase.from('invoices').update(req.body).eq('id', req.params.id).select().single();
        if (error) throw error;
        res.json({ invoice: data });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ============================================================
// LEAVE MANAGEMENT (📧 Notify on approval/rejection)
// ============================================================
router.get('/leave', requireRole('CEO','HR Manager','Department Manager'), async (req, res) => {
    try {
        const { data } = await supabase.from('leave_requests').select('*').order('created_at', { ascending: false });
        res.json({ leaves: data || [] });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.patch('/leave/:id', requireRole('CEO','HR Manager','Department Manager'), async (req, res) => {
    try {
        const me = await getEmployeeByEmail(req.user.email);
        const { status, review_notes } = req.body;
        const { data, error } = await supabase.from('leave_requests').update({
            status, review_notes,
            reviewed_by: me?.id, reviewed_at: new Date().toISOString()
        }).eq('id', req.params.id).select().single();
        if (error) throw error;

        // 📧 Notify employee
        try {
            const { data: emp } = await supabase.from('employees')
                .select('email, full_name').eq('id', data.employee_id).single();
            if (emp?.email) {
                await sendBrevoEmail({
                    to: { email: emp.email, name: emp.full_name },
                    subject: `Leave Request ${status.toUpperCase()}`,
                    htmlContent: `
                        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                            <div style="background:#101E38; padding:20px; text-align:center;">
                                <h1 style="color:#fff; margin:0; letter-spacing:2px;">NEXORA</h1>
                            </div>
                            <div style="padding:30px; border:1px solid #e2e8f0; border-top:none;">
                                <h2 style="color:#101E38; margin-top:0;">Leave Request ${status === 'approved' ? 'Approved ✅' : 'Rejected ❌'}</h2>
                                <p>Hi ${emp.full_name},</p>
                                <p>Your leave request has been <strong>${status}</strong>.</p>
                                <div style="background:#F1F5F9; padding:15px; border-radius:8px; margin:20px 0;">
                                    <p style="margin:0 0 6px 0;"><strong>Type:</strong> ${data.leave_type}</p>
                                    <p style="margin:0 0 6px 0;"><strong>From:</strong> ${data.start_date}</p>
                                    <p style="margin:0 0 6px 0;"><strong>To:</strong> ${data.end_date}</p>
                                    ${review_notes ? `<p style="margin:10px 0 0 0; font-size:13px; color:#475569;"><strong>Notes:</strong> ${review_notes}</p>` : ''}
                                </div>
                            </div>
                        </div>
                    `
                });
            }
        } catch (e) { console.error('Leave approval email failed:', e.message); }

        res.json({ leave: data });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ============================================================
// ATTENDANCE ADMIN
// ============================================================
router.get('/attendance', requireRole('CEO','HR Manager','Department Manager'), async (req, res) => {
    try {
        const { data } = await supabase.from('attendance_records').select('*').order('work_date', { ascending: false }).limit(200);
        res.json({ attendance: data || [] });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ============================================================
// PAYROLL
// ============================================================
router.get('/payroll', requireRole('CEO','HR Manager','Finance Manager'), async (req, res) => {
    try {
        const { data } = await supabase.from('payroll_records').select('*').order('month', { ascending: false });
        res.json({ payroll: data || [] });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/payroll', requireRole('CEO','Finance Manager'), async (req, res) => {
    try {
        const { data, error } = await supabase.from('payroll_records').insert([req.body]).select().single();
        if (error) throw error;
        res.status(201).json({ payroll: data });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ============================================================
// SUPPORT TICKETS (📧 Notify on update)
// ============================================================
router.get('/support', requireRole('CEO','HR Manager','Department Manager'), async (req, res) => {
    try {
        const { data } = await supabase.from('support_tickets').select('*').order('created_at', { ascending: false });
        res.json({ tickets: data || [] });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.patch('/support/:id', requireRole('CEO','HR Manager'), async (req, res) => {
    try {
        const { data, error } = await supabase.from('support_tickets').update(req.body).eq('id', req.params.id).select().single();
        if (error) throw error;

        // 📧 Notify ticket owner
        try {
            const { data: emp } = await supabase.from('employees')
                .select('email, full_name').eq('id', data.employee_id).single();
            if (emp?.email) {
                await sendBrevoEmail({
                    to: { email: emp.email, name: emp.full_name },
                    subject: `Support Ticket ${data.ticket_ref} – ${data.status.toUpperCase()}`,
                    htmlContent: `
                        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                            <h2 style="color:#101E38;">Support Ticket Update</h2>
                            <p>Hi ${emp.full_name},</p>
                            <p>Your support ticket <strong>${data.ticket_ref}</strong> has been updated:</p>
                            <p><strong>Subject:</strong> ${data.subject}<br>
                            <strong>New Status:</strong> ${data.status}</p>
                            <p>You can view the ticket in your dashboard.</p>
                        </div>
                    `
                });
            }
        } catch (e) { console.error('Support update email failed:', e.message); }

        res.json({ ticket: data });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ============================================================
// NOTIFICATIONS
// ============================================================
router.get('/notifications', requireAuth, async (req, res) => {
    try {
        const me = await getEmployeeByEmail(req.user.email);
        const { data } = await supabase.from('notifications').select('*')
            .eq('employee_id', me.id).order('created_at', { ascending: false }).limit(30);
        res.json({ notifications: data || [] });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.patch('/notifications/:id/read', requireAuth, async (req, res) => {
    try {
        await supabase.from('notifications').update({ is_read: true }).eq('id', req.params.id);
        res.json({ success: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ============================================================
// AUDIT LOGS
// ============================================================
router.get('/audit-logs', requireRole('CEO','Director'), async (req, res) => {
    try {
        const { data } = await supabase.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(200);
        res.json({ logs: data || [] });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ============================================================
// SETTINGS
// ============================================================
router.get('/settings', requireRole('CEO','Director'), async (req, res) => {
    try {
        const { data } = await supabase.from('settings').select('*');
        res.json({ settings: data || [] });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/settings', requireRole('CEO'), async (req, res) => {
    try {
        const { key, value, category } = req.body;
        const { data, error } = await supabase.from('settings').upsert({ key, value, category }, { onConflict: 'key' }).select().single();
        if (error) throw error;
        res.json({ setting: data });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ============================================================
// ANALYTICS
// ============================================================
router.get('/analytics/overview', requireAuth, async (req, res) => {
    try {
        const [emp, tasks, projects, invoices, leaves, tickets] = await Promise.all([
            supabase.from('employees').select('*', { count: 'exact', head: true }).eq('status', 'active'),
            supabase.from('tasks').select('*', { count: 'exact', head: true }),
            supabase.from('projects').select('*', { count: 'exact', head: true }).eq('status', 'active'),
            supabase.from('invoices').select('amount, status'),
            supabase.from('leave_requests').select('*', { count: 'exact', head: true }).eq('status', 'pending'),
            supabase.from('support_tickets').select('*', { count: 'exact', head: true }).eq('status', 'open')
        ]);

        let revenue = 0, unpaidInvoices = 0;
        if (invoices.data) {
            invoices.data.forEach(inv => {
                if (inv.status === 'paid') revenue += Number(inv.amount || 0);
                if (inv.status === 'sent' || inv.status === 'overdue') unpaidInvoices++;
            });
        }

        res.json({
            activeEmployees: emp.count || 0,
            totalTasks: tasks.count || 0,
            activeProjects: projects.count || 0,
            totalRevenue: revenue,
            unpaidInvoices,
            pendingLeaves: leaves.count || 0,
            openTickets: tickets.count || 0
        });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ============================================================
// SYSTEM HEALTH (Developer)
// ============================================================
router.get('/system/health', requireRole('CEO','Developer','Technical Assistant'), async (req, res) => {
    const startTime = process.hrtime.bigint();
    try {
        const { error: dbError } = await supabase.from('employees').select('count', { count: 'exact', head: true }).limit(1);
        const endTime = process.hrtime.bigint();
        const dbLatencyMs = Number(endTime - startTime) / 1e6;

        res.json({
            status: dbError ? 'degraded' : 'healthy',
            database: { connected: !dbError, latencyMs: Math.round(dbLatencyMs) },
            uptimeSeconds: Math.round(process.uptime()),
            memoryUsageMB: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
            nodeVersion: process.version,
            timestamp: new Date().toISOString()
        });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;
