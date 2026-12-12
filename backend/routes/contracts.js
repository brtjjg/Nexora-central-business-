const express = require('express');
const router = express.Router();
const puppeteer = require('puppeteer');
const { createClient } = require('@supabase/supabase-js');
const jwt = require('jsonwebtoken');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

// 1. POST /api/contracts/:token/sign - Employee signs
router.post('/:token/sign', async (req, res) => {
    const { token } = req.params;
    try {
        const { data: employee, error } = await supabase
            .from('employees')
            .update({ contract_status: 'employee_signed' })
            .eq('contract_token', token)
            .select()
            .single();

        if (error || !employee) throw new Error('Employee not found');
        
        res.json({ success: true, message: 'Contract signed by employee. Pending HR approval.' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 2. POST /api/contracts/:id/approve - HR approves & Generates PDF
router.post('/:id/approve', async (req, res) => {
    const { id } = req.params;
    const { hrName } = req.body; // Passed from dashboard

    try {
        // 1. Fetch full employee data
        const { data: employee, error } = await supabase
            .from('employees')
            .select(`*, employee_profiles (*)`)
            .eq('id', id)
            .single();

        if (error || !employee) throw new Error('Employee not found');

        // 2. Generate a unique Contract Reference
        const contractRef = `NXA-CON-${new Date().getFullYear()}-${employee.id.substring(0, 4).toUpperCase()}`;

        // 3. Generate PDF using Puppeteer
        const browser = await puppeteer.launch({
            args: ['--no-sandbox', '--disable-setuid-sandbox'],
            headless: 'new'
        });
        const page = await browser.newPage();
        
        // We'll create an HTML string specifically for the PDF
        const htmlContent = generateContractHTML(employee, employee.employee_profiles, contractRef, hrName);
        
        await page.setContent(htmlContent, { waitUntil: 'networkidle0' });
        const pdfBuffer = await page.pdf({ format: 'A4', printBackground: true });
        await browser.close();

        // 4. Upload to Supabase Storage
        const fileName = `contracts/${contractRef}.pdf`;
        const { error: uploadError } = await supabase.storage
            .from('contracts')
            .upload(fileName, pdfBuffer, { contentType: 'application/pdf', upsert: true });

        if (uploadError) throw uploadError;

        // 5. Get a signed URL for the email (valid for 7 days)
        const { data: signedUrlData } = await supabase.storage
            .from('contracts')
            .createSignedUrl(fileName, 60 * 60 * 24 * 7);

        // 6. Update Database
        await supabase
            .from('employees')
            .update({ 
                contract_status: 'fully_executed', 
                contract_pdf_url: fileName,
                contract_reference: contractRef
            })
            .eq('id', id);

        // 7. Send Email via Brevo
        const brevoApiKey = process.env.BREVO_API_KEY; 
        const senderEmail = process.env.BREVO_SENDER_EMAIL || 'hr@nexora.com';
        const senderName = process.env.BREVO_SENDER_NAME || 'Nexora Central Business';

        const emailHtml = `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                <h2 style="color: #101E38;">Dear ${employee.full_name},</h2>
                <p>Congratulations! Your employment agreement with Nexora has been successfully reviewed, approved and executed.</p>
                <div style="background: #f8fafc; padding: 20px; border-radius: 8px; margin: 20px 0;">
                    <p><strong>Contract Reference:</strong> ${contractRef}</p>
                    <p><strong>Position:</strong> ${employee.employee_profiles.job_title}</p>
                </div>
                <div style="text-align: center; margin: 30px 0;">
                    <a href="${signedUrlData.signedUrl}" style="background-color: #16A34A; color: white; padding: 14px 28px; text-decoration: none; border-radius: 6px; font-weight: bold;">
                        Download Official Contract PDF
                    </a>
                </div>
                <p style="color: #64748b; font-size: 13px;">Please retain this document for your personal records. This link expires in 7 days.</p>
            </div>
        `;

        await fetch('https://api.brevo.com/v3/smtp/email', {
            method: 'POST',
            headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'api-key': brevoApiKey },
            body: JSON.stringify({
                sender: { name: senderName, email: senderEmail },
                to: [{ email: employee.email, name: employee.full_name }],
                subject: 'Your Official Nexora Employment Contract',
                htmlContent: emailHtml
            })
        });

        res.json({ success: true, message: 'Contract finalized, PDF generated, and email sent.' });

    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to approve and generate contract.' });
    }
});

// Helper function to generate the PDF HTML (Simplified version of contract.html)
function generateContractHTML(employee, profile, ref, hrName) {
    const date = new Date().toLocaleDateString('en-GB');
    const salary = profile.approved_salary ? Number(profile.approved_salary).toLocaleString() : '0';
    
    return `
    <!DOCTYPE html>
    <html>
    <head>
        <style>
            body { font-family: 'Times New Roman', serif; line-height: 1.6; color: #000; padding: 40px; }
            h1, h2, h3 { font-family: Arial, sans-serif; color: #101E38; }
            .header { text-align: center; border-bottom: 2px solid #101E38; padding-bottom: 20px; margin-bottom: 30px; }
            .ref { text-align: right; font-size: 12px; color: #666; }
            .section { margin-bottom: 20px; }
            .signature-box { display: flex; justify-content: space-between; margin-top: 50px; }
            .sig-box { width: 45%; border-top: 1px solid #000; padding-top: 10px; }
            .footer { margin-top: 50px; font-size: 10px; text-align: center; color: #666; }
        </style>
    </head>
    <body>
        <div class="header">
            <h1>NEXORA</h1>
            <h2>EMPLOYMENT CONTRACT | KENYA</h2>
        </div>
        
        <div class="ref">Contract Ref: ${ref}<br>Date: ${date}</div>

        <div class="section">
            <h3>1. PARTIES</h3>
            <p><strong>Employer:</strong> Nexora (Nairobi, Kenya)</p>
            <p><strong>Employee:</strong> ${profile.full_name} (ID: ${profile.national_id})</p>
            <p><strong>Address:</strong> ${profile.physical_address}</p>
        </div>

        <div class="section">
            <h3>2. POSITION & DEPARTMENT</h3>
            <p><strong>Job Title:</strong> ${profile.job_title}</p>
            <p><strong>Department:</strong> ${profile.department}</p>
        </div>

        <div class="section">
            <h3>3. REMUNERATION</h3>
            <p><strong>Gross Salary:</strong> KES ${salary} per month</p>
            <p><strong>Payment Method:</strong> ${profile.payment_method === 'mpesa' ? 'M-Pesa' : 'Bank Transfer'}</p>
        </div>

        <div class="section">
            <h3>4. SIGNATURES</h3>
            <div class="signature-box">
                <div class="sig-box">
                    <p><strong>For Nexora:</strong></p>
                    <p>Name: ${hrName}</p>
                    <p>Signature: __________________</p>
                    <p>Date: ${date}</p>
                </div>
                <div class="sig-box">
                    <p><strong>Employee:</strong></p>
                    <p>Name: ${profile.full_name}</p>
                    <img src="${profile.signature_data_url}" style="max-height: 60px;" />
                    <p>Date: ${date}</p>
                </div>
            </div>
        </div>

        <div class="footer">
            This document was securely generated by the Nexora Central Business System. Ref: ${ref}
        </div>
    </body>
    </html>
    `;
}

module.exports = router;
