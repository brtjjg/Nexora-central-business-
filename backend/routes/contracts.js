const express = require('express');
const router = express.Router();
const puppeteer = require('puppeteer');
const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

// ============================================================
// POST /api/contracts/:token/sign — Employee signs contract
// ============================================================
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

// ============================================================
// POST /api/contracts/:id/execute — HR signs and generates PDFs
// ============================================================
// Only signed-in leadership and HR may countersign
const requireAdmin = (req, res, next) => {
    try {
        const u = require('jsonwebtoken').verify(req.cookies.nx_session, process.env.JWT_SECRET);
        if (!(Number(u.roleLevel) <= 2)) return res.status(403).json({ error: 'Admin access required' });
        next();
    } catch (e) { res.status(401).json({ error: 'Please sign in again' }); }
};

router.post('/:id/execute', requireAdmin, async (req, res) => {
    const { id } = req.params;
    const { hrSignatureDataUrl, hrName } = req.body;

    if (!hrSignatureDataUrl || !hrName) {
        return res.status(400).json({ error: 'HR signature and name are required' });
    }

    let browser;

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

        // ── Launch Puppeteer (Render-friendly flags) ──
        browser = await puppeteer.launch({
            headless: 'new',
            args: [
                '--no-sandbox',
                '--disable-setuid-sandbox',
                '--disable-dev-shm-usage',
                '--disable-gpu',
                '--single-process',
                '--no-zygote'
            ]
        });

        const page = await browser.newPage();

        // ── 1. Generate the Employment Contract PDF ──
        const contractHtml = generateContractHTML(
            employee, profile, contractRef, hrName,
            employee.contract_signature_url, hrSignatureDataUrl
        );
        await page.setContent(contractHtml, { waitUntil: 'networkidle0' });
        const contractPdfBuffer = await page.pdf({
            format: 'A4',
            printBackground: true,
            margin: { top: '20mm', right: '20mm', bottom: '20mm', left: '20mm' }
        });

        // ── 2. Generate the Company Terms PDF ──
        const termsHtml = generateTermsHTML();
        await page.setContent(termsHtml, { waitUntil: 'networkidle0' });
        const termsPdfBuffer = await page.pdf({
            format: 'A4',
            printBackground: true,
            margin: { top: '20mm', right: '20mm', bottom: '20mm', left: '20mm' }
        });

        await browser.close();
        browser = null;

        // ── 3. Upload both PDFs to Supabase Storage ──
        const contractFileName = `contracts/${contractRef}_Contract.pdf`;
        const { error: uploadContractError } = await supabase.storage
            .from('contracts')
            .upload(contractFileName, contractPdfBuffer, { contentType: 'application/pdf', upsert: true });
        if (uploadContractError) throw uploadContractError;

        const termsFileName = `contracts/${contractRef}_Company_Terms.pdf`;
        const { error: uploadTermsError } = await supabase.storage
            .from('contracts')
            .upload(termsFileName, termsPdfBuffer, { contentType: 'application/pdf', upsert: true });
        if (uploadTermsError) throw uploadTermsError;

        // ── 4. Update Database ──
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

        // ── 5. Send Email via Brevo (both PDFs attached) ──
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
                    <li><strong>Company Employment Terms &amp; Conditions</strong></li>
                </ol>
                <p>Please retain these documents for your personal records.</p>
                <p>We look forward to working with you.</p>
                <p style="margin-top: 30px;">Kind regards,</p>
                <p><strong>NEXORA Human Resources Department</strong><br>NEXORA Technologies</p>
            </div>
        `;

        const brevoRes = await fetch('https://api.brevo.com/v3/smtp/email', {
            method: 'POST',
            headers: {
                'Accept': 'application/json',
                'Content-Type': 'application/json',
                'api-key': brevoApiKey
            },
            body: JSON.stringify({
                sender: { name: senderName, email: senderEmail },
                to: [
                    { email: employee.email, name: employee.full_name },
                    { email: senderEmail, name: 'NEXORA HR Records' }
                ],
                subject: 'Your Official Executed NEXORA Employment Documents',
                htmlContent: emailHtml,
                attachment: [
                    { content: contractPdfBuffer.toString('base64'), name: `${contractRef}_Contract.pdf` },
                    { content: termsPdfBuffer.toString('base64'), name: `${contractRef}_Company_Terms.pdf` }
                ]
            })
        });

        if (!brevoRes.ok) {
            let errBody = null;
            try { errBody = await brevoRes.json(); } catch (e) {}
            console.error('[Brevo Error]', errBody || brevoRes.status);
            throw new Error(errBody?.message || 'Brevo rejected the email');
        }

        res.json({ success: true, message: 'Documents executed, PDFs generated, and emailed.' });

    } catch (err) {
        console.error("Execution Error:", err);
        if (browser) {
            try { await browser.close(); } catch (e) {}
        }
        res.status(500).json({ error: err.message || 'Failed to execute contract.' });
    }
});

// ============================================================
// HELPER: Generate Contract PDF HTML
// ============================================================
function generateContractHTML(employee, profile, ref, hrName, empSig, hrSig) {
    const date = new Date().toLocaleDateString('en-GB');
    const salary = profile.approved_salary
        ? `KES ${Number(profile.approved_salary).toLocaleString()}`
        : 'KES — pending approval.';
    const empName = profile.full_name || employee.full_name;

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
                <tr><th>EMPLOYEE</th><td>${empName}</td></tr>
                <tr><th>National ID</th><td>${profile.national_id || 'Not Provided'}</td></tr>
                <tr><th>Employee Address</th><td>${profile.physical_address || 'Nairobi, Kenya'}</td></tr>
                <tr><th>Position</th><td>${profile.job_title || 'Pending Approval'}</td></tr>
                <tr><th>Department</th><td>${profile.department || 'Pending Approval'}</td></tr>
                <tr><th>Employment Type</th><td>${profile.employee_category || 'Permanent'}</td></tr>
                <tr><th>Commencement</th><td>${profile.start_date ? new Date(profile.start_date).toLocaleDateString('en-GB') : date}</td></tr>
                <tr><th>Remuneration</th><td>${salary}</td></tr>
                <tr><th>Payment Method</th><td>${profile.payment_method === 'mpesa' ? `M-Pesa (${profile.mpesa_number})` : `Bank Transfer (${profile.bank_name})`}</td></tr>
                <tr><th>Notice Period</th><td>${profile.notice_period || 'Thirty (30) days'}</td></tr>
            </table>
        </div>

        <div class="section">
            <h3>1. PARTIES AND COMMENCEMENT</h3>
            <p>This Employment Contract (the "Agreement") is made on ${date} between Nexora Technologies (Nairobi, Kenya) and ${empName}.</p>
            <p>Employment will commence on the date stated in the particulars above.</p>
        </div>

        <div class="section">
            <h3>2. DUTIES AND REPORTING</h3>
            <p>The Employee shall perform the duties reasonably associated with the ${profile.job_title || 'assigned'} position in the ${profile.department || 'Nexora'} Department, together with other lawful and reasonable duties consistent with the Employee's skills and position.</p>
        </div>

        <div class="section">
            <h3>3. WORKPLACE AND WORKING HOURS</h3>
            <p>The role is hybrid/remote with Nairobi, Kenya as the stated base location. Working hours, days, and any required office attendance are agreed in writing.</p>
        </div>

        <div class="section">
            <h3>4. DURATION</h3>
            <p>Employment continues unless terminated in accordance with this Agreement and applicable Kenyan law.</p>
        </div>

        <div class="section">
            <h3>5. PROBATION</h3>
            <p>The initial probationary period is three (3) months, subject to applicable Kenyan employment law.</p>
        </div>

        <div class="section">
            <h3>6. REMUNERATION AND PAYROLL</h3>
            <p>The remuneration amount is ${salary}. Payment frequency is monthly, at the end of the month, subject to the completed remuneration schedule.</p>
        </div>

        <div class="section">
            <h3>7. LEAVE AND PUBLIC HOLIDAYS</h3>
            <p>The Employee shall be entitled to annual leave, sick leave, maternity or paternity leave where applicable, public holidays and other statutory leave in accordance with the Employment Act, 2007.</p>
        </div>

        <div class="section">
            <h3>8. POLICIES, CONDUCT AND SAFETY</h3>
            <p>The Employee shall comply with lawful and reasonable company policies, procedures, security requirements and professional standards as communicated by the Employer.</p>
        </div>

        <div class="section">
            <h3>9. CONFIDENTIALITY</h3>
            <p>During and after employment, the Employee shall not improperly use, disclose, copy or make available confidential information belonging to the Employer, its clients, suppliers, employees or business partners.</p>
        </div>

        <div class="section">
            <h3>10. INTELLECTUAL PROPERTY AND WORK PRODUCT</h3>
            <p>To the extent permitted by applicable law, work product created by the Employee in the course of employment shall belong to the Employer.</p>
        </div>

        <div class="section">
            <h3>11. DATA PROTECTION AND INFORMATION SECURITY</h3>
            <p>Each party shall comply with applicable data-protection law, including the Data Protection Act, 2019.</p>
        </div>

        <div class="section">
            <h3>12. CONFLICTS OF INTEREST AND OUTSIDE WORK</h3>
            <p>The Employee shall promptly disclose any actual or reasonably foreseeable conflict of interest.</p>
        </div>

        <div class="section">
            <h3>13. PERFORMANCE, DISCIPLINE AND GRIEVANCES</h3>
            <p>The Employee's performance may be assessed against reasonable role expectations. The Employee may raise a grievance through the designated HR channel.</p>
        </div>

        <div class="section">
            <h3>14. TERMINATION AND NOTICE</h3>
            <p>Either party may terminate employment by giving thirty (30) days' written notice, subject to applicable Kenyan law.</p>
        </div>

        <div class="section">
            <h3>15. GENERAL TERMS AND GOVERNING LAW</h3>
            <p>This Agreement and any signed schedules constitute the agreement between the parties. This Agreement is governed by the laws of Kenya.</p>
        </div>

        <div class="page-break"></div>
        <div class="header">
            <h1>NEXORA</h1>
            <h2>EXECUTION AND SIGNATURES</h2>
        </div>

        <div class="signature-box">
            <div class="sig-box">
                <strong style="color: #142B4A;">EMPLOYEE</strong>
                <p>Name: ${empName}</p>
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

// ============================================================
// HELPER: Generate Company Terms HTML
// ============================================================
function generateTermsHTML() {
    return `
    <!DOCTYPE html>
    <html>
    <head>
        <meta charset="UTF-8">
        <style>
            body { font-family: 'Times New Roman', serif; line-height: 1.6; color: #000; font-size: 11pt; text-align: justify; }
            h1, h2, h3 { font-family: Arial, sans-serif; color: #142B4A; }
            .header { text-align: center; border-bottom: 2px solid #142B4A; padding-bottom: 20px; margin-bottom: 30px; }
            .section { margin-bottom: 20px; page-break-inside: avoid; }
            table { width: 100%; border-collapse: collapse; margin-bottom: 20px; font-size: 10pt; }
            th, td { border: 1px solid #ccc; padding: 8px; text-align: left; }
            th { background-color: #F1F5F9; color: #142B4A; }
            .footer { margin-top: 40px; font-size: 9pt; text-align: center; color: #666; border-top: 1px solid #ccc; padding-top: 10px; }
        </style>
    </head>
    <body>
        <div class="header">
            <h1>NEXORA TECHNOLOGIES</h1>
            <h2>COMPANY EMPLOYMENT TERMS &amp; CONDITIONS</h2>
            <p>KENYA | COMPANY-WIDE POLICY | Version 1.0</p>
        </div>

        <div class="section">
            <h3>DOCUMENT CONTROL</h3>
            <table>
                <tr><th>Document owner</th><td>Human Resources / Company Management</td></tr>
                <tr><th>Applies to</th><td>Employees engaged by the applicable NEXORA employing entity</td></tr>
                <tr><th>Business scope</th><td>Technology, software, AI, automation, cybersecurity, digital and business operations</td></tr>
                <tr><th>Jurisdiction</th><td>Kenya</td></tr>
                <tr><th>Version</th><td>1.0 — company-specific draft</td></tr>
            </table>
        </div>

        <div class="section">
            <h3>1. PURPOSE, STATUS AND SCOPE</h3>
            <p>1.1 These Company Employment Terms and Conditions set the baseline workplace rules and employment standards for personnel engaged by the legal employing entity identified in each employee's individual employment agreement.</p>
            <p>1.2 They apply to employees across the Employer's authorized business activities, departments, projects, offices and approved remote-work arrangements.</p>
        </div>

        <div class="section">
            <h3>2. NEXORA BUSINESS AND WORKING ENVIRONMENT</h3>
            <p>2.1 NEXORA operates as a technology and business organization. Its activities may include software and web development, application engineering, AI-enabled and automated systems, databases and business platforms, cybersecurity-related services, digital services, educational technology, content and production systems, and business operations and support.</p>
        </div>

        <div class="section">
            <h3>3. EMPLOYMENT APPOINTMENT AND EMPLOYEE RECORDS</h3>
            <p>3.1 Each employee must receive an individual written employment agreement stating, as applicable, the legal employer, employee particulars, job title, department, commencement date, employment type, work location, remuneration, working hours, leave, notice and other particulars required by Kenyan law.</p>
        </div>

        <div class="section">
            <h3>4. ROLE, DUTIES AND REPORTING</h3>
            <p>4.1 Each employee must perform the responsibilities in their approved job description and reasonable, lawful and role-related instructions from an authorized supervisor.</p>
        </div>

        <div class="section">
            <h3>5. DEPARTMENTS, AUTHORITY AND INTERNAL CONTROL</h3>
            <p>5.1 The Employer may organize its work into functions such as Executive Management, Human Resources, Finance and Accounts, Technology and Software Development, AI and Automation, Cybersecurity, Digital Operations and Marketing, Product and Project Operations, Customer Support, and Administration.</p>
        </div>

        <div class="section">
            <h3>6. WORKING HOURS, ATTENDANCE AND AVAILABILITY</h3>
            <p>6.1 Each employee's ordinary working hours, work days, breaks and any flexible arrangement must be stated in the individual agreement or a written schedule.</p>
            <p>6.2 Employees must record attendance accurately through the designated process.</p>
        </div>

        <div class="section">
            <h3>7. REMOTE WORK, WORK LOCATION AND TRAVEL</h3>
            <p>7.1 The employee's normal work location must be stated in the individual agreement. Remote or hybrid work is available only where approved for the role or project.</p>
        </div>

        <div class="section">
            <h3>8. PAY, PAYROLL, BENEFITS AND EXPENSES</h3>
            <p>8.1 Each employee's gross salary or wage, pay period, payment date, payment method, allowances and any variable remuneration must be specified in the individual agreement or an approved written scheme.</p>
        </div>

        <div class="section">
            <h3>9. LEAVE, ABSENCE AND PUBLIC HOLIDAYS</h3>
            <p>9.1 Annual leave, sick leave, maternity leave, paternity leave, public holidays and other statutory leave will be provided at not less than the minimum required by Kenyan law.</p>
        </div>

        <div class="section">
            <h3>10. PROBATION, TRAINING AND PERFORMANCE</h3>
            <p>10.1 A probationary period applies only where stated in the individual agreement and must comply with the Employment Act, 2007.</p>
        </div>

        <div class="section">
            <h3>11. PROFESSIONAL CONDUCT, RESPECT AND DISCIPLINE</h3>
            <p>11.1 Employees must act with integrity, courtesy and professionalism toward colleagues, clients, suppliers, applicants and members of the public.</p>
        </div>

        <div class="section">
            <h3>12. CONFIDENTIALITY AND BUSINESS INFORMATION</h3>
            <p>12.1 Employees must protect non-public information obtained through employment and use it only for authorized work purposes.</p>
        </div>

        <div class="section">
            <h3>13. DATA PROTECTION AND EMPLOYEE PRIVACY</h3>
            <p>13.1 Employee and customer personal data must be processed in accordance with the Data Protection Act, 2019.</p>
        </div>

        <div class="section">
            <h3>14. INTELLECTUAL PROPERTY AND WORK PRODUCT</h3>
            <p>14.1 Work product created by an employee in the course of assigned duties or under an authorized project must be handled under the individual agreement and applicable intellectual-property law.</p>
        </div>

        <div class="section">
            <h3>15. TECHNOLOGY, SYSTEM ACCESS AND CYBERSECURITY</h3>
            <p>15.1 Access to repositories, production systems, databases, cloud accounts, email, payment systems and administrative dashboards must be approved, role-based and limited to what is necessary.</p>
        </div>

        <div class="section">
            <h3>16. COMPANY PROPERTY AND ASSET MANAGEMENT</h3>
            <p>16.1 Devices, computers, phones, software licences, access cards, records, company accounts and other assets supplied for work must be used responsibly and for authorized purposes.</p>
        </div>

        <div class="section">
            <h3>17. CONFLICTS OF INTEREST, GIFTS AND OUTSIDE ACTIVITIES</h3>
            <p>17.1 Employees must disclose actual or potential conflicts between personal interests and the Employer's legitimate interests.</p>
        </div>

        <div class="section">
            <h3>18. CLIENTS, COMMUNICATIONS AND PUBLIC REPRESENTATION</h3>
            <p>18.1 Employees must communicate accurately and respectfully with customers, partners, suppliers and the public and must not make promises beyond their authority.</p>
        </div>

        <div class="section">
            <h3>19. HEALTH, SAFETY AND WELLBEING</h3>
            <p>19.1 The Employer and employees must comply with applicable occupational health and safety requirements and cooperate to maintain a safe working environment.</p>
        </div>

        <div class="section">
            <h3>20. GRIEVANCES, WHISTLEBLOWING AND INVESTIGATIONS</h3>
            <p>20.1 Employees may raise workplace concerns through their supervisor, HR or another designated reporting channel.</p>
        </div>

        <div class="section">
            <h3>21. TERMINATION, HANDOVER AND FINAL SETTLEMENT</h3>
            <p>21.1 Notice periods, fixed-term expiry, resignation, termination for operational reasons and summary dismissal must be governed by the individual agreement and applicable Kenyan law.</p>
        </div>

        <div class="section">
            <h3>22. RECORDS, NOTICES AND POLICY ADMINISTRATION</h3>
            <p>22.1 HR will maintain employment records required by law and business administration, with access limited to authorized personnel.</p>
        </div>

        <div class="section">
            <h3>23. GOVERNING LAW AND DISPUTE RESOLUTION</h3>
            <p>23.1 These terms are intended for employment relationships governed by the laws of Kenya.</p>
        </div>

        <div class="section">
            <h3>24. EMPLOYEE ACKNOWLEDGEMENT</h3>
            <p>24.1 The employee should acknowledge receipt of these terms incorporated into their employment agreement.</p>
        </div>

        <div class="footer">
            NEXORA TECHNOLOGIES · Building Systems. Creating Opportunities. Driving Innovation.<br>
            Company Employment Terms &amp; Conditions · Version 1.0
        </div>
    </body>
    </html>
    `;
}

module.exports = router;
