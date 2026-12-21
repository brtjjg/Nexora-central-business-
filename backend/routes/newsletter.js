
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

// Send email through Brevo
async function sendWelcomeEmail(email) {
    const apiKey = process.env.BREVO_API_KEY;
    const senderEmail = process.env.BREVO_SENDER_EMAIL;
    const senderName =
        process.env.BREVO_SENDER_NAME || 'Nexora Academy';

    if (!apiKey || !senderEmail) {
        throw new Error('Brevo sender configuration is missing.');
    }

    const response = await fetch(
        'https://api.brevo.com/v3/smtp/email',
        {
            method: 'POST',
            headers: {
                'accept': 'application/json',
                'api-key': apiKey,
                'content-type': 'application/json'
            },
            body: JSON.stringify({
                sender: {
                    name: senderName,
                    email: senderEmail
                },
                to: [{ email }],
                subject: `Welcome to ${NEWSLETTER_NAME}`,
                htmlContent: `
                    <div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;color:#263449;">
                        <h2>Welcome to ${NEWSLETTER_NAME}!</h2>

                        <p>Thank you for subscribing to Nexora Insights.</p>

                        <p>You are now part of our newsletter community.</p>

                        <p>We will share our latest updates, innovations,
                        announcements, opportunities and company news.</p>

                        <p><strong>Publication frequency:</strong>
                        ${NEWSLETTER_FREQUENCY}</p>

                        <p>Thank you for being part of Nexora.</p>

                        <p>Regards,<br>
                        ${senderName}</p>
                    </div>
                `
            })
        }
    );

    const result = await response.json().catch(() => ({}));

    if (!response.ok) {
        console.error('[Brevo Error]', result);
        throw new Error('Brevo could not send the welcome email.');
    }

    return result;
}

// POST /api/newsletter/subscribe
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

    if (!email || email.length > 254 || !emailPattern.test(email)) {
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
        // Check whether this email already exists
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

        // Send welcome email only for a new or reactivated subscriber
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
                        'Your subscription was saved, but the welcome email could not be sent yet.'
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
        console.error('[Newsletter Subscription]', error.message);

        return res.status(500).json({
            success: false,
            error:
                'We could not process your subscription right now. Please try again later.'
        });
    }
});

// POST /api/newsletter/send-existing-welcome
// Sends welcome emails to previously registered recipients.

router.post('/send-existing-welcome', async (req, res) => {
    try {
        const secret = process.env.NEWSLETTER_CAMPAIGN_SECRET;

        if (!secret || req.headers['x-campaign-secret'] !== secret) {
            return res.status(401).json({
                success: false,
                error: 'Unauthorized'
            });
        }

        // Fetch existing active subscribers
        const { data: subscribers, error: subError } =
            await supabase
                .from('newsletter_subscribers')
                .select('email')
                .eq('status', 'active')
                .not('email', 'is', null);

        if (subError) throw subError;

        // Fetch existing employees
        const { data: employees, error: empError } =
            await supabase
                .from('employees')
                .select('email')
                .not('email', 'is', null);

        if (empError) throw empError;

        // Combine recipients and remove duplicates
        const recipients = new Set([
            ...(subscribers || []).map(x => x.email.trim().toLowerCase()),
            ...(employees || []).map(x => x.email.trim().toLowerCase())
        ]);

        const results = {
            total: recipients.size,
            sent: 0,
            skipped: 0,
            failed: 0,
            errors: []
        };

        for (const email of recipients) {
            if (!email) continue;

            // Prevent duplicate welcome emails
            const { data: previous, error: logError } =
                await supabase
                    .from('newsletter_email_logs')
                    .select('recipient_email')
                    .eq('recipient_email', email)
                    .eq('email_type', 'welcome')
                    .in('delivery_status', ['sent', 'delivered'])
                    .limit(1);

            if (logError) throw logError;

            if (previous && previous.length > 0) {
                results.skipped++;
                continue;
            }

            try {
                const sent = await sendWelcomeEmail(email);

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
        console.error('[Existing Welcome Campaign]', error);

        return res.status(500).json({
            success: false,
            error: error.message
        });
    }
});


module.exports = router;
