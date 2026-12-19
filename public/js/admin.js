(function () {
    const shell = document.getElementById('admin-shell');
    const toggleBtn = document.getElementById('sidebar-toggle-btn');
    const sidebarScrim = document.getElementById('admin-sidebar-scrim');

    if (localStorage.getItem('staynest_admin_collapsed') === '1' && window.innerWidth > 820) {
        shell?.classList.add('is-collapsed');
    }
    toggleBtn?.setAttribute('aria-expanded', String(window.innerWidth > 820 && !shell?.classList.contains('is-collapsed')));

    const setMobileMenuOpen = (isOpen) => {
        shell?.classList.toggle('mobile-open', isOpen);
        toggleBtn?.setAttribute('aria-expanded', String(isOpen));
        document.body.classList.toggle('admin-menu-open', isOpen);
    };

    toggleBtn?.addEventListener('click', () => {
        if (window.innerWidth <= 820) {
            setMobileMenuOpen(!shell?.classList.contains('mobile-open'));
        } else {
            shell?.classList.toggle('is-collapsed');
            localStorage.setItem('staynest_admin_collapsed', shell?.classList.contains('is-collapsed') ? '1' : '0');
            toggleBtn.setAttribute('aria-expanded', String(!shell?.classList.contains('is-collapsed')));
        }
    });
    sidebarScrim?.addEventListener('click', () => setMobileMenuOpen(false));
    shell?.querySelectorAll('.sidebar-nav .nav-link').forEach((link) => {
        link.addEventListener('click', () => {
            if (window.innerWidth <= 820) setMobileMenuOpen(false);
        });
    });
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && shell?.classList.contains('mobile-open')) {
            setMobileMenuOpen(false);
        }
    });
    window.addEventListener('resize', () => {
        if (window.innerWidth > 820) setMobileMenuOpen(false);
    });

    window.adminToast = function (msg, isError = false) {
        const el = document.getElementById('admin-toast');
        if (!el) return;
        el.textContent = msg;
        el.style.borderLeftColor = isError ? '#EF4444' : '#A8844C';
        el.classList.add('show');
        clearTimeout(el._timer);
        el._timer = setTimeout(() => el.classList.remove('show'), 3200);
    };

    window.adminApi = async function (url, options = {}) {
        const res = await fetch(url, {
            ...options,
            headers: { 'Accept': 'application/json', ...(options.headers || {}) },
        });
        let data;
        try {
            data = await res.json();
        } catch {
            if (res.redirected && res.url.includes('/auth/login')) {
                throw new Error('Your admin session has expired. Sign in again.');
            }
            throw new Error('The server returned an unreadable response. Refresh the page and try again.');
        }
        if (!data || typeof data !== 'object') {
            throw new Error('The server returned an invalid response. Refresh the page and try again.');
        }
        if (!res.ok || data.success === false) {
            throw new Error(data.message || `Request failed (${res.status})`);
        }
        return data;
    };

    window.refreshSidebarCounts = async function () {
        try {
            const data = await window.adminApi('/admin/api/sidebar-counts');
            const c = data.counts || {};
            const setBadge = (id, val) => {
                const el = document.getElementById(id);
                if (!el) return;
                el.textContent = String(val || 0);
                el.style.display = val > 0 ? 'inline-block' : 'none';
            };
            setBadge('badge-pending', c.pendingApprovals);
            setBadge('badge-verifications', c.pendingVerifications);
            setBadge('badge-reports', c.openReports);
            setBadge('badge-suspended', c.suspendedListings);
        } catch (err) {
            window.adminToast(`Could not refresh admin queue counts: ${err.message}`, true);
        }
    };

    // Global Search
    const searchInput = document.getElementById('admin-global-search');
    const searchPopover = document.getElementById('global-search-popover');
    let searchTimer = null;

    searchInput?.addEventListener('input', () => {
        clearTimeout(searchTimer);
        const q = searchInput.value.trim();
        if (!q) {
            searchPopover?.classList.remove('open');
            return;
        }
        searchTimer = setTimeout(async () => {
            try {
                const data = await window.adminApi(`/admin/api/search?q=${encodeURIComponent(q)}`);
                if (!searchPopover) return;
                const blocks = [];
                if (data.listings?.length) {
                    blocks.push('<div style="padding:8px 14px;font-size:11px;font-weight:600;color:#787E8A;background:#FAF8F5;">LISTINGS</div>');
                    data.listings.forEach((l) => {
                        blocks.push(`<a href="/admin/listings/${l.category}/${l._id}" style="display:block;padding:9px 14px;text-decoration:none;color:#15171A;border-bottom:1px solid #EFECE4;">
                            <div style="font-weight:600;font-size:13px;">${escapeHtml(l.title)}</div>
                            <div style="font-size:11.5px;color:#787E8A;">${escapeHtml(l.categoryLabel)} &bull; ${escapeHtml(l.status)} &bull; ${escapeHtml(l.host?.name || '')}</div>
                        </a>`);
                    });
                }
                if (data.hosts?.length) {
                    blocks.push('<div style="padding:8px 14px;font-size:11px;font-weight:600;color:#787E8A;background:#FAF8F5;">HOSTS</div>');
                    data.hosts.forEach((h) => {
                        blocks.push(`<a href="/admin/listings?hostId=${h._id}" style="display:block;padding:9px 14px;text-decoration:none;color:#15171A;border-bottom:1px solid #EFECE4;">
                            <div style="font-weight:600;font-size:13px;">${escapeHtml(h.name)}</div>
                            <div style="font-size:11.5px;color:#787E8A;">${escapeHtml(h.email)}</div>
                        </a>`);
                    });
                }
                if (data.reports?.length) {
                    blocks.push('<div style="padding:8px 14px;font-size:11px;font-weight:600;color:#787E8A;background:#FAF8F5;">REPORTS</div>');
                    data.reports.forEach((r) => {
                        blocks.push(`<a href="/admin/reports" style="display:block;padding:9px 14px;text-decoration:none;color:#15171A;border-bottom:1px solid #EFECE4;">
                            <div style="font-weight:600;font-size:13px;">${escapeHtml(r.listingTitle || r.reasonCategory)}</div>
                            <div style="font-size:11.5px;color:#787E8A;">${escapeHtml(r.status)} &bull; ${escapeHtml(r.severity)}</div>
                        </a>`);
                    });
                }
                searchPopover.innerHTML = blocks.length
                    ? blocks.join('')
                    : '<div style="padding:18px;text-align:center;color:#787E8A;font-size:13px;">No matching records found.</div>';
                searchPopover.classList.add('open');
            } catch (err) {
                if (!searchPopover) return;
                searchPopover.innerHTML = `<div style="padding:14px;color:#B42318;font-size:12px;">${escapeHtml(err.message || 'Search is temporarily unavailable.')}</div>`;
                searchPopover.classList.add('open');
            }
        }, 250);
    });

    // Notifications Popover
    const notifBtn = document.getElementById('admin-notif-btn');
    const notifPopover = document.getElementById('admin-notif-popover');
    const notifDot = document.getElementById('admin-notif-dot');

    async function loadAdminNotifications() {
        try {
            const data = await window.adminApi('/admin/api/notifications');
            if (notifDot) {
                notifDot.classList.toggle('visible', (data.unreadCount || 0) > 0);
            }
            const listEl = document.getElementById('admin-notif-list');
            if (!listEl) return;
            if (!data.notifications || data.notifications.length === 0) {
                listEl.innerHTML = '<div style="padding:20px;text-align:center;color:#787E8A;font-size:13px;">All caught up. No notifications.</div>';
                return;
            }
            listEl.innerHTML = data.notifications
                .map((n) => `<a href="${escapeHtml(n.link || '/admin/pending')}" style="display:block;padding:11px 14px;text-decoration:none;color:#15171A;border-bottom:1px solid #EFECE4;background:${n.read ? '#fff' : '#FCF9F2'};">
                    <div style="font-weight:600;font-size:12.5px;">${escapeHtml(n.title)}</div>
                    <div style="font-size:12px;color:#4D535E;margin-top:2px;">${escapeHtml(n.message)}</div>
                    <div style="font-size:11px;color:#787E8A;margin-top:4px;">${new Date(n.createdAt).toLocaleString()}</div>
                </a>`)
                .join('');
        } catch (err) {
            const listEl = document.getElementById('admin-notif-list');
            if (listEl) {
                listEl.innerHTML = `<div style="padding:18px;text-align:center;color:#B42318;font-size:12px;">${escapeHtml(err.message || 'Notifications are unavailable.')}</div>`;
            }
        }
    }

    notifBtn?.addEventListener('click', (e) => {
        e.stopPropagation();
        notifPopover?.classList.toggle('open');
        if (notifPopover?.classList.contains('open')) loadAdminNotifications();
    });

    document.getElementById('mark-all-notifs-btn')?.addEventListener('click', async () => {
        try {
            await window.adminApi('/admin/api/notifications/read-all', { method: 'POST' });
            loadAdminNotifications();
        } catch (err) {
            window.adminToast(err.message || 'Could not mark notifications as read.', true);
        }
    });

    document.addEventListener('click', (e) => {
        if (searchPopover && !searchPopover.contains(e.target) && e.target !== searchInput) {
            searchPopover.classList.remove('open');
        }
        if (notifPopover && !notifPopover.contains(e.target) && !notifBtn?.contains(e.target)) {
            notifPopover.classList.remove('open');
        }
    });

    window.escapeHtml = function (str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    };

    window.formatDate = function (d) {
        if (!d) return '—';
        return new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
    };

    window.formatStatusBadge = function (status) {
        const s = String(status || 'DRAFT').toUpperCase();
        return `<span class="status-badge status-${escapeHtml(s)}">${escapeHtml(s.replace(/_/g, ' '))}</span>`;
    };

    loadAdminNotifications();
})();
