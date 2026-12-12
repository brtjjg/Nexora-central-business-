const express = require('express');
const router = express.Router();
const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

// GET /api/dashboard/stats
router.get('/stats', async (req, res) => {
    try {
        // 1. Count Active Employees
        const { count: employeeCount, error: empError } = await supabase
            .from('employees')
            .select('*', { count: 'exact', head: true })
            .eq('status', 'active');

        // 2. Count Completed Tasks
        const { count: taskCount, error: taskError } = await supabase
            .from('tasks')
            .select('*', { count: 'exact', head: true })
            .eq('status', 'completed');

        // 3. Count Pending Approvals (Tasks awaiting approval)
        const { count: approvalCount, error: appError } = await supabase
            .from('tasks')
            .select('*', { count: 'exact', head: true })
            .eq('status', 'awaiting_approval');

        // 4. Mock Revenue (Since financials table isn't built yet)
        const revenue = 24500.00; 

        res.json({
            revenue: revenue,
            activeEmployees: employeeCount || 0,
            completedTasks: taskCount || 0,
            pendingApprovals: approvalCount || 0
        });
    } catch (error) {
        console.error("Dashboard Stats Error:", error);
        res.status(500).json({ error: 'Failed to fetch dashboard stats' });
    }
});

module.exports = router;
