// Financial reports: money actually received, by date range, with Excel download
(() => {
    const day = d => new Date(d).toLocaleDateString('en-CA', { timeZone: 'Africa/Nairobi' }); // yyyy-mm-dd
    const sum = (rows, k = 'received') => rows.reduce((t, r) => t + r[k], 0);
    let all = [], missing = [], chart;

    const card = document.createElement('div');
    card.className = 'bg-white p-4 rounded-xl border mb-6';
    card.innerHTML = `<h3 class="font-semibold text-navy mb-3">Financial reports (money received, KES)</h3>
        <div class="flex flex-wrap gap-2 text-sm mb-2">
            <select id="frPreset" aria-label="Period" class="border rounded-lg p-2"><option value="month">This month</option><option value="today">Today</option><option value="week">This week</option><option value="last">Last month</option><option value="year">This year</option><option value="all">All time</option><option value="custom">Custom</option></select>
            <input id="frFrom" type="date" aria-label="From" class="border rounded-lg p-2"><input id="frTo" type="date" aria-label="To" class="border rounded-lg p-2">
            <button id="frExcel" class="bg-electric text-white rounded-lg px-4 py-2">Download Excel</button>
        </div>
        <p id="frNote" role="status" class="text-sm text-amber-700"></p>
        <p id="frTotals" class="text-sm text-navy mb-3"></p><canvas height="140"></canvas>`;
    document.getElementById('finSummary').before(card);
    const $ = id => document.getElementById(id);

    function preset() {
        const t = new Date(day(Date.now())), iso = d => d.toISOString().slice(0, 10), y = t.getUTCFullYear(), m = t.getUTCMonth();
        const ranges = {
            today: [t, t], week: [new Date(t - ((t.getUTCDay() + 6) % 7) * 864e5), t],
            month: [new Date(Date.UTC(y, m, 1)), t], last: [new Date(Date.UTC(y, m - 1, 1)), new Date(Date.UTC(y, m, 0))],
            year: [new Date(Date.UTC(y, 0, 1)), t], all: [new Date('2020-01-01'), t]
        };
        const r = ranges[$('frPreset').value];
        if (r) [$('frFrom').value, $('frTo').value] = r.map(iso);
        draw();
    }

    const selected = () => all.filter(r => r.date >= $('frFrom').value && r.date <= $('frTo').value).sort((a, b) => a.date.localeCompare(b.date));

    function draw() {
        const rows = selected(), from = $('frFrom').value, to = $('frTo').value;
        const byDay = (new Date(to) - new Date(from)) / 864e5 <= 62;
        const totals = {};
        rows.filter(r => r.received).forEach(r => { const k = r.date.slice(0, byDay ? 10 : 7); totals[k] = (totals[k] || 0) + r.received; });
        $('frTotals').textContent = `Received ${fmtMoney(sum(rows))} · Unpaid ${fmtMoney(sum(rows, 'owed'))} · Expenses ${fmtMoney(sum(rows, 'expense'))} · Profit ${fmtMoney(sum(rows) - sum(rows, 'expense'))}`;
        chart?.destroy();
        chart = new Chart(card.querySelector('canvas'), { type: 'bar', data: { labels: Object.keys(totals), datasets: [{ label: 'Received', data: Object.values(totals), backgroundColor: '#2563EB' }] }, options: { plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true } } } });
    }

    const get = async path => {
        const r = await fetch(`${API_URL}/${path}`, { credentials: 'include' });
        if (!r.ok) throw new Error(path);
        return r.json();
    };
    const row = (date, business, id, invoice, customer, service, method, status, invoiced, received, owed, expense = 0) =>
        ({ date: day(date), business, id, invoice, customer, service, method: method || 'Not recorded', status, invoiced, received, owed, expense });

    async function load() {
        $('frNote').textContent = 'Please wait…';
        $('frExcel').disabled = true;
        all = []; missing = [];
        await Promise.all([
            get('admin/invoices').then(d => d.invoices.forEach(i => {
                const a = Number(i.amount) || 0, paid = i.status === 'paid';
                if (i.status === 'cancelled') return;
                all.push(row(i.created_at, 'Nexora Central', i.id, i.invoice_number, i.client_name, 'Invoice', '', i.status, a, paid ? a : 0, paid ? 0 : a));
            })).catch(() => missing.push('Nexora invoices')),
            get('admin/transactions').then(d => d.transactions.forEach(t => {
                const a = Number(t.amount) || 0, done = ['paid', 'approved', 'completed'].includes(t.status);
                if (!done) return;
                const out = /expense/i.test(t.type);
                all.push(row(t.created_at, t.business_name || 'Nexora Central', t.id, '', '', t.category || t.description, '', t.status, 0, out ? 0 : a, 0, out ? a : 0));
            })).catch(() => missing.push('Nexora transactions')),
            get('edupoint/ledger').then(d => d.rows.forEach(p =>
                all.push(row(p.date, 'EduPointAI', p.id, p.invoice, p.customer, p.service, p.method, p.paid ? 'paid' : 'unpaid', p.amount, p.paid ? p.amount : 0, p.paid ? 0 : p.amount))
            )).catch(() => missing.push('EduPointAI'))
        ]);
        $('frNote').textContent = missing.length ? `Incomplete: could not load ${missing.join(', ')}. Please wait and reopen Financials.` : '';
        $('frExcel').disabled = false;
        preset();
    }

    const columns = [['Date', 'date'], ['Business', 'business'], ['Transaction ID', 'id'], ['Invoice number', 'invoice'], ['Customer', 'customer'], ['Service', 'service'], ['Method', 'method'], ['Status', 'status'], ['Invoiced', 'invoiced'], ['Received', 'received'], ['Unpaid', 'owed'], ['Expense', 'expense']];
    const detail = rows => [columns.map(c => c[0]), ...rows.map(r => columns.map(c => r[c[1]] ?? ''))];
    function grouped(rows, title, key) {
        const groups = {};
        rows.forEach(r => (groups[key(r)] ||= []).push(r));
        return [[title, 'Received', 'Unpaid', 'Expenses', 'Profit'], ...Object.entries(groups).map(([k, g]) => [k, sum(g), sum(g, 'owed'), sum(g, 'expense'), sum(g) - sum(g, 'expense')])];
    }

    function download() {
        if (!window.XLSX) return $('frNote').textContent = 'Please wait a moment and try again.';
        const rows = selected(), book = XLSX.utils.book_new(), paid = rows.filter(r => r.received);
        const add = (name, data) => {
            const sheet = XLSX.utils.aoa_to_sheet(data);
            sheet['!cols'] = data[0].map(() => ({ wch: 20 }));
            XLSX.utils.book_append_sheet(book, sheet, name);
        };
        add('Executive Summary', [['Nexora financial report', ''], ['From', $('frFrom').value], ['To', $('frTo').value], ['Money received', sum(rows)], ['Unpaid', sum(rows, 'owed')], ['Expenses', sum(rows, 'expense')], ['Profit', sum(rows) - sum(rows, 'expense')], ['Records', rows.length], ['Missing data', missing.join(', ') || 'None']]);
        add('All Transactions', detail(rows));
        add('Invoice Register', detail(rows.filter(r => r.invoice)));
        add('Revenue Sources', grouped(paid, 'Source', r => `${r.business}: ${r.service}`));
        add('Business Breakdown', grouped(rows, 'Business', r => r.business));
        add('Monthly Breakdown', grouped(rows, 'Month', r => r.date.slice(0, 7)));
        add('Payment Methods', grouped(paid, 'Method', r => r.method));
        add('Outstanding Invoices', detail(rows.filter(r => r.owed)));
        XLSX.writeFile(book, `Nexora-report-${$('frFrom').value}-to-${$('frTo').value}.xlsx`);
    }

    $('frPreset').onchange = preset;
    ['frFrom', 'frTo'].forEach(id => $(id).onchange = () => { $('frPreset').value = 'custom'; draw(); });
    $('frExcel').onclick = download;
    const original = window.loadFinancials;
    window.loadFinancials = () => { original(); load(); };
})();
