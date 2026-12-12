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

// 2. POST /api/contracts/:id/execute - HR signs and generates final 21-page PDF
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

        // Generate PDF using Puppeteer
        const browser = await puppeteer.launch({
            args: ['--no-sandbox', '--disable-setuid-sandbox'],
            headless: 'new'
        });
        const page = await browser.newPage();
        
        const htmlContent = generateFullContractHTML(employee, profile, contractRef, hrName, employee.contract_signature_url, hrSignatureDataUrl);
        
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
                attachment: [{ content: pdfBuffer.toString('base64'), name: `${contractRef}.pdf` }]
            })
        });

        res.json({ success: true, message: 'Contract fully executed, PDF generated, and emailed.' });

    } catch (err) {
        console.error("Execution Error:", err);
        res.status(500).json({ error: 'Failed to execute contract.' });
    }
});

// 3. Helper function to generate the Full 21-Page PDF HTML
function generateFullContractHTML(employee, profile, ref, hrName, empSig, hrSig) {
    const date = new Date().toLocaleDateString('en-GB');
    const salary = profile.approved_salary ? `KES ${Number(profile.approved_salary).toLocaleString()}` : 'To be confirmed in the remuneration schedule.';
    const empName = profile.full_name || employee.full_name;
    const empId = profile.national_id || 'Not Provided';
    const empAddress = profile.physical_address || 'Nairobi, Kenya';
    const jobTitle = profile.job_title || 'Nexora Employee';
    const dept = profile.department || 'General';
    const startDate = profile.start_date ? new Date(profile.start_date).toLocaleDateString('en-GB') : date;
    
    // Job description logic
    let jobDesc = "Perform duties reasonably associated with the assigned position.";
    if (jobTitle.toLowerCase().includes('developer')) jobDesc = "Software development, maintenance, testing, documentation, database and API work, troubleshooting, technical support, and assigned project work.";
    if (jobTitle.toLowerCase().includes('finance')) jobDesc = "Financial reporting, budget management, transaction recording, payroll coordination, and compliance with financial regulations.";

    const pageStyle = "page-break-after: always; min-height: 250mm; position: relative;";
    const headingStyle = "font-family: Arial, sans-serif; color: #142B4A; font-size: 18pt; border-bottom: 2px solid #B58A3A; padding-bottom: 5px; margin-bottom: 20px; text-transform: uppercase;";
    const textStyle = "font-family: 'Times New Roman', serif; font-size: 12pt; line-height: 1.6; text-align: justify; color: #000;";
    const footerStyle = "position: absolute; bottom: 0; width: 100%; text-align: center; font-size: 9pt; color: #666; border-top: 1px solid #ccc; padding-top: 10px;";

    return `
    <!DOCTYPE html>
    <html>
    <head>
        <meta charset="UTF-8">
        <style>
            body { margin: 0; padding: 0; }
            .page { ${pageStyle} }
            .heading { ${headingStyle} }
            .text { ${textStyle} }
            .footer { ${footerStyle} }
            table { width: 100%; border-collapse: collapse; margin-bottom: 20px; font-family: 'Times New Roman', serif; font-size: 11pt; }
            th, td { border: 1px solid #ccc; padding: 10px; text-align: left; }
            th { background-color: #F1F5F9; color: #142B4A; width: 30%; }
            .cover-title { font-family: Arial, sans-serif; font-size: 36pt; color: #142B4A; text-align: center; margin-top: 100px; letter-spacing: 2px; }
            .cover-subtitle { font-family: Arial, sans-serif; font-size: 16pt; color: #B58A3A; text-align: center; margin-bottom: 50px; text-transform: uppercase; letter-spacing: 4px; }
            .cover-meta { text-align: center; font-family: Arial, sans-serif; font-size: 12pt; color: #333; line-height: 2; }
            .sig-box { border: 1px solid #ccc; padding: 20px; margin-top: 20px; }
            .sig-img { max-height: 60px; margin: 10px 0; }
        </style>
    </head>
    <body>
        <!-- PAGE 1: COVER -->
        <div class="page" style="background: #F8FAFC; padding: 40px; border: 10px solid #142B4A; box-sizing: border-box;">
            <div style="text-align: center; margin-top: 50px;">
                <h1 style="font-family: Arial; font-size: 48pt; color: #142B4A; margin: 0;">NEXORA</h1>
                <p style="font-family: Arial; font-size: 12pt; color: #64748B; letter-spacing: 5px;">TECHNOLOGIES</p>
            </div>
            
            <div class="cover-title" style="margin-top: 150px;">EMPLOYMENT CONTRACT</div>
            <div class="cover-subtitle">Republic of Kenya</div>
            
            <div class="cover-meta">
                <p><strong>Employee Name:</strong> ${empName}</p>
                <p><strong>Contract Reference:</strong> ${ref}</p>
                <p><strong>Document Date:</strong> ${date}</p>
                <p><strong>Jurisdiction:</strong> Kenya</p>
            </div>
            
            <div style="position: absolute; bottom: 40px; width: 100%; text-align: center; font-family: Arial; font-size: 10pt; color: #64748B;">
                CONFIDENTIAL EMPLOYMENT DOCUMENT
            </div>
        </div>

        <!-- PAGE 2: PARTIES -->
        <div class="page">
            <div class="heading">Part 1: Contract Introduction</div>
            <h3 style="font-family: Arial; color: #142B4A;">1. PARTIES AND COMMENCEMENT</h3>
            <div class="text">
                <p>This Employment Contract (the "Agreement") is made on <strong>${date}</strong> between:</p>
                <p><strong>The Employer:</strong> Nexora Technologies, a registered entity in the Republic of Kenya, of registered address Nairobi, Kenya (the "Employer").</p>
                <p><strong>The Employee:</strong> <strong>${empName}</strong>, National ID/Passport No. <strong>${empId}</strong>, of address <strong>${empAddress}</strong> (the "Employee").</p>
                <p>Employment will commence on <strong>${startDate}</strong> (the "Start Date"). The Employee confirms that the information supplied during recruitment and onboarding is accurate to the best of their knowledge.</p>
            </div>
            <div class="footer">NEXORA Technologies | Official Employment Record | Page 2</div>
        </div>

        <!-- PAGE 3: POSITION -->
        <div class="page">
            <div class="heading">2. Position and Department</div>
            <div class="text">
                <table>
                    <tr><th>Job Title</th><td>${jobTitle}</td></tr>
                    <tr><th>Department</th><td>${dept}</td></tr>
                    <tr><th>Employment Category</th><td>${profile.employee_category || 'Permanent'}</td></tr>
                    <tr><th>Reporting Manager</th><td>Assigned by Nexora</td></tr>
                    <tr><th>Work Location</th><td>Nairobi, Kenya (Hybrid/Remote as agreed)</td></tr>
                </table>
                <p>The Employee accepts the appointment on the terms of this Agreement, subject to the Agreement being completed and signed by both parties.</p>
            </div>
            <div class="footer">NEXORA Technologies | Official Employment Record | Page 3</div>
        </div>

        <!-- PAGE 4: JOB DESCRIPTION -->
        <div class="page">
            <div class="heading">3. Job Description and Responsibilities</div>
            <div class="text">
                <p>The Employee shall perform the following duties reasonably associated with the ${jobTitle} position:</p>
                <p style="padding: 15px; background: #F1F5F9; border-left: 4px solid #B58A3A;">${jobDesc}</p>
                <p>The Employee will also perform other lawful and reasonable duties consistent with their skills and position, as directed by management.</p>
            </div>
            <div class="footer">NEXORA Technologies | Official Employment Record | Page 4</div>
        </div>

        <!-- PAGE 5: HOURS -->
        <div class="page">
            <div class="heading">Part 2: Employment Conditions</div>
            <h3 style="font-family: Arial; color: #142B4A;">4. Working Hours and Attendance</h3>
            <div class="text">
                <p>The standard working days and hours will be in accordance with Nexora's operational requirements and applicable Kenyan law (typically Monday to Friday).</p>
                <p>The Employee shall accurately record working time where required and comply with lawful workplace, information-security and health-and-safety instructions.</p>
            </div>
            <div class="footer">NEXORA Technologies | Official Employment Record | Page 5</div>
        </div>

        <!-- PAGE 6: SALARY -->
        <div class="page">
            <h3 style="font-family: Arial; color: #142B4A;">5. Salary and Remuneration</h3>
            <div class="text">
                <table>
                    <tr><th>Gross Salary</th><td>${salary} per month</td></tr>
                    <tr><th>Payment Date</th><td>End of each month</td></tr>
                    <tr><th>Payment Method</th><td>${profile.payment_method === 'mpesa' ? 'M-Pesa (' + profile.mpesa_number + ')' : 'Bank Transfer (' + profile.bank_name + ')'}</td></tr>
                </table>
                <p>Applicable statutory deductions (PAYE, NSSF, NHIF/SHA) will be made in accordance with Kenyan law.</p>
            </div>
            <div class="footer">NEXORA Technologies | Official Employment Record | Page 6</div>
        </div>

        <!-- PAGE 7: LEAVE -->
        <div class="page">
            <h3 style="font-family: Arial; color: #142B4A;">6. Leave Entitlement</h3>
            <div class="text">
                <p>The Employee is entitled to annual leave, sick leave, maternity/paternity leave, and public holidays in accordance with the Employment Act, 2007.</p>
                <p>Leave requests must be submitted through the approved Nexora system and are subject to operational approval.</p>
            </div>
            <div class="footer">NEXORA Technologies | Official Employment Record | Page 7</div>
        </div>

        <!-- PAGE 8: BENEFITS -->
        <div class="page">
            <h3 style="font-family: Arial; color: #142B4A;">7. Employee Benefits</h3>
            <div class="text">
                <p>Benefits shall be as provided under Kenyan law and any applicable Nexora company policies. Any contractual benefits more favourable than the statutory minimum shall be recorded in writing.</p>
            </div>
            <div class="footer">NEXORA Technologies | Official Employment Record | Page 8</div>
        </div>

        <!-- PAGE 9: PROBATION -->
        <div class="page">
            <h3 style="font-family: Arial; color: #142B4A;">8. Probation and Performance Evaluation</h3>
            <div class="text">
                <p>The initial probationary period is three (3) months, subject to applicable Kenyan employment law.</p>
                <p>During probation, the Employer shall provide reasonable feedback and assess performance, conduct, suitability and attendance.</p>
            </div>
            <div class="footer">NEXORA Technologies | Official Employment Record | Page 9</div>
        </div>

        <!-- PAGE 10: DISCIPLINE -->
        <div class="page">
            <h3 style="font-family: Arial; color: #142B4A;">9. Employee Conduct and Discipline</h3>
            <div class="text">
                <p>The Employee shall comply with lawful and reasonable company policies, procedures, and professional standards. The Employer shall communicate material concerns and follow fair procedures consistent with applicable law.</p>
            </div>
            <div class="footer">NEXORA Technologies | Official Employment Record | Page 10</div>
        </div>

        <!-- PAGE 11: CONFIDENTIALITY -->
        <div class="page">
            <div class="heading">Part 3: Company Protection</div>
            <h3 style="font-family: Arial; color: #142B4A;">10. Confidentiality Agreement</h3>
            <div class="text">
                <p>During and after employment, the Employee shall not improperly use, disclose, copy or make available confidential information belonging to the Employer. Confidential information includes non-public business, financial, technical, security, customer, personnel and operational information.</p>
            </div>
            <div class="footer">NEXORA Technologies | Official Employment Record | Page 11</div>
        </div>

        <!-- PAGE 12: DATA PROTECTION -->
        <div class="page">
            <h3 style="font-family: Arial; color: #142B4A;">11. Data Protection and Privacy</h3>
            <div class="text">
                <p>Each party shall comply with the Data Protection Act, 2019. The Employee shall access personal data only for authorized work purposes, follow security procedures, and promptly report suspected loss or unauthorized access.</p>
            </div>
            <div class="footer">NEXORA Technologies | Official Employment Record | Page 12</div>
        </div>

        <!-- PAGE 13: IP -->
        <div class="page">
            <h3 style="font-family: Arial; color: #142B4A;">12. Intellectual Property Ownership</h3>
            <div class="text">
                <p>To the extent permitted by applicable law, work product created by the Employee in the course of employment, using Employer resources, or specifically commissioned as part of assigned duties shall belong to the Employer.</p>
            </div>
            <div class="footer">NEXORA Technologies | Official Employment Record | Page 13</div>
        </div>

        <!-- PAGE 14: PROPERTY -->
        <div class="page">
            <h3 style="font-family: Arial; color: #142B4A;">13. Company Property and Equipment</h3>
            <div class="text">
                <p>All equipment, accounts, software access, documents, keys and other property provided for work remain the Employer's property. The Employee shall return such property upon termination of employment.</p>
            </div>
            <div class="footer">NEXORA Technologies | Official Employment Record | Page 14</div>
        </div>

        <!-- PAGE 15: CYBERSECURITY -->
        <div class="page">
            <h3 style="font-family: Arial; color: #142B4A;">14. Cybersecurity and Acceptable Use</h3>
            <div class="text">
                <p>The Employee shall maintain account security, follow password management protocols, prevent malware, and promptly report security incidents. Unauthorized access or data sharing is strictly prohibited.</p>
            </div>
            <div class="footer">NEXORA Technologies | Official Employment Record | Page 15</div>
        </div>

        <!-- PAGE 16: CONFLICTS -->
        <div class="page">
            <h3 style="font-family: Arial; color: #142B4A;">15. Conflict of Interest and Outside Activities</h3>
            <div class="text">
                <p>The Employee shall promptly disclose any actual or reasonably foreseeable conflict of interest. Outside employment must not interfere with the Employee's duties, confidentiality, or the Employer's legitimate business interests.</p>
            </div>
            <div class="footer">NEXORA Technologies | Official Employment Record | Page 16</div>
        </div>

        <!-- PAGE 17: HEALTH & SAFETY -->
        <div class="page">
            <div class="heading">Part 4: Legal Provisions</div>
            <h3 style="font-family: Arial; color: #142B4A;">16. Workplace Health and Safety</h3>
            <div class="text">
                <p>The Employee shall comply with all health and safety policies, report hazards promptly, and follow emergency procedures. The Employer shall provide a safe working environment.</p>
            </div>
            <div class="footer">NEXORA Technologies | Official Employment Record | Page 17</div>
        </div>

        <!-- PAGE 18: TERMINATION -->
        <div class="page">
            <h3 style="font-family: Arial; color: #142B4A;">17. Termination and Notice</h3>
            <div class="text">
                <p>Either party may terminate employment by giving <strong>${profile.notice_period || 'Thirty (30) days'}</strong> written notice, subject to applicable Kenyan law. The Employer shall process final dues and statutory documentation in accordance with law.</p>
            </div>
            <div class="footer">NEXORA Technologies | Official Employment Record | Page 18</div>
        </div>

        <!-- PAGE 19: DISPUTE -->
        <div class="page">
            <h3 style="font-family: Arial; color: #142B4A;">18. Dispute Resolution</h3>
            <div class="text">
                <p>Any dispute arising from this Agreement shall first be addressed through internal grievance procedures. If unresolved, the parties shall submit to the jurisdiction of Kenyan courts or applicable labour institutions.</p>
            </div>
            <div class="footer">NEXORA Technologies | Official Employment Record | Page 19</div>
        </div>

        <!-- PAGE 20: GENERAL -->
        <div class="page">
            <h3 style="font-family: Arial; color: #142B4A;">19. General Terms and Declarations</h3>
            <div class="text">
                <p>This Agreement and any signed schedules constitute the entire agreement between the parties. Any amendments must be in writing and signed by both parties. The Employee acknowledges that they have read and understood this Agreement.</p>
            </div>
            <div class="footer">NEXORA Technologies | Official Employment Record | Page 20</div>
        </div>

        <!-- PAGE 21: SIGNATURES -->
        <div class="page" style="page-break-after: avoid;">
            <div class="heading">20. Contract Execution</div>
            <div class="text">
                <p style="margin-bottom: 40px;">By signing below, both parties confirm their agreement to the applicable terms and conditions.</p>
                
                <div style="display: flex; justify-content: space-between;">
                    <div class="sig-box" style="width: 45%;">
                        <h4 style="font-family: Arial; color: #142B4A; margin-top: 0;">FOR THE EMPLOYER - NEXORA</h4>
                        <p>Name: <strong>${hrName}</strong></p>
                        <p>Designation: Authorized HR Representative</p>
                        <div class="sig-img">
                            ${hrSig ? `<img src="${hrSig}" />` : '<span style="color:red;">Missing Signature</span>'}
                        </div>
                        <p>Date: ${date}</p>
                    </div>
                    
                    <div class="sig-box" style="width: 45%;">
                        <h4 style="font-family: Arial; color: #142B4A; margin-top: 0;">EMPLOYEE</h4>
                        <p>Name: <strong>${empName}</strong></p>
                        <p>ID/Passport: ${empId}</p>
                        <div class="sig-img">
                            ${empSig ? `<img src="${empSig}" />` : '<span style="color:red;">Missing Signature</span>'}
                        </div>
                        <p>Date: ${date}</p>
                    </div>
                </div>
            </div>
            
            <div style="text-align: center; margin-top: 50px; font-family: Arial; font-size: 10pt; font-weight: bold; color: #B58A3A;">
                CONTRACT STATUS: FULLY EXECUTED<br>
                ${ref}
            </div>
            <div class="footer">NEXORA Technologies | Official Employment Record | Page 21</div>
        </div>
    </body>
    </html>
    `;
}

module.exports = router;
