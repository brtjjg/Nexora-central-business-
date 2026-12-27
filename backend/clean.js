// Stops typed text being run as HTML in any dashboard
const clean = v => typeof v === 'string' ? v.replace(/</g, '‹').replace(/>/g, '›')
    : Array.isArray(v) ? v.map(clean)
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clean(x)])) : v;
module.exports = (req, res, next) => { if (req.body) req.body = clean(req.body); next(); };
