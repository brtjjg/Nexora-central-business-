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
        res.status(500).json({ error: 'Failed to fetch employees' });
    }
});

// POST /api/employees/invite - Invite new employee
router.post('/invite', requireAdmin, async (req, res) => {
    const { full_name, email, role_id } = req.body; 

    if (!full_name || !email) return res.status(400).json({ error: 'Name and email are required' });

    try {
        await supabase.from('authorized_emails').upsert({ email: email, is_active: true }, { onConflict: 'email' });
        await supabase.from('invitations').delete().eq('email', email);

        const { data: invite, error: inviteError } = await supabase
            .from('invitations').insert([{ email }]).select().single();
        if (inviteError) throw inviteError;

        const { data: employee, error: empError } = await supabase
            .from('employees')
            .upsert([{ full_name, email, role_id: role_id || null, status: 'onboarding' }], { onConflict: 'email' })
            .select().single();
        if (empError) throw empError;

        const activationLink = `https://nexora-central-business-frontend.vercel.app/activate.html?token=${invite.token}`;
        
        const brevoApiKey = process.env.BREVO_API_KEY; 
        const senderEmail = process.env.BREVO_SENDER_EMAIL || 'hr@nexora.com';
        const senderName = process.env.BREVO_SENDER_NAME || 'Nexora Central Business';

        const emailData = {
            sender: { name: senderName, email: senderEmail },
            to: [{ email: email, name: full_name }],
            subject: 'Action Required: Complete Your Nexora Employee Onboarding',
            htmlContent: `
                <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 600px; margin: 0 auto; background-color: #f8fafc; padding: 20px;">
                    <div style="background-color: #101E38; padding: 25px; text-align: center; border-radius: 8px 8px 0 0;">
                        <h1 style="color: #ffffff; margin: 0; font-size: 24px; letter-spacing: 2px;">NEXORA</h1>
                    </div>
                    <div style="background-color: #ffffff; padding: 30px; border: 1px solid #e2e8f0; border-top: none; border-radius: 0 0 8px 8px;">
                        <h2 style="color: #101E38; margin-top: 0;">Welcome to the team, ${full_name}!</h2>
                        <p style="color: #475569; line-height: 1.6;">Your employee profile has been created. To access your workspace and complete your registration, click below.</p>
                        <div style="text-align: center; margin: 35px 0;">
                            <a href="${activationLink}" style="background-color: #2563EB; color: #ffffff; padding: 14px 28px; text-decoration: none; border-radius: 6px; font-weight: bold; display: inline-block;">Start Onboarding</a>
                        </div>
                    </div>
                </div>
            `
        };

        await fetch('https://api.brevo.com/v3/smtp/email', {
            method: 'POST',
            headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'api-key': brevoApiKey },
            body: JSON.stringify(emailData)
        });

        res.status(201).json({ success: true, employee });

    } catch (error) {
        console.error("Employee Invite Error:", error);
        res.status(500).json({ error: 'Failed to create employee or send email.' });
    }
});

// POST /api/employees/activate - Step 1 of Onboarding
router.post('/activate', async (req, res) => {
    const { token } = req.body;
    if (!token) return res.status(400).json({ error: 'Token is required' });

    try {
        const { data: invite, error: inviteError } = await supabase
            .from('invitations').select('*').eq('token', token).eq('used', false).gt('expires_at', new Date().toISOString()).single();

        if (inviteError || !invite) return res.status(400).json({ error: 'Invalid or expired invitation link.' });

        await supabase.from('invitations').update({ used: true }).eq('id', invite.id);
        res.json({ success: true, email: invite.email });
    } catch (error) {
        res.status(500).json({ error: 'Server error during activation' });
    }
});

// POST /api/employees/onboarding - Step 2 (Submit Profile)
router.post('/onboarding', async (req, res) => {
    const { email, formData, signatureDataUrl, cameraPhotoUrl } = req.body;

    try {
        const { data: employee, error: empError } = await supabase
            .from('employees').select('id, contract_token').eq('email', email).single();
            
        if (empError || !employee) return res.status(404).json({ error: 'Employee not found' });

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
                high_school: formData.highSchool,
                university: formData.university,
                other_education: formData.otherEducation,
                institution_request: formData.institutionRequest,
                previous_employer: formData.prevEmployer,
                previous_role: formData.prevRole,
                department: formData.department,     
                job_title: formData.jobTitle,        
                employee_category: formData.employeeCategory,
                payment_method: formData.paymentMethod,
                mpesa_number: formData.mpesaNumber,
                bank_name: formData.bankName,
                bank_account_name: formData.bankAccountName,
                bank_account_number: formData.bankAccountNumber,
                kra_pin: formData.kraPin,
                signature_data_url: signatureDataUrl,
                camera_photo_url: cameraPhotoUrl, 
                onboarding_completed: true
            });

        if (profileError) throw profileError;

        await supabase.from('employees').update({ status: 'pending_approval' }).eq('id', employee.id);

        const senderEmail = process.env.BREVO_SENDER_EMAIL || 'hr@nexora.com';
        const senderName = process.env.BREVO_SENDER_NAME || 'Nexora Central Business';
        
        const emailData = {
            sender: { name: senderName, email: senderEmail },
            to: [{ email: email, name: formData.fullName }],
            subject: 'Onboarding Complete: Your Nexora Employment Contract',
            htmlContent: `
                <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                    <h2 style="color: #101E38;">Dear ${formData.fullName},</h2>
                    <p>Thank you for completing your onboarding profile.</p>
                    <p>Please review your official Employment Contract below.</p>
                    <div style="text-align: center; margin: 30px 0;">
                        <a href="https://nexora-central-business-frontend.vercel.app/contract.html?token=${employee.contract_token}" style="background-color: #16A34A; color: white; padding: 14px 28px; text-decoration: none; border-radius: 6px; font-weight: bold;">
                            View Contract
                        </a>
                    </div>
                </div>
            `
        };

        await fetch('https://api.brevo.com/v3/smtp/email', {
            method: 'POST',
            headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'api-key': process.env.BREVO_API_KEY },
            body: JSON.stringify(emailData)
        });

        res.json({ success: true, message: 'Onboarding submitted successfully.' });
    } catch (error) {
        console.error("Onboarding Submit Error:", error);
        res.status(500).json({ error: 'Failed to submit onboarding data' });
    }
});

// POST /api/employees/:id/approve - Approve onboarding & Send Email
router.post('/:id/approve', requireAdmin, async (req, res) => {
    const { id } = req.params;

    try {
        // 1. Update Employee Status to Active
        const { data: employee, error: updateError } = await supabase
            .from('employees')
            .update({ status: 'active' })
            .eq('id', id)
            .select()
            .single();

        if (updateError) throw updateError;
        if (!employee) return res.status(404).json({ error: 'Employee not found' });

        // 2. Send Approval Email via Brevo
        const senderEmail = process.env.BREVO_SENDER_EMAIL || 'hr@nexora.com';
        const senderName = process.env.BREVO_SENDER_NAME || 'Nexora Central Business';
        
        const emailData = {
            sender: { name: senderName, email: senderEmail },
            to: [{ email: employee.email, name: employee.full_name }],
            subject: 'Your Nexora Account is Active!',
            htmlContent: `
                <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 600px; margin: 0 auto; background-color: #f8fafc; padding: 20px;">
                    <div style="background-color: #101E38; padding: 25px; text-align: center; border-radius: 8px 8px 0 0;">
                        <h1 style="color: #ffffff; margin: 0; font-size: 24px; letter-spacing: 2px;">NEXORA</h1>
                    </div>
                    <div style="background-color: #ffffff; padding: 30px; border: 1px solid #e2e8f0; border-top: none; border-radius: 0 0 8px 8px;">
                        <h2 style="color: #101E38; margin-top: 0;">Welcome to the team, ${employee.full_name}!</h2>
                        <p style="color: #475569; line-height: 1.6;">
                            Congratulations! Your onboarding has been successfully reviewed and approved by Nexora HR.
                        </p>
                        <p style="color: #475569; line-height: 1.6;">
                            Your account is now active. You can now log in to access your dashboard and view your employment details.
                        </p>
                        <div style="text-align: center; margin: 35px 0;">
                            <a href="https://nexora-central-business-frontend.vercel.app/" style="background-color: #2563EB; color: #ffffff; padding: 14px 28px; text-decoration: none; border-radius: 6px; font-weight: bold; display: inline-block; font-size: 16px;">
                                Login to Your Dashboard
                            </a>
                        </div>
                        <p style="color: #64748b; font-size: 14px;">If you have any questions, please contact the HR department.</p>
                    </div>
                </div>
            `
        };

        const brevoRes = await fetch('https://api.brevo.com/v3/smtp/email', {
            method: 'POST',
            headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'api-key': process.env.BREVO_API_KEY },
            body: JSON.stringify(emailData)
        });

        if (!brevoRes.ok) {
            console.error("Brevo failed to send approval email");
            // We don't fail the whole request if email fails, but we log it
        }

        res.json({ success: true, message: 'Employee approved and activation email sent.' });

    } catch (error) {
        console.error("Approval Error:", error);
        res.status(500).json({ error: 'Failed to approve employee' });
    }
});

// GET /api/employees/contract/:token - Fetch contract data securely
router.get('/contract/:token', async (req, res) => {
    const { token } = req.params;

    try {
        const { data: employee, error: empError } = await supabase
            .from('employees')
            .select(`*, employee_profiles (*)`)
            .eq('contract_token', token) 
            .single();

        if (empError || !employee) {
            return res.status(404).json({ error: 'Contract not found or invalid token' });
        }

        const profile = employee.employee_profiles || {};
        res.json({ success: true, contract: formatContractData(employee, profile) });

    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch contract data' });
    }
});

function formatContractData(employee, profile) {
    return {
        employeeName: profile.full_name || employee.full_name,
        nationalId: profile.national_id || 'Not Provided',
        address: profile.physical_address || 'Not Provided',
        phone: profile.phone || 'Not Provided',
        
        jobTitle: profile.job_title || 'Pending Approval',
        department: profile.department || 'Pending Approval',
        employmentType: profile.employee_category || 'Permanent',
        startDate: profile.start_date || 'Pending',
        jobGrade: profile.job_grade || 'N/A',
        
        salary: profile.approved_salary || 0,
        paymentMethod: profile.payment_method === 'mpesa' ? `M-Pesa (${profile.mpesa_number})` : `Bank Transfer (${profile.bank_name})`,
        noticePeriod: profile.notice_period || '30 Days',
        
        status: employee.status,
        signature: profile.signature_data_url
    };
}

// TEMPORARY ROUTE: Send Role Emails to All Users
router.post('/send-role-emails', async (req, res) => {
    try {
        const { data: employees, error } = await supabase
            .from('employees')
            .select(`email, full_name, roles ( name )`);

        if (error) throw error;

        const brevoApiKey = process.env.BREVO_API_KEY; 
        const senderEmail = process.env.BREVO_SENDER_EMAIL || 'hr@nexora.com';
        const senderName = process.env.BREVO_SENDER_NAME || 'NEXORA Human Resources';

        let sentCount = 0;

        for (const emp of employees) {
            if (!emp.email) continue;
            const roleName = emp.roles ? emp.roles.name : 'Employee';

            const emailHtml = `
            <!DOCTYPE html>
            <html>
            <head>
                <meta charset="UTF-8">
                <style>
                    body { margin: 0; padding: 0; background-color: #F1F5F9; font-family: 'Segoe UI', Arial, sans-serif; }
                    .container { max-width: 600px; margin: 40px auto; background-color: #ffffff; border-radius: 8px; overflow: hidden; box-shadow: 0 4px 15px rgba(0,0,0,0.05); }
                    .header { background-color: #101E38; padding: 30px; text-align: center; }
                    .header h1 { color: #ffffff; margin: 0; font-size: 28px; letter-spacing: 2px; }
                    .header p { color: #94a3b8; margin: 5px 0 0 0; font-size: 12px; letter-spacing: 4px; text-transform: uppercase; }
                    .hero { background-color: #f8fafc; padding: 30px; text-align: center; border-bottom: 1px solid #e2e8f0; }
                    .hero h2 { color: #2563EB; font-size: 14px; letter-spacing: 2px; margin: 0 0 10px 0; text-transform: uppercase; }
                    .hero h3 { color: #101E38; font-size: 24px; margin: 0; }
                    .content { padding: 30px; color: #334155; line-height: 1.6; }
                    .role-box { background-color: #F1F5F9; border-left: 4px solid #2563EB; padding: 20px; margin: 25px 0; text-align: center; }
                    .role-box p { margin: 0 0 10px 0; font-size: 12px; color: #64748b; letter-spacing: 1px; text-transform: uppercase; }
                    .role-box h4 { margin: 0; font-size: 26px; color: #101E38; }
                    .features { list-style: none; padding: 0; margin: 25px 0; }
                    .features li { margin-bottom: 10px; display: flex; align-items: center; }
                    .features li::before { content: '✓'; color: #16A34A; font-weight: bold; margin-right: 10px; }
                    .footer { background-color: #101E38; padding: 20px; text-align: center; color: #64748b; font-size: 12px; }
                    .footer h5 { color: #ffffff; margin: 0 0 5px 0; font-size: 16px; letter-spacing: 1px; }
                    .footer p { margin: 0; font-style: italic; color: #94a3b8; }
                </style>
            </head>
            <body>
                <div class="container">
                    <div class="header">
                        <h1>NEXORA</h1>
                        <p>Technologies</p>
                    </div>
                    
                    <div class="hero">
                        <h2>Role Assignment</h2>
                        <h3>Account Configured</h3>
                    </div>
                    
                    <div class="content">
                        <p>Hello <strong>${emp.full_name}</strong>,</p>
                        <p>Welcome to NEXORA. We are pleased to inform you that your system account has been successfully configured and your organizational role has been assigned.</p>
                        
                        <div class="role-box">
                            <p>Assigned Organizational Role</p>
                            <h4>${roleName}</h4>
                        </div>

                        <p><strong>What happens next?</strong></p>
                        <ul class="features">
                            <li>Sign in using your registered Google account</li>
                            <li>Access your assigned dashboard</li>
                            <li>Review your responsibilities and system modules</li>
                            <li>Secure, role-based access is now active</li>
                        </ul>

                        <p style="color: #DC2626; font-size: 13px;"><strong>Security Notice:</strong> Your account access is assigned specifically to you. Do not share your login credentials or allow unauthorized individuals to access your account.</p>
                        
                        <p>We look forward to your contribution to NEXORA's continued growth and operations.</p>
                    </div>
                    
                    <div class="footer">
                        <h5>NEXORA TECHNOLOGIES</h5>
                        <p>Building Systems. Creating Opportunities. Driving Innovation.</p>
                        <p style="margin-top: 15px; font-size: 10px;">Official System Notification • NEXORA Human Resources & Administration</p>
                    </div>
                </div>
            </body>
            </html>
            `;

            await fetch('https://api.brevo.com/v3/smtp/email', {
                method: 'POST',
                headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'api-key': brevoApiKey },
                body: JSON.stringify({
                    sender: { name: senderName, email: senderEmail },
                    to: [{ email: emp.email, name: emp.full_name }],
                    subject: 'NEXORA Role Assignment – Account Configured',
                    htmlContent: emailHtml
                })
            });
            sentCount++;
        }

        res.json({ success: true, message: `Sent role emails to ${sentCount} users.` });

    } catch (error) {
        console.error("Role Email Error:", error);
        res.status(500).json({ error: error.message });
    }
});

module.exports = router;
