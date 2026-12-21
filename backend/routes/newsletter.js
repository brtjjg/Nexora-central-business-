const express = require('express');
const { createClient } = require('@supabase/supabase-js');

const router = express.Router();
const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

// POST /api/newsletter/subscribe
// Mount this router with: app.use('/api/newsletter', require('./newsletter'));
router.post('/subscribe', async (req, res) => {
    const rawEmail = typeof req.body?.email === 'string' ? req.body.email : '';
    const email = rawEmail.trim().toLowerCase();
    const consent = req.body?.consent === true;
    const source = typeof req.body?.source === 'string' ? req.body.source.slice(0, 60) : 'website';

    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
    if (!email || email.length > 254 || !emailPattern.test(email)) {
        return res.status(400).json({ error: 'Please provide a valid email address.' });
    }
    if (!consent) {
        return res.status(400).json({ error: 'Please confirm your consent before subscribing.' });
    }

    try {
        const now = new Date().toISOString();
        const { error } = await supabase
            .from('newsletter_subscribers')
            .upsert({
                email,
                status: 'active',
                consent: true,
                consent_at: now,
                subscribed_at: now,
                source,
                updated_at: now
            }, { onConflict: 'email' });

        if (error) {
            console.error('[Newsletter subscription]', error.message);
            return res.status(500).json({ error: 'We could not save your subscription right now. Please try again later.' });
        }

        return res.status(200).json({ success: true, message: 'Thank you. You are subscribed to Nexora Insights.' });
    } catch (error) {
        console.error('[Newsletter subscription]', error.message);
        return res.status(500).json({ error: 'An unexpected error occurred. Please try again later.' });
    }
});

module.exports = router;
