// CEO-only proxy to the EduPointAI admin API. The service key never reaches the browser.
const express = require('express');
const jwt = require('jsonwebtoken');
const router = express.Router();

router.use((req, res, next) => {
    try {
        const u = jwt.verify(req.cookies.nx_session, process.env.JWT_SECRET);
        if (u.role !== 'CEO' && Number(u.roleLevel) !== 1) return res.status(403).json({ error: 'CEO access only' });
        req.staff = u.email || 'CEO';
        next();
    } catch (e) { res.status(401).json({ error: 'Please sign in again' }); }
});

async function forward(res, path, options = {}) {
    const base = process.env.EDUPOINT_API_URL, key = process.env.EDUPOINT_SERVICE_KEY;
    if (!base || !key) return res.status(503).json({ error: 'Set EDUPOINT_API_URL and EDUPOINT_SERVICE_KEY on this server' });
    try {
        const r = await fetch(base.replace(/\/$/, '') + '/api/admin/' + path, {
            ...options,
            headers: { 'Content-Type': 'application/json', 'X-Service-Key': key, ...(options.staff && { 'X-Staff-Email': options.staff }) },
            signal: AbortSignal.timeout(70000) // free hosting can take a while to wake
        });
        const data = await r.json();
        // Don't pass an upstream 401 through: it would look like the CEO was signed out
        res.status(r.status === 401 ? 502 : r.status).json(data);
    } catch (e) { res.status(502).json({ error: 'EduPointAI did not respond. Try again in a minute.' }); }
}

router.get('/dashboard', (req, res) => forward(res, 'dashboard-v2'));
router.get('/students', (req, res) => forward(res, 'students'));
router.get('/payments', (req, res) => forward(res, 'payments'));
router.post('/report', (req, res) => forward(res, 'trigger-daily-report', { method: 'POST' }));
router.post('/credits/:id', (req, res) => {
    if (!/^\d+$/.test(req.params.id)) return res.status(400).json({ error: 'Invalid student' });
    forward(res, 'access/' + req.params.id, { method: 'POST', body: JSON.stringify({ credits: 1 }) });
});

const post = (req, res, path) => forward(res, path, { method: 'POST', body: JSON.stringify(req.body), staff: req.staff });
router.get('/help', (req, res) => forward(res, 'help'));
router.post('/help', (req, res) => post(req, res, 'help'));
router.post('/help/:id/:action', (req, res) => {
    const { id, action } = req.params;
    if (!/^\d+$/.test(id) || !['pay', 'send', 'request', 'delete'].includes(action)) return res.status(400).json({ error: 'Invalid request' });
    post(req, res, `help/${id}/${action}`);
});

module.exports = router;
