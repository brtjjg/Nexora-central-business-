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
        if (decoded.roleLevel > 2) return res.status(403).json({ error: 'Admin access required' });
        req.user = decoded;
        next();
    } catch (err) {
        res.status(401).json({ error: 'Invalid session' });
    }
};

// Setup Nodemailer (using Gmail App Password)
const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
        user: process.env.EMAIL_USER, // e.g., nexoraacademyhelpdesk@gmail.com
        pass: process.env.EMAIL_PASS  // App Password from Google
    }
});

// POST /api/employees/invite
router.post('/invite', requireAdmin, async (req, res) => {
    const { full_name, email, role_id, department_id } = req.body;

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
                role_id,
                department_id,
                status: 'pending'
            }])
            .select()
            .single();

        if (empError) throw empError;

        // 3. Send Email
        const activationLink = `https://nexora-central-business-frontend.vercel.app/activate.html?token=${invite.token}`;
        
        await transporter.sendMail({
            from: '"Nexora Management" <nexoraacademyhelpdesk@gmail.com>',
            to: email,
            subject: 'Welcome to Nexora – Your Employee Account Invitation',
            html: `
                <h2>Welcome to Nexora, ${full_name}!</h2>
                <p>Your employee account has been created successfully.</p>
                <p>To activate your account, click the secure link below:</p>
                <a href="${activationLink}" style="background:#2563EB;color:white;padding:10px 20px;text-decoration:none;border-radius:5px;">Activate Account</a>
                <p>This link expires in 48 hours.</p>
            `
        });

        res.status(201).json({ success: true, employee });

    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Failed to create employee or send email.' });
    }
});

module.exports = router;
