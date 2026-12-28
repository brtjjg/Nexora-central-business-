// Authenticator app codes (RFC 6238: SHA-1, 6 digits, 30 seconds)
const crypto = require('crypto');
const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

const newSecret = () => Array.from({ length: 32 }, () => ABC[crypto.randomInt(32)]).join('');

function codeAt(secret, step) {
    const bits = [...secret].map(c => ABC.indexOf(c).toString(2).padStart(5, '0')).join('');
    const key = Buffer.from(bits.match(/.{8}/g).map(b => parseInt(b, 2)));
    const msg = Buffer.alloc(8);
    msg.writeBigUInt64BE(BigInt(step));
    const h = crypto.createHmac('sha1', key).update(msg).digest();
    return String((h.readUInt32BE(h[19] & 15) & 0x7fffffff) % 1000000).padStart(6, '0');
}

// Returns the matching time step (allowing 30s of clock drift), or null. Used steps are refused.
function verify(secret, code, lastStep = 0, now = Date.now()) {
    const current = Math.floor(now / 30000);
    for (const step of [current - 1, current, current + 1]) {
        if (step > lastStep && codeAt(secret, step) === code) return step;
    }
    return null;
}

module.exports = { newSecret, codeAt, verify };
