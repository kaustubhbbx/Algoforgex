-- Add AI Validation columns to complaints table
-- Run this in Supabase Dashboard → SQL Editor

ALTER TABLE public.complaints
ADD COLUMN IF NOT EXISTS is_valid BOOLEAN DEFAULT true,
ADD COLUMN IF NOT EXISTS spam_score INTEGER DEFAULT 0,
ADD COLUMN IF NOT EXISTS plausibility_score INTEGER DEFAULT 100,
ADD COLUMN IF NOT EXISTS image_consistency_score INTEGER DEFAULT 100,
ADD COLUMN IF NOT EXISTS fake_probability INTEGER DEFAULT 0,
ADD COLUMN IF NOT EXISTS risk_score INTEGER DEFAULT 0,
ADD COLUMN IF NOT EXISTS validation_reason TEXT;
