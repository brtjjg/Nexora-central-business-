const express = require('express');
const router = express.Router();
const { createClient } = require('@supabase/supabase-js');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

// ============================================================
// AUTH
// ============================================================
const requireAuth = (req, res, next) => {
    const token = req.cookies.nx_session;
    if (!token) return res.status(401).json({ error: 'Unauthorized' });
    try { req.user = jwt.verify(token, process.env.JWT_SECRET); next(); }
    catch (e) { res.status(401).json({ error: 'Invalid session' }); }
};

const requireMeetingCreator = (req, res, next) => {
    const token = req.cookies.nx_session;
    if (!token) return res.status(401).json({ error: 'Unauthorized' });
    try {
        const u = jwt.verify(token, process.env.JWT_SECRET);
        const allowed = ['CEO','Director','HR Manager','Department Manager'];
        if (!allowed.includes(u.role) && u.roleLevel > 2) {
            return res.status(403).json({ error: 'Only CEO, Director, HR Manager or Department Manager can create meetings' });
        }
        req.user = u;
        next();
    } catch (e) { res.status(401).json({ error: 'Invalid session' }); }
};

// ============================================================
// BREVO EMAIL
// ============================================================
async function sendBrevoEmail({ to, subject, htmlContent }) {
    const apiKey = process.env.BREVO_API_KEY;
    const senderEmail = process.env.BREVO_SENDER_EMAIL;
    const senderName = process.env.BREVO_SENDER_NAME || 'NEXORA Human Resources';
    if (!apiKey || !senderEmail) throw new Error('Brevo env vars missing');

    let recipients = Array.isArray(to) ? to.map(r => typeof r === 'string' ? { email: r } : r) : [{ email: to.email, name: to.name }];

    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'api-key': apiKey },
        body: JSON.stringify({ sender: { name: senderName, email: senderEmail }, to: recipients, subject, htmlContent })
    });
    if (!res.ok) {
        let e = null; try { e = await res.json(); } catch (_) {}
        throw new Error(e?.message || `Brevo error ${res.status}`);
    }
    return res.json().catch(() => ({ ok: true }));
}

async function getEmployeeByEmail(email) {
    const { data } = await supabase.from('employees').select('id, full_name, email').eq('email', email).single();
    return data;
}

// ============================================================
// GET /api/meetings — list my meetings
// ============================================================
router.get('/', requireAuth, async (req, res) => {
    try {
        const me = await getEmployeeByEmail(req.user.email);
        if (!me) return res.status(404).json({ error: 'Employee not found' });

        // Get my participation list
        const { data: parts } = await supabase.from('meeting_participants')
            .select('meeting_id').eq('employee_id', me.id);
        const myMeetingIds = (parts || []).map(p => p.meeting_id);

        // Fetch meetings I created OR am a participant of
        const query = supabase.from('meetings').select('*').order('scheduled_at', { ascending: false });
        let meetings = [];
        if (myMeetingIds.length > 0) {
            const { data } = await query.or(`created_by.eq.${me.id},id.in.(${myMeetingIds.join(',')})`);
            meetings = data || [];
        } else {
            const { data } = await query.eq('created_by', me.id);
            meetings = data || [];
        }

        // Enrich with participant counts & creator name
        const enriched = await Promise.all(meetings.map(async (m) => {
            const [ { count }, { data: creator }, { data: myPart } ] = await Promise.all([
                supabase.from('meeting_participants').select('*', { count: 'exact', head: true }).eq('meeting_id', m.id),
                supabase.from('employees').select('full_name, email').eq('id', m.created_by).single(),
                supabase.from('meeting_participants').select('status, joined_at').eq('meeting_id', m.id).eq('employee_id', me.id).maybeSingle()
            ]);
            return {
                ...m,
                participants_count: count || 0,
                creator_name: creator?.full_name || 'Unknown',
                is_creator: m.created_by === me.id,
                my_status: myPart?.status || 'invited',
                my_joined_at: myPart?.joined_at
            };
        }));

        res.json({ meetings: enriched, my_id: me.id });
    } catch (e) {
        console.error('List meetings error:', e);
        res.status(500).json({ error: e.message });
    }
});

// ============================================================
// POST /api/meetings — create meeting
// ============================================================
router.post('/', requireMeetingCreator, async (req, res) => {
    const { title, description, agenda, scheduled_at, duration_minutes, department, invite_emails } = req.body;
    if (!title) return res.status(400).json({ error: 'Title is required' });

    try {
        const me = await getEmployeeByEmail(req.user.email);
        const roomId = 'nexora-' + crypto.randomBytes(6).toString('hex');
        const scheduledIso = scheduled_at ? new Date(scheduled_at).toISOString() : new Date().toISOString();

        // 1. Insert meeting
        const { data: meeting, error: meetingErr } = await supabase
            .from('meetings')
            .insert([{
                title,
                description: description || null,
                agenda: agenda || null,
                scheduled_at: scheduledIso,
                duration_minutes: duration_minutes || 60,
                room_id: roomId,
                created_by: me.id,
                department: department || 'All',
                status: 'scheduled'
            }]).select().single();
        if (meetingErr) throw meetingErr;

        // 2. Determine invitees
        let invitees = [];

        if (Array.isArray(invite_emails) && invite_emails.length > 0) {
            const { data } = await supabase.from('employees')
                .select('id, email, full_name').in('email', invite_emails.map(e => e.trim())).eq('status', 'active');
            invitees = data || [];
        } else if (department && department !== 'All') {
            // Match department via employee_profiles.department OR departments.name
            const combined = new Map();

            const { data: byProfile } = await supabase
                .from('employee_profiles')
                .select('id, department, employees!inner(id, email, full_name, status)')
                .ilike('department', department);

            (byProfile || []).forEach(p => {
                if (p.employees && p.employees.status === 'active') {
                    combined.set(p.employees.id, p.employees);
                }
            });

            const { data: dept } = await supabase.from('departments')
                .select('id').ilike('name', department).maybeSingle();
            if (dept?.id) {
                const { data: byDept } = await supabase.from('employees')
                    .select('id, email, full_name').eq('department_id', dept.id).eq('status', 'active');
                (byDept || []).forEach(e => combined.set(e.id, e));
            }
            invitees = Array.from(combined.values());
        } else {
            // Invite all active employees
            const { data } = await supabase.from('employees')
                .select('id, email, full_name').eq('status', 'active');
            invitees = data || [];
        }

        // 3. Insert participants
        if (invitees.length > 0) {
            await supabase.from('meeting_participants').insert(
                invitees.map(e => ({
                    meeting_id: meeting.id,
                    employee_id: e.id,
                    status: 'invited'
                }))
            );
        }

        // 4. Send email to each invitee
        let sent = 0, failed = 0;
        for (const inv of invitees) {
            if (!inv.email) continue;
            try {
                await sendBrevoEmail({
                    to: { email: inv.email, name: inv.full_name },
                    subject: `Meeting Invitation: ${title}`,
                    htmlContent: `
                        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #333;">
                            <div style="background:#101E38; padding:20px; text-align:center;">
                                <h1 style="color:#fff; margin:0; letter-spacing:2px;">NEXORA</h1>
                                <p style="color:#94a3b8; margin:5px 0 0 0; font-size:11px; letter-spacing:4px;">MEETING INVITATION</p>
                            </div>
                            <div style="padding:30px; border:1px solid #e2e8f0; border-top:none;">
                                <h2 style="color:#101E38; margin-top:0;">${title}</h2>
                                <p>Hi ${inv.full_name},</p>
                                <p><strong>${me.full_name}</strong> has invited you to a meeting.</p>
                                <div style="background:#F1F5F9; border-left:4px solid #2563EB; padding:15px; margin:20px 0;">
                                    <p style="margin:0 0 6px 0;"><strong>📅 When:</strong> ${new Date(scheduledIso).toLocaleString('en-GB')}</p>
                                    <p style="margin:0 0 6px 0;"><strong>⏱ Duration:</strong> ${duration_minutes || 60} minutes</p>
                                    ${agenda ? `<p style="margin:8px 0 0 0; font-size:13px; color:#475569;"><strong>Agenda:</strong> ${agenda}</p>` : ''}
                                </div>
                                <div style="text-align:center; margin:30px 0;">
                                    <a href="https://nexora-central-business-frontend.vercel.app/meeting-room.html?id=${meeting.id}" style="background:#2563EB; color:#fff; padding:12px 24px; text-decoration:none; border-radius:6px; font-weight:bold;">Join Meeting Room</a>
                                </div>
                                <p style="color:#64748b; font-size:12px;">This meeting room opens in your browser. No download required.</p>
                            </div>
                        </div>
                    `
                });
                sent++;
                await new Promise(r => setTimeout(r, 400));
            } catch (e) {
                failed++;
                console.error(`Meeting invite email failed for ${inv.email}:`, e.message);
            }
        }

        res.status(201).json({ meeting, invitees_count: invitees.length, emailSummary: { sent, failed } });
    } catch (e) {
        console.error('Create meeting error:', e);
        res.status(500).json({ error: e.message });
    }
});

// ============================================================
// GET /api/meetings/:id — detail + participants
// ============================================================
router.get('/:id', requireAuth, async (req, res) => {
    try {
        const { data: meeting, error } = await supabase.from('meetings')
            .select('*').eq('id', req.params.id).single();
        if (error || !meeting) return res.status(404).json({ error: 'Meeting not found' });

        const { data: creator } = await supabase.from('employees')
            .select('full_name, email').eq('id', meeting.created_by).single();

        const { data: participants } = await supabase.from('meeting_participants')
            .select('*, employee:employees(id, full_name, email)')
            .eq('meeting_id', req.params.id);

        res.json({ meeting: { ...meeting, creator_name: creator?.full_name || 'Unknown' }, participants: participants || [] });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ============================================================
// POST /api/meetings/:id/join — mark joined, return room URL
// ============================================================
router.post('/:id/join', requireAuth, async (req, res) => {
    try {
        const me = await getEmployeeByEmail(req.user.email);
        if (!me) return res.status(404).json({ error: 'Employee not found' });

        const { data: meeting } = await supabase.from('meetings')
            .select('room_id, status, created_by').eq('id', req.params.id).single();
        if (!meeting) return res.status(404).json({ error: 'Meeting not found' });

        // Upsert my participation (marks as attended)
        await supabase.from('meeting_participants').upsert({
            meeting_id: req.params.id,
            employee_id: me.id,
            joined_at: new Date().toISOString(),
            status: 'attended'
        }, { onConflict: 'meeting_id,employee_id' });

        // If creator joins for the first time, flip to live
        if (meeting.created_by === me.id && meeting.status === 'scheduled') {
            await supabase.from('meetings').update({ status: 'live' }).eq('id', req.params.id);
        }

        res.json({
            success: true,
            room_url: `https://meet.jit.si/${meeting.room_id}`,
            room_id: meeting.room_id
        });
    } catch (e) { console.error('Join error:', e); res.status(500).json({ error: e.message }); }
});

// ============================================================
// PATCH /api/meetings/:id — update (end / cancel)
// ============================================================
router.patch('/:id', requireAuth, async (req, res) => {
    try {
        const me = await getEmployeeByEmail(req.user.email);
        const { data: meeting } = await supabase.from('meetings')
            .select('created_by').eq('id', req.params.id).single();
        if (!meeting) return res.status(404).json({ error: 'Meeting not found' });
        if (meeting.created_by !== me.id && req.user.roleLevel > 2) {
            return res.status(403).json({ error: 'Only the creator can update this meeting' });
        }

        const { data, error } = await supabase.from('meetings').update(req.body).eq('id', req.params.id).select().single();
        if (error) throw error;
        res.json({ meeting: data });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ============================================================
// DELETE /api/meetings/:id — cancel
// ============================================================
router.delete('/:id', requireAuth, async (req, res) => {
    try {
        const me = await getEmployeeByEmail(req.user.email);
        const { data: meeting } = await supabase.from('meetings')
            .select('created_by').eq('id', req.params.id).single();
        if (!meeting) return res.status(404).json({ error: 'Meeting not found' });
        if (meeting.created_by !== me.id && req.user.roleLevel > 2) {
            return res.status(403).json({ error: 'Only the creator can delete this meeting' });
        }

        await supabase.from('meetings').update({ status: 'cancelled' }).eq('id', req.params.id);
        res.json({ success: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;
