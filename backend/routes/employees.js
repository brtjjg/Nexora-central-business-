const express = require('express');
const router = express.Router();
const { createClient } = require('@supabase/supabase-js');
const jwt = require('jsonwebtoken');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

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

// GET /api/employees (Admin only)
router.get('/', requireAdmin, async (req, res) => {
    try {
        const { data, error } = await supabase.from('employees').select('*').order('created_at', { ascending: false });
        if (error) throw error;
        res.json({ employees: data });
    } catch (error) { res.status(500).json({ error: 'Failed' }); }
});

// POST /api/employees/invite (Admin only)
router.post('/invite', requireAdmin, async (req, res) => {
    const { full_name, email, role_id } = req.body; 
    try {
        await supabase.from('authorized_emails').upsert({ email, is_active: true }, { onConflict: 'email' });
        
        const { data: invite, error: inviteError } = await supabase.from('invitations').insert([{ email }]).select().single();
        if (inviteError) throw inviteError;

        const { data: employee, error: empError } = await supabase.from('employees').insert([{
            full_name, email, role_id, status: 'onboarding'
        }]).select().single();
        if (empError) throw empError;

        const activationLink = `https://nexora-central-business-frontend.vercel.app/activate.html?token=${invite.token}`;
        
        await fetch('https://api.brevo.com/v3/smtp/email', {
            method: 'POST',
            headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'api-key': process.env.BREVO_API_KEY },
            body: JSON.stringify({
                sender: { name: process.env.BREVO_SENDER_NAME, email: process.env.BREVO_SENDER_EMAIL },
                to: [{ email, name: full_name }],
                subject: 'Welcome to Nexora – Activate & Complete Onboarding',
                htmlContent: `<h2>Welcome ${full_name}!</h2><p>Click below to activate your account and complete your onboarding profile:</p><a href="${activationLink}" style="background:#2563EB;color:white;padding:10px 20px;text-decoration:none;border-radius:5px;">Start Onboarding</a>`
            })
        });

        res.status(201).json({ success: true, employee });
    } catch (error) { res.status(500).json({ error: 'Failed to invite' }); }
});

// POST /api/employees/activate
router.post('/activate', async (req, res) => {
    const { token } = req.body;
    try {
        const { data: invite, error: inviteError } = await supabase
            .from('invitations').select('*').eq('token', token).eq('used', false).gt('expires_at', new Date().toISOString()).single();

        if (inviteError || !invite) return res.status(400).json({ error: 'Invalid or expired link.' });

        // We DO NOT make them active here. We just mark the invite as used.
        // Their status is already 'onboarding' from the invite creation.
        await supabase.from('invitations').update({ used: true }).eq('id', invite.id);
        
        // Return the email so the frontend can redirect with context
        res.json({ success: true, email: invite.email });
    } catch (error) { res.status(500).json({ error: 'Server error' }); }
});

// POST /api/employees/onboarding
router.post('/onboarding', async (req, res) => {
    const { email, formData, signatureDataUrl } = req.body;

    try {
        // 1. Get the employee ID using the email
        const { data: employee, error: empError } = await supabase
            .from('employees').select('id').eq('email', email).single();
            
        if (empError || !employee) return res.status(404).json({ error: 'Employee not found' });

        // 2. Save the detailed profile
        const { error: profileError } = await supabase
            .from('employee_profiles')
            .upsert({
                id: employee.id,
                full_name: formData.fullName,
                phone: formData.phone,
                dob: formData.dob,
                nationality: formData.nationality,
                national_id: formData.nationalId,
                physical_address: formData.address,
                kin_name: formData.kinName,
                kin_relationship: formData.kinRelationship,
                kin_phone: formData.kinPhone,
                highest_education: formData.education,
                institution: formData.institution,
                previous_employer: formData.prevEmployer,
                previous_role: formData.prevRole,
                bank_name: formData.bankName,
                bank_account_name: formData.bankAccountName,
                bank_account_number: formData.bankAccountNumber,
                kra_pin: formData.kraPin,
                signature_data_url: signatureDataUrl,
                onboarding_completed: true
            });

        if (profileError) throw profileError;

        // 3. Change status to 'pending_approval' so they don't get dashboard access yet
        await supabase.from('employees').update({ status: 'pending_approval' }).eq('id', employee.id);

        res.json({ success: true, message: 'Onboarding submitted successfully. Awaiting HR approval.' });
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Failed to submit onboarding data' });
    }
});

module.exports = router;
