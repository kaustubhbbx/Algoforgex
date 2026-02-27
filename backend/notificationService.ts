import dotenv from 'dotenv';
import path from 'path';
dotenv.config({ path: path.resolve(process.cwd(), '.env.local') });

import express, { Request, Response } from 'express';
import { createClient } from '@supabase/supabase-js';

// --- Environment Variables ---
const SUPABASE_URL = process.env.VITE_SUPABASE_URL || '';
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

// Initialize Supabase Admin Client
const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false }
});

const router = express.Router();

export type NotificationRole = 'admin' | 'worker' | 'citizen';

export interface CreateNotificationOptions {
    role: NotificationRole;
    type: string;
    message: string;
    complaintId?: string | null;
    userId?: string | null;
    deviceId?: string | null;
}

/**
 * Core notification factory. All inserts flow through this helper.
 * Server-side only (uses service role Supabase client).
 */
export async function createNotification(opts: CreateNotificationOptions) {
    const { role, type, message, complaintId = null, userId = null, deviceId = null } = opts;
    try {
        if (!role || !type || !message) {
            throw new Error('Missing required notification fields');
        }

        const payload = {
            complaint_id: complaintId,
            user_id: userId,
            device_id: deviceId,
            role,
            type,
            message,
            is_read: false,
            created_at: new Date().toISOString()
        };

        const { data, error } = await supabaseAdmin
            .from('notifications')
            .insert([payload])
            .select()
            .single();

        if (error) {
            console.error('[Notification Error] Database Insert:', error.message);
            return { success: false, error: error.message };
        }

        return { success: true, data };
    } catch (err) {
        console.error('[Notification Error] Utility Exception:', err);
        return { success: false, error: 'Internal Server Error' };
    }
}

export async function notifyUser(
    role: Extract<NotificationRole, 'admin' | 'worker'>,
    userId: string,
    message: string,
    complaintId: string | null = null,
    type = 'system'
) {
    if (!userId) return { success: false, error: 'Missing userId' };
    return createNotification({
        role,
        type,
        message,
        complaintId,
        userId,
        deviceId: null
    });
}

export async function notifyDevice(
    deviceId: string,
    message: string,
    complaintId: string | null = null,
    type = 'system'
) {
    if (!deviceId) return { success: false, error: 'Missing deviceId' };
    return createNotification({
        role: 'citizen',
        type,
        message,
        complaintId,
        userId: null,
        deviceId
    });
}

export async function notifyRole(
    role: Extract<NotificationRole, 'admin' | 'worker'>,
    message: string,
    complaintId: string | null = null,
    type = 'system'
) {
    try {
        const { data: users, error } = await supabaseAdmin
            .from('users')
            .select('clerk_id')
            .eq('role', role);

        if (error) {
            console.error('[Notification Error] notifyRole lookup failed:', error.message);
            return { success: false, error: error.message };
        }

        if (!users || users.length === 0) {
            console.warn(`[Notification] notifyRole called for role=${role} but no users found`);
            return { success: true, data: [] };
        }

        const results = await Promise.all(
            (users as any[])
                .filter(u => !!u.clerk_id)
                .map(u => notifyUser(role, u.clerk_id as string, message, complaintId, type))
        );

        return { success: true, data: results };
    } catch (err) {
        console.error('[Notification Error] notifyRole exception:', err);
        return { success: false, error: 'Internal Server Error' };
    }
}

// --- REST APIs ---

/**
 * GET /api/notifications
 * Fetch notifications for a specific user or device.
 * Query params:
 * - role=admin|worker|citizen (optional)
 * - user_id=<clerk_id> (for admin/worker)
 * - device_id=<device_id> (for citizen)
 * - complaint_id=<uid> (optional)
 */
router.get('/api/notifications', async (req: Request, res: Response): Promise<any> => {
    try {
        const role = (req.query.role as NotificationRole) || undefined;
        const userId = (req.query.user_id as string) || undefined;
        const deviceId = (req.query.device_id as string) || undefined;
        const complaintId = (req.query.complaint_id as string) || undefined;
        const limit = Number(req.query.limit || 50);

        if (!userId && !deviceId) {
            return res.status(400).json({ status: 'error', message: 'user_id or device_id is required' });
        }

        let query = supabaseAdmin
            .from('notifications')
            .select('*')
            .order('created_at', { ascending: false })
            .limit(limit);

        if (role) query = query.eq('role', role);
        if (userId) query = query.eq('user_id', userId);
        if (deviceId) query = query.eq('device_id', deviceId);
        if (complaintId) query = query.eq('complaint_id', complaintId);

        const { data, error } = await query;

        if (error) {
            throw new Error(`Database Error: ${error.message}`);
        }

        return res.status(200).json({ status: 'success', notifications: data });
    } catch (err) {
        console.error("GET /api/notifications error:", err);
        return res.status(500).json({ status: "error", message: "Failed to fetch notifications" });
    }
});

/**
 * GET /api/notifications/unread-count
 * Get unread notification count for a user/device.
 */
router.get('/api/notifications/unread-count', async (req: Request, res: Response): Promise<any> => {
    try {
        const role = (req.query.role as NotificationRole) || undefined;
        const userId = (req.query.user_id as string) || undefined;
        const deviceId = (req.query.device_id as string) || undefined;

        if (!userId && !deviceId) {
            return res.status(400).json({ status: 'error', message: 'user_id or device_id is required' });
        }

        let query = supabaseAdmin
            .from('notifications')
            .select('*', { count: 'exact', head: true })
            .eq('is_read', false);

        if (role) query = query.eq('role', role);
        if (userId) query = query.eq('user_id', userId);
        if (deviceId) query = query.eq('device_id', deviceId);

        const { count, error } = await query;

        if (error) {
            throw new Error(`Database Error: ${error.message}`);
        }

        return res.status(200).json({ status: 'success', unread_count: count || 0 });
    } catch (err) {
        console.error("GET /api/notifications/unread-count error:", err);
        return res.status(500).json({ status: "error", message: "Failed to fetch count" });
    }
});

/**
 * PATCH /api/notifications/:id/read
 * Mark a notification as read
 */
router.patch('/api/notifications/:id/read', async (req: Request, res: Response): Promise<any> => {
    try {
        const notificationId = req.params.id;

        if (!notificationId) {
            return res.status(400).json({ status: "error", message: "notificationId is required" });
        }

        const { data, error } = await supabaseAdmin
            .from('notifications')
            .update({ is_read: true })
            .eq('id', notificationId)
            .select()
            .single();

        if (error) {
            throw new Error(`Database Error: ${error.message}`);
        }

        return res.status(200).json({ status: "success", notification: data });
    } catch (err) {
        console.error("PATCH /api/notifications/:id/read error:", err);
        return res.status(500).json({ status: "error", message: "Failed to update notification" });
    }
});

export default router;

/*
=========================================
DATABASE SCHEMA UPDATE VIA SUPABASE CLI / SQL
=========================================
CREATE TABLE IF NOT EXISTS public.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  complaint_id UUID,
  user_id TEXT,
  device_id TEXT,
  role TEXT CHECK (role IN ('admin', 'worker', 'citizen')),
  type TEXT NOT NULL,
  message TEXT NOT NULL,
  is_read BOOLEAN DEFAULT false,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS notifications_role_idx ON public.notifications(role);
CREATE INDEX IF NOT EXISTS notifications_complaint_id_idx ON public.notifications(complaint_id);
CREATE INDEX IF NOT EXISTS notifications_created_at_idx ON public.notifications(created_at);

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Public read own notifications"
ON public.notifications
FOR SELECT
USING (true); -- tighten in production for JWT-based filters

CREATE POLICY "Public update read flag"
ON public.notifications
FOR UPDATE
USING (true)
WITH CHECK (true);

-- Turn on Realtime for notifications table
BEGIN;
  DROP PUBLICATION IF EXISTS supabase_realtime;
  CREATE PUBLICATION supabase_realtime;
COMMIT;
ALTER PUBLICATION supabase_realtime ADD TABLE notifications;
*/
