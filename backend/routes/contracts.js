const express = require('express');
const router = express.Router();
const puppeteer = require('puppeteer');
const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

// 1. POST /api/contracts/:token/sign - Employee signs the contract
router.post('/:token/sign', async (req, res) => {
    const { token } = req.params;
    const { signatureDataUrl } = req.body;

    if (!signatureDataUrl) return res.status(400).json({ error: 'Signature data is required' });

    try {
        const { data: employee, error } = await supabase
            .from('employees')
            .update({ 
                contract_signature_url: signatureDataUrl,
                contract_status: 'employee_signed' 
            })
            .eq('contract_token', token)
            .select()
            .single();

        if (error || !employee) throw new Error('Employee not found or database error');
        
        res.json({ success: true, message: 'Contract signed successfully. Pending HR execution.' });
    } catch (err) {
        console.error("Contract Sign Error:", err);
        res.status(500).json({ error: err.message });
    }
});

// 2. POST /api/contracts/:id/execute - HR signs and generates final PDF
router.post('/:id/execute', async (req, res) => {
    const { id } = req.params;
    const { hrSignatureDataUrl, hrName } = req.body;

    if (!hrSignatureDataUrl || !hrName) {
        return res.status(400).json({ error: 'HR signature and name are required' });
    }

    try {
        // Fetch full employee data
        const { data: employee, error } = await supabase
            .from('employees')
            .select(`*, employee_profiles (*)`)
            .eq('id', id)
            .single();

        if (error || !employee) throw new Error('Employee not found');
        if (employee.contract_status !== 'employee_signed') {
            return res.status(400).json({ error: 'Contract is not ready for HR execution' });
        }

        const contractRef = employee.contract_reference || `NXA-CON-${new Date().getFullYear()}-${employee.id.substring(0, 4).toUpperCase()}`;
        const profile = employee.employee_profiles || {};

        // Generate PDF using Puppeteer
        const browser = await puppeteer.launch({
            args: ['--no-sandbox', '--disable-setuid-sandbox'],
            headless: 'new'
        });
        const page = await browser.newPage();
        
        const htmlContent = generateContractHTML(employee, profile, contractRef, hrName, employee.contract_signature_url, hrSignatureDataUrl);
        
        await page.setContent(htmlContent, { waitUntil: 'networkidle0' });
        const pdfBuffer = await page.pdf({ 
            format: 'A4', 
            printBackground: true,
            margin: { top: '20mm', right: '20mm', bottom: '20mm', left: '20mm' }
        });
        await browser.close();

        // Upload to Supabase Storage
        const fileName = `contracts/${contractRef}.pdf`;
        const { error: uploadError } = await supabase.storage
            .from('contracts')
            .upload(fileName, pdfBuffer, { contentType: 'application/pdf', upsert: true });

        if (uploadError) throw uploadError;

        // Update Database with Final Executed State
        await supabase
            .from('employees')
            .update({ 
                contract_status: 'fully_executed', 
                contract_pdf_url: fileName,
                contract_reference: contractRef,
                hr_signature_url: hrSignatureDataUrl,
                hr_signer_name: hrName
            })
            .eq('id', id);

        // Send Email via Brevo (With PDF Attachment)
        const brevoApiKey = process.env.BREVO_API_KEY; 
        const senderEmail = process.env.BREVO_SENDER_EMAIL || 'hr@nexora.com';
        const senderName = process.env.BREVO_SENDER_NAME || 'NEXORA Human Resources';

        const emailHtml = `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #333;">
                <p>Dear ${employee.full_name},</p>
                <p>Welcome to NEXORA.</p>
                <p>Your employment contract has been fully executed by both parties.</p>
                <p>Please find your official signed Employment Contract attached to this email as a PDF.</p>
                <p>We look forward to working with you.</p>
                <p style="margin-top: 30px;">Kind regards,</p>
                <p><strong>NEXORA Human Resources Department</strong><br>NEXORA Technologies</p>
            </div>
        `;

        await fetch('https://api.brevo.com/v3/smtp/email', {
            method: 'POST',
            headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'api-key': brevoApiKey },
            body: JSON.stringify({
                sender: { name: senderName, email: senderEmail },
                to: [{ email: employee.email, name: employee.full_name }],
                subject: 'Your Official Executed NEXORA Employment Contract',
                htmlContent: emailHtml,
                // ATTACH THE PDF DIRECTLY
                attachment: [{ content: pdfBuffer.toString('base64'), name: `${contractRef}.pdf` }]
            })
        });

        res.json({ success: true, message: 'Contract fully executed, PDF generated, and emailed.' });

    } catch (err) {
        console.error("Execution Error:", err);
        res.status(500).json({ error: 'Failed to execute contract.' });
    }
});

// 3. Helper function to generate the PDF HTML
function generateContractHTML(employee, profile, ref, hrName, empSig, hrSig) {
    const date = new Date().toLocaleDateString('en-GB');
    const salary = profile.approved_salary ? `KES ${Number(profile.approved_salary).toLocaleString()}` : 'KES — pending approval.';
    
    return `
    <!DOCTYPE html>
    <html>
    <head>
        <meta charset="UTF-8">
        <style>
            body { font-family: 'Times New Roman', serif; line-height: 1.6; color: #000; font-size: 12pt; text-align: justify; }
            h1, h2, h3 { font-family: Arial, sans-serif; color: #142B4A; }
            .header { text-align: center; border-bottom: 2px solid #142B4A; padding-bottom: 20px; margin-bottom: 30px; }
            .ref { text-align: right; font-size: 10pt; color: #B58A3A; font-weight: bold; margin-bottom: 20px; }
            .section { margin-bottom: 20px; page-break-inside: avoid; }
            table { width: 100%; border-collapse: collapse; margin-bottom: 20px; font-size: 11pt; }
            th, td { border: 1px solid #ccc; padding: 8px; text-align: left; }
            th { background-color: #F1F5F9; color: #142B4A; }
            .page-break { page-break-before: always; }
            .signature-box { display: flex; justify-content: space-between; margin-top: 50px; page-break-inside: avoid; }
            .sig-box { width: 45%; border: 1px solid #ccc; padding: 15px; background: #fff; }
            .sig-image { max-height: 60px; margin-top: 10px; }
            .footer { margin-top: 40px; font-size: 9pt; text-align: center; color: #666; border-top: 1px solid #ccc; padding-top: 10px; }
        </style>
    </head>
    <body>
        <div class="header">
            <h1>NEXORA</h1>
            <h2>EMPLOYMENT CONTRACT | KENYA</h2>
        </div>
        
        <div class="ref">Contract Ref: ${ref} | Date: ${date}</div>

        <div class="section">
            <h3>EMPLOYMENT PARTICULARS</h3>
            <table>
                <tr><th>EMPLOYEE</th><td>${profile.full_name || employee.full_name}</td></tr>
                <tr><th>National ID</th><td>${profile.national_id || 'Not Provided'}</td></tr>
                <tr><th>Position</th><td>${profile.job_title || 'Pending'}</td></tr>
                <tr><th>Department</th><td>${profile.department || 'Pending'}</td></tr>
                <tr><th>Commencement</th><td>${profile.start_date ? new Date(profile.start_date).toLocaleDateString('en-GB') : 'Pending'}</td></tr>
                <tr><th>Remuneration</th><td>${salary}</td></tr>
            </table>
        </div>

        <div class="section">
            <h3>1. PARTIES AND COMMENCEMENT</h3>
            <p>This Employment Contract is made on ${date} between Nexora (Nairobi, Kenya) and ${profile.full_name || employee.full_name}.</p>
        </div>
        
        <!-- Add all 21 pages of your legal text here -->
        <div class="section"><h3>2. DUTIES AND REPORTING</h3><p>The Employee shall perform the duties reasonably associated with the ${profile.job_title} position.</p></div>
        <div class="section"><h3>3. CONFIDENTIALITY</h3><p>The Employee shall keep all non-public information confidential.</p></div>
        <!-- (Insert remaining clauses...) -->

        <div class="page-break"></div>
        <div class="header"><h1>NEXORA</h1><h2>EXECUTION AND SIGNATURES</h2></div>

        <div class="signature-box">
            <div class="sig-box">
                <strong style="color: #142B4A;">EMPLOYEE</strong>
                <p>Name: ${profile.full_name || employee.full_name}</p>
                <div class="sig-image">
                    ${empSig ? `<img src="${empSig}" style="max-height: 60px;" />` : '<span style="color:red;">Missing Signature</span>'}
                </div>
                <p style="margin-top: 10px; font-size: 10pt; color: #666;">Date: ${date}</p>
            </div>
            
            <div class="sig-box">
                <strong style="color: #142B4A;">FOR NEXORA</strong>
                <p>Name: ${hrName}</p>
                <div class="sig-image">
                    ${hrSig ? `<img src="${hrSig}" style="max-height: 60px;" />` : '<span style="color:red;">Missing Signature</span>'}
                </div>
                <p style="margin-top: 10px; font-size: 10pt; color: #666;">Date: ${date}</p>
            </div>
        </div>

        <div class="footer">
            CONTRACT STATUS: FULLY EXECUTED<br>
            Ref: ${ref} | Generated Securely by Nexora Central Business
        </div>
    </body>
    </html>
    `;
}

module.exports = router;
