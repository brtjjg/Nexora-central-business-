const express = require('express');
const router = express.Router();
const { createClient } = require('@supabase/supabase-js');
const jwt = require('jsonwebtoken');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

// Middleware to check if the requester is CEO or Admin
const requireAdmin = (req, res, next) => {
    const token = req.cookies.nx_session;
    if (!token) return res.status(401).json({ error: 'Unauthorized' });
    try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        // Level 1 is CEO, Level 2 is Manager. Level 3 (Employee) cannot access.
        if (decoded.roleLevel > 2) return res.status(403).json({ error: 'Admin access required' });
        req.user = decoded;
        next();
    } catch (err) {
        res.status(401).json({ error: 'Invalid session' });
    }
};

// GET /api/employees - List all employees
router.get('/', requireAdmin, async (req, res) => {
    try {
        const { data: employees, error } = await supabase
            .from('employees')
            .select('*')
            .order('created_at', { ascending: false });

        if (error) throw error;
        res.json({ employees });
    } catch (error) {
        console.error("Fetch Employees Error:", error);
        res.status(500).json({ error: 'Failed to fetch employees' });
    }
});

// POST /api/employees/invite - Invite new employee
router.post('/invite', requireAdmin, async (req, res) => {
    const { full_name, email, role_id } = req.body; 

    if (!full_name || !email) {
        return res.status(400).json({ error: 'Name and email are required' });
    }

    try {
        // 1. Auto-Authorize Email (So they can bypass the login gate)
        await supabase
            .from('authorized_emails')
            .upsert({ email: email, is_active: true }, { onConflict: 'email' });

        // 2. Generate Invitation Token
        const { data: invite, error: inviteError } = await supabase
            .from('invitations')
            .insert([{ email }])
            .select()
            .single();

        if (inviteError) throw inviteError;

        // 3. Create Employee Record with the assigned Role
        const { data: employee, error: empError } = await supabase
            .from('employees')
            .insert([{
                full_name,
                email,
                role_id: role_id || null, // Save the assigned role
                status: 'pending'
            }])
            .select()
            .single();

        if (empError) throw empError;

        // 4. Send Email via Brevo API
        const activationLink = `https://nexora-central-business-frontend.vercel.app/activate.html?token=${invite.token}`;
        
        const brevoApiKey = process.env.BREVO_API_KEY; 
        const senderEmail = process.env.BREVO_SENDER_EMAIL || 'nexoraacademyhelpdesk@gmail.com';
        const senderName = process.env.BREVO_SENDER_NAME || 'Nexora Management';

        const emailData = {
            sender: { name: senderName, email: senderEmail },
            to: [{ email: email, name: full_name }],
            subject: 'Welcome to Nexora – Your Employee Account Invitation',
            htmlContent: `
                <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #333;">
                    <h2 style="color: #101E38;">Welcome to Nexora, ${full_name}!</h2>
                    <p>Your employee account has been created successfully.</p>
                    <p>To activate your account and set up your dashboard, click the secure link below:</p>
                    <div style="text-align: center; margin: 30px 0;">
                        <a href="${activationLink}" style="background:#2563EB; color:white; padding:12px 24px; text-decoration:none; border-radius:6px; font-weight:bold;">Activate Your Account</a>
                    </div>
                    <p style="font-size: 12px; color: #64748B;">This link expires in 48 hours.</p>
                </div>
            `
        };

        const brevoRes = await fetch('https://api.brevo.com/v3/smtp/email', {
            method: 'POST',
            headers: {
                'Accept': 'application/json',
                'Content-Type': 'application/json',
                'api-key': brevoApiKey
            },
            body: JSON.stringify(emailData)
        });

        if (!brevoRes.ok) {
            const brevoError = await brevoRes.json();
            console.error("Brevo API Error:", brevoError);
            throw new Error('Brevo failed to send email');
        }

        res.status(201).json({ success: true, employee });

    } catch (error) {
        console.error("Employee Invite Error:", error);
        res.status(500).json({ error: 'Failed to create employee or send email.' });
    }
});

// POST /api/employees/activate - Activate account
router.post('/activate', async (req, res) => {
    const { token } = req.body;

    if (!token) return res.status(400).json({ error: 'Token is required' });

    try {
        // 1. Verify the token exists and is not expired
        const { data: invite, error: inviteError } = await supabase
            .from('invitations')
            .select('*')
            .eq('token', token)
            .eq('used', false)
            .gt('expires_at', new Date().toISOString())
            .single();

        if (inviteError || !invite) {
            return res.status(400).json({ error: 'Invalid or expired invitation link.' });
        }

        // 2. Update Employee Status to 'active'
        const { error: empError } = await supabase
            .from('employees')
            .update({ status: 'active' })
            .eq('email', invite.email);

        if (empError) throw empError;

        // 3. Mark invite as used
        await supabase
            .from('invitations')
            .update({ used: true })
            .eq('id', invite.id);

        res.json({ success: true, message: 'Account activated successfully!' });

    } catch (error) {
        console.error("Activation Error:", error);
        res.status(500).json({ error: 'Server error during activation' });
    }
});

module.exports = router;
