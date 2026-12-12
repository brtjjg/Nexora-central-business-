const express = require('express');
const router = express.Router();
const { createClient } = require('@supabase/supabase-js');
const nodemailer = require('nodemailer');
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

// Setup Nodemailer using Brevo (Sendinblue)
const transporter = nodemailer.createTransport({
    host: "smtp-relay.brevo.com",
    port: 587,
    secure: false, // Use STARTTLS (upgrade to TLS)
    auth: {
        user: process.env.BREVO_SMTP_LOGIN, // Your Brevo login email
        pass: process.env.BREVO_SMTP_KEY    // Your Brevo SMTP Key
    }
});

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
    const { full_name, email } = req.body;

    if (!full_name || !email) {
        return res.status(400).json({ error: 'Name and email are required' });
    }

    try {
        // 1. Generate Invitation Token
        const { data: invite, error: inviteError } = await supabase
            .from('invitations')
            .insert([{ email }])
            .select()
            .single();

        if (inviteError) throw inviteError;

        // 2. Create Employee Record (Status: Pending)
        const { data: employee, error: empError } = await supabase
            .from('employees')
            .insert([{
                full_name,
                email,
                status: 'pending'
            }])
            .select()
            .single();

        if (empError) throw empError;

        // 3. Send Email via Brevo
        const activationLink = `https://nexora-central-business-frontend.vercel.app/activate.html?token=${invite.token}`;
        
        await transporter.sendMail({
            from: '"Nexora Management" <nexoraacademyhelpdesk@gmail.com>', // This must be a verified sender in Brevo
            to: email,
            subject: 'Welcome to Nexora – Your Employee Account Invitation',
            html: `
                <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #333;">
                    <h2 style="color: #101E38;">Welcome to Nexora, ${full_name}!</h2>
                    <p>Your employee account has been created successfully.</p>
                    <p>To activate your account and set up your dashboard, click the secure link below:</p>
                    <div style="text-align: center; margin: 30px 0;">
                        <a href="${activationLink}" style="background:#2563EB; color:white; padding:12px 24px; text-decoration:none; border-radius:6px; font-weight:bold;">Activate Your Account</a>
                    </div>
                    <p style="font-size: 12px; color: #64748B;">This link expires in 48 hours. If you did not expect this email, please ignore it.</p>
                </div>
            `
        });

        res.status(201).json({ success: true, employee });

    } catch (error) {
        console.error("Employee Invite Error:", error);
        res.status(500).json({ error: 'Failed to create employee or send email. Please check server logs.' });
    }
});

module.exports = router;
