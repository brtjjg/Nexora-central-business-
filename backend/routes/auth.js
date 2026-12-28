const express = require('express');
const router = express.Router();
const { OAuth2Client } = require('google-auth-library');
const { createClient } = require('@supabase/supabase-js');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const totp = require('../totp');

function startSession(res, claims) {
    const sessionToken = jwt.sign(claims, process.env.JWT_SECRET, { expiresIn: '12h' });
    res.cookie('nx_session', sessionToken, {
        httpOnly: true,
        secure: true,          // Must be true because Vercel is HTTPS
        sameSite: 'none',      // Must be 'none' because they are on different domains
        maxAge: 12 * 60 * 60 * 1000 // 12 hours
    });
}
// Separate key, so a half-finished login can never be used as a session
const esc = v => String(v || 'unknown').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const alerted = new Map(); // same event and account: at most one email every 5 minutes
let recent = [];           // and no more than 20 alerts an hour in total

// Never awaited: a mail problem must not slow or break signing in
function alertOwner(req, event, account) {
    const now = Date.now(), key = event + account;
    recent = recent.filter(t => now - t < 3600000);
    if (now - (alerted.get(key) || 0) < 300000 || recent.length >= 20) return;
    alerted.set(key, now); recent.push(now);
    const to = process.env.SECURITY_ALERT_EMAIL || process.env.MFA_CODE_EMAIL || process.env.BREVO_SENDER_EMAIL;
    const ip = String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0];
    sendMail(to, `Nexora security: ${event}`, `<h3>${event}</h3><p>Account: ${esc(account)}<br>
        Time: ${new Date().toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' })} (Kenya)<br>
        IP address: ${esc(ip)}<br>Device: ${esc(req.headers['user-agent'])}</p>
        <p>If this was not you or your staff, secure that Google account now and disable it in Nexora.</p>`)
        .catch(e => console.error('[Security alert]', e.message));
}

const ticketKey = () => process.env.JWT_SECRET + '.mfa';

const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);
const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

// POST /api/auth/google - Verify Google Token & Login
router.post('/google', async (req, res) => {
    const { credential } = req.body;

    if (!credential) {
        return res.status(400).json({ error: 'Google credential is required' });
    }

    try {
        // 1. Verify the Google Token
        const ticket = await googleClient.verifyIdToken({
            idToken: credential,
            audience: process.env.GOOGLE_CLIENT_ID
        });
        const payload = ticket.getPayload();
        const email = payload.email;

        // 2. Check if the email is authorized by Nexora
        const { data: authorized, error: authError } = await supabase
            .from('authorized_emails')
            .select('*')
            .eq('email', email)
            .eq('is_active', true)
            .single();

        if (authError || !authorized) {
            alertOwner(req, 'Blocked sign-in: email not authorized', email);
            return res.status(403).json({ error: 'Access Denied. This email is not authorized for Nexora Central Business.' });
        }

        // 3. Find the employee record
        let { data: employee, error: empError } = await supabase
            .from('employees')
            .select('*, roles(name, level), departments(name)')
            .eq('email', email)
            .single();

        if (!employee) {
            alertOwner(req, 'Blocked sign-in: no employee record', email);
            return res.status(403).json({ error: 'Employee record not found.' });
        }

        if (employee.status !== 'active') {
            alertOwner(req, 'Blocked sign-in: inactive account', email);
            return res.status(403).json({ error: `Account status is ${employee.status}. Please contact HR.` });
        }

        // 4. Session details
        const claims = {
            id: employee.id,
            email: employee.email,
            role: employee.roles?.name || 'Employee',
            roleLevel: employee.roles?.level || 3
        };

        // 5. The CEO must also enter an authenticator code
        if (claims.role === 'CEO' || claims.roleLevel === 1) {
            let { data: mfa, error: mfaError } = await supabase.from('mfa_secrets').select('*').eq('email', email).maybeSingle();
            if (mfaError) throw new Error('mfa_secrets table: ' + mfaError.message); // never skip the check
            if (!mfa) {
                mfa = { email, secret: totp.newSecret(), confirmed: false, last_step: 0 };
                const { error } = await supabase.from('mfa_secrets').insert(mfa);
                if (error) throw new Error(error.message);
            }
            const user = { name: employee.full_name, role: employee.roles?.name };
            return res.json({
                mfa: true,
                ticket: jwt.sign({ claims, user }, ticketKey(), { expiresIn: '5m' }),
                ...(!mfa.confirmed && { setupKey: mfa.secret }) // shown only until the first correct code
            });
        }

        alertOwner(req, 'Successful sign-in', email);
        startSession(res, claims);

        res.json({ 
            success: true, 
            user: { 
                name: employee.full_name, 
                role: employee.roles?.name, 
                department: employee.departments?.name 
            } 
        });

    } catch (error) {
        console.error('[Auth Error]', error.message);
        res.status(500).json({ error: 'Authentication failed. Invalid token.' });
    }
});

const attempts = new Map(); // wrong codes per account

// POST /api/auth/mfa - second step: the authenticator code
router.post('/mfa', async (req, res) => {
    let ticket;
    try { ticket = jwt.verify(String(req.body.ticket || ''), ticketKey()); }
    catch (e) { return res.status(401).json({ error: 'That took too long. Sign in with Google again.' }); }

    const { email } = ticket.claims;
    const tries = attempts.get(email);
    if (tries && tries.count >= 5 && Date.now() < tries.until) {
        return res.status(429).json({ error: 'Too many wrong codes. Wait 5 minutes.' });
    }

    const { data: mfa } = await supabase.from('mfa_secrets').select('*').eq('email', email).maybeSingle();
    const step = mfa && totp.verify(mfa.secret, String(req.body.code || '').replace(/\s/g, ''), Number(mfa.last_step));
    if (!step) {
        const count = tries && Date.now() < tries.until ? tries.count + 1 : 1;
        alertOwner(req, 'Wrong authenticator code', email);
        attempts.set(email, { count, until: Date.now() + 5 * 60 * 1000 });
        return res.status(401).json({ error: 'Wrong code. Check the app and try the newest one.' });
    }

    const { error } = await supabase.from('mfa_secrets').update({ confirmed: true, last_step: step }).eq('email', email);
    if (error) return res.status(500).json({ error: 'Could not finish signing in. Try again.' });
    attempts.delete(email);

    // Emergency switch if email delivery ever breaks
    if (process.env.MFA_EMAIL_STEP === 'off') {
        alertOwner(req, 'Successful sign-in', email);
        startSession(res, ticket.claims);
        return res.json({ success: true, user: ticket.user });
    }

    const code = Array.from({ length: 10 }, () => crypto.randomInt(10)).join('');
    const sendTo = process.env.MFA_CODE_EMAIL || email;
    try {
        await emailCode(sendTo, code);
    } catch (e) {
        console.error('[Auth Error] login code email:', e.message);
        return res.status(502).json({ error: 'Could not email your code. Sign in again in a minute.' });
    }
    const id = crypto.randomUUID();
    emailCodes.set(email, { id, code, expires: Date.now() + 5 * 60 * 1000, tries: 0, claims: ticket.claims, user: ticket.user });
    res.json({ emailStep: true, ticket: id + ':' + email, sentTo: sendTo.replace(/^(..)[^@]*/, '$1***') });
});

const emailCodes = new Map(); // one waiting code per account, gone after use

async function sendMail(to, subject, htmlContent) {
    const r = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { 'api-key': process.env.BREVO_API_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ sender: { email: process.env.BREVO_SENDER_EMAIL, name: 'Nexora Security' }, to: [{ email: to }], subject, htmlContent }),
        signal: AbortSignal.timeout(20000)
    });
    if (!r.ok) throw new Error(`Brevo ${r.status} ${await r.text()}`);
}

const emailCode = (to, code) => sendMail(to, 'Your Nexora login code',
    `<p>Your login code is:</p><h2 style="letter-spacing:3px">${code}</h2><p>It works once and expires in 5 minutes. Never share it. If you did not try to sign in, secure your Google account now.</p>`);

// POST /api/auth/email-code - third step
router.post('/email-code', (req, res) => {
    const [id, email] = String(req.body.ticket || '').split(':');
    const wait = emailCodes.get(email);
    if (!wait || wait.id !== id || Date.now() > wait.expires) {
        return res.status(401).json({ error: 'That code expired. Sign in with Google again.' });
    }
    if (String(req.body.code || '').replace(/\s/g, '') !== wait.code) {
        alertOwner(req, 'Wrong email code', email);
        if (++wait.tries >= 5) emailCodes.delete(email);
        return res.status(401).json({ error: wait.tries >= 5 ? 'Too many wrong codes. Sign in again.' : 'Wrong code.' });
    }
    emailCodes.delete(email);
    alertOwner(req, 'Successful sign-in', email);
    startSession(res, wait.claims);
    res.json({ success: true, user: wait.user });
});

// GET /api/auth/me - Check current session
router.get('/me', (req, res) => {
    const token = req.cookies.nx_session;
    
    if (!token) {
        return res.status(401).json({ error: 'Not authenticated' });
    }

    try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        res.json({ user: decoded });
    } catch (err) {
        res.status(401).json({ error: 'Invalid or expired session' });
    }
});

// POST /api/auth/logout - Clear session
router.post('/logout', (req, res) => {
    res.clearCookie('nx_session', { path: '/', sameSite: 'none', secure: true });
    res.json({ success: true, message: 'Logged out' });
});

module.exports = router;
