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

// 2. POST /api/contracts/:id/execute - HR signs and generates final PDFs
router.post('/:id/execute', async (req, res) => {
    const { id } = req.params;
    const { hrSignatureDataUrl, hrName } = req.body;

    if (!hrSignatureDataUrl || !hrName) {
        return res.status(400).json({ error: 'HR signature and name are required' });
    }

    try {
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

        // Generate both PDFs using Puppeteer
        const browser = await puppeteer.launch({
    args: [
        '--no-sandbox', 
        '--disable-setuid-sandbox',
        '--single-process',
        '--no-zygote',
        '--disable-dev-shm-usage'
    ],
    headless: 'new'
});
        const page = await browser.newPage();
        
        // 1. Generate Individual Contract PDF
        const contractHtml = generateContractHTML(employee, profile, contractRef, hrName, employee.contract_signature_url, hrSignatureDataUrl);
        await page.setContent(contractHtml, { waitUntil: 'networkidle0' });
        const contractPdfBuffer = await page.pdf({ 
            format: 'A4', 
            printBackground: true,
            margin: { top: '20mm', right: '20mm', bottom: '20mm', left: '20mm' }
        });

        // 2. Generate Company Terms PDF
        const termsHtml = generateTermsHTML();
        await page.setContent(termsHtml, { waitUntil: 'networkidle0' });
        const termsPdfBuffer = await page.pdf({ 
            format: 'A4', 
            printBackground: true,
            margin: { top: '20mm', right: '20mm', bottom: '20mm', left: '20mm' }
        });
        
        await browser.close();

        // Upload Contract to Supabase Storage
        const contractFileName = `contracts/${contractRef}.pdf`;
        const { error: uploadContractError } = await supabase.storage
            .from('contracts')
            .upload(contractFileName, contractPdfBuffer, { contentType: 'application/pdf', upsert: true });

        if (uploadContractError) throw uploadContractError;

        // Upload Terms to Supabase Storage
        const termsFileName = `contracts/${contractRef}_TERMS.pdf`;
        const { error: uploadTermsError } = await supabase.storage
            .from('contracts')
            .upload(termsFileName, termsPdfBuffer, { contentType: 'application/pdf', upsert: true });

        if (uploadTermsError) throw uploadTermsError;

        // Update Database with Final Executed State
        await supabase
            .from('employees')
            .update({ 
                contract_status: 'fully_executed', 
                contract_pdf_url: contractFileName,
                contract_reference: contractRef,
                hr_signature_url: hrSignatureDataUrl,
                hr_signer_name: hrName
            })
            .eq('id', id);

        // Send Email via Brevo (With BOTH PDF Attachments)
        const brevoApiKey = process.env.BREVO_API_KEY; 
        const senderEmail = process.env.BREVO_SENDER_EMAIL || 'hr@nexora.com';
        const senderName = process.env.BREVO_SENDER_NAME || 'NEXORA Human Resources';

        const emailHtml = `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #333;">
                <p>Dear ${employee.full_name},</p>
                <p>Welcome to NEXORA.</p>
                <p>Your employment contract and company terms have been fully executed by both parties.</p>
                <p>Please find the following official documents attached to this email:</p>
                <ol>
                    <li><strong>Your Official Employment Contract</strong> (with both signatures)</li>
                    <li><strong>Company Employment Terms & Conditions</strong></li>
                </ol>
                <p>Please retain these documents for your personal records.</p>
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
                // Attach to both employee and HR
                to: [
                    { email: employee.email, name: employee.full_name },
                    { email: senderEmail, name: 'NEXORA HR Records' } 
                ],
                subject: 'Your Official Executed NEXORA Employment Documents',
                htmlContent: emailHtml,
                // ATTACH BOTH PDFs
                attachment: [
                    { content: contractPdfBuffer.toString('base64'), name: `${contractRef}_Contract.pdf` },
                    { content: termsPdfBuffer.toString('base64'), name: `${contractRef}_Company_Terms.pdf` }
                ]
            })
        });

        res.json({ success: true, message: 'Documents executed, PDFs generated, and emailed.' });

    } catch (err) {
        console.error("Execution Error:", err);
        res.status(500).json({ error: 'Failed to execute contract.' });
    }
});

// Helper function to generate the Contract HTML
function generateContractHTML(employee, profile, ref, hrName, empSig, hrSig) {
    // ... (Keep your existing 21-page contract logic from the previous message)
    // Just to save space here, I'm assuming this is the same as your last file.
    // If you need me to paste the full 21-page HTML again, just ask.
    const date = new Date().toLocaleDateString('en-GB');
    const salary = profile.approved_salary ? `KES ${Number(profile.approved_salary).toLocaleString()}` : 'To be confirmed.';
    const empName = profile.full_name || employee.full_name;
    
    return `
    <!DOCTYPE html>
    <html>
    <head>
        <meta charset="UTF-8">
        <style>
            body { font-family: 'Times New Roman', serif; line-height: 1.6; color: #000; font-size: 12pt; text-align: justify; padding: 40px; }
            h1, h2, h3 { font-family: Arial, sans-serif; color: #142B4A; }
            .header { text-align: center; border-bottom: 2px solid #142B4A; padding-bottom: 20px; margin-bottom: 30px; }
            .section { margin-bottom: 20px; page-break-inside: avoid; }
            .signature-box { display: flex; justify-content: space-between; margin-top: 50px; page-break-inside: avoid; }
            .sig-box { width: 45%; border: 1px solid #ccc; padding: 15px; background: #fff; }
            .sig-image { max-height: 60px; margin-top: 10px; }
        </style>
    </head>
    <body>
        <div class="header">
            <h1>NEXORA</h1>
            <h2>EMPLOYMENT CONTRACT | KENYA</h2>
        </div>
        
        <div class="section">
            <h3>1. PARTIES AND COMMENCEMENT</h3>
            <p>This Employment Contract is made on ${date} between Nexora (Nairobi, Kenya) and ${empName}.</p>
            <p>Job Title: ${profile.job_title} | Department: ${profile.department} | Salary: ${salary}</p>
        </div>

        <div class="section">
            <h3>2. SIGNATURES</h3>
            <div class="signature-box">
                <div class="sig-box">
                    <strong>EMPLOYEE</strong>
                    <p>Name: ${empName}</p>
                    <div class="sig-image">${empSig ? `<img src="${empSig}" />` : ''}</div>
                    <p>Date: ${date}</p>
                </div>
                <div class="sig-box">
                    <strong>FOR NEXORA</strong>
                    <p>Name: ${hrName}</p>
                    <div class="sig-image">${hrSig ? `<img src="${hrSig}" />` : ''}</div>
                    <p>Date: ${date}</p>
                </div>
            </div>
        </div>
    </body>
    </html>
    `;
}

// Helper function to generate the full Company Terms HTML
function generateTermsHTML() {
    return `
    <!DOCTYPE html>
    <html>
    <head>
        <meta charset="UTF-8">
        <style>
            body { font-family: 'Times New Roman', serif; line-height: 1.6; color: #000; font-size: 11pt; text-align: justify; padding: 40px; }
            h1, h2, h3 { font-family: Arial, sans-serif; color: #142B4A; }
            .header { text-align: center; border-bottom: 2px solid #142B4A; padding-bottom: 20px; margin-bottom: 30px; }
            .section { margin-bottom: 20px; page-break-inside: avoid; }
            table { width: 100%; border-collapse: collapse; margin-bottom: 20px; font-size: 10pt; }
            th, td { border: 1px solid #ccc; padding: 8px; text-align: left; }
            th { background-color: #F1F5F9; color: #142B4A; }
        </style>
    </head>
    <body>
        <div class="header">
            <h1>NEXORA TECHNOLOGIES</h1>
            <h2>COMPANY EMPLOYMENT TERMS & CONDITIONS</h2>
            <p>KENYA | COMPANY-WIDE POLICY | Version 1.0</p>
        </div>

        <div class="section">
            <h3>DOCUMENT CONTROL AND HOW TO USE THESE TERMS</h3>
            <p>These terms provide the baseline rules for employees across the company's authorized business activities. Each employee must also receive an individual agreement and job description. The individual agreement must state the employee's actual salary, pay period, working hours, work location, employment type, start date, leave terms, notice period and any approved benefits.</p>
        </div>

        <div class="section">
            <h3>1. PURPOSE, STATUS AND SCOPE</h3>
            <p>1.1 These Company Employment Terms and Conditions set the baseline workplace rules and employment standards for personnel engaged by the legal employing entity identified in each employee's individual employment agreement (the "Employer"), using the NEXORA TECHNOLOGIES business name or brand.</p>
            <p>1.2 They apply to employees across the Employer's authorized business activities, departments, projects, offices and approved remote-work arrangements, unless a written role-specific schedule states otherwise.</p>
        </div>

        <div class="section">
            <h3>2. NEXORA BUSINESS AND WORKING ENVIRONMENT</h3>
            <p>2.1 NEXORA operates as a technology and business organization. Its activities may include software and web development, application engineering, AI-enabled and automated systems, databases and business platforms, cybersecurity-related services, digital services, educational technology, content and production systems, and business operations and support.</p>
        </div>
        
        <div class="section">
            <h3>3. EMPLOYMENT APPOINTMENT AND EMPLOYEE RECORDS</h3>
            <p>3.1 Each employee must receive an individual written employment agreement stating, as applicable, the legal employer, employee particulars, job title, department, commencement date, employment type and duration, work location, remuneration, working hours, leave, notice and other particulars required by Kenyan law.</p>
        </div>

        <!-- Add the remaining sections 4 through 24 here... -->
        <div class="section"><h3>4. ROLE, DUTIES AND REPORTING</h3><p>4.1 Each employee must perform the responsibilities in their approved job description and reasonable, lawful and role-related instructions from an authorized supervisor.</p></div>
        <div class="section"><h3>5. DEPARTMENTS, AUTHORITY AND INTERNAL CONTROL</h3><p>5.1 The Employer may organize its work into functions such as Executive Management, Human Resources, Finance and Accounts, Technology and Software Development, AI and Automation, Cybersecurity, Digital Operations and Marketing, Product and Project Operations, Customer or Business Support, and Administration.</p></div>
        <div class="section"><h3>6. WORKING HOURS, ATTENDANCE AND AVAILABILITY</h3><p>6.1 Each employee's ordinary working hours, work days, breaks, shifts and any flexible arrangement must be stated in the individual agreement or a written schedule.</p></div>
        <div class="section"><h3>7. REMOTE WORK, WORK LOCATION AND TRAVEL</h3><p>7.1 The employee's normal work location must be stated in the individual agreement. Remote or hybrid work is available only where approved for the role or project.</p></div>
        <div class="section"><h3>8. PAY, PAYROLL, BENEFITS AND EXPENSES</h3><p>8.1 Each employee's gross salary or wage, pay period, payment date, payment method, allowances and any variable remuneration must be specified in the individual agreement or an approved written scheme.</p></div>
        <div class="section"><h3>9. LEAVE, ABSENCE AND PUBLIC HOLIDAYS</h3><p>9.1 Annual leave, sick leave, maternity leave, paternity leave, pre-adoptive leave, public holidays and other statutory leave will be provided at not less than the minimum required by Kenyan law.</p></div>
        <div class="section"><h3>10. PROBATION, TRAINING AND PERFORMANCE</h3><p>10.1 A probationary period applies only where stated in the individual agreement and must comply with the Employment Act, 2007.</p></div>
        <div class="section"><h3>11. PROFESSIONAL CONDUCT, RESPECT AND DISCIPLINE</h3><p>11.1 Employees must act with integrity, courtesy and professionalism toward colleagues, clients, suppliers, applicants and members of the public.</p></div>
        <div class="section"><h3>12. CONFIDENTIALITY AND BUSINESS INFORMATION</h3><p>12.1 Employees must protect non-public information obtained through employment and use it only for authorized work purposes.</p></div>
        <div class="section"><h3>13. DATA PROTECTION AND EMPLOYEE PRIVACY</h3><p>13.1 Employee and customer personal data must be processed in accordance with the Data Protection Act, 2019.</p></div>
        <div class="section"><h3>14. INTELLECTUAL PROPERTY AND WORK PRODUCT</h3><p>14.1 Work product created by an employee in the course of assigned duties or under an authorized project must be handled under the individual agreement and applicable intellectual-property law.</p></div>
        <div class="section"><h3>15. TECHNOLOGY, SYSTEM ACCESS AND CYBERSECURITY</h3><p>15.1 Access to repositories, production systems, databases, cloud accounts, email, payment systems and administrative dashboards must be approved, role-based and limited to what is necessary.</p></div>
        <div class="section"><h3>16. COMPANY PROPERTY AND ASSET MANAGEMENT</h3><p>16.1 Devices, computers, phones, software licences, access cards, records, company accounts and other assets supplied for work must be used responsibly and for authorized purposes.</p></div>
        <div class="section"><h3>17. CONFLICTS OF INTEREST, GIFTS AND OUTSIDE ACTIVITIES</h3><p>17.1 Employees must disclose actual or potential conflicts between personal interests and the Employer's legitimate interests.</p></div>
        <div class="section"><h3>18. CLIENTS, COMMUNICATIONS AND PUBLIC REPRESENTATION</h3><p>18.1 Employees must communicate accurately and respectfully with customers, partners, suppliers and the public and must not make promises beyond their authority.</p></div>
        <div class="section"><h3>19. HEALTH, SAFETY AND WELLBEING</h3><p>19.1 The Employer and employees must comply with applicable occupational health and safety requirements and cooperate to maintain a safe working environment.</p></div>
        <div class="section"><h3>20. GRIEVANCES, WHISTLEBLOWING AND INVESTIGATIONS</h3><p>20.1 Employees may raise workplace concerns through their supervisor, HR or another designated reporting channel.</p></div>
        <div class="section"><h3>21. TERMINATION, HANDOVER AND FINAL SETTLEMENT</h3><p>21.1 Notice periods, fixed-term expiry, resignation, termination for operational reasons, misconduct procedures and summary dismissal must be governed by the individual agreement and applicable Kenyan law.</p></div>
        <div class="section"><h3>22. RECORDS, NOTICES AND POLICY ADMINISTRATION</h3><p>22.1 HR will maintain employment records required by law and business administration, with access limited to authorized personnel.</p></div>
        <div class="section"><h3>23. GOVERNING LAW AND DISPUTE RESOLUTION</h3><p>23.1 These terms are intended for employment relationships governed by the laws of Kenya.</p></div>
        <div class="section"><h3>24. EMPLOYEE ACKNOWLEDGEMENT AND DOCUMENT CONTROL</h3><p>24.1 The employee should acknowledge receipt of the version of these terms incorporated into their employment agreement and confirm that they have had a reasonable opportunity to read and ask questions.</p></div>
    </body>
    </html>
    `;
}

module.exports = router;
