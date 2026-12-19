const express = require('express');
const router = express.Router();
const { createClient } = require('@supabase/supabase-js');
const jwt = require('jsonwebtoken');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

// ─── Middleware ────────────────────────────────────────────────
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

// ─── Helpers ────────────────────────────────────────────────────
async function getEmployeeByEmail(email) {
    const { data } = await supabase.from('employees').select('id, full_name, email, role_id, business_id, department_id, reports_to').eq('email', email).single();
    return data;
}

async function logAudit(employeeId, action, entityType, entityId, details) {
    try {
        await supabase.from('audit_logs').insert([{
            employee_id: employeeId,
            action, entity_type: entityType, entity_id: entityId,
            details: details || {}
        }]);
    } catch (e) { /* silent */ }
}

// ─── TASKS ──────────────────────────────────────────────────────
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

// ─── PROJECTS ───────────────────────────────────────────────────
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

// ─── BUSINESSES ─────────────────────────────────────────────────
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

// ─── DEPARTMENTS ────────────────────────────────────────────────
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

// ─── ROLES ──────────────────────────────────────────────────────
router.get('/roles', requireAuth, async (req, res) => {
    try {
        const { data } = await supabase.from('roles').select('*').order('level');
        res.json({ roles: data || [] });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── ANNOUNCEMENTS ──────────────────────────────────────────────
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
            department: req.body.department || 'All',
            created_by: me?.id
        }]).select().single();
        if (error) throw error;
        res.status(201).json({ announcement: data });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── MESSAGES ───────────────────────────────────────────────────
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
        const { data, error } = await supabase.from('messages').insert([{
            sender_id: me.id, recipient_id: req.body.recipient_id,
            subject: req.body.subject, body: req.body.body
        }]).select().single();
        if (error) throw error;
        res.status(201).json({ message: data });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── FINANCIAL TRANSACTIONS ────────────────────────────────────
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
        res.status(201).json({ transaction: data });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.patch('/transactions/:id', requireRole('CEO','Finance Manager','Accountant'), async (req, res) => {
    try {
        const { data, error } = await supabase.from('transactions').update(req.body).eq('id', req.params.id).select().single();
        if (error) throw error;
        res.json({ transaction: data });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── BUDGETS ────────────────────────────────────────────────────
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

// ─── INVOICES ───────────────────────────────────────────────────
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

// ─── LEAVE MANAGEMENT ──────────────────────────────────────────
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
        res.json({ leave: data });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── ATTENDANCE ADMIN ──────────────────────────────────────────
router.get('/attendance', requireRole('CEO','HR Manager','Department Manager'), async (req, res) => {
    try {
        const { data } = await supabase.from('attendance_records').select('*').order('work_date', { ascending: false }).limit(200);
        res.json({ attendance: data || [] });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── PAYROLL ───────────────────────────────────────────────────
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

// ─── SUPPORT TICKETS ───────────────────────────────────────────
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
        res.json({ ticket: data });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── NOTIFICATIONS ─────────────────────────────────────────────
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

// ─── AUDIT LOGS ─────────────────────────────────────────────────
router.get('/audit-logs', requireRole('CEO','Director'), async (req, res) => {
    try {
        const { data } = await supabase.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(200);
        res.json({ logs: data || [] });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── SETTINGS ──────────────────────────────────────────────────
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

// ─── ANALYTICS / AGGREGATES ─────────────────────────────────────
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

// ─── SYSTEM HEALTH (for Developer dashboard) ───────────────────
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
