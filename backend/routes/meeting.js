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
// BREVO EMAIL HELPER
// ============================================================
async function sendBrevoEmail({ to, subject, htmlContent }) {
    const apiKey = process.env.BREVO_API_KEY;
    const senderEmail = process.env.BREVO_SENDER_EMAIL;
    const senderName = process.env.BREVO_SENDER_NAME || 'NEXORA Human Resources';
    if (!apiKey || !senderEmail) throw new Error('Brevo env vars missing');

    let recipients = Array.isArray(to)
        ? to.map(r => typeof r === 'string' ? { email: r } : r)
        : [{ email: to.email, name: to.name }];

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
    const { data } = await supabase.from('employees').select('id, full_name, email, role_id').eq('email', email).single();
    return data;
}

async function getInviteesByDepartments(departments) {
    const combined = new Map();
    if (!departments || departments.length === 0 || departments.includes('all')) {
        const { data } = await supabase.from('employees').select('id, email, full_name').eq('status', 'active');
        (data || []).forEach(e => combined.set(e.id, e));
        return Array.from(combined.values());
    }
    for (const deptName of departments) {
        const { data: deptRow } = await supabase.from('departments').select('id').ilike('name', deptName).maybeSingle();
        if (deptRow?.id) {
            const { data: emps } = await supabase.from('employees').select('id, email, full_name')
                .eq('department_id', deptRow.id).eq('status', 'active');
            (emps || []).forEach(e => combined.set(e.id, e));
        }
        const { data: profiles } = await supabase.from('employee_profiles')
            .select('id, department, employees!inner(id, email, full_name, status)')
            .ilike('department', deptName);
        (profiles || []).forEach(p => {
            if (p.employees && p.employees.status === 'active') combined.set(p.employees.id, p.employees);
        });
    }
    return Array.from(combined.values());
}

// ============================================================
// GET /api/meetings — list (creator can see all they made; employees only see theirs)
// ============================================================
router.get('/', requireAuth, async (req, res) => {
    try {
        const me = await getEmployeeByEmail(req.user.email);
        if (!me) return res.status(404).json({ error: 'Employee not found' });

        const { data: parts } = await supabase.from('meeting_participants')
            .select('meeting_id').eq('employee_id', me.id);
        const myMeetingIds = (parts || []).map(p => p.meeting_id);

        let meetings = [];
        const q = supabase.from('meetings').select('*').order('scheduled_at', { ascending: false });

        if (myMeetingIds.length > 0) {
            const { data } = await q.or(`created_by.eq.${me.id},id.in.(${myMeetingIds.join(',')})`);
            meetings = data || [];
        } else {
            const { data } = await q.eq('created_by', me.id);
            meetings = data || [];
        }

        const enriched = await Promise.all(meetings.map(async (m) => {
            const [ { count }, { data: creator }, { data: myPart } ] = await Promise.all([
                supabase.from('meeting_participants').select('*', { count: 'exact', head: true }).eq('meeting_id', m.id),
                supabase.from('employees').select('full_name').eq('id', m.created_by).single(),
                supabase.from('meeting_participants').select('status').eq('meeting_id', m.id).eq('employee_id', me.id).maybeSingle()
            ]);
            return {
                ...m,
                participants_count: count || 0,
                creator_name: creator?.full_name || 'Unknown',
                is_creator: m.created_by === me.id,
                my_status: myPart?.status || 'invited'
            };
        }));

        res.json({ meetings: enriched, my_id: me.id });
    } catch (e) {
        console.error('List meetings error:', e);
        res.status(500).json({ error: e.message });
    }
});

// ============================================================
// POST /api/meetings — create (CEO / Director / HR / Dept Manager)
// ============================================================
router.post('/', requireMeetingCreator, async (req, res) => {
    const { title, description, agenda, scheduled_at, duration_minutes, departments } = req.body;
    if (!title) return res.status(400).json({ error: 'Title is required' });

    try {
        const me = await getEmployeeByEmail(req.user.email);
        if (!me) return res.status(404).json({ error: 'Organizer not found' });

        const roomId = 'nexora-' + crypto.randomBytes(6).toString('hex');
        const scheduledIso = scheduled_at ? new Date(scheduled_at).toISOString() : new Date().toISOString();

        const invitees = await getInviteesByDepartments(departments || ['all']);
        const filteredInvitees = invitees.filter(e => e.id !== me.id);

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
                department: (departments || ['all']).join(', '),
                status: 'scheduled'
            }]).select().single();
        if (meetingErr) throw meetingErr;

        // 2. Insert participants
        if (filteredInvitees.length > 0) {
            await supabase.from('meeting_participants').insert(
                filteredInvitees.map(e => ({
                    meeting_id: meeting.id,
                    employee_id: e.id,
                    status: 'invited'
                }))
            );
        }
        // Creator auto-attended
        await supabase.from('meeting_participants').upsert({
            meeting_id: meeting.id,
            employee_id: me.id,
            status: 'attended',
            joined_at: new Date().toISOString()
        }, { onConflict: 'meeting_id,employee_id' });

        // 3. Notify — in-app + email
        const dateStr = new Date(scheduledIso).toLocaleString('en-GB', {
            weekday: 'short', year: 'numeric', month: 'short', day: 'numeric',
            hour: '2-digit', minute: '2-digit'
        });
        const joinUrl = `https://nexora-central-business-frontend.vercel.app/meeting-room.html?id=${meeting.id}`;

        let notificationsCreated = 0;
        let emailsSent = 0, emailsFailed = 0;

        for (const inv of filteredInvitees) {
            // In-app notification
            try {
                const notifMessage = `${me.full_name} invited you to "${title}" on ${dateStr}.\n\nJoin link: ${joinUrl}\n\nYou also received an email with the same link. Click to verify and join.`;
                const { error: notifErr } = await supabase.from('notifications').insert([{
                    employee_id: inv.id,
                    title: `📅 Meeting Invitation: ${title}`,
                    message: notifMessage,
                    type: 'meeting',
                    is_read: false
                }]);
                if (!notifErr) notificationsCreated++;
            } catch (e) { console.error(`Notif failed for ${inv.email}:`, e.message); }

            // Email
            if (inv.email) {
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
                                        <p style="margin:0 0 6px 0;"><strong>📅 When:</strong> ${dateStr}</p>
                                        <p style="margin:0 0 6px 0;"><strong>⏱ Duration:</strong> ${duration_minutes || 60} minutes</p>
                                        ${agenda ? `<p style="margin:8px 0 0 0; font-size:13px; color:#475569;"><strong>Agenda:</strong> ${agenda}</p>` : ''}
                                    </div>
                                    <div style="text-align:center; margin:30px 0;">
                                        <a href="${joinUrl}" style="background:#2563EB; color:#fff; padding:14px 28px; text-decoration:none; border-radius:6px; font-weight:bold; display:inline-block;">Join Meeting Room</a>
                                    </div>
                                    <p style="color:#475569; font-size:13px;"><strong>Important:</strong> You must be signed in with your Nexora account (${inv.email}) to join. The system will verify you are invited before opening the room.</p>
                                    <p style="color:#64748b; font-size:12px;">If you're not logged in, you'll be asked to sign in first.</p>
                                </div>
                            </div>
                        `
                    });
                    emailsSent++;
                    await new Promise(r => setTimeout(r, 400));
                } catch (e) {
                    emailsFailed++;
                    console.error(`Invite email failed for ${inv.email}:`, e.message);
                }
            }
        }

        res.status(201).json({
            meeting,
            invitees_count: filteredInvitees.length,
            notificationSummary: { created: notificationsCreated },
            emailSummary: { sent: emailsSent, failed: emailsFailed }
        });
    } catch (e) {
        console.error('Create meeting error:', e);
        res.status(500).json({ error: e.message });
    }
});

// ============================================================
// POST /api/meetings/:id/join — STRICT VERIFICATION before joining
//   1. Meeting must exist in platform
//   2. Meeting must not be cancelled/ended
//   3. User must be invited (or be the creator)
// ============================================================
router.post('/:id/join', requireAuth, async (req, res) => {
    try {
        const me = await getEmployeeByEmail(req.user.email);
        if (!me) return res.status(404).json({ error: 'Employee not found' });

        // 1. Meeting exists?
        const { data: meeting, error: meetingErr } = await supabase
            .from('meetings')
            .select('id, title, description, agenda, room_id, status, created_by, scheduled_at, duration_minutes')
            .eq('id', req.params.id)
            .single();

        if (meetingErr || !meeting) {
            return res.status(404).json({
                error: 'Meeting not found. The link may be invalid, or the meeting has been removed from the platform.'
            });
        }

        // 2. Status check
        if (meeting.status === 'cancelled') {
            return res.status(410).json({ error: 'This meeting has been cancelled by the organizer.' });
        }
        if (meeting.status === 'ended') {
            return res.status(410).json({ error: 'This meeting has already ended.' });
        }

        // 3. Authorization — invited or creator
        const isCreator = meeting.created_by === me.id;
        const { data: participant } = await supabase
            .from('meeting_participants')
            .select('status')
            .eq('meeting_id', req.params.id)
            .eq('employee_id', me.id)
            .maybeSingle();

        if (!isCreator && !participant) {
            return res.status(403).json({
                error: 'You are not invited to this meeting. Only invited participants can join. Contact the organizer if you believe this is a mistake.'
            });
        }

        // 4. Mark attended + start live
        await supabase.from('meeting_participants').upsert({
            meeting_id: req.params.id,
            employee_id: me.id,
            joined_at: new Date().toISOString(),
            status: 'attended'
        }, { onConflict: 'meeting_id,employee_id' });

        if (isCreator && meeting.status === 'scheduled') {
            await supabase.from('meetings').update({ status: 'live' }).eq('id', req.params.id);
        }

        const { data: creator } = await supabase.from('employees')
            .select('full_name').eq('id', meeting.created_by).single();

        res.json({
            success: true,
            room_url: `https://meet.jit.si/${meeting.room_id}`,
            room_id: meeting.room_id,
            meeting: {
                id: meeting.id,
                title: meeting.title,
                description: meeting.description,
                agenda: meeting.agenda,
                scheduled_at: meeting.scheduled_at,
                duration_minutes: meeting.duration_minutes,
                status: meeting.status,
                creator_name: creator?.full_name || 'Organizer',
                is_creator: isCreator
            }
        });
    } catch (e) {
        console.error('Join error:', e);
        res.status(500).json({ error: e.message });
    }
});

// ============================================================
// GET /api/meetings/:id — detail (auth required)
// ============================================================
router.get('/:id', requireAuth, async (req, res) => {
    try {
        const { data: meeting, error } = await supabase.from('meetings').select('*').eq('id', req.params.id).single();
        if (error || !meeting) return res.status(404).json({ error: 'Meeting not found' });

        const { data: creator } = await supabase.from('employees').select('full_name').eq('id', meeting.created_by).single();
        const { data: participants } = await supabase.from('meeting_participants')
            .select('*, employee:employees(id, full_name, email)').eq('meeting_id', req.params.id);

        res.json({ meeting: { ...meeting, creator_name: creator?.full_name || 'Unknown' }, participants: participants || [] });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ============================================================
// PATCH / DELETE (creator only)
// ============================================================
router.patch('/:id', requireAuth, async (req, res) => {
    try {
        const me = await getEmployeeByEmail(req.user.email);
        const { data: meeting } = await supabase.from('meetings').select('created_by').eq('id', req.params.id).single();
        if (!meeting) return res.status(404).json({ error: 'Meeting not found' });
        if (meeting.created_by !== me.id && req.user.roleLevel > 2) return res.status(403).json({ error: 'Only the creator can update this meeting' });
        const { data, error } = await supabase.from('meetings').update(req.body).eq('id', req.params.id).select().single();
        if (error) throw error;
        res.json({ meeting: data });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.delete('/:id', requireAuth, async (req, res) => {
    try {
        const me = await getEmployeeByEmail(req.user.email);
        const { data: meeting } = await supabase.from('meetings').select('created_by').eq('id', req.params.id).single();
        if (!meeting) return res.status(404).json({ error: 'Meeting not found' });
        if (meeting.created_by !== me.id && req.user.roleLevel > 2) return res.status(403).json({ error: 'Only the creator can delete this meeting' });
        await supabase.from('meetings').update({ status: 'cancelled' }).eq('id', req.params.id);
        res.json({ success: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;
