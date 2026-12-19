const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
require('dotenv').config();

const authRoutes = require('./routes/auth');
const dashboardRoutes = require('./routes/dashboard');
const employeeRoutes = require('./routes/employees');
const contractRoutes = require('./routes/contracts');
const employeePortalRoutes = require('./routes/employee'); // ← must match file name

const app = express();

app.use(cors({
    origin: [
        'https://nexora-central-business-frontend.vercel.app',
        'http://localhost:3000',
        'http://localhost:5173'
    ],
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS']
}));

app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));
app.use(cookieParser());

app.use('/api/auth', authRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/employees', employeeRoutes);
app.use('/api/contracts', contractRoutes);
app.use('/api/employee', employeePortalRoutes);

app.get('/', (req, res) => res.send('Nexora Central Business API is Live'));

const PORT = process.env.PORT || 10000;
app.listen(PORT, () => console.log(`[Nexora Central API] Listening on port ${PORT}`));
