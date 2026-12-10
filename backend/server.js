const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
require('dotenv').config();

const authRoutes = require('./routes/auth');

const app = express();

app.use(cors({
    origin: ['https://nexora-central-business.vercel.app', 'http://localhost:3000'], // Update with your actual Vercel URL later
    credentials: true
}));
app.use(express.json());
app.use(cookieParser());

// Routes
app.use('/api/auth', authRoutes);

app.get('/', (req, res) => res.send('Nexora Central Business API is running'));

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`[Nexora API] Listening on port ${PORT}`));
