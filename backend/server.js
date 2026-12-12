const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
require('dotenv').config();

// Add at top
const employeeRoutes = require('./routes/employees');

const authRoutes = require('./routes/auth');
const dashboardRoutes = require('./routes/dashboard'); // Ensure you have this file!

const app = express();

// CORS configuration to allow your Vercel frontend
app.use(cors({
    origin: [
        process.env.FRONTEND_URL || 'https://nexora-central-business-frontend.vercel.app',
        'http://localhost:3000',
        'http://localhost:5173'
    ],
    credentials: true, // Crucial for cookies
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS']
}));

app.use(express.json());
app.use(cookieParser());

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/dashboard', dashboardRoutes);
// Add below other routes
app.use('/api/employees', employeeRoutes);

// Health check
app.get('/', (req, res) => res.send('Nexora Central Business API is Live'));

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`[Nexora Central API] Listening on port ${PORT}`));
