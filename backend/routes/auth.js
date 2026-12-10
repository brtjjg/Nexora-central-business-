const express = require('express');
const router = express.Router();
const { OAuth2Client } = require('google-auth-library');
const { createClient } = require('@supabase/supabase-js');
const jwt = require('jsonwebtoken');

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

        // 2. Check if the email is authorized by Nexora (The Security Gate)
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

        // If employee doesn't exist yet, create a pending profile
        if (!employee) {
            const { data: newEmp, error: createError } = await supabase
                .from('employees')
                .insert([{ 
                    email: email, 
                    full_name: payload.name || 'New Employee', 
                    status: 'pending' 
                }])
                .select()
                .single();
            
            if (createError) throw createError;
            return res.status(202).json({ message: 'Profile created. Awaiting role assignment by Admin.', user: newEmp });
        }

        // 4. Block if account is not active
        if (employee.status !== 'active') {
            return res.status(403).json({ error: `Account status is ${employee.status}. Please contact HR.` });
        }

        // 5. Generate JWT Session Token
        const sessionToken = jwt.sign(
            { 
                id: employee.id, 
                email: employee.email, 
                role: employee.roles?.name || 'Employee', 
                roleLevel: employee.roles?.level || 3
            },
            process.env.JWT_SECRET,
            { expiresIn: '12h' }
        );

        // 6. Set secure HTTP-only cookie
        res.cookie('nx_session', sessionToken, {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: 'none',
            maxAge: 12 * 60 * 60 * 1000 // 12 hours
        });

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
