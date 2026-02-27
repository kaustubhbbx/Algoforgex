import dotenv from 'dotenv';
import path from 'path';
dotenv.config({ path: path.resolve(process.cwd(), '.env.local') });

import express, { Request, Response } from 'express';
import { createClient } from '@supabase/supabase-js';
import { notifyDevice, notifyRole, notifyUser, NotificationRole } from './notificationService';

// --- Environment Variables ---
const SUPABASE_URL = process.env.VITE_SUPABASE_URL || '';
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const GROQ_API_KEY = process.env.GROQ_API_KEY || '';

// Initialize Supabase Admin Client
const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false }
});

const router = express.Router();
import multer from 'multer';

// Allowed image MIME types
const ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const ALLOWED_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp'];

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024 }, // 5MB limit
    fileFilter: (_req, file, cb) => {
        if (!ALLOWED_MIME_TYPES.includes(file.mimetype)) {
            console.warn(`[Backend] Rejected file upload: invalid type ${file.mimetype}`);
            cb(new Error(`Invalid file type: ${file.mimetype}. Only JPEG, PNG, and WebP are allowed.`));
            return;
        }
        const ext = (file.originalname.split('.').pop() || '').toLowerCase();
        if (!ALLOWED_EXTENSIONS.includes(ext)) {
            console.warn(`[Backend] Rejected file upload: invalid extension .${ext}`);
            cb(new Error(`Invalid file extension: .${ext}. Only .jpg, .jpeg, .png, and .webp are allowed.`));
            return;
        }
        cb(null, true);
    }
});

// Storage bucket name
const STORAGE_BUCKET = 'complaint-images';

// Ensure storage bucket exists on startup
async function ensureStorageBucket() {
    try {
        const { data: buckets } = await supabaseAdmin.storage.listBuckets();
        const exists = buckets?.some(b => b.name === STORAGE_BUCKET);
        if (!exists) {
            console.log(`[Backend] Creating storage bucket: ${STORAGE_BUCKET}`);
            const { error } = await supabaseAdmin.storage.createBucket(STORAGE_BUCKET, {
                public: true,
                fileSizeLimit: 5 * 1024 * 1024,
                allowedMimeTypes: ALLOWED_MIME_TYPES,
            });
            if (error) {
                console.error(`[Backend] Failed to create bucket:`, error.message);
            } else {
                console.log(`[Backend] Storage bucket '${STORAGE_BUCKET}' created successfully.`);
            }
        } else {
            console.log(`[Backend] Storage bucket '${STORAGE_BUCKET}' exists.`);
        }
    } catch (err) {
        console.error('[Backend] Error checking storage bucket:', err);
    }
}
ensureStorageBucket();

// --- TypeScript Interfaces ---
interface ComplaintSubmission {
    text: string;
    image_url?: string;
    category?: string;
    location?: string;
    device_id: string;
}

interface VisionAnalysisResult {
    image_description: string;
    realism_score: number;
    ai_generated_likelihood: number;
}

interface ValidationAIResult {
    is_valid: boolean;
    spam_score: number;
    plausibility_score: number;
    image_consistency_score: number;
    fake_probability: number;
    reason: string;
    confidence: number;
}

interface ProcessedValidationResult extends ValidationAIResult {
    risk_score: number;
}

// --- Vision Analysis Logic ---
async function runVisionAnalysis(imageUrl: string): Promise<VisionAnalysisResult | null> {
    try {
        const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${GROQ_API_KEY}`,
            },
            body: JSON.stringify({
                model: "llama-3.2-90b-vision-preview",
                temperature: 0,
                messages: [
                    {
                        role: "user",
                        content: [
                            {
                                type: "text",
                                text: "Does this image show real-world civic infrastructure? Does it appear to be AI-generated? Extract: image_description, realism_score (0-100), ai_generated_likelihood (0-100). Return ONLY valid JSON."
                            },
                            { type: "image_url", image_url: { url: imageUrl } }
                        ]
                    }
                ],
                response_format: { type: "json_object" }
            }),
        });

        if (!response.ok) {
            console.error("Vision API Error", await response.text());
            return null;
        }

        const data = await response.json();
        return JSON.parse(data.choices[0].message.content) as VisionAnalysisResult;
    } catch (err) {
        console.error("Vision Analysis Exception:", err);
        return null;
    }
}

// --- Pre-Validation Logic ---
async function validateComplaint(
    text: string,
    imageUrl?: string
): Promise<ProcessedValidationResult> {
    try {
        let visionSummary = "";
        if (imageUrl) {
            const visionRes = await runVisionAnalysis(imageUrl);
            if (visionRes) {
                visionSummary = `\nIMAGE ANALYSIS:\nDescription: ${visionRes.image_description}\nRealism Score: ${visionRes.realism_score}/100\nAI Generated Likelihood: ${visionRes.ai_generated_likelihood}/100\n`;
            }
        }

        const prompt = `You are an AI Civic Complaint Validation Engine.

Your task is to determine whether a complaint submission is legitimate or suspicious.

Analyze:
- Is the text describing a real civic issue?
- Is the issue realistic and plausible?
- Is the damage description exaggerated or illogical?
- Does the text contain spam, nonsense, or unrelated content?
- If an image description is provided, does it match the complaint text?
- Does the image appear synthetic, AI-generated, cartoonish, or unrealistic?

Complaint Text: "${text}"
${visionSummary}

Return ONLY valid JSON:
{
  "is_valid": true,
  "spam_score": 0,
  "plausibility_score": 0,
  "image_consistency_score": 0,
  "fake_probability": 0,
  "reason": "clear explanation",
  "confidence": 0
}

Rules:
- spam_score > 70 → likely spam
- plausibility_score < 40 → unrealistic claim
- image_consistency_score < 50 → mismatch
- fake_probability > 60 → suspicious
If multiple high-risk factors → is_valid = false`;

        const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${GROQ_API_KEY}`,
            },
            body: JSON.stringify({
                model: "llama3-70b-8192",
                temperature: 0,
                messages: [{ role: "system", content: prompt }],
                response_format: { type: "json_object" }
            }),
        });

        if (!response.ok) {
            throw new Error(`Validation AI HTTP Error ${response.status}`);
        }

        const data = await response.json();
        const result = JSON.parse(data.choices[0].message.content) as ValidationAIResult;

        // Safety fallback for parsed values
        const spam_score = Number(result.spam_score) || 0;
        const plausibility_score = Number(result.plausibility_score) || 100;
        const image_consistency_score = Number(result.image_consistency_score) || 100;
        const fake_probability = Number(result.fake_probability) || 0;

        // Suspicion Score Calculation
        const riskScore =
            (spam_score * 0.3) +
            ((100 - plausibility_score) * 0.3) +
            ((100 - image_consistency_score) * 0.2) +
            (fake_probability * 0.2);

        const roundedRiskScore = Math.round(riskScore);

        let finalIsValid = result.is_valid;
        // Hard override based on calculated risk
        if (roundedRiskScore > 60) {
            finalIsValid = false;
        }

        return {
            ...result,
            is_valid: finalIsValid,
            risk_score: roundedRiskScore
        };
    } catch (error) {
        console.error("Pre-Validation Logic Error:", error);
        // If AI fails, fallback to allow so submission is not blocked
        return {
            is_valid: true,
            spam_score: 0,
            plausibility_score: 100,
            image_consistency_score: 100,
            fake_probability: 0,
            risk_score: 0,
            reason: "Bypassed validation due to internal error",
            confidence: 0
        };
    }
}

// --- Existing Classification Stub (MUST NOT MODIFY) ---
async function classifyCivicComplaint(text: string) {
    // Existing AI Logic... 
    // Runs after validation
    return { category: 'roads', priority: 'High', logic: '...', ai_score: 85 };
}

// --- Complaint Submission Route ---
router.post('/api/complaints', (req: Request, res: Response, next: any) => {
    upload.single('image')(req, res, (err: any) => {
        if (err) {
            if (err instanceof multer.MulterError) {
                if (err.code === 'LIMIT_FILE_SIZE') {
                    return res.status(400).json({ status: 'error', message: 'File too large. Maximum size is 5MB.' });
                }
                return res.status(400).json({ status: 'error', message: `Upload error: ${err.message}` });
            }
            return res.status(400).json({ status: 'error', message: err.message || 'File upload error' });
        }
        next();
    });
}, async (req: Request, res: Response): Promise<any> => {
    try {
        console.log('[Backend] === COMPLAINT SUBMISSION START ===');
        console.log('[Backend] Body fields:', Object.keys(req.body));
        console.log('[Backend] File present:', !!req.file);

        const text = req.body.text || req.body.description;
        const location = req.body.location;
        const device_id = req.body.device_id || 'anonymous';
        let image_url = req.body.image_url;

        if (!text) {
            console.warn('[Backend] Rejected: missing complaint text');
            return res.status(400).json({ status: "error", message: "Complaint text is required" });
        }

        // Generate complaint ID early so it can be used for both file path and DB
        const complaintId = req.body.id || `CL-2026-${String(Math.floor(Math.random() * 90000 + 10000)).padStart(5, "0")}`;

        // Handle image upload through multer buffer
        if (req.file) {
            console.log('[Backend] Image file details:', {
                originalname: req.file.originalname,
                mimetype: req.file.mimetype,
                size: req.file.size,
                sizeKB: Math.round(req.file.size / 1024)
            });

            if (req.file.size === 0) {
                console.warn('[Backend] Rejected: empty file (0 bytes)');
                return res.status(400).json({ status: "error", message: "Uploaded file is empty" });
            }

            const ext = (req.file.originalname.split('.').pop() || 'jpg').toLowerCase();
            const fileName = `complaints/${complaintId}/${Date.now()}.${ext}`;

            console.log('[Backend] Uploading to Supabase Storage:', fileName);
            const { error: uploadError } = await supabaseAdmin.storage
                .from(STORAGE_BUCKET)
                .upload(fileName, req.file.buffer, {
                    contentType: req.file.mimetype,
                    cacheControl: '3600',
                    upsert: false
                });

            if (uploadError) {
                console.error('[Backend] Supabase Storage upload error:', uploadError.message);
                return res.status(500).json({ status: "error", message: `Failed to upload image: ${uploadError.message}` });
            }

            const { data: publicUrlData } = supabaseAdmin.storage
                .from(STORAGE_BUCKET)
                .getPublicUrl(fileName);

            image_url = publicUrlData.publicUrl;
            console.log('[Backend] Image uploaded successfully. Public URL:', image_url);
        } else {
            console.log('[Backend] No image file in request.');
        }

        // 1. Run Pre-Validation Pipeline BEFORE classification
        console.log('[Backend] Running AI pre-validation...');
        const validationResult = await validateComplaint(text, image_url);
        console.log('[Backend] Validation result:', {
            is_valid: validationResult.is_valid,
            risk_score: validationResult.risk_score,
            reason: validationResult.reason
        });

        // Log suspicious activity for Admin Review
        if (!validationResult.is_valid || validationResult.risk_score > 40) {
            console.warn(`[Suspicious Submission] Device: ${device_id} | Risk Score: ${validationResult.risk_score}`);
        }

        // 2. Reject if invalid
        if (!validationResult.is_valid) {
            return res.status(400).json({
                status: "rejected",
                message: "Complaint appears invalid or inconsistent. Please submit a real civic issue.",
                risk_score: validationResult.risk_score
            });
        }

        // 3. Proceed to existing classification (assuming it passed)
        const classification = await classifyCivicComplaint(text);

        // 4. Save to Database using Service Role (Bypass RLS securely)
        const dbPayload = {
            uid: complaintId,
            description: text,
            image_url: image_url || null,
            location: location,
            latitude: req.body.latitude ? parseFloat(req.body.latitude) : null,
            longitude: req.body.longitude ? parseFloat(req.body.longitude) : null,
            device_id: device_id,
            zone: req.body.zone || (classification as any).zone || 'Not specified',
            category: req.body.category || classification.category,
            priority: req.body.priority || classification.priority || 'Medium',
            status: 'Reported',
            is_emergency: false,
            ai_confidence: req.body.ai_score || (classification as any).ai_score || 85,
            damage_level: req.body.damage_level || (classification as any).damage_level || 'moderate',
            authority: req.body.authority || (classification as any).authority || 'Municipal Corporation',
            ai_reasoning: req.body.ai_reasoning || (classification as any).reasoning || validationResult.reason || 'AI Analysis complete',
            risk_type: req.body.risk_type || (classification as any).risk_type || 'General civic concern',
            created_at: new Date().toISOString(),
            // Store Pre-Validation metadata fields
            is_valid: validationResult.is_valid,
            spam_score: validationResult.spam_score,
            plausibility_score: validationResult.plausibility_score,
            image_consistency_score: validationResult.image_consistency_score,
            fake_probability: validationResult.fake_probability,
            risk_score: validationResult.risk_score,
            validation_reason: validationResult.reason
        };

        console.log('[Backend] Inserting complaint into DB with image_url:', dbPayload.image_url);

        const { data: insertedData, error: dbError } = await supabaseAdmin
            .from('complaints')
            .insert([dbPayload])
            .select()
            .single();

        if (dbError) {
            console.error("[Backend] Database Insert Error:", dbError.message);
            throw new Error(`Database Error: ${dbError.message}`);
        }

        console.log('[Backend] Complaint inserted successfully:', insertedData?.uid);

        // ── Notifications: Complaint Reported + optional auto-escalation ─────────
        try {
            const complaintUid = insertedData?.uid as string | undefined;
            const category = insertedData?.category as string | undefined;

            if (complaintUid) {
                await notifyRole(
                    'admin',
                    `New complaint reported${category ? ` in ${category}` : ''}`,
                    complaintUid,
                    'complaint_reported'
                );
            }

            if (insertedData?.device_id) {
                await notifyDevice(
                    insertedData.device_id,
                    'Your complaint has been received and is awaiting review by the municipal team.',
                    insertedData.uid,
                    'complaint_reported_citizen'
                );
            }

            const shouldEscalate =
                (insertedData?.escalation_required as boolean | undefined) ||
                (validationResult.risk_score !== undefined && validationResult.risk_score > 70);

            if (shouldEscalate && complaintUid) {
                await supabaseAdmin
                    .from('complaints')
                    .update({ status: 'Escalated' })
                    .eq('uid', complaintUid);

                await notifyRole(
                    'admin',
                    `Complaint ${complaintUid} escalated. Immediate attention required.`,
                    complaintUid,
                    'complaint_escalated'
                );
            }
        } catch (notifyErr) {
            console.error('[Backend] Notification error after complaint insert:', notifyErr);
        }

        console.log('[Backend] === COMPLAINT SUBMISSION COMPLETE ===');

        return res.status(201).json({
            status: "success",
            message: "Complaint submitted successfully",
            image_url: image_url || null,
            complaint: insertedData
        });

    } catch (error) {
        console.error("[Backend] Submission Endpoint Hard Failure:", error);
        return res.status(500).json({ status: "error", message: "Internal Server Error during submission" });
    }
});

// --- Admin: Fetch All Complaints (uses Service Role Key — bypasses RLS) ---
router.get('/api/admin/complaints', async (_req: Request, res: Response): Promise<any> => {
    try {
        console.log('[Backend] Admin fetching all complaints...');
        const { data, error } = await supabaseAdmin
            .from('complaints')
            .select('*')
            .order('created_at', { ascending: false });

        if (error) {
            console.error('[Backend] Admin fetch error:', error.message);
            return res.status(500).json({ success: false, error: error.message, data: [] });
        }

        return res.json({ success: true, data: data || [] });
    } catch (err) {
        console.error('[Backend] Admin complaints fetch failure:', err);
        return res.status(500).json({ success: false, error: 'Internal server error', data: [] });
    }
});

// --- Status + Workflow Updates (Admin / Worker) --------------------------------

type WorkflowEventType =
    | 'assigned'
    | 'in_progress'
    | 'worker_update'
    | 'worker_completed'
    | 'admin_approved'
    | 'escalated';

async function emitWorkflowNotifications(
    event: WorkflowEventType,
    complaint: any,
    actorRole: NotificationRole | 'system',
    notes?: string
) {
    const uid = complaint?.uid as string | undefined;
    const deviceId = complaint?.device_id as string | undefined;
    const workerId = complaint?.assigned_worker_id as string | undefined;
    const dept = complaint?.authority || complaint?.assigned_dept || 'Department';

    switch (event) {
        case 'assigned':
            if (workerId && uid) {
                await notifyUser(
                    'worker',
                    workerId,
                    `New task assigned: ${complaint.description || uid}`,
                    uid,
                    'complaint_assigned'
                );
            }
            await notifyRole('admin', `Complaint ${uid} assigned to worker.`, uid, 'complaint_assigned_admin');
            break;
        case 'in_progress':
            if (deviceId && uid) {
                await notifyDevice(
                    deviceId,
                    `Work has started by ${dept}.`,
                    uid,
                    'work_started_citizen'
                );
            }
            if (uid) {
                await notifyRole('admin', `Worker started task for complaint ${uid}.`, uid, 'work_started_admin');
            }
            break;
        case 'worker_update':
            if (uid) {
                await notifyRole(
                    'admin',
                    `Worker updated progress on complaint ${uid}.${notes ? ` Notes: ${notes}` : ''}`,
                    uid,
                    'worker_progress_update'
                );
            }
            break;
        case 'worker_completed':
            if (uid) {
                await notifyRole(
                    'admin',
                    `Task for complaint ${uid} marked complete. Awaiting approval.`,
                    uid,
                    'worker_completed'
                );
            }
            break;
        case 'admin_approved':
            if (deviceId && uid) {
                await notifyDevice(
                    deviceId,
                    'Your complaint has been resolved. Thank you for helping improve your city.',
                    uid,
                    'complaint_resolved_citizen'
                );
            }
            if (uid) {
                await notifyRole('admin', `Complaint ${uid} marked resolved.`, uid, 'complaint_resolved_admin');
            }
            break;
        case 'escalated':
            if (uid) {
                await notifyRole(
                    'admin',
                    `Complaint ${uid} escalated. Immediate attention required.`,
                    uid,
                    'complaint_escalated'
                );
            }
            break;
        default:
            break;
    }
}

router.patch('/api/admin/complaints/:uid/status', async (req: Request, res: Response): Promise<any> => {
    try {
        const uid = req.params.uid;
        const newStatus = req.body.status as string;
        const workerId = (req.body.worker_id as string) || undefined;

        if (!uid || !newStatus) {
            return res.status(400).json({ success: false, error: 'uid and status are required' });
        }

        const { data: existing, error: fetchErr } = await supabaseAdmin
            .from('complaints')
            .select('*')
            .eq('uid', uid)
            .single();

        if (fetchErr || !existing) {
            console.error('[Backend] Status update fetch error:', fetchErr?.message);
            return res.status(404).json({ success: false, error: 'Complaint not found' });
        }

        const updatePayload: any = { status: newStatus };

        if (newStatus === 'Assigned' && workerId) {
            updatePayload.assigned_worker_id = workerId;
        }
        if (newStatus === 'In Progress' && !existing.work_started_at) {
            updatePayload.work_started_at = new Date().toISOString();
        }
        if (newStatus === 'Resolved') {
            updatePayload.resolved_at = new Date().toISOString();
        }
        if (newStatus === 'Escalated') {
            updatePayload.escalation_required = true;
        }

        const { data: updated, error: updateErr } = await supabaseAdmin
            .from('complaints')
            .update(updatePayload)
            .eq('uid', uid)
            .select()
            .single();

        if (updateErr) {
            console.error('[Backend] Status update error:', updateErr.message);
            return res.status(500).json({ success: false, error: updateErr.message });
        }

        const actorRole = (req.body.actor_role as NotificationRole | undefined) || 'admin';

        if (newStatus === 'Assigned') {
            await emitWorkflowNotifications('assigned', updated, actorRole);
        } else if (newStatus === 'In Progress') {
            await emitWorkflowNotifications('in_progress', updated, actorRole);
        } else if (newStatus === 'Resolved') {
            await emitWorkflowNotifications('admin_approved', updated, actorRole);
        } else if (newStatus === 'Escalated') {
            await emitWorkflowNotifications('escalated', updated, actorRole);
        }

        return res.status(200).json({ success: true, complaint: updated });
    } catch (err: any) {
        console.error('[Backend] /api/admin/complaints/:uid/status error:', err);
        return res.status(500).json({ success: false, error: 'Internal server error' });
    }
});

router.post('/api/worker/complaints/:uid/update', async (req: Request, res: Response): Promise<any> => {
    try {
        const uid = req.params.uid;
        const notes = (req.body.worker_notes as string) || '';

        if (!uid) {
            return res.status(400).json({ success: false, error: 'uid is required' });
        }

        const { data: complaint, error } = await supabaseAdmin
            .from('complaints')
            .select('*')
            .eq('uid', uid)
            .single();

        if (error || !complaint) {
            console.error('[Backend] Worker update fetch error:', error?.message);
            return res.status(404).json({ success: false, error: 'Complaint not found' });
        }

        await emitWorkflowNotifications('worker_update', complaint, 'worker', notes);

        return res.status(200).json({ success: true });
    } catch (err: any) {
        console.error('[Backend] /api/worker/complaints/:uid/update error:', err);
        return res.status(500).json({ success: false, error: 'Internal server error' });
    }
});

router.post('/api/worker/complaints/:uid/complete', async (req: Request, res: Response): Promise<any> => {
    try {
        const uid = req.params.uid;

        if (!uid) {
            return res.status(400).json({ success: false, error: 'uid is required' });
        }

        const { data: updated, error } = await supabaseAdmin
            .from('complaints')
            .update({ status: 'Completed - Pending Approval' })
            .eq('uid', uid)
            .select()
            .single();

        if (error || !updated) {
            console.error('[Backend] Worker complete error:', error?.message);
            return res.status(500).json({ success: false, error: error?.message || 'Update failed' });
        }

        await emitWorkflowNotifications('worker_completed', updated, 'worker');

        return res.status(200).json({ success: true, complaint: updated });
    } catch (err: any) {
        console.error('[Backend] /api/worker/complaints/:uid/complete error:', err);
        return res.status(500).json({ success: false, error: 'Internal server error' });
    }
});

export default router;

/*
=========================================
DATABASE SCHEMA UPDATE VIA SUPABASE CLI / SQL
=========================================
ALTER TABLE complaints 
ADD COLUMN is_valid BOOLEAN DEFAULT true,
ADD COLUMN spam_score INTEGER DEFAULT 0,
ADD COLUMN plausibility_score INTEGER DEFAULT 100,
ADD COLUMN image_consistency_score INTEGER DEFAULT 100,
ADD COLUMN fake_probability INTEGER DEFAULT 0,
ADD COLUMN risk_score INTEGER DEFAULT 0,
ADD COLUMN validation_reason TEXT;
*/
