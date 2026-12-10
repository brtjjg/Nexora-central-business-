const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
require('dotenv').config();

const authRoutes = require('./routes/auth');

const app = express();

// CORS configuration to allow your Vercel frontend
app.use(cors({
    origin: [
        'https://nexora-central-business-frontend.vercel.app', // Your exact Vercel URL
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
