// One employee's full record, for leadership and HR
const express = require('express');
const jwt = require('jsonwebtoken');
const { createClient } = require('@supabase/supabase-js');
const router = express.Router();
const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_KEY);

router.get('/:id', async (req, res) => {
    let me;
    try { me = jwt.verify(req.cookies.nx_session, process.env.JWT_SECRET); }
    catch (e) { return res.status(401).json({ error: 'Please sign in again' }); }
    if (!(Number(me.roleLevel) <= 2)) return res.status(403).json({ error: 'Admin access required' });

    const id = req.params.id;
    const list = async (table, column, order) => {
        const { data, error } = await supabase.from(table).select('*').eq(column, id).order(order, { ascending: false }).limit(200);
        return error ? null : data; // null shows as "could not load", not as "none"
    };
    const { data: employee } = await supabase.from('employees').select('*, roles(name), departments(name)').eq('id', id).maybeSingle();
    if (!employee) return res.status(404).json({ error: 'Employee not found' });
    const { data: profile } = await supabase.from('employee_profiles').select('*').eq('id', id).maybeSingle();

    // Pay and bank details are for the CEO and Finance only
    const money = me.role === 'CEO' || me.role === 'Finance Manager' || Number(me.roleLevel) === 1;
    if (profile && !money) ['mpesa_number', 'bank_name', 'bank_account_name', 'bank_account_number', 'kra_pin', 'payment_method'].forEach(k => delete profile[k]);

    res.json({
        employee, profile: profile || {},
        payroll: money ? await list('payroll_records', 'employee_id', 'month') : 'restricted',
        attendance: await list('attendance_records', 'employee_id', 'work_date'),
        leave: await list('leave_requests', 'employee_id', 'created_at'),
        activity: await list('audit_logs', 'entity_id', 'created_at')
    });
});

module.exports = router;
