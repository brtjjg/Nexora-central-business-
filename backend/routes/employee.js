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
// GET /api/employee/overview - Employee Dashboard Data
// ============================================================
router.get('/overview', requireAuth, async (req, res) => {
    try {
        const { data: emp, error: empErr } = await supabase
            .from('employees')
            .select(`*, employee_profiles (*), roles(name), departments(name)`)
            .eq('email', req.user.email)
            .single();

        if (empErr || !emp) return res.status(404).json({ error: 'Employee record not found' });

        // Fetch tasks
        let tasks = [];
        try {
            const { data } = await supabase
                .from('tasks')
                .select('*')
                .eq('assigned_to', emp.id)
                .order('created_at', { ascending: false });
            if (data) tasks = data;
        } catch (e) {}

        // Fetch today's attendance
        const today = new Date().toISOString().split('T')[0];
        let todayAttendance = null;
        try {
            const { data } = await supabase
                .from('attendance_records')
                .select('*')
                .eq('employee_id', emp.id)
                .eq('work_date', today)
                .maybeSingle();
            if (data) todayAttendance = data;
        } catch (e) {}

        // Attendance count for current month
        let attendanceCount = 0;
        try {
            const startOfMonth = new Date();
            startOfMonth.setDate(1);
            const { count } = await supabase
                .from('attendance_records')
                .select('*', { count: 'exact', head: true })
                .eq('employee_id', emp.id)
                .gte('work_date', startOfMonth.toISOString().split('T')[0]);
            attendanceCount = count || 0;
        } catch (e) {}

        // Leave requests
        let leaves = [];
        try {
            const { data } = await supabase
                .from('leave_requests')
                .select('*')
                .eq('employee_id', emp.id)
                .order('created_at', { ascending: false });
            if (data) leaves = data;
        } catch (e) {}

        // Support tickets
        let tickets = [];
        try {
            const { data } = await supabase
                .from('support_tickets')
                .select('*')
                .eq('employee_id', emp.id)
                .order('created_at', { ascending: false });
            if (data) tickets = data;
        } catch (e) {}

        // Announcements
        let announcements = [];
        try {
            const { data } = await supabase
                .from('announcements')
                .select('*')
                .order('created_at', { ascending: false })
                .limit(10);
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
                assignedTasks: tasks.filter(t => !['completed', 'approved'].includes(t.status)).length,
                completedTasks: tasks.filter(t => ['completed', 'approved'].includes(t.status)).length,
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
// POST /api/employee/attendance/clock - Clock In / Out
// ============================================================
router.post('/attendance/clock', requireAuth, async (req, res) => {
    const { action } = req.body; // 'in' or 'out'

    try {
        const { data: emp } = await supabase
            .from('employees')
            .select('id')
            .eq('email', req.user.email)
            .single();

        if (!emp) return res.status(404).json({ error: 'Employee not found' });

        const today = new Date().toISOString().split('T')[0];
        const now = new Date().toISOString();

        if (action === 'in') {
            const { data, error } = await supabase
                .from('attendance_records')
                .upsert(
                    { employee_id: emp.id, work_date: today, clock_in: now, status: 'present' },
                    { onConflict: 'employee_id,work_date' }
                )
                .select()
                .single();

            if (error) throw error;
            return res.json({ success: true, record: data });
        } else {
            const { data, error } = await supabase
                .from('attendance_records')
                .update({ clock_out: now })
                .eq('employee_id', emp.id)
                .eq('work_date', today)
                .select()
                .single();

            if (error) throw error;
            return res.json({ success: true, record: data });
        }
    } catch (err) {
        console.error('Attendance error:', err);
        res.status(500).json({ error: 'Attendance action failed' });
    }
});

// ============================================================
// POST /api/employee/leave - Submit Leave Request
// ============================================================
router.post('/leave', requireAuth, async (req, res) => {
    const { leave_type, start_date, end_date, reason } = req.body;

    try {
        const { data: emp } = await supabase
            .from('employees')
            .select('id')
            .eq('email', req.user.email)
            .single();

        if (!emp) return res.status(404).json({ error: 'Employee not found' });

        const { data, error } = await supabase
            .from('leave_requests')
            .insert([{
                employee_id: emp.id,
                leave_type,
                start_date,
                end_date,
                reason
            }])
            .select()
            .single();

        if (error) throw error;
        res.status(201).json({ success: true, leave: data });
    } catch (err) {
        console.error('Leave error:', err);
        res.status(500).json({ error: 'Failed to submit leave request' });
    }
});

// ============================================================
// POST /api/employee/support - Submit Support Ticket
// ============================================================
router.post('/support', requireAuth, async (req, res) => {
    const { category, subject, description } = req.body;

    try {
        const { data: emp } = await supabase
            .from('employees')
            .select('id')
            .eq('email', req.user.email)
            .single();

        if (!emp) return res.status(404).json({ error: 'Employee not found' });

        const ref = `TKT-${Date.now().toString().slice(-6)}`;

        const { data, error } = await supabase
            .from('support_tickets')
            .insert([{
                ticket_ref: ref,
                employee_id: emp.id,
                category,
                subject,
                description
            }])
            .select()
            .single();

        if (error) throw error;
        res.status(201).json({ success: true, ticket: data });
    } catch (err) {
        console.error('Support ticket error:', err);
        res.status(500).json({ error: 'Failed to create support ticket' });
    }
});

// ============================================================
// POST /api/employee/tasks/:id/status - Update Task Status
// ============================================================
router.post('/tasks/:id/status', requireAuth, async (req, res) => {
    const { id } = req.params;
    const { status } = req.body;

    try {
        const { data, error } = await supabase
            .from('tasks')
            .update({ status })
            .eq('id', id)
            .select()
            .single();

        if (error) throw error;
        res.json({ success: true, task: data });
    } catch (err) {
        console.error('Task status error:', err);
        res.status(500).json({ error: 'Failed to update task status' });
    }
});

module.exports = router;
