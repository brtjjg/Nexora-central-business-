// Signs staff out after 3 minutes without activity. Shared across open tabs.
(() => {
    const LIMIT = 3 * 60 * 1000, WARN = 30 * 1000, KEY = 'nx_last_active';
    let memory = Date.now(), leaving = false;
    const read = () => { try { return Number(localStorage.getItem(KEY)) || memory; } catch (e) { return memory; } };
    const write = t => { memory = t; try { t ? localStorage.setItem(KEY, t) : localStorage.removeItem(KEY); } catch (e) {} };

    const banner = document.createElement('div');
    banner.setAttribute('role', 'alert');
    banner.textContent = 'You will be logged out in 30 seconds. Tap anywhere to stay signed in.';
    banner.style.cssText = 'display:none;position:fixed;left:12px;right:12px;bottom:12px;z-index:9999;padding:14px;border-radius:10px;background:#111d38;color:#fff;text-align:center';
    document.body.appendChild(banner);

    async function signOut() {
        leaving = true;
        document.body.style.visibility = 'hidden';
        try { await fetch(`${API_URL}/auth/logout`, { method: 'POST', credentials: 'include' }); } catch (e) {}
        write(0);
        location.replace('index.html');
    }
    function check() {
        if (leaving) return;
        const idle = Date.now() - read();
        if (idle >= LIMIT) return signOut();
        banner.style.display = idle >= LIMIT - WARN ? 'block' : 'none';
    }
    function active() {
        check(); // a tap after the limit must not revive an expired session
        if (!leaving) { write(Date.now()); banner.style.display = 'none'; }
    }
    ['pointerdown', 'pointermove', 'keydown', 'input', 'scroll', 'touchstart'].forEach(e => addEventListener(e, active, { capture: true, passive: true }));
    document.addEventListener('visibilitychange', check);
    setInterval(check, 1000);
    active();
})();
