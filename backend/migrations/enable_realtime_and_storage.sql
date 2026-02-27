-- ═══════════════════════════════════════════════════════════════════════════
-- CivicLens Migration: Enable Realtime + Storage + Missing Columns
-- Run this in Supabase Dashboard → SQL Editor
-- ═══════════════════════════════════════════════════════════════════════════

-- 1. Ensure complaints table has image_url and coordinate columns
ALTER TABLE public.complaints
ADD COLUMN IF NOT EXISTS image_url TEXT,
ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION,
ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION;

-- 2. Ensure chat tables exist
CREATE TABLE IF NOT EXISTS public.chat_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_identifier TEXT NOT NULL,
  escalated BOOLEAN DEFAULT false,
  status TEXT DEFAULT 'open',
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc', now())
);

CREATE TABLE IF NOT EXISTS public.chat_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID REFERENCES public.chat_sessions(id) ON DELETE CASCADE,
  sender TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc', now())
);

CREATE TABLE IF NOT EXISTS public.support_tickets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID REFERENCES public.chat_sessions(id) ON DELETE CASCADE,
  priority TEXT DEFAULT 'medium',
  status TEXT DEFAULT 'pending',
  assigned_admin TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc', now())
);

CREATE TABLE IF NOT EXISTS public.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_identifier TEXT NOT NULL,
  complaint_id TEXT,
  type TEXT NOT NULL,
  message TEXT NOT NULL,
  is_read BOOLEAN DEFAULT false,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc', now())
);

-- 3. Enable RLS on all tables
ALTER TABLE public.chat_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

-- 4. RLS Policies (allow public reads for chat and notifications)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Allow public select for own sessions' AND tablename = 'chat_sessions') THEN
    CREATE POLICY "Allow public select for own sessions" ON public.chat_sessions FOR SELECT USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Allow public select for own messages' AND tablename = 'chat_messages') THEN
    CREATE POLICY "Allow public select for own messages" ON public.chat_messages FOR SELECT USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Allow public select for their own notifications' AND tablename = 'notifications') THEN
    CREATE POLICY "Allow public select for their own notifications" ON public.notifications FOR SELECT USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Allow public update for their own notifications' AND tablename = 'notifications') THEN
    CREATE POLICY "Allow public update for their own notifications" ON public.notifications FOR UPDATE USING (true);
  END IF;
END $$;

-- 5. Enable Supabase Realtime for required tables
-- This recreates the publication to include all needed tables
BEGIN;
  DROP PUBLICATION IF EXISTS supabase_realtime;
  CREATE PUBLICATION supabase_realtime;
COMMIT;

ALTER PUBLICATION supabase_realtime ADD TABLE public.chat_sessions;
ALTER PUBLICATION supabase_realtime ADD TABLE public.chat_messages;
ALTER PUBLICATION supabase_realtime ADD TABLE public.support_tickets;
ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;

-- 6. Create indexes for performance
CREATE INDEX IF NOT EXISTS idx_chat_messages_session_id ON public.chat_messages(session_id);
CREATE INDEX IF NOT EXISTS idx_support_tickets_session_id ON public.support_tickets(session_id);
CREATE INDEX IF NOT EXISTS idx_notifications_user_identifier ON public.notifications(user_identifier);
CREATE INDEX IF NOT EXISTS idx_complaints_image_url ON public.complaints(image_url) WHERE image_url IS NOT NULL;

-- 7. Create storage bucket for complaint media (run only if not exists)
-- Note: Storage bucket creation is handled by the backend server on startup.
-- If you need to create it manually, use Supabase Dashboard → Storage → Create Bucket
-- Name: complaint-media, Public: Yes, Max Size: 5MB, Allowed: image/jpeg, image/png, image/webp
