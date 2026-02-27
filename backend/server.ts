// CRITICAL: dotenv must load BEFORE any import that uses env vars
// In ES modules, static imports are hoisted, so we use a separate preload approach
import dotenv from 'dotenv';
import path from 'path';
dotenv.config({ path: path.resolve(process.cwd(), '.env.local') });

import express from 'express';
import cors from 'cors';

// These imports will now have access to process.env since dotenv loaded above
import complaintRouter from './complaintService';
import chatRouter from './chatSupportService';
import notificationRouter from './notificationService';

const app = express();
const PORT = process.env.PORT || 5000;

// Middleware
app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Main Routes
app.use(complaintRouter);
app.use(chatRouter);
app.use(notificationRouter);

// Health check
app.get('/api/health', (_req, res) => {
    res.json({
        status: 'ok',
        server: 'CivicLens Backend',
        env: {
            supabase_url: !!process.env.VITE_SUPABASE_URL,
            service_role_key: !!process.env.SUPABASE_SERVICE_ROLE_KEY,
            groq_api_key: !!process.env.GROQ_API_KEY,
        }
    });
});

// Catch-all
app.use((_req, res) => {
    res.status(404).json({ error: 'Route not found' });
});

app.listen(PORT, () => {
    console.log(`[Server] Running on http://localhost:${PORT}`);
    console.log('[Server] ENV CHECK:');
    console.log('  SUPABASE_URL:', process.env.VITE_SUPABASE_URL ? '✓ SET' : '✗ MISSING');
    console.log('  SERVICE_ROLE_KEY:', process.env.SUPABASE_SERVICE_ROLE_KEY ? '✓ SET' : '✗ MISSING');
    console.log('  GROQ_API_KEY:', process.env.GROQ_API_KEY ? '✓ SET' : '✗ MISSING');
});
