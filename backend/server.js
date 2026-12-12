const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
require('dotenv').config();

// Add this near the top
const dashboardRoutes = require('./routes/dashboard');

// Add this with your other routes
app.use('/api/dashboard', dashboardRoutes);

const authRoutes = require('./routes/auth');

const app = express();

// Allow requests from the frontend URL defined in Render
app.use(cors({
    origin: [
        process.env.FRONTEND_URL || 'https://nexora-central-business-frontend.vercel.app',
        'http://localhost:3000',
        'http://localhost:5173'
    ],
    credentials: true // Crucial for cookies
}));

app.use(express.json());
app.use(cookieParser());

// Routes
app.use('/api/auth', authRoutes);

// Health check
app.get('/', (req, res) => res.send('Nexora Central Business API is Live'));

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`[Nexora Central API] Listening on port ${PORT}`));
