-- ═══════════════════════════════════════════════════════════════════════════
-- CivicLens — Complete Database Schema
-- Run this ENTIRE script in Supabase Dashboard → SQL Editor → New query
-- Project: xoctrabjalnpuzdtbcqd
-- ═══════════════════════════════════════════════════════════════════════════

-- 1. COMPLAINTS TABLE
CREATE TABLE IF NOT EXISTS public.complaints (
  id              BIGSERIAL PRIMARY KEY,
  uid             TEXT UNIQUE,
  description     TEXT NOT NULL,
  category        TEXT,
  priority        TEXT DEFAULT 'Medium',
  status          TEXT DEFAULT 'Reported',
  location        TEXT,
  latitude        DOUBLE PRECISION,
  longitude       DOUBLE PRECISION,
  zone            TEXT,
  device_id       TEXT,
  image_url       TEXT,
  votes           INTEGER DEFAULT 0,
  is_emergency    BOOLEAN DEFAULT false,
  ai_confidence   INTEGER,
  ai_reasoning    TEXT,
  ai_score        INTEGER,
  damage_level    TEXT,
  risk_type       TEXT,
  authority       TEXT,
  escalation_required BOOLEAN DEFAULT false,
  estimated_resolution_time TEXT,
  is_valid        BOOLEAN DEFAULT true,
  spam_score      INTEGER DEFAULT 0,
  plausibility_score INTEGER DEFAULT 100,
  image_consistency_score INTEGER DEFAULT 100,
  fake_probability INTEGER DEFAULT 0,
  risk_score      INTEGER DEFAULT 0,
  validation_reason TEXT,
  created_at      TIMESTAMPTZ DEFAULT NOW()
);

-- 2. ACTIVITY LOGS TABLE
CREATE TABLE IF NOT EXISTS public.activity_logs (
  id              UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  type            TEXT NOT NULL,
  message         TEXT NOT NULL,
  complaint_uid   TEXT,
  level           TEXT DEFAULT 'info',
  created_at      TIMESTAMPTZ DEFAULT NOW()
);

-- 3. CHAT TABLES
CREATE TABLE IF NOT EXISTS public.chat_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_identifier TEXT NOT NULL,
  escalated BOOLEAN DEFAULT false,
  status TEXT DEFAULT 'open',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.chat_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID REFERENCES public.chat_sessions(id) ON DELETE CASCADE,
  sender TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.support_tickets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID REFERENCES public.chat_sessions(id) ON DELETE CASCADE,
  priority TEXT DEFAULT 'medium',
  status TEXT DEFAULT 'pending',
  assigned_admin TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_identifier TEXT NOT NULL,
  complaint_id TEXT,
  type TEXT NOT NULL,
  message TEXT NOT NULL,
  is_read BOOLEAN DEFAULT false,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 4. ENABLE RLS ON ALL TABLES
ALTER TABLE public.complaints ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

-- 5. RLS POLICIES
-- Complaints: public read, public write (needed for both anon and service_role)
CREATE POLICY "Allow public read complaints" ON public.complaints FOR SELECT USING (true);
CREATE POLICY "Allow public insert complaints" ON public.complaints FOR INSERT WITH CHECK (true);
CREATE POLICY "Allow public update complaints" ON public.complaints FOR UPDATE USING (true);

-- Activity Logs
CREATE POLICY "Allow public read logs" ON public.activity_logs FOR SELECT USING (true);
CREATE POLICY "Allow public insert logs" ON public.activity_logs FOR INSERT WITH CHECK (true);

-- Chat
CREATE POLICY "Allow public read chat_sessions" ON public.chat_sessions FOR SELECT USING (true);
CREATE POLICY "Allow public insert chat_sessions" ON public.chat_sessions FOR INSERT WITH CHECK (true);
CREATE POLICY "Allow public read chat_messages" ON public.chat_messages FOR SELECT USING (true);
CREATE POLICY "Allow public insert chat_messages" ON public.chat_messages FOR INSERT WITH CHECK (true);
CREATE POLICY "Allow public read support_tickets" ON public.support_tickets FOR SELECT USING (true);
CREATE POLICY "Allow public insert support_tickets" ON public.support_tickets FOR INSERT WITH CHECK (true);
CREATE POLICY "Allow public update support_tickets" ON public.support_tickets FOR UPDATE USING (true);

-- Notifications
CREATE POLICY "Allow public read notifications" ON public.notifications FOR SELECT USING (true);
CREATE POLICY "Allow public insert notifications" ON public.notifications FOR INSERT WITH CHECK (true);
CREATE POLICY "Allow public update notifications" ON public.notifications FOR UPDATE USING (true);

-- 6. INDEXES
CREATE INDEX IF NOT EXISTS idx_complaints_created_at ON public.complaints (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_complaints_status ON public.complaints (status);
CREATE INDEX IF NOT EXISTS idx_complaints_category ON public.complaints (category);
CREATE INDEX IF NOT EXISTS idx_complaints_uid ON public.complaints (uid);
CREATE INDEX IF NOT EXISTS idx_logs_created_at ON public.activity_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_logs_type ON public.activity_logs (type);
CREATE INDEX IF NOT EXISTS idx_chat_messages_session ON public.chat_messages (session_id);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON public.notifications (user_identifier);

-- 7. STORAGE BUCKETS
INSERT INTO storage.buckets (id, name, public)
VALUES ('complaint-images', 'complaint-images', true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO storage.buckets (id, name, public)
VALUES ('complaint-media', 'complaint-media', true)
ON CONFLICT (id) DO NOTHING;
