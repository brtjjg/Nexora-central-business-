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
    } catch (err) {
        res.status(401).json({ error: 'Invalid session' });
    }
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
        throw new Error(errBody?.message || `Brevo error ${res.status}`);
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

async function getHRTeam() {
    const { data } = await supabase.from('employees')
        .select('email, full_name, roles(name)')
        .eq('status', 'active');
    return (data || []).filter(e => ['HR Manager', 'HR Assistant'].includes(e.roles?.name));
}

// ============================================================
// GET /api/employee/overview
// ============================================================
router.get('/overview', requireAuth, async (req, res) => {
    try {
        const { data: emp, error: empErr } = await supabase
            .from('employees')
            .select(`*, employee_profiles (*), roles(name), departments(name)`)
            .eq('email', req.user.email)
            .single();

        if (empErr || !emp) return res.status(404).json({ error: 'Employee record not found' });

        // Tasks
        let tasks = [];
        try {
            const { data } = await supabase.from('tasks').select('*')
                .eq('assigned_to', emp.id).order('created_at', { ascending: false });
            if (data) tasks = data;
        } catch (e) {}

        // Today's attendance
        const today = new Date().toISOString().split('T')[0];
        let todayAttendance = null;
        try {
            const { data } = await supabase.from('attendance_records').select('*')
                .eq('employee_id', emp.id).eq('work_date', today).maybeSingle();
            if (data) todayAttendance = data;
        } catch (e) {}

        // Attendance count for month
        let attendanceCount = 0;
        try {
            const startOfMonth = new Date();
            startOfMonth.setDate(1);
            const { count } = await supabase.from('attendance_records').select('*', { count: 'exact', head: true })
                .eq('employee_id', emp.id).gte('work_date', startOfMonth.toISOString().split('T')[0]);
            attendanceCount = count || 0;
        } catch (e) {}

        // Leave requests
        let leaves = [];
        try {
            const { data } = await supabase.from('leave_requests').select('*')
                .eq('employee_id', emp.id).order('created_at', { ascending: false });
            if (data) leaves = data;
        } catch (e) {}

        // Support tickets
        let tickets = [];
        try {
            const { data } = await supabase.from('support_tickets').select('*')
                .eq('employee_id', emp.id).order('created_at', { ascending: false });
            if (data) tickets = data;
        } catch (e) {}

        // Announcements
        let announcements = [];
        try {
            const { data } = await supabase.from('announcements').select('*')
                .order('created_at', { ascending: false }).limit(10);
            if (data) announcements = data;
        } catch (e) {}

        // Documents (contract)
        let documents = [];
        if (emp.contract_pdf_url || emp.contract_reference) {
            documents.push({
                title: 'Official Employment Contract',
                ref: emp.contract_reference || 'N/A',
                status: emp.contract_status || 'active',
                url: emp.contract_pdf_url
            });
        }

        res.json({
            employee: {
                id: emp.id,
                full_name: emp.full_name,
                email: emp.email,
                role: emp.roles?.name || req.user.role,
                department: emp.departments?.name || emp.employee_profiles?.department || 'General',
                job_title: emp.employee_profiles?.job_title || 'Employee',
                status: emp.status,
                phone: emp.employee_profiles?.phone || '',
                national_id: emp.employee_profiles?.national_id || '',
                address: emp.employee_profiles?.physical_address || '',
                kin_name: emp.employee_profiles?.kin_name || '',
                kin_phone: emp.employee_profiles?.kin_phone || '',
                education: emp.employee_profiles?.university || emp.employee_profiles?.high_school || '',
                start_date: emp.employee_profiles?.start_date || emp.created_at,
                approved_salary: emp.employee_profiles?.approved_salary || 0,
                payment_method: emp.employee_profiles?.payment_method || 'Bank Transfer',
                contract_status: emp.contract_status,
                contract_pdf_url: emp.contract_pdf_url
            },
            stats: {
                assignedTasks: tasks.filter(t => !['completed','approved'].includes(t.status)).length,
                completedTasks: tasks.filter(t => ['completed','approved'].includes(t.status)).length,
                attendanceDays: attendanceCount,
                unreadNotifications: announcements.length
            },
            todayAttendance,
            tasks,
            leaves,
            tickets,
            announcements,
            documents
        });

    } catch (err) {
        console.error('Employee overview error:', err);
        res.status(500).json({ error: 'Failed to load employee data' });
    }
});

// ============================================================
// POST /api/employee/attendance/clock
// ============================================================
router.post('/attendance/clock', requireAuth, async (req, res) => {
    const { action } = req.body;
    try {
        const { data: emp } = await supabase.from('employees').select('id').eq('email', req.user.email).single();
        if (!emp) return res.status(404).json({ error: 'Employee not found' });

        const today = new Date().toISOString().split('T')[0];
        const now = new Date().toISOString();

        if (action === 'in') {
            const { data, error } = await supabase.from('attendance_records')
                .upsert({ employee_id: emp.id, work_date: today, clock_in: now, status: 'present' }, { onConflict: 'employee_id,work_date' })
                .select().single();
            if (error) throw error;
            return res.json({ success: true, record: data });
        } else {
            const { data, error } = await supabase.from('attendance_records')
                .update({ clock_out: now })
                .eq('employee_id', emp.id).eq('work_date', today)
                .select().single();
            if (error) throw error;
            return res.json({ success: true, record: data });
        }
    } catch (err) {
        console.error('Attendance error:', err);
        res.status(500).json({ error: 'Attendance action failed' });
    }
});

// ============================================================
// POST /api/employee/leave (📧 Email HR on submission)
// ============================================================
router.post('/leave', requireAuth, async (req, res) => {
    const { leave_type, start_date, end_date, reason } = req.body;

    try {
        const emp = await getEmployeeByEmail(req.user.email);
        if (!emp) return res.status(404).json({ error: 'Employee not found' });

        const { data, error } = await supabase.from('leave_requests')
            .insert([{ employee_id: emp.id, leave_type, start_date, end_date, reason }])
            .select().single();
        if (error) throw error;

        // 📧 Notify HR team
        try {
            const hrTeam = await getHRTeam();
            for (const hr of hrTeam) {
                try {
                    await sendBrevoEmail({
                        to: { email: hr.email, name: hr.full_name },
                        subject: `New Leave Request from ${emp.full_name}`,
                        htmlContent: `
                            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #333;">
                                <div style="background:#101E38; padding:20px; text-align:center;">
                                    <h1 style="color:#fff; margin:0; letter-spacing:2px;">NEXORA</h1>
                                </div>
                                <div style="padding:30px; border:1px solid #e2e8f0; border-top:none;">
                                    <h2 style="color:#101E38; margin-top:0;">New Leave Request</h2>
                                    <p><strong>${emp.full_name}</strong> has submitted a leave request:</p>
                                    <div style="background:#F1F5F9; border-left:4px solid #2563EB; padding:15px; margin:20px 0;">
                                        <p style="margin:0 0 6px 0;"><strong>Type:</strong> ${leave_type}</p>
                                        <p style="margin:0 0 6px 0;"><strong>From:</strong> ${start_date}</p>
                                        <p style="margin:0 0 6px 0;"><strong>To:</strong> ${end_date}</p>
                                        <p style="margin:8px 0 0 0; font-size:13px; color:#475569;"><strong>Reason:</strong> ${reason || '—'}</p>
                                    </div>
                                    <div style="text-align:center; margin:30px 0;">
                                        <a href="https://nexora-central-business-frontend.vercel.app/hr.html" style="background:#2563EB; color:#fff; padding:12px 24px; text-decoration:none; border-radius:6px; font-weight:bold;">Review in HR Dashboard</a>
                                    </div>
                                </div>
                            </div>
                        `
                    });
                    await new Promise(r => setTimeout(r, 400));
                } catch (e) { console.error('HR email failed:', e.message); }
            }
        } catch (e) { console.error('HR notify error:', e.message); }

        res.status(201).json({ success: true, leave: data });
    } catch (err) {
        console.error('Leave error:', err);
        res.status(500).json({ error: 'Failed to submit leave request' });
    }
});

// ============================================================
// POST /api/employee/support (📧 Email HR on submission)
// ============================================================
router.post('/support', requireAuth, async (req, res) => {
    const { category, subject, description } = req.body;

    try {
        const emp = await getEmployeeByEmail(req.user.email);
        if (!emp) return res.status(404).json({ error: 'Employee not found' });

        const ref = `TKT-${Date.now().toString().slice(-6)}`;
        const { data, error } = await supabase.from('support_tickets').insert([{
            ticket_ref: ref, employee_id: emp.id, category, subject, description
        }]).select().single();
        if (error) throw error;

        // 📧 Notify HR team
        try {
            const hrTeam = await getHRTeam();
            for (const hr of hrTeam) {
                try {
                    await sendBrevoEmail({
                        to: { email: hr.email, name: hr.full_name },
                        subject: `New Support Ticket ${ref} from ${emp.full_name}`,
                        htmlContent: `
                            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #333;">
                                <div style="background:#101E38; padding:20px; text-align:center;">
                                    <h1 style="color:#fff; margin:0; letter-spacing:2px;">NEXORA</h1>
                                </div>
                                <div style="padding:30px; border:1px solid #e2e8f0; border-top:none;">
                                    <h2 style="color:#101E38; margin-top:0;">New Support Ticket ${ref}</h2>
                                    <p><strong>${emp.full_name}</strong> has submitted a support request:</p>
                                    <div style="background:#F1F5F9; border-left:4px solid #2563EB; padding:15px; margin:20px 0;">
                                        <p style="margin:0 0 6px 0;"><strong>Category:</strong> ${category}</p>
                                        <p style="margin:0 0 6px 0;"><strong>Subject:</strong> ${subject}</p>
                                        <p style="margin:8px 0 0 0; font-size:13px; color:#475569;">${description}</p>
                                    </div>
                                    <div style="text-align:center; margin:30px 0;">
                                        <a href="https://nexora-central-business-frontend.vercel.app/hr.html" style="background:#2563EB; color:#fff; padding:12px 24px; text-decoration:none; border-radius:6px; font-weight:bold;">View in HR Dashboard</a>
                                    </div>
                                </div>
                            </div>
                        `
                    });
                    await new Promise(r => setTimeout(r, 400));
                } catch (e) { console.error('HR email failed:', e.message); }
            }
        } catch (e) { console.error('HR notify error:', e.message); }

        res.status(201).json({ success: true, ticket: data });
    } catch (err) {
        console.error('Support ticket error:', err);
        res.status(500).json({ error: 'Failed to create support ticket' });
    }
});

// ============================================================
// POST /api/employee/tasks/:id/status (📧 Email manager on completion)
// ============================================================
router.post('/tasks/:id/status', requireAuth, async (req, res) => {
    const { id } = req.params;
    const { status } = req.body;

    try {
        const { data, error } = await supabase.from('tasks').update({ status }).eq('id', id).select().single();
        if (error) throw error;

        // 📧 Notify task creator when submitted / completed
        if (['submitted', 'completed', 'in_review'].includes(status) && data?.assigned_by) {
            try {
                const me = await getEmployeeByEmail(req.user.email);
                const { data: manager } = await supabase.from('employees')
                    .select('email, full_name').eq('id', data.assigned_by).single();
                if (manager?.email) {
                    await sendBrevoEmail({
                        to: { email: manager.email, name: manager.full_name },
                        subject: `Task Update: ${data.title} marked ${status}`,
                        htmlContent: `
                            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                                <h2 style="color:#101E38;">Task Status Update</h2>
                                <p>Hi ${manager.full_name},</p>
                                <p><strong>${me.full_name}</strong> has updated a task you assigned:</p>
                                <div style="background:#F1F5F9; border-left:4px solid #2563EB; padding:15px; margin:20px 0;">
                                    <p style="margin:0 0 6px 0;"><strong>${data.title}</strong></p>
                                    <p style="margin:0; font-size:14px; color:#475569;">New status: <strong>${status}</strong></p>
                                </div>
                                <p>Log in to review the submission.</p>
                            </div>
                        `
                    });
                }
            } catch (e) { console.error('Task status email failed:', e.message); }
        }

        res.json({ success: true, task: data });
    } catch (err) {
        console.error('Task status error:', err);
        res.status(500).json({ error: 'Failed to update task status' });
    }
});

module.exports = router;
