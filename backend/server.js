const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
require('dotenv').config();

const authRoutes = require('./routes/auth');

const app = express();

// Allow requests from your new Central Business frontend
app.use(cors({
    origin: [
        'https://nexora-central-business.vercel.app', // You will get this URL from Vercel
        'http://localhost:3000',
        'http://localhost:5173'
    ],
    credentials: true
}));
app.use(express.json());
app.use(cookieParser());

// Routes
app.use('/api/auth', authRoutes);

app.get('/', (req, res) => res.send('Nexora Central Business API is running'));

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`[Nexora Central API] Listening on port ${PORT}`));
