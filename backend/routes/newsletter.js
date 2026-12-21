
const express = require('express');
const { createClient } = require('@supabase/supabase-js');

const router = express.Router();

const supabase = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_KEY
);

const NEWSLETTER_NAME =
    process.env.NEWSLETTER_NAME || 'Nexora Insights';

const NEWSLETTER_FREQUENCY =
    process.env.NEWSLETTER_FREQUENCY || 'Monthly';

const SENDER_NAME =
    process.env.BREVO_SENDER_NAME || 'Nexora Central Business';

// PUBLIC IMAGE URLS
const LOGO_URL =
    'https://nexora-central-business-frontend.vercel.app/assets/images/nexora-logo.png';

const BANNER_URL =
    'https://nexora-central-business-frontend.vercel.app/assets/images/nexora-insights-welcome.png';


function escapeHtml(value) {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}


// Display an image only when a valid HTTPS URL is configured.
function emailImage(url, alt, width) {
    if (!url || !/^https:\/\//i.test(url)) {
        return '';
    }

    return `
        <img
            src="${escapeHtml(url)}"
            alt="${escapeHtml(alt)}"
            width="${width}"
            style="
                display:block;
                width:100%;
                max-width:${width}px;
                height:auto;
                margin:0 auto;
                border:0;
                border-radius:10px;
            "
        >
    `;
}


// =============================================
// NEXORA INSIGHTS WELCOME EMAIL
// =============================================

function buildWelcomeEmail() {
    const newsletterName = escapeHtml(NEWSLETTER_NAME);
    const frequency = escapeHtml(NEWSLETTER_FREQUENCY);
    const senderName = escapeHtml(SENDER_NAME);

    const logo = emailImage(
        LOGO_URL,
        'Nexora Central Business Logo',
        190
    );

    const banner = emailImage(
        BANNER_URL,
        'Students studying and professionals working online',
        620
    );

    return `
    <div style="
        margin:0;
        padding:30px 12px;
        background:#f1f5f9;
        font-family:Arial,Helvetica,sans-serif;
        color:#263449;
    ">

        <div style="
            max-width:620px;
            margin:auto;
            background:#ffffff;
            border-radius:12px;
            overflow:hidden;
        ">

            <!-- HEADER -->
            <div style="
                background:#101e38;
                padding:38px 30px;
                color:#ffffff;
            ">

                ${logo ? `
                    <div style="margin-bottom:22px;">
                        ${logo}
                    </div>
                ` : `
                    <h1 style="
                        margin:0;
                        font-size:32px;
                        letter-spacing:3px;
                    ">NEXORA</h1>
                `}

                <p style="
                    color:#55d6f5;
                    font-size:12px;
                    font-weight:bold;
                    letter-spacing:2px;
                ">
                    CENTRAL BUSINESS
                </p>

                <div style="
                    height:1px;
                    background:#45617e;
                    margin:24px 0;
                "></div>

                <h2 style="
                    font-size:28px;
                    line-height:1.3;
                    margin-bottom:12px;
                ">
                    Welcome to ${newsletterName}!
                </h2>

                <p style="
                    color:#d5e4f2;
                    font-size:15px;
                    line-height:1.7;
                ">
                    Innovating Today. Empowering Tomorrow.
                </p>

                <p style="
                    color:#ffffff;
                    font-size:14px;
                    line-height:1.7;
                ">
                    Ideas, innovation, opportunities and updates,
                    delivered to your inbox.
                </p>

            </div>


            <!-- MAIN CONTENT -->
            <div style="padding:30px;">

                <p style="font-size:16px;">Hello,</p>

                <p style="line-height:1.9;">
                    Thank you for joining
                    <strong>${newsletterName}</strong>.
                    We are delighted to welcome you to our growing community.
                </p>

                <p style="line-height:1.9;">
                    Nexora Central Business is committed to innovation,
                    technology, digital solutions and opportunities
                    that empower individuals and businesses.
                </p>


                <!-- WHAT TO EXPECT -->
                <h3 style="color:#153e75;margin-top:28px;">
                    What to expect from Nexora Insights
                </h3>

                <ul style="line-height:2;padding-left:22px;">
                    <li>Corporate announcements and company developments.</li>
                    <li>Technology and innovation updates.</li>
                    <li>Career and business opportunities.</li>
                    <li>Educational initiatives and digital learning.</li>
                    <li>New services, products and platform launches.</li>
                    <li>Monthly highlights and important announcements.</li>
                </ul>


                <!-- FREQUENCY -->
                <div style="
                    background:#eaf5fc;
                    padding:18px;
                    border-radius:8px;
                    margin:25px 0;
                ">
                    <strong style="color:#153e75;">
                        Publication frequency
                    </strong>

                    <p style="margin-bottom:0;line-height:1.7;">
                        ${frequency} editions, with important announcements
                        when necessary.
                    </p>
                </div>


                <!-- NEXORA PLATFORMS -->
                <h3 style="color:#153e75;margin-top:30px;">
                    Explore Nexora
                </h3>

                <div style="
                    padding:17px;
                    background:#f1f5f9;
                    border-radius:8px;
                    margin:12px 0;
                ">
                    <strong>Nexora Central Business</strong>

                    <p style="font-size:13px;line-height:1.6;">
                        Discover our corporate vision, ambitions and services.
                    </p>

                    <a
                        href="https://nexora-central-business-frontend.vercel.app/"
                        style="color:#087db8;font-weight:bold;"
                    >
                        Visit Corporate Website →
                    </a>
                </div>


                <div style="
                    padding:17px;
                    background:#f1f5f9;
                    border-radius:8px;
                    margin:12px 0;
                ">
                    <strong>Nexora Academy</strong>

                    <p style="font-size:13px;line-height:1.6;">
                        Explore digital learning and educational solutions.
                    </p>

                    <a
                        href="https://nexora-e-academy.vercel.app/"
                        style="color:#087db8;font-weight:bold;"
                    >
                        Explore Academy →
                    </a>
                </div>


                <div style="
                    padding:17px;
                    background:#f1f5f9;
                    border-radius:8px;
                    margin:12px 0;
                ">
                    <strong>EduPointAI</strong>

                    <p style="font-size:13px;line-height:1.6;">
                        Discover academic guidance and education support.
                    </p>

                    <a
                        href="https://edupointai-frontend.vercel.app/"
                        style="color:#087db8;font-weight:bold;"
                    >
                        Visit EduPointAI →
                    </a>
                </div>


                <div style="
                    padding:17px;
                    background:#f1f5f9;
                    border-radius:8px;
                    margin:12px 0;
                ">
                    <strong>Nexora Certificates</strong>

                    <p style="font-size:13px;line-height:1.6;">
                        Access our certificate platform.
                    </p>

                    <a
                        href="https://nexora-certificates.vercel.app/"
                        style="color:#087db8;font-weight:bold;"
                    >
                        Visit Certificates →
                    </a>
                </div>


                <div style="
                    padding:17px;
                    background:#f1f5f9;
                    border-radius:8px;
                    margin:12px 0;
                ">
                    <strong>Nexora Contributor Portal</strong>

                    <p style="font-size:13px;line-height:1.6;">
                        Discover ways to contribute to our projects.
                    </p>

                    <a
                        href="https://nexora-contributor-portal.vercel.app/"
                        style="color:#087db8;font-weight:bold;"
                    >
                        Visit Contributor Portal →
                    </a>
                </div>


                <!-- SOCIAL LINKS -->
                <h3 style="color:#153e75;margin-top:30px;">
                    Stay Connected
                </h3>

                <p style="line-height:2.2;">
                    <a
                        href="https://www.instagram.com/nexoraearn/"
                        style="color:#087db8;"
                    >Instagram</a>

                    &nbsp; | &nbsp;

                    <a
                        href="https://www.tiktok.com/@progra.mmer"
                        style="color:#087db8;"
                    >TikTok</a>

                    &nbsp; | &nbsp;

                    <a
                        href="https://www.youtube.com/@nex6250"
                        style="color:#087db8;"
                    >YouTube</a>

                    &nbsp; | &nbsp;

                    <a
                        href="https://github.com/brtjjg"
                        style="color:#087db8;"
                    >GitHub</a>
                </p>


                <p style="line-height:1.9;margin-top:30px;">
                    Thank you for being part of the Nexora journey.
                    We look forward to sharing what's next.
                </p>

                <p style="line-height:1.9;">
                    Warm regards,<br>
                    <strong>${senderName}</strong><br>
                    Nairobi, Kenya
                </p>


                <!-- NEWSLETTER BANNER IMAGE -->
                ${banner ? `
                    <div style="margin:30px 0 5px;">
                        ${banner}
                    </div>
                ` : ''}

            </div>
            <!-- SINGLE FULL-WIDTH NEWSLETTER BANNER -->
${banner ? `
<div style="
    width:100%;
    margin:0;
    padding:0;
    line-height:0;
">
    <img
        src="${escapeHtml(BANNER_URL)}"
        alt="Students studying and professionals working online"
        style="
            display:block;
            width:100%;
            max-width:100%;
            height:auto;
            margin:0;
            border:0;
        "
    >
</div>
` : ''}


            <!-- FOOTER -->
            <div style="
                background:#101e38;
                padding:26px;
                text-align:center;
                color:#d5e4f2;
            ">

                <h3 style="
                    color:#55d6f5;
                    letter-spacing:2px;
                ">
                    NEXORA CENTRAL BUSINESS
                </h3>

                <p style="font-size:13px;">
                    Innovating Today. Empowering Tomorrow.
                </p>

                <p style="font-size:12px;">
                    ${newsletterName} | ${frequency}
                </p>

                <p style="
                    font-size:11px;
                    color:#aabbd0;
                ">
                    Nairobi, Kenya
                </p>

            </div>

        </div>
    </div>
    `;
}


// =============================================
// SEND EMAIL THROUGH BREVO
// =============================================

async function sendWelcomeEmail(email) {
    const apiKey = process.env.BREVO_API_KEY;
    const senderEmail = process.env.BREVO_SENDER_EMAIL;

    if (!apiKey || !senderEmail) {
        throw new Error(
            'Brevo sender configuration is missing.'
        );
    }

    const response = await fetch(
        'https://api.brevo.com/v3/smtp/email',
        {
            method: 'POST',

            headers: {
                accept: 'application/json',
                'api-key': apiKey,
                'content-type': 'application/json'
            },

            body: JSON.stringify({
                sender: {
                    name: SENDER_NAME,
                    email: senderEmail
                },

                to: [{ email }],

                subject: `Welcome to ${NEWSLETTER_NAME}`,

                htmlContent: buildWelcomeEmail(),

                textContent: `
Welcome to ${NEWSLETTER_NAME}!

Thank you for joining Nexora Insights.

We share company news, technology updates,
opportunities, educational initiatives and innovations.

Publication frequency: ${NEWSLETTER_FREQUENCY}

Explore Nexora:

https://nexora-central-business-frontend.vercel.app/
https://nexora-e-academy.vercel.app/
https://edupointai-frontend.vercel.app/
https://nexora-certificates.vercel.app/
https://nexora-contributor-portal.vercel.app/

Connect with us:

Instagram: https://www.instagram.com/nexoraearn/
TikTok: https://www.tiktok.com/@progra.mmer
YouTube: https://www.youtube.com/@nex6250
GitHub: https://github.com/brtjjg

Regards,
${SENDER_NAME}
Nairobi, Kenya.
                `
            })
        }
    );

    const result = await response.json().catch(() => ({}));

    if (!response.ok) {
        console.error('[Brevo Error]', result);

        throw new Error(
            'Brevo could not send the welcome email.'
        );
    }

    return result;
}


// =============================================
// POST /api/newsletter/subscribe
// =============================================

router.post('/subscribe', async (req, res) => {
    const rawEmail =
        typeof req.body?.email === 'string'
            ? req.body.email
            : '';

    const email = rawEmail.trim().toLowerCase();

    const consent = req.body?.consent === true;

    const source =
        typeof req.body?.source === 'string'
            ? req.body.source.slice(0, 60)
            : 'website';

    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

    if (
        !email ||
        email.length > 254 ||
        !emailPattern.test(email)
    ) {
        return res.status(400).json({
            error: 'Please provide a valid email address.'
        });
    }

    if (!consent) {
        return res.status(400).json({
            error: 'Please confirm your consent before subscribing.'
        });
    }

    try {
        const { data: existing, error: lookupError } =
            await supabase
                .from('newsletter_subscribers')
                .select('email, status')
                .eq('email', email)
                .maybeSingle();

        if (lookupError) throw lookupError;

        const shouldSendWelcome =
            !existing || existing.status !== 'active';

        const now = new Date().toISOString();

        const { error: saveError } = await supabase
            .from('newsletter_subscribers')
            .upsert({
                email,
                status: 'active',
                consent: true,
                consent_at: now,
                subscribed_at: now,
                source,
                updated_at: now
            }, {
                onConflict: 'email'
            });

        if (saveError) throw saveError;

        if (shouldSendWelcome) {
            try {
                await sendWelcomeEmail(email);

            } catch (emailError) {
                console.error(
                    '[Newsletter Welcome Email]',
                    emailError.message
                );

                return res.status(200).json({
                    success: true,
                    subscribed: true,
                    emailSent: false,
                    message:
                        'Subscription saved, but the welcome email could not be sent yet.'
                });
            }
        }

        return res.status(200).json({
            success: true,
            subscribed: true,
            emailSent: shouldSendWelcome,
            message: shouldSendWelcome
                ? 'Thank you! You are subscribed to Nexora Insights.'
                : 'You are already subscribed to Nexora Insights.'
        });

    } catch (error) {
        console.error(
            '[Newsletter Subscription]',
            error.message
        );

        return res.status(500).json({
            success: false,
            error:
                'We could not process your subscription right now.'
        });
    }
});


// =============================================
// POST /api/newsletter/send-existing-welcome
// =============================================

router.post('/send-existing-welcome', async (req, res) => {
    try {
        const secret =
            process.env.NEWSLETTER_CAMPAIGN_SECRET;

        if (
            !secret ||
            req.headers['x-campaign-secret'] !== secret
        ) {
            return res.status(401).json({
                success: false,
                error: 'Unauthorized'
            });
        }

        const { data: subscribers, error: subError } =
            await supabase
                .from('newsletter_subscribers')
                .select('email')
                .eq('status', 'active')
                .not('email', 'is', null);

        if (subError) throw subError;

        const { data: employees, error: empError } =
            await supabase
                .from('employees')
                .select('email')
                .not('email', 'is', null);

        if (empError) throw empError;

        const recipients = new Set([
            ...(subscribers || [])
                .map(x => x.email?.trim().toLowerCase())
                .filter(Boolean),

            ...(employees || [])
                .map(x => x.email?.trim().toLowerCase())
                .filter(Boolean)
        ]);

        const results = {
            total: recipients.size,
            sent: 0,
            skipped: 0,
            failed: 0,
            errors: []
        };

        for (const email of recipients) {
            const { data: previous, error: logError } =
                await supabase
                    .from('newsletter_email_logs')
                    .select('recipient_email')
                    .eq('recipient_email', email)
                    .eq('email_type', 'welcome')
                    .in('delivery_status', ['sent', 'delivered'])
                    .limit(1);

            if (logError) {
                results.failed++;

                results.errors.push({
                    email,
                    error: logError.message
                });

                continue;
            }

            if (previous && previous.length > 0) {
                results.skipped++;
                continue;
            }

            try {
                await sendWelcomeEmail(email);

                const { error: saveError } = await supabase
                    .from('newsletter_email_logs')
                    .insert({
                        recipient_email: email,
                        email_type: 'welcome',
                        delivery_status: 'sent'
                    });

                if (saveError) throw saveError;

                results.sent++;

            } catch (error) {
                results.failed++;

                results.errors.push({
                    email,
                    error: error.message
                });
            }
        }

        return res.json({
            success: true,
            message: 'Existing welcome campaign processed.',
            ...results
        });

    } catch (error) {
        console.error(
            '[Existing Welcome Campaign]',
            error
        );

        return res.status(500).json({
            success: false,
            error: error.message
        });
    }
});


module.exports = router;
