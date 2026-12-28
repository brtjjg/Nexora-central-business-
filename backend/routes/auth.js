const express = require('express');
const router = express.Router();
const { OAuth2Client } = require('google-auth-library');
const { createClient } = require('@supabase/supabase-js');
const jwt = require('jsonwebtoken');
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
            return res.status(403).json({ error: 'Access Denied. This email is not authorized for Nexora Central Business.' });
        }

        // 3. Find the employee record
        let { data: employee, error: empError } = await supabase
            .from('employees')
            .select('*, roles(name, level), departments(name)')
            .eq('email', email)
            .single();

        if (!employee) {
            return res.status(403).json({ error: 'Employee record not found.' });
        }

        if (employee.status !== 'active') {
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
        attempts.set(email, { count, until: Date.now() + 5 * 60 * 1000 });
        return res.status(401).json({ error: 'Wrong code. Check the app and try the newest one.' });
    }

    const { error } = await supabase.from('mfa_secrets').update({ confirmed: true, last_step: step }).eq('email', email);
    if (error) return res.status(500).json({ error: 'Could not finish signing in. Try again.' });
    attempts.delete(email);
    startSession(res, ticket.claims);
    res.json({ success: true, user: ticket.user });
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
