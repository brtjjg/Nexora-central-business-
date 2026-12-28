const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
require('dotenv').config();

const authRoutes = require('./routes/auth');
const dashboardRoutes = require('./routes/dashboard');
const employeeRoutes = require('./routes/employees');
const employeePortalRoutes = require('./routes/employee');
const contractRoutes = require('./routes/contracts');
const adminRoutes = require('./routes/admin');
const meetingRoutes = require('./routes/meetings');   // ← NEW
const newsletterRoutes = require('./routes/newsletter');

const app = express();
app.set('trust proxy', 1);

app.use(cors({
    origin: [
        'https://nexora-central-business-frontend.vercel.app',
        'http://localhost:3000',
        'http://localhost:5173'
    ],
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization']
}));

app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));
app.use(cookieParser());
app.use(require('./clean'));

app.use((req, res, next) => {
    console.log(`[REQ] ${req.method} ${req.originalUrl}`);
    next();
});

app.use('/api/auth', authRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/employees', employeeRoutes);
app.use('/api/employee', employeePortalRoutes);
app.use('/api/contracts', contractRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/profile360', require('./routes/profile360'));
app.use('/api/edupoint', require('./routes/edupoint'));
app.use('/api/newsletter', newsletterRoutes);
app.use('/api/meetings', meetingRoutes);            // ← NEW
app.use('/api', require('./submission'));       // contact, careers, partnerships, HR

app.get('/', (req, res) => {
    res.json({
        status: 'live',
        service: 'Nexora Central Business API',
        timestamp: new Date().toISOString()
    });
});

app.use((err, req, res, next) => {
    console.error('[Unhandled Error]', err);
    if (res.headersSent) return next(err);
    res.status(500).json({ error: err.message || 'Please wait a moment and try again.' });
});

const PORT = process.env.PORT || 10000;
app.listen(PORT, () => {
    console.log(`[Nexora Central API] Listening on port ${PORT}`);
    console.log(`[Nexora Central API] Routes mounted: auth, dashboard, employees, employee, contracts, admin, meetings, newsletter, submissions`);
});
