const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
require('dotenv').config();

// ============================================================
// IMPORT ROUTES
// ============================================================
const authRoutes = require('./routes/auth');
const dashboardRoutes = require('./routes/dashboard');
const employeeRoutes = require('./routes/employees');       // PLURAL — admin operations
const employeePortalRoutes = require('./routes/employee');  // SINGULAR — employee self-service
const contractRoutes = require('./routes/contracts');
const adminRoutes = require('./routes/admin');              // NEW — all CRUD endpoints

const app = express();

// ============================================================
// CORS
// ============================================================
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

// ============================================================
// BODY PARSERS (large limit for Base64 images)
// ============================================================
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));
app.use(cookieParser());

// ============================================================
// REQUEST LOGGER (visible in Render logs)
// ============================================================
app.use((req, res, next) => {
    console.log(`[REQ] ${req.method} ${req.originalUrl}`);
    next();
});

// ============================================================
// MOUNT ROUTES
// ============================================================
app.use('/api/auth', authRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/employees', employeeRoutes);
app.use('/api/employee', employeePortalRoutes);
app.use('/api/contracts', contractRoutes);
app.use('/api/admin', adminRoutes);

// ============================================================
// HEALTH CHECK
// ============================================================
app.get('/', (req, res) => {
    res.json({
        status: 'live',
        service: 'Nexora Central Business API',
        timestamp: new Date().toISOString()
    });
});

// ============================================================
// GLOBAL ERROR HANDLER
// ============================================================
app.use((err, req, res, next) => {
    console.error('[Unhandled Error]', err);
    if (res.headersSent) return next(err);
    res.status(500).json({ error: err.message || 'Internal server error' });
});

// ============================================================
// START SERVER
// ============================================================
const PORT = process.env.PORT || 10000;
app.listen(PORT, () => {
    console.log(`[Nexora Central API] Listening on port ${PORT}`);
    console.log(`[Nexora Central API] Routes mounted: auth, dashboard, employees, employee, contracts, admin`);
});
