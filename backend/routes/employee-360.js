// Employee 360° profile. Shows only what is really recorded.
(() => {
    const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
    const nice = k => k.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());
    const HIDE = /(^id$|_id$|token|signature|photo|reviewed_by)/;
    const value = v => v === null || v === undefined || v === '' ? 'Not recorded' : typeof v === 'object' ? JSON.stringify(v) : /^\d{4}-\d\d-\d\dT/.test(v) ? new Date(v).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' }) : String(v);
    const box = (title, body) => `<section class="bg-white border rounded-xl p-4"><h3 class="font-semibold text-navy mb-3">${title}</h3>${body}</section>`;
    const pairs = list => `<dl class="text-sm space-y-2">${list.map(([k, v]) => `<div class="flex justify-between gap-4"><dt class="text-slate-500">${k}</dt><dd class="text-navy text-right break-all">${esc(value(v))}</dd></div>`).join('')}</dl>`;
    function table(rows) {
        if (rows === 'restricted') return '<p class="text-sm text-slate-500">Only the CEO and Finance can see this.</p>';
        if (!rows) return '<p class="text-sm text-amber-700">Could not load. Please wait and try again.</p>';
        if (!rows.length) return '<p class="text-sm text-slate-500">No records yet.</p>';
        const keys = Object.keys(rows[0]).filter(k => !HIDE.test(k));
        return `<div class="overflow-x-auto"><table class="w-full text-sm text-left"><thead><tr>${keys.map(k => `<th class="p-2">${esc(nice(k))}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr class="border-t">${keys.map(k => `<td class="p-2 whitespace-nowrap">${esc(value(r[k]))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    }

    window.open360 = async id => {
        const page = document.createElement('div');
        page.style.cssText = 'position:fixed;inset:0;z-index:60;background:#F5F7FB;overflow:auto;padding:16px';
        page.innerHTML = '<p>Please wait…</p>';
        document.body.appendChild(page);
        let d;
        try {
            const r = await fetch(`${API_URL}/profile360/${encodeURIComponent(id)}`, { credentials: 'include' });
            d = await r.json();
            if (!r.ok) throw new Error(d.error);
        } catch (e) {
            page.innerHTML = '<p>Please wait a moment and try again.</p><button class="text-electric mt-3">Close</button>';
            return page.querySelector('button').onclick = () => page.remove();
        }
        const e = d.employee, p = d.profile;
        const month = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Nairobi' }).slice(0, 7);
        const days = d.attendance ? d.attendance.filter(a => String(a.work_date).startsWith(month)).length : 'Unknown';
        const photo = /^data:image\//.test(p.camera_photo_url || '') ? `<img src="${esc(p.camera_photo_url)}" alt="" class="w-20 h-20 rounded-full object-cover">` : `<div class="w-20 h-20 rounded-full bg-navy text-white flex items-center justify-center text-2xl">${esc((e.full_name || '?')[0])}</div>`;
        const tabs = {
            Overview: () => `<div class="grid md:grid-cols-2 gap-3">
                ${box('Personal information', pairs([['Full names', p.full_name || e.full_name], ['Date of birth', p.dob], ['Nationality', p.nationality], ['National ID', p.national_id], ['KRA PIN', p.kra_pin], ['Job title', p.job_title], ['Category', p.employee_category]]))}
                ${box('Contact information', pairs([['Phone', p.phone || e.phone], ['Email', e.email], ['Address', p.physical_address], ['Emergency contact', p.kin_name], ['Relationship', p.kin_relationship], ['Their phone', p.kin_phone]]))}
                ${box('Education and history', pairs([['High school', p.high_school], ['University', p.university], ['Other', p.other_education], ['Previous employer', p.previous_employer], ['Previous role', p.previous_role]]))}
                ${box('Attendance this month', `<p class="text-3xl font-bold text-navy">${days}</p><p class="text-sm text-slate-500">days recorded</p>`)}</div>`,
            Payroll: () => box('Payment details', pairs([['Method', p.payment_method], ['M-Pesa', p.mpesa_number], ['Bank', p.bank_name], ['Account name', p.bank_account_name], ['Account number', p.bank_account_number]])) + '<div class="h-3"></div>' + box('Payroll history', table(d.payroll)),
            Attendance: () => box('Attendance records', table(d.attendance)),
            Leave: () => box('Leave requests', table(d.leave)),
            Documents: () => box('Contract and signature', `${e.contract_token ? `<a class="text-electric" target="_blank" rel="noopener" href="contract.html?token=${encodeURIComponent(e.contract_token)}">Open employment contract</a>` : '<p class="text-sm text-slate-500">No contract on file.</p>'}
                ${/^data:image\//.test(p.signature_data_url || '') ? `<p class="text-sm text-slate-500 mt-3">Signature</p><img src="${esc(p.signature_data_url)}" alt="Employee signature" class="max-h-24 border rounded">` : ''}`),
            Activity: () => box('Activity history', pairs([['Account created', e.created_at]]) + '<div class="h-3"></div>' + table(d.activity))
        };
        page.innerHTML = `<div class="max-w-5xl mx-auto">
            <div class="flex flex-wrap justify-between gap-2 mb-3"><h2 class="text-xl font-bold text-navy">Employee 360° Profile</h2>
                <span><button data-x class="bg-navy text-white rounded-lg px-4 py-2 text-sm">Download file</button> <button data-c class="border rounded-lg px-4 py-2 text-sm bg-white">Close</button></span></div>
            <div class="bg-white border rounded-xl p-4 flex flex-wrap gap-4 items-center mb-3">${photo}
                <div><p class="text-lg font-bold text-navy">${esc(e.full_name)}</p><p class="text-sm text-slate-600">${esc(e.roles?.name || 'Employee')} | ${esc(e.departments?.name || p.department || 'No department')}</p></div>
                <div class="flex-1 min-w-[220px]">${pairs([['Employee ID', e.employment_id], ['Joined', e.created_at && new Date(e.created_at).toLocaleDateString('en-GB')], ['Status', e.status]])}</div></div>
            <div data-tabs class="flex flex-wrap gap-2 mb-3">${Object.keys(tabs).map(t => `<button class="border rounded-lg px-3 py-2 text-sm">${t}</button>`).join('')}</div><div data-body></div></div>`;
        const buttons = [...page.querySelectorAll('[data-tabs] button')];
        const show = b => { buttons.forEach(x => x.className = `border rounded-lg px-3 py-2 text-sm ${x === b ? 'bg-electric text-white' : 'bg-white'}`); page.querySelector('[data-body]').innerHTML = tabs[b.textContent](); };
        buttons.forEach(b => b.onclick = () => show(b));
        show(buttons[0]);
        page.querySelector('[data-c]').onclick = () => page.remove();
        page.querySelector('[data-x]').onclick = () => {
            const book = XLSX.utils.book_new();
            const clean = o => Object.entries(o).filter(([k, v]) => !HIDE.test(k) && typeof v !== 'object').map(([k, v]) => [nice(k), v]);
            XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([...clean(e), ...clean(p)]), 'Profile');
            ['payroll', 'attendance', 'leave', 'activity'].forEach(n => {
                if (!Array.isArray(d[n]) || !d[n].length) return;
                const rows = d[n].map(r => Object.fromEntries(clean(r)));
                XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(rows), nice(n));
            });
            XLSX.writeFile(book, `Employee-${e.employment_id || e.full_name}.xlsx`);
        };
    };
})();
