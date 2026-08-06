/* GramX Collabora UI POC  branding + modern Tracked Changes panel
 *
 * v3: authoritative redline list parsed straight from the engine
 *     (commandvalues .uno:AcceptTrackedChanges), redlinetable* messages keep
 *     the cache current while the open drawer only rebuilds on user action,
 *     per-change Accept/Reject by redline index,
 *     filters + search + JSON export, and a Get_TrackedChanges postMessage
 *     API for the host page (GramX).
 */
(function () {
	'use strict';

	window.brandProductName = 'GramX Docs';
	window.brandProductURL = 'http://localhost:3200/';
	window.enableAccessibility = false;
		window.__GRAMX_POC_BRANDING = 'v49-appbar-docked-drawer';
	window.gramxDebug = true; // set false to silence tracing
	function dbg() {
		if (!window.gramxDebug) return;
		var args = ['[gramx-poc]'];
		for (var i = 0; i < arguments.length; i++) args.push(arguments[i]);
		console.info.apply(console, args);
	}
	console.info('[gramx-poc] branding.js executed', window.__GRAMX_POC_BRANDING);

	/* -------- Custom vs Stock toggle (perf A/B) --------
	 * Stock mode disables branding.css and skips our DOM decorations so you
	 * can compare Collabora defaults vs GramX POC under the same document. */
	var BRANDING_MODE_KEY = 'gx-branding-mode'; // 'custom' | 'stock'
	var brandingToggleEl = null;

	function getBrandingMode() {
		try {
			var m = localStorage.getItem(BRANDING_MODE_KEY);
			if (m === 'stock' || m === 'custom') return m;
		} catch (e) {
			/* ignore */
		}
		return 'custom';
	}

	function isCustomBrandingEnabled() {
		return getBrandingMode() === 'custom';
	}

	function setBrandingStylesheetsEnabled(on) {
		var links = document.querySelectorAll('link[rel="stylesheet"]');
		for (var i = 0; i < links.length; i++) {
			var href = links[i].getAttribute('href') || '';
			if (/branding(\.css|-desktop\.css)/i.test(href)) {
				links[i].disabled = !on;
			}
		}
	}

	function stripCustomDecorations() {
		var seeMore = document.querySelectorAll('.gx-see-more');
		for (var i = 0; i < seeMore.length; i++) seeMore[i].remove();
		var avatars = document.querySelectorAll('.cool-annotation .gx-avatar');
		for (var a = 0; a < avatars.length; a++) avatars[a].remove();
		var cards = document.querySelectorAll(
			'.cool-annotation.gx-redline-card, .cool-annotation.gx-comment-card',
		);
		for (var c = 0; c < cards.length; c++) {
			var card = cards[c];
			card.classList.remove(
				'gx-redline-card',
				'gx-comment-card',
				'gx-expanded',
				'gx-no-stock-avatar',
			);
			var imgs = card.querySelectorAll('img');
			for (var im = 0; im < imgs.length; im++) {
				imgs[im].style.display = '';
				imgs[im].removeAttribute('aria-hidden');
			}
			var meta = card.querySelectorAll('.gx-meta-date');
			for (var m = 0; m < meta.length; m++) meta[m].remove();
			var rl = card.querySelector('.gx-rl-text');
			if (rl && rl.parentNode) {
				var plain = document.createElement('div');
				plain.className = 'cool-annotation-content';
				plain.textContent = rl.textContent || '';
				rl.parentNode.replaceChild(plain, rl);
			}
		}
		if (panelEl) {
			panelEl.classList.add('gx-hidden');
			panelEl.style.display = 'none';
		}
		if (fabEl) {
			fabEl.classList.remove('show');
			fabEl.style.display = 'none';
		}
		var extras = document.querySelectorAll(
			'#gx-review-record, #gx-sidebar-toggle, #gx-sel-ai-root, .gx-ai-ctx-dom',
		);
		for (var e = 0; e < extras.length; e++) {
			extras[e].style.display = 'none';
		}
		releaseAppBarControls();
	}

	/** Hand Collabora's own controls back to .main-nav and hide the app bar.
	 *  Without this, stock mode would lose the Editing dropdown and the user
	 *  list — they live inside our header once adopted. */
	function releaseAppBarControls() {
		var nav = document.querySelector('.main-nav');
		if (nav) {
			var ids = ['viewMode', 'userListHeader'];
			for (var i = 0; i < ids.length; i++) {
				var el = document.getElementById(ids[i]);
				if (el && el.parentNode !== nav) nav.appendChild(el);
			}
		}
		if (appbarEl) appbarEl.style.display = 'none';
		document.documentElement.classList.remove(
			'gx-has-appbar',
			'gx-drawer-open',
		);
	}

	function applyBrandingMode(mode, opts) {
		opts = opts || {};
		if (mode !== 'stock' && mode !== 'custom') mode = 'custom';
		try {
			localStorage.setItem(BRANDING_MODE_KEY, mode);
		} catch (e) {
			/* ignore */
		}
		var custom = mode === 'custom';
		document.documentElement.classList.toggle('gx-stock-mode', !custom);
		document.documentElement.classList.toggle('gx-custom-mode', custom);
		setBrandingStylesheetsEnabled(custom);

		if (!custom) {
			stripCustomDecorations();
		} else {
			if (panelEl) {
				panelEl.style.display = '';
			}
			if (fabEl) {
				fabEl.style.display = '';
				fabEl.classList.add('show');
			}
			var extras = document.querySelectorAll(
				'#gx-review-record, #gx-sidebar-toggle',
			);
			for (var e = 0; e < extras.length; e++) {
				extras[e].style.display = '';
			}
			if (appbarEl) appbarEl.style.display = '';
			if (!opts.skipBootWork && document.body) {
				try {
					ensureAppBar();
					ensureUi();
					renderPanel();
					hookSocket();
					refreshCache();
					ensureReviewRecordButton();
					ensureSidebarToggle();
					adoptAppBarControls();
					getChangesNow();
				} catch (err) {
					dbg('re-enable custom failed', err);
				}
			}
		}
		syncBrandingToggleUi();
		dbg('branding mode:', mode);
	}

	function syncBrandingToggleUi() {
		if (!brandingToggleEl) return;
		var custom = isCustomBrandingEnabled();
		brandingToggleEl.setAttribute('data-mode', custom ? 'custom' : 'stock');
		brandingToggleEl.title = custom
			? 'Custom UI on — click for stock Collabora (perf test)'
			: 'Stock Collabora on — click for GramX custom UI';
		brandingToggleEl.setAttribute(
			'aria-label',
			custom ? 'Custom UI on' : 'Stock UI on',
		);
		brandingToggleEl.innerHTML = custom
			? '<svg class="gx-bt-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="7" x="3" y="3" rx="1"/><rect width="9" height="7" x="3" y="14" rx="1"/><rect width="5" height="7" x="16" y="14" rx="1"/></svg>'
			: '<svg class="gx-bt-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="M10 4v4"/><path d="M2 8h20"/><path d="M6 4v4"/></svg>';
		brandingToggleEl.style.background = custom ? '#111827' : '#374151';
	}

	function ensureBrandingToggle() {
		if (brandingToggleEl && document.body.contains(brandingToggleEl)) {
			syncBrandingToggleUi();
			return;
		}
		brandingToggleEl = document.getElementById('gx-branding-toggle');
		if (!brandingToggleEl) {
			brandingToggleEl = document.createElement('button');
			brandingToggleEl.id = 'gx-branding-toggle';
			brandingToggleEl.type = 'button';
			brandingToggleEl.setAttribute('aria-label', 'Toggle custom branding');
			/* Inline styles so the control works even when branding.css is disabled */
			brandingToggleEl.style.cssText =
				'position:fixed;top:10px;right:12px;z-index:2147483646;' +
				'display:inline-flex;align-items:center;justify-content:center;' +
				'width:26px;height:26px;padding:0;border-radius:6px;border:1px solid #d1d5db;' +
				'background:#111827;color:#fff;' +
				'cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.15);';
			brandingToggleEl.addEventListener('click', function (ev) {
				ev.preventDefault();
				ev.stopPropagation();
				var next = isCustomBrandingEnabled() ? 'stock' : 'custom';
				applyBrandingMode(next);
			});
			(document.body || document.documentElement).appendChild(brandingToggleEl);
		}
		syncBrandingToggleUi();
	}

	window.gramxSetBrandingMode = function (mode) {
		applyBrandingMode(mode === 'stock' ? 'stock' : 'custom');
	};
	window.gramxToggleBranding = function () {
		applyBrandingMode(isCustomBrandingEnabled() ? 'stock' : 'custom');
	};

	/**
	 * Authoritative cache, parsed from the engine's redlines payload.
	 * @type {{id:string, kind:string, type:string, description:string,
	 *         author:string, dateTime:string, comment:string}[]}
	 */
	var cache = [];
	var cacheSource = 'none'; // 'engine' | 'engine-extract' | 'comments' | 'none'
	var cacheSig = ''; // skip re-render when nothing meaningful changed
	var selectedId = null;
	var filterKind = 'all';
	var searchTerm = '';
	var panelEl = null;
	var fabEl = null;
	var refreshTimer = null;
	var decorateTimer = null;
	var groupByAuthor = false;
	var harvest = null; // active text-harvest state machine (fallback path)
	var engineExtractSupported = false; // true once ExtractDocumentStructure replied
	var diag = { hooked: false, lastRequestAt: 0, lastReplyAt: 0 }; // visible diagnostics
	var lastFullPullAt = 0;
	var FULL_PULL_COOLDOWN_MS = 2500;
	var muteRedlinePullUntil = 0; // set while we are applying our own pull
	// While the drawer is open, engine updates must not rebuild the list under
	// the user's cursor — that reset scroll, collapsed cards and lost the
	// selection mid-review. Rebuild only right after a user action; otherwise
	// flag the list as stale and let the user pull the update in.
	var panelRenderAllowedUntil = 0;
	var panelUpdatePending = false;
	var USER_ACTION_RENDER_WINDOW_MS = 4000;
	var relayoutTimer = null;
	// Our own decoration writes used to retrigger the MutationObserver, which
	// re-decorated, which mutated again — margin cards drifted continuously.
	var selfMutationUntil = 0;
	// App bar + docked drawer state.
	var appbarEl = null;
	var appbarRightEl = null;
	var drawerDocked = false;
	var canvasSizeObserver = null;
	var drawerWidth = 340;
	var DRAWER_MIN_W = 280;
	var DRAWER_MAX_W = 560;
	// Decoration is skipped while the user is actively typing — a keystroke
	// mutates the canvas continuously and re-decorating mid-word is both
	// wasted work and the source of the card drift users reported.
	var lastKeyAt = 0;
	var TYPING_QUIET_MS = 350;

	function cacheSignature(list) {
		var parts = [];
		for (var i = 0; i < list.length; i++) {
			var c = list[i];
			parts.push(
				c.id +
					'|' +
					c.kind +
					'|' +
					(c.description || '') +
					'|' +
					(c.author || '') +
					'|' +
					(c.text || ''),
			);
		}
		return parts.join('\n');
	}

	function applyCache(next, source, opts) {
		opts = opts || {};
		var sig = cacheSignature(next);
		var same = sig === cacheSig && source === cacheSource;
		cache = next;
		cacheSource = source;
		cacheSig = sig;
		if (same && !opts.forceRender) return false;
		if (panelRenderAllowed()) renderPanel();
		else markPanelStale();
		if (!opts.skipNotify) notifyHost();
		return true;
	}

	/* ---------------- data helpers ---------------- */

	function kindFromType(type, desc) {
		var t = String(type || '').toLowerCase();
		if (t.indexOf('insert') !== -1) return 'insert';
		if (t.indexOf('delete') !== -1) return 'delete';
		if (t.indexOf('format') !== -1 || t.indexOf('attribute') !== -1)
			return 'format';
		return kindFromDescription(desc);
	}

	function kindFromDescription(desc) {
		var d = (desc || '').toLowerCase();
		if (d.indexOf('insert') === 0 || d.indexOf('insertion') !== -1) return 'insert';
		if (d.indexOf('delete') === 0 || d.indexOf('deletion') !== -1) return 'delete';
		if (d.indexOf('format') !== -1 || d.indexOf('changed') !== -1) return 'format';
		return 'other';
	}

	function formatWhen(iso) {
		if (!iso) return '';
		try {
			var d = new Date(String(iso).replace(/,.*/, ''));
			if (isNaN(d.getTime())) return String(iso);
			return d.toLocaleString(undefined, {
				dateStyle: 'medium',
				timeStyle: 'short',
			});
		} catch (e) {
			return String(iso);
		}
	}

	function relativeWhen(iso) {
		if (!iso) return '';
		var d = new Date(String(iso).replace(/,.*/, ''));
		if (isNaN(d.getTime())) return '';
		var mins = Math.floor((Date.now() - d.getTime()) / 60000);
		if (mins < 0) return '';
		if (mins < 1) return 'just now';
		if (mins < 60) return mins + ' min ago';
		var h = Math.floor(mins / 60);
		if (h < 24) return h + 'h ago';
		return Math.floor(h / 24) + 'd ago';
	}

	function authorColorClass(name) {
		var hash = 0;
		var s = String(name || '');
		for (var i = 0; i < s.length; i++) hash = (hash * 31 + s.charCodeAt(i)) | 0;
		return 'gx-author-' + (Math.abs(hash) % 8);
	}

	function authorInitials(name) {
		var parts = String(name || '').trim().split(/\s+/);
		if (!parts.length || !parts[0]) return '?';
		var ini = parts[0].charAt(0);
		if (parts.length > 1) ini += parts[parts.length - 1].charAt(0);
		return ini.toUpperCase();
	}

	/** Single lowercase letter for margin comment / track-change cards (mockup). */
	function authorAvatarLetter(name) {
		var s = String(name || '').trim();
		if (!s) return '?';
		var ch = s.charAt(0);
		return /[A-Za-z]/.test(ch) ? ch.toLowerCase() : ch;
	}

	function getApp() {
		return typeof window.app !== 'undefined' ? window.app : null;
	}

	function getMap() {
		var a = getApp();
		return a && a.map ? a.map : null;
	}

	function getSocket() {
		var a = getApp();
		if (a && a.socket) return a.socket;
		var map = getMap();
		if (map && map._socket) return map._socket;
		return null;
	}

	/* ---------------- getting ALL tracked changes ---------------- */

	/**
	 * The engine answers `commandvalues command=.uno:AcceptTrackedChanges`
	 * with the FULL redline table: every tracked change in the document,
	 * saved or not, with index, author, type, dateTime and a description
	 * that contains the real edited text (Insert "hello" / Delete "world").
	 */
	function parseRedlinesMessage(text) {
		try {
			var brace = text.indexOf('{');
			if (brace < 0) return false;
			var values = JSON.parse(text.substring(brace));
			if (!values || !values.redlines) return false;
			diag.lastReplyAt = Date.now();
			var wantExtract = !!requestRedlines._pendingExtract;
			requestRedlines._pendingExtract = false;
			// keep any already-harvested text across refreshes (best effort, by id)
			var oldText = {};
			for (var p = 0; p < cache.length; p++)
				if (cache[p].text) oldText[cache[p].id] = cache[p].text;
			var out = [];
			for (var i = 0; i < values.redlines.length; i++) {
				var r = values.redlines[i];
				out.push({
					id: String(r.index),
					kind: kindFromType(r.type, r.description),
					type: r.type || '',
					description: r.description || r.comment || '(no description)',
					author: r.author || 'Unknown',
					dateTime: r.dateTime || '',
					comment: r.comment || '',
					text: oldText[String(r.index)] || '',
				});
			}
			// don't let an empty redline table (DISABLE_REDLINE builds) wipe a
			// list we already built from the extract API — just re-request it
			if (!out.length && cache.length && cacheSource === 'engine-extract') {
				dbg('redlines empty; keeping engine-extract cache, re-requesting');
				setTimeout(requestStructured, 150);
				return true;
			}
			if (!out.length) {
				dbg(
					'redlines empty from kit — if coolwsd set DISABLE_REDLINE, enable ' +
						'per_document.redlining_as_comments=true and restart Collabora',
				);
			}
			applyCache(out, 'engine');
			// Rich-text extract only on explicit Get Changes / first boot —
			// NOT after every redline event (that caused a re-pull loop).
			if (wantExtract) setTimeout(requestStructured, 150);
			return true;
		} catch (e) {
			console.warn('[gramx-poc] redlines parse failed', e);
			return false;
		}
	}

	function requestRedlines(opts) {
		opts = opts || {};
		var sock = getSocket();
		if (!sock || typeof sock.sendMessage !== 'function') {
			dbg('requestRedlines: NO SOCKET or no sendMessage', !!sock);
			return;
		}
		var now = Date.now();
		if (!opts.force && now - lastFullPullAt < FULL_PULL_COOLDOWN_MS) {
			dbg('requestRedlines: skipped (cooldown)');
			return;
		}
		lastFullPullAt = now;
		// Collabora's importChanges on the reply can re-emit redlinetable*
		// events — ignore those for a short window so we don't feedback-loop.
		muteRedlinePullUntil = now + 1500;
		if (opts.withExtract) requestRedlines._pendingExtract = true;
		try {
			sock.sendMessage('commandvalues command=.uno:AcceptTrackedChanges');
			dbg('requestRedlines: sent');
		} catch (e) {
			dbg('requestRedlines: send FAILED', e);
		}
	}

	/**
	 * Official engine API (LOK ExtractDocumentStructure, filter=trackchanges):
	 * returns, per redline, the REAL added/removed text (textChanged) plus
	 * surrounding context (textBefore/textAfter), author, type, dateTime,
	 * comment and page number. Needs a recent Collabora core; on older
	 * engines there is simply no reply and the v6 harvester stays available.
	 */
	function requestStructured() {
		var sock = getSocket();
		if (!sock || typeof sock.sendMessage !== 'function') return;
		try {
			sock.sendMessage(
				'commandvalues command=.uno:ExtractDocumentStructure?filter=trackchanges,contextLen:60,startPageNumber:true',
			);
		} catch (e) {
			/* ignore */
		}
	}

	/** Parse the DocStructure reply and merge texts into the cache by order
	 *  (both follow SwRedlineTable order). */
	function parseDocStructureMessage(text) {
		try {
			var brace = text.indexOf('{');
			if (brace < 0) return false;
			var values = JSON.parse(text.substring(brace));
			var ds = values && values.DocStructure;
			if (!ds) return false;
			var keys = [];
			for (var k in ds)
				if (k.indexOf('TrackChanges.ByIndex.') === 0) keys.push(k);
			if (!keys.length) return false;
			keys.sort(function (a, b) {
				return (
					parseInt(a.slice('TrackChanges.ByIndex.'.length), 10) -
					parseInt(b.slice('TrackChanges.ByIndex.'.length), 10)
				);
			});
			engineExtractSupported = true;
			diag.lastReplyAt = Date.now();
			var next = cache.slice();
			var source = cacheSource === 'none' ? 'engine-extract' : cacheSource;
			if (next.length >= keys.length && next.length) {
				for (var i = 0; i < keys.length && i < next.length; i++) {
					var ch = ds[keys[i]];
					if (!ch) continue;
					if (ch.textChanged) next[i].text = String(ch.textChanged);
					next[i].ctxBefore = String(ch.textBefore || '');
					next[i].ctxAfter = String(ch.textAfter || '');
					if (ch.startPageNumber) next[i].page = ch.startPageNumber;
					if (ch.description && !next[i].description)
						next[i].description = String(ch.description);
				}
			} else {
				dbg('building cache from DocStructure (redlines list was empty/short)');
				next = [];
				for (var b = 0; b < keys.length; b++) {
					var cb = ds[keys[b]];
					if (!cb) continue;
					next.push({
						id: String(b),
						idIsPosition: true,
						kind: kindFromType(cb.type, cb.description),
						type: cb.type || '',
						description: cb.description || '(no description)',
						author: cb.author || 'Unknown',
						dateTime: cb.dateTime || '',
						comment: cb.comment || '',
						text: cb.textChanged ? String(cb.textChanged) : '',
						ctxBefore: String(cb.textBefore || ''),
						ctxAfter: String(cb.textAfter || ''),
						page: cb.startPageNumber || 0,
					});
				}
				source = 'engine-extract';
			}
			applyCache(next, source);
			console.info('[gramx-poc] engine extract merged', keys.length, 'changes');
			return true;
		} catch (e) {
			console.warn('[gramx-poc] DocStructure parse failed', e);
			return false;
		}
	}

	/** Debounced full table pull — used sparingly (never while muted). */
	function scheduleRefresh(delay) {
		if (Date.now() < muteRedlinePullUntil) {
			dbg('scheduleRefresh: muted (avoid pull feedback loop)');
			return;
		}
		if (refreshTimer) clearTimeout(refreshTimer);
		refreshTimer = setTimeout(function () {
			refreshTimer = null;
			if (Date.now() < muteRedlinePullUntil) return;
			requestRedlines({ force: false });
		}, delay || 1200);
	}

	/** Patch our cache from a live redlinetable* kit event (no full pull). */
	function upsertFromRedlineEvent(text) {
		try {
			var prefix = text.indexOf('redlinetablemodified:') === 0
				? 'redlinetablemodified:'
				: text.indexOf('redlinetablechanged:') === 0
					? 'redlinetablechanged:'
					: null;
			if (!prefix) return false;
			var json = JSON.parse(text.substring(prefix.length).trim());
			var r = json && (json.redline || json);
			if (!r || r.index == null) return false;
			var action = String(json.action || r.action || 'Modify');
			var id = String(r.index);
			var next = cache.slice();
			var idx = -1;
			for (var i = 0; i < next.length; i++)
				if (next[i].id === id) {
					idx = i;
					break;
				}
			if (action === 'Remove' || action === 'RedlinedDeletion') {
				if (idx >= 0) next.splice(idx, 1);
			} else {
				var row = {
					id: id,
					kind: kindFromType(r.type, r.description),
					type: r.type || '',
					description: r.description || r.comment || '(no description)',
					author: r.author || 'Unknown',
					dateTime: r.dateTime || '',
					comment: r.comment || '',
					text: (idx >= 0 && next[idx].text) || '',
				};
				if (idx >= 0) next[idx] = row;
				else next.push(row);
			}
			applyCache(next, cacheSource === 'none' ? 'engine' : cacheSource, {
				skipEnrich: true,
			});
			return true;
		} catch (e) {
			return false;
		}
	}

	/** Fallback: mine the comment-list section (holds every redline the
	 *  server sent for the margin cards). */
	function collectFromCommentList() {
		var a = getApp();
		if (!a || !a.sectionContainer) {
			dbg('collectFromCommentList: no app.sectionContainer');
			return null;
		}
		var name =
			(a.CSections && a.CSections.CommentList && a.CSections.CommentList.name) ||
			'comment list';
		var section = a.sectionContainer.getSectionWithName(name);
		if (!section) dbg('collectFromCommentList: section "' + name + '" not found');
		if (!section || !section.sectionProperties || !section.sectionProperties.commentList) return null;
		var list = section.sectionProperties.commentList;
		var out = [];
		for (var i = 0; i < list.length; i++) {
			var data = list[i].sectionProperties && list[i].sectionProperties.data;
			if (!data || !data.trackchange) continue;
			out.push({
				id: String(
					data.index != null
						? data.index
						: String(data.id || '')
								.replace(/^change-/i, '')
								.replace(/\D.*$/, '') || i,
				),
				kind: kindFromDescription(data.description || data.type || ''),
				type: data.type || '',
				description: data.description || data.text || '(no description)',
				author: data.author || 'Unknown',
				dateTime: data.dateTime || '',
				comment: '',
			});
		}
		return out;
	}

	function refreshCache(force) {
		// engine payload is authoritative; comments are only a fallback
		if (
			(cacheSource === 'engine' || cacheSource === 'engine-extract') &&
			!force
		)
			return;
		var fromComments = collectFromCommentList();
		// Never promote an empty comment list — that wiped a good cache and
		// made Manage Changes look empty while redlines were still in the doc.
		if (!fromComments || !fromComments.length) return;
		if (
			cacheSource === 'none' ||
			cacheSource === 'comments' ||
			(force && fromComments.length > cache.length)
		) {
			applyCache(fromComments, 'comments');
		}
	}

	/** One button to rule them all: re-hook, re-request via every path,
	 *  and surface what happened in the status line. */
	function getChangesNow() {
		dbg('getChangesNow: start; app?', !!getApp(), 'socket?', !!getSocket());
		allowPanelRender();
		hookSocket();
		diag.lastRequestAt = Date.now();
		requestRedlines({ force: true, withExtract: true });
		setTimeout(function () {
			// no engine reply seen? mine the margin-card data directly
			if (!diag.lastReplyAt || diag.lastReplyAt < diag.lastRequestAt)
				refreshCache(true);
			renderStatus();
		}, 1200);
		setTimeout(renderStatus, 2600);
		renderStatus();
	}
	window.gramxGetChangesNow = getChangesNow;

	function renderStatus() {
		var el = document.getElementById('gx-status');
		if (!el) return;
		var ver = window.__GRAMX_POC_BRANDING + ' · ';
		var reply =
			diag.lastReplyAt
				? Math.round((Date.now() - diag.lastReplyAt) / 1000) + 's ago'
				: 'never';
		el.innerHTML =
			ver +
			'<span class="' + (diag.hooked ? 'ok' : 'bad') + '">socket ' +
			(diag.hooked ? 'hooked' : 'NOT hooked') + '</span> &middot; reply: ' +
			reply + ' &middot; source: ' + cacheSource +
			' &middot; extractAPI: ' + (engineExtractSupported ? 'yes' : 'no');
	}

	/* ---------------- host (GramX) postMessage API ---------------- */

	function hostReply(msgId, values) {
		try {
			if (window.parent && window.parent !== window) {
				window.parent.postMessage(
					JSON.stringify({
						MessageId: msgId,
						SendTime: Date.now(),
						Values: values,
					}),
					'*',
				);
			}
		} catch (e) {
			/* ignore */
		}
	}

	function notifyHost() {
		hostReply('Tracked_Changes_Updated', {
			source: cacheSource,
			count: cache.length,
			redlines: cache,
		});
	}

	window.addEventListener('message', function (ev) {
		var msg = ev.data;
		try {
			if (typeof msg === 'string') msg = JSON.parse(msg);
		} catch (e) {
			return;
		}
		if (!msg || !msg.MessageId) return;
		if (msg.MessageId === 'Get_TrackedChanges') {
			requestRedlines();
			if (msg.Values && msg.Values.withText) setTimeout(startHarvest, 350);
			hostReply('Get_TrackedChanges_Resp', {
				source: cacheSource,
				count: cache.length,
				redlines: cache,
			});
		} else if (msg.MessageId === 'Accept_TrackedChange' && msg.Values) {
			acceptById(String(msg.Values.id), msg.Values.reject === true);
		}
	});

	/** Console/host convenience: returns the full current list. */
	window.gramxGetTrackedChanges = function () {
		requestRedlines();
		return cache.slice();
	};

	/* ---------------- uno helpers ---------------- */

	function uno(cmd, args) {
		var map = getMap();
		var sock = getSocket();
		try {
			if (map && typeof map.sendUnoCommand === 'function') {
				map.sendUnoCommand(cmd, args);
				return;
			}
		} catch (e) {
			/* fall through */
		}
		if (sock) {
			try {
				sock.sendMessage('uno ' + cmd + (args ? ' ' + JSON.stringify(args) : ''));
			} catch (e2) {
				/* ignore */
			}
		}
	}

	/* ---------------- real edited text harvest ----------------
	 *
	 * The engine's redline table has NO text content (only index, author,
	 * type, comment, dateTime, textRange). To get the actual inserted or
	 * deleted text we walk the document: .uno:NextTrackedChange selects each
	 * change's range, then `gettextselection` returns the selected content
	 * (same mechanism Collabora's clipboard uses). Both the redline table and
	 * NextTrackedChange follow document order, so replies map 1:1 to rows.
	 *
	 * Caveats: moves the user's cursor/selection while running (fast), and
	 * deleted text is only selectable while Show-Changes is ON.
	 */

	function stripHtml(html) {
		try {
			var div = document.createElement('div');
			div.innerHTML = String(html || '');
			return (div.textContent || '').trim();
		} catch (e) {
			return String(html || '');
		}
	}

	function startHarvest() {
		if (harvest || !cache.length) return;
		harvest = { i: 0, n: Math.min(cache.length, 80), results: [], timeout: null };
		setHarvestBusy(true);
		uno('.uno:GoToStartOfDoc');
		setTimeout(harvestStep, 250);
	}

	function harvestStep() {
		if (!harvest) return;
		if (harvest.i >= harvest.n) {
			finishHarvest();
			return;
		}
		uno('.uno:NextTrackedChange');
		setTimeout(function () {
			if (!harvest) return;
			var sock = getSocket();
			try {
				sock.sendMessage('gettextselection mimetype=text/plain;charset=utf-8');
			} catch (e) {
				/* ignore */
			}
			// engine sends textselectioncontent: -> onHarvestText(); if the
			// selection was empty/unavailable, move on after a grace period
			harvest.timeout = setTimeout(function () {
				onHarvestText('');
			}, 900);
		}, 170);
	}

	function onHarvestText(plain) {
		if (!harvest) return;
		if (harvest.timeout) clearTimeout(harvest.timeout);
		harvest.results.push(String(plain || '').trim());
		harvest.i++;
		setTimeout(harvestStep, 70);
	}

	function finishHarvest() {
		var results = harvest ? harvest.results : [];
		harvest = null;
		setHarvestBusy(false);
		for (var i = 0; i < results.length && i < cache.length; i++) {
			if (results[i]) cache[i].text = results[i];
		}
		allowPanelRender();
		renderPanel();
		notifyHost();
		console.info('[gramx-poc] harvested text for', results.length, 'changes');
	}

	function setHarvestBusy(busy) {
		var btns = document.querySelectorAll('#gx-fetch-text, #gx-modal-fetch-text');
		for (var i = 0; i < btns.length; i++) {
			btns[i].classList.toggle('busy', busy);
			btns[i].textContent = busy ? '…' : 'Aa';
			btns[i].disabled = busy;
		}
	}

	/** Console/host convenience: fetch texts then read gramxGetTrackedChanges(). */
	window.gramxFetchChangeTexts = function () {
		requestRedlines();
		setTimeout(startHarvest, 350);
	};

	/** Diagnostic: is the engine extract API available in this image?
	 *  Run gramxProbeExtract() in the console; verdict is logged in ~3s. */
	window.gramxProbeExtract = function () {
		var before = engineExtractSupported;
		console.info('[gramx-poc] probing .uno:ExtractDocumentStructure?filter=trackchanges ...');
		requestStructured();
		setTimeout(function () {
			if (engineExtractSupported)
				console.info(
					'[gramx-poc] PROBE OK: engine extract API supported' +
					(before ? ' (was already confirmed)' : ''),
				);
			else
				console.warn(
					'[gramx-poc] PROBE FAILED: no DocStructure reply in 3s. ' +
					'Your collabora/code image is probably older than the API. ' +
					'Fix: docker pull collabora/code:latest && docker compose build --pull collabora && docker compose up -d. ' +
					'(Also check Help > About shows 26.04+.) The Aa harvester fallback keeps working meanwhile.',
				);
		}, 3000);
		return 'probing... check console in 3s';
	};

	/** Normalize margin-card / cache ids to a numeric redline index. */
	function normalizeRedlineIndex(id) {
		var s = String(id == null ? '' : id).trim();
		if (!s) return NaN;
		if (/^change-/i.test(s)) s = s.slice(7);
		var idx = parseInt(s, 10);
		return isNaN(idx) ? NaN : idx;
	}

	/** Accept or reject one specific change by redline index (not cursor). */
	function acceptById(id, reject) {
		var idx = normalizeRedlineIndex(id);
		if (isNaN(idx)) {
			dbg('acceptById: invalid id', id);
			return;
		}
		var map = getMap();
		var changeId = 'change-' + idx;
		var fired = false;
		if (map && typeof map.fire === 'function') {
			try {
				map.fire(reject ? 'RedlineReject' : 'RedlineAccept', { id: changeId });
				fired = true;
			} catch (e) {
				dbg('acceptById: map.fire failed', e);
			}
		}
		if (!fired) {
			var key = reject ? 'RejectTrackedChange' : 'AcceptTrackedChange';
			var args = {};
			args[key] = { type: 'unsigned short', value: String(idx) };
			uno('.uno:' + key, args);
		}
		allowPanelRender();
		muteRedlinePullUntil = 0;
		scheduleRefresh(350);
	}

	/* ---------------- panel UI ---------------- */

	function ensureUi() {
		ensureBrandingToggle();
		if (!isCustomBrandingEnabled()) return;
		if (document.getElementById('gramx-changes-root')) {
			panelEl = document.getElementById('gramx-changes-root');
			dockDrawer();
			syncFabBadge();
			return;
		}
		// CSP blocks element.style / style= attributes — classes only (branding.css).
		// The drawer is docked into the document flex row (see dockDrawer), so
		// there is no floating FAB any more — the app bar Changes button owns
		// open/close. fabEl stays null and every use of it is null-guarded.
		var host = document.documentElement;

		panelEl = document.createElement('div');
		panelEl.id = 'gramx-changes-root';
		panelEl.className = 'gx-hidden';
		panelEl.setAttribute('role', 'complementary');
		panelEl.setAttribute('aria-label', 'Tracked changes');
		panelEl.innerHTML =
			'<div class="gx-grip" id="gx-grip" role="separator" aria-orientation="vertical" ' +
			'aria-label="Resize tracked changes drawer" tabindex="0"></div>' +
			'<div class="gx-header">' +
			'<div class="gx-titles"><h2>Tracked changes</h2>' +
			'<span class="gx-subtitle" id="gx-subtitle">Review inserts, deletes &amp; formats</span></div>' +
			'<div class="gx-header-actions">' +
			'<span class="gx-count" id="gx-count">0</span>' +
			'<button type="button" id="gx-get-changes" class="gx-iconbtn gx-refresh-btn" title="Refresh changes" aria-label="Refresh changes">' +
			'<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
			'<path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/>' +
			'</svg></button>' +
			'<button type="button" id="gx-collapse" class="gx-iconbtn" title="Close panel" aria-label="Close panel">' +
			'<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">' +
			'<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>' +
			'</svg></button>' +
			'</div>' +
			'</div>' +
			'<div class="gx-tools">' +
			'<div class="gx-summary" id="gx-summary"></div>' +
			'<div class="gx-chips" id="gx-chips">' +
			'<button type="button" class="gx-chip active" data-kind="all" title="All changes">All</button>' +
			'<button type="button" class="gx-chip" data-kind="insert" title="Inserted changes">Add</button>' +
			'<button type="button" class="gx-chip" data-kind="delete" title="Deleted changes">Del</button>' +
			'<button type="button" class="gx-chip" data-kind="format" title="Formatted changes">Fmt</button>' +
			'</div>' +
			'<input type="search" class="gx-search" id="gx-search" ' +
			'placeholder="Search changes, authors…" aria-label="Search tracked changes">' +
			'</div>' +
			'<div class="gx-body" id="gx-body"><div class="gx-empty">Loading changes…</div></div>' +
			'<div class="gx-actions">' +
			'<div class="gx-actions-main">' +
			'<button type="button" id="gx-accept-all" class="primary">Accept all</button>' +
			'<button type="button" id="gx-reject-all" class="danger">Reject all</button>' +
			'</div>' +
			'<div class="gx-actions-nav">' +
			'<button type="button" id="gx-prev" title="Previous change" aria-label="Previous change">&#8593;</button>' +
			'<button type="button" id="gx-next" title="Next change" aria-label="Next change">&#8595;</button>' +
			'</div>' +
			'</div>';
		host.appendChild(panelEl);
		dockDrawer();
		hookDrawerGrip();

		document.getElementById('gx-collapse').addEventListener('click', function () {
			closeChangesPanel();
		});
		document.getElementById('gx-accept-all').addEventListener('click', function () {
			uno('.uno:AcceptAllTrackedChanges');
			allowPanelRender();
			scheduleRefresh(600);
		});
		document.getElementById('gx-reject-all').addEventListener('click', function () {
			uno('.uno:RejectAllTrackedChanges');
			allowPanelRender();
			scheduleRefresh(600);
		});
		document.getElementById('gx-prev').addEventListener('click', function () {
			uno('.uno:PreviousTrackedChange');
		});
		document.getElementById('gx-next').addEventListener('click', function () {
			uno('.uno:NextTrackedChange');
		});
		document.getElementById('gx-get-changes').addEventListener('click', getChangesNow);

		// Filter chips and search drive visibleCache(); both are user actions,
		// so the render window is opened explicitly.
		document.getElementById('gx-chips').addEventListener('click', function (ev) {
			var chip = ev.target.closest ? ev.target.closest('.gx-chip') : null;
			if (!chip) return;
			filterKind = chip.getAttribute('data-kind') || 'all';
			var all = this.querySelectorAll('.gx-chip');
			for (var i = 0; i < all.length; i++)
				all[i].classList.toggle('active', all[i] === chip);
			allowPanelRender();
			renderPanel();
		});
		var search = document.getElementById('gx-search');
		var searchTimer = null;
		search.addEventListener('input', function () {
			var value = this.value.trim().toLowerCase();
			if (searchTimer) clearTimeout(searchTimer);
			searchTimer = setTimeout(function () {
				searchTimer = null;
				searchTerm = value;
				allowPanelRender();
				renderPanel();
			}, 150);
		});
	}

	/* ---------------- docking ----------------
	 *
	 * #main-document-content is a flex row holding #document-container and
	 * #sidebar-dock-wrapper. Putting the drawer in that row makes it a real
	 * docked panel: the canvas shrinks instead of being covered. Collabora
	 * does not watch its container, so every width change needs an explicit
	 * invalidateSize() or the tiles keep the old geometry.
	 */
	function dockDrawer() {
		if (!panelEl) return;
		var row = document.getElementById('main-document-content');
		if (!row) {
			drawerDocked = false;
			return;
		}
		if (panelEl.parentNode !== row) row.appendChild(panelEl);
		if (!drawerDocked) {
			drawerDocked = true;
			applyDrawerWidth();
		}
		watchCanvasSize();
	}

	function applyDrawerWidth() {
		if (!panelEl) return;
		var w = Math.max(DRAWER_MIN_W, Math.min(DRAWER_MAX_W, drawerWidth));
		drawerWidth = w;
		// CSP forbids style attributes on elements we inject, but custom
		// properties set via setProperty on the root element are fine.
		document.documentElement.style.setProperty('--gx-drawer-w', w + 'px');
	}

	/** Release the inline width Collabora pinned on #map.
	 *
	 * #map is absolutely positioned with an inline pixel width that Collabora
	 * writes itself, and it only recomputes that on its own triggers — a
	 * container that changed width underneath it is not one of them, so
	 * invalidateSize() alone just re-reads the same stale value. Clearing the
	 * inline width lets the absolute box snap to #document-container; Collabora
	 * then measures the real size and writes the correct pixel value back.
	 *
	 * This has to go through CSSOM: the page CSP blocks style attributes and
	 * inline <style> elements, so a stylesheet override is not available for an
	 * element Collabora keeps rewriting.
	 */
	function releaseMapWidth() {
		var mapEl = document.getElementById('map');
		if (mapEl) mapEl.style.setProperty('width', 'auto', 'important');
	}

	/** Nudge the canvas after we change the drawer width. */
	function relayoutCanvas() {
		if (relayoutTimer) clearTimeout(relayoutTimer);
		relayoutTimer = setTimeout(function () {
			relayoutTimer = null;
			try {
				releaseMapWidth();
				// watchCanvasSize() below does the actual invalidateSize once the
				// container has settled at its new width. Without a
				// ResizeObserver, fall back to Collabora's own resize path.
				if (!canvasSizeObserver) window.dispatchEvent(new Event('resize'));
			} catch (e) {
				dbg('relayout failed', e);
			}
		}, 60);
	}

	/* Timing the invalidateSize by hand did not hold up: a single call ran
	 * before the container settled, and a fixed second pass still left the tile
	 * layer a step behind on close, because Collabora writes its own pixel
	 * width back asynchronously. Watch the container instead and react when it
	 * has actually changed — this also covers window resizes and the property
	 * deck opening, which the manual path never handled. */
	function watchCanvasSize() {
		if (canvasSizeObserver || typeof ResizeObserver === 'undefined') return;
		var container = document.getElementById('document-container');
		if (!container) return;
		var lastWidth = -1;
		canvasSizeObserver = new ResizeObserver(function (entries) {
			var width = Math.round(entries[0].contentRect.width);
			if (width === lastWidth || !width) return;
			lastWidth = width;
			releaseMapWidth();
			var map = getMap();
			if (!map || typeof map.invalidateSize !== 'function') return;
			var mapEl = document.getElementById('map');
			try {
				// Read the box back to force the width release through layout,
				// then re-measure synchronously. Doing this on a rAF instead
				// would be cheaper, but rAF does not run in a hidden or
				// backgrounded tab — the canvas would then stay sized for the
				// old drawer width until the tab was looked at again. One
				// forced layout per drawer/window resize is a fair price.
				if (mapEl) mapEl.getBoundingClientRect();
				map.invalidateSize();
			} catch (e) {
				dbg('invalidateSize failed', e);
			}
			// Collabora writes its own pixel width back asynchronously; pick
			// that up too, when the tab is actually rendering.
			requestAnimationFrame(function () {
				try {
					map.invalidateSize();
				} catch (e2) {
					dbg('invalidateSize retry failed', e2);
				}
			});
		});
		canvasSizeObserver.observe(container);
	}

	function hookDrawerGrip() {
		var grip = document.getElementById('gx-grip');
		if (!grip || grip.__gxHooked) return;
		grip.__gxHooked = true;
		var startX = 0;
		var startW = 0;
		var dragging = false;

		function onMove(ev) {
			if (!dragging) return;
			// Drawer is on the right edge: dragging left widens it.
			drawerWidth = startW + (startX - ev.clientX);
			applyDrawerWidth();
		}
		function onUp() {
			if (!dragging) return;
			dragging = false;
			document.documentElement.classList.remove('gx-resizing');
			window.removeEventListener('pointermove', onMove);
			window.removeEventListener('pointerup', onUp);
			relayoutCanvas();
		}
		grip.addEventListener('pointerdown', function (ev) {
			ev.preventDefault();
			dragging = true;
			startX = ev.clientX;
			startW = drawerWidth;
			document.documentElement.classList.add('gx-resizing');
			window.addEventListener('pointermove', onMove);
			window.addEventListener('pointerup', onUp);
		});
		grip.addEventListener('keydown', function (ev) {
			var step = ev.shiftKey ? 48 : 16;
			if (ev.key === 'ArrowLeft') drawerWidth += step;
			else if (ev.key === 'ArrowRight') drawerWidth -= step;
			else return;
			ev.preventDefault();
			applyDrawerWidth();
			relayoutCanvas();
		});
	}

	function openChangesPanel() {
		ensureUi();
		if (!panelEl) return;
		dockDrawer();
		panelEl.classList.remove('gx-hidden');
		document.documentElement.classList.add('gx-drawer-open');
		if (fabEl) fabEl.classList.remove('show');
		relayoutCanvas();
		syncAppBar();
		renderPanel();
		hookSocket();
		if (!cache.length) {
			allowPanelRender();
			getChangesNow();
		} else {
			// Sync in background — do not rebuild the open list (no flicker).
			requestRedlines({ force: true });
		}
	}
	window.gramxOpenChanges = openChangesPanel;

	function closeChangesPanel() {
		if (panelEl) panelEl.classList.add('gx-hidden');
		document.documentElement.classList.remove('gx-drawer-open');
		if (fabEl) fabEl.classList.add('show');
		relayoutCanvas();
		syncAppBar();
	}
	window.gramxCloseChanges = closeChangesPanel;

	function syncFabBadge() {
		syncChangesCount();
		var badge = document.getElementById('gx-fab-badge');
		if (!badge) return;
		badge.textContent = String(cache.length);
		badge.classList.toggle('gx-has', cache.length > 0);
	}

	function panelIsOpen() {
		return !!panelEl && !panelEl.classList.contains('gx-hidden');
	}

	/** Call before any render that the user asked for (open, refresh, accept). */
	function allowPanelRender() {
		panelRenderAllowedUntil = Date.now() + USER_ACTION_RENDER_WINDOW_MS;
	}

	function panelRenderAllowed() {
		return !panelIsOpen() || Date.now() < panelRenderAllowedUntil;
	}

	/** Update the counts only, and offer the new data behind the refresh button. */
	function markPanelStale() {
		panelUpdatePending = true;
		syncFabBadge();
		renderSummary();
		var count = document.getElementById('gx-count');
		if (count) {
			count.textContent = String(cache.length);
			count.title = 'source: ' + cacheSource;
		}
		var btn = document.getElementById('gx-get-changes');
		if (btn) {
			btn.classList.add('gx-stale');
			btn.title = 'Document changed — click to reload the list';
		}
	}

	function clearPanelStale() {
		panelUpdatePending = false;
		var btn = document.getElementById('gx-get-changes');
		if (btn) {
			btn.classList.remove('gx-stale');
			btn.title = 'Refresh changes';
		}
	}

	/** Bulk accept/reject every change of one author (descending index so
	 *  earlier indices stay valid while the engine removes rows). */
	function bulkByAuthor(author, reject) {
		allowPanelRender();
		var ids = [];
		for (var i = 0; i < cache.length; i++)
			if (cache[i].author === author) ids.push(parseInt(cache[i].id, 10));
		ids.sort(function (a, b) { return b - a; });
		for (var j = 0; j < ids.length; j++) acceptById(String(ids[j]), reject);
		scheduleRefresh(700);
	}

	function countsSummary(list) {
		var c = { insert: 0, delete: 0, format: 0, other: 0 };
		for (var i = 0; i < list.length; i++) c[list[i].kind] = (c[list[i].kind] || 0) + 1;
		return c;
	}

	function renderSummary() {
		var el = document.getElementById('gx-summary');
		var sub = document.getElementById('gx-subtitle');
		var c = countsSummary(cache);
		var fmt = c.format + c.other;
		// The empty case still has to fall through to the chip update below —
		// returning early here left "All (3)" on the chips after Accept all had
		// emptied the list.
		if (!cache.length) {
			if (el) el.innerHTML = '';
			if (sub) sub.textContent = 'Review inserts, deletes & formats';
		} else {
			var authors = {};
			for (var i = 0; i < cache.length; i++) authors[cache[i].author] = 1;
			var nAuthors = Object.keys(authors).length;
			if (el) {
				el.innerHTML =
					'<span class="gx-sum ins">' + c.insert + ' inserted</span>' +
					'<span class="gx-sum del">' + c['delete'] + ' deleted</span>' +
					'<span class="gx-sum fmt">' + fmt + ' formatted</span>';
			}
			if (sub)
				sub.textContent =
					cache.length + ' change' + (cache.length === 1 ? '' : 's') +
					' · ' + nAuthors + ' author' + (nAuthors === 1 ? '' : 's');
		}
		// live counts on filter chips (if present)
		var chips = panelEl ? panelEl.querySelectorAll('#gx-chips .gx-chip[data-kind]') : [];
		for (var j = 0; j < chips.length; j++) {
			var k = chips[j].getAttribute('data-kind');
			if (k === 'all') chips[j].textContent = 'All (' + cache.length + ')';
			else if (k === 'insert') chips[j].textContent = 'Add (' + c.insert + ')';
			else if (k === 'delete') chips[j].textContent = 'Del (' + c['delete'] + ')';
			else if (k === 'format') chips[j].textContent = 'Fmt (' + fmt + ')';
		}
	}

	function exportJson() {
		try {
			var payload = JSON.stringify(
				{ exportedAt: new Date().toISOString(), source: cacheSource, redlines: cache },
				null,
				2,
			);
			var blob = new Blob([payload], { type: 'application/json' });
			var a = document.createElement('a');
			a.href = URL.createObjectURL(blob);
			a.download = 'tracked-changes.json';
			document.body.appendChild(a);
			a.click();
			a.remove();
		} catch (e) {
			console.warn('[gramx-poc] export failed, dumping to console instead', e);
			console.log(JSON.stringify(cache, null, 2));
		}
	}

	function visibleCache() {
		var out = [];
		for (var i = 0; i < cache.length; i++) {
			var c = cache[i];
			if (filterKind !== 'all' && c.kind !== filterKind) continue;
			if (searchTerm) {
				var hay = (c.description + ' ' + c.author + ' ' + c.comment).toLowerCase();
				if (hay.indexOf(searchTerm) === -1) continue;
			}
			out.push(c);
		}
		return out;
	}

	function kindIcon(kind) {
		if (kind === 'insert') return '&#65291;'; // ＋
		if (kind === 'delete') return '&#8722;'; // −
		if (kind === 'format') return 'Aa';
		return '&#8226;';
	}

	/** Day bucket label for the timeline: Today / Yesterday / "Mar 3, 2026". */
	function dayLabel(iso) {
		var d = new Date(String(iso || '').replace(/,.*/, ''));
		if (isNaN(d.getTime())) return 'Earlier';
		var now = new Date();
		var today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
		var that = new Date(d.getFullYear(), d.getMonth(), d.getDate());
		var diffDays = Math.round((today - that) / 86400000);
		if (diffDays <= 0) return 'Today';
		if (diffDays === 1) return 'Yesterday';
		try {
			return d.toLocaleDateString(undefined, {
				month: 'short',
				day: 'numeric',
				year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric',
			});
		} catch (e) {
			return 'Earlier';
		}
	}

	function cardHtml(c) {
		var active = selectedId === c.id ? ' active' : '';
		var rel = relativeWhen(c.dateTime);
		var bodyText = c.text
			? '<p class="gx-desc gx-clamp"><span class="gx-quote ' + c.kind + '">&#8220;' +
				escapeHtml(c.text) +
				'&#8221;</span></p>'
			: '<p class="gx-desc gx-clamp">' + escapeHtml(c.description) + '</p>';
		return (
			'<div class="gx-card gx-k-' + c.kind + active + '" data-id="' + escapeHtml(c.id) + '">' +
			'<div class="gx-card-top">' +
			'<span class="gx-kind">' + c.kind + '</span>' +
			'<span class="gx-card-btns">' +
			'<button type="button" class="gx-mini ok" data-act="accept" title="Accept this change">&#10003;</button>' +
			'<button type="button" class="gx-mini no" data-act="reject" title="Reject this change">&#10005;</button>' +
			'</span></div>' +
			bodyText +
			'<button type="button" class="gx-see-more gx-see-more-hidden" data-see-more="1">See more</button>' +
			(c.comment
				? '<p class="gx-comment">&#128172; ' + escapeHtml(c.comment) + '</p>'
				: '') +
			'<div class="gx-meta">' +
			'<span class="gx-avatar gx-avatar-plain">' +
			escapeHtml(authorInitials(c.author)) + '</span>' +
			escapeHtml(c.author) +
			' &nbsp;&middot;&nbsp; ' +
			'<span title="' + escapeHtml(formatWhen(c.dateTime)) + '">' +
			escapeHtml(rel || formatWhen(c.dateTime)) +
			'</span>' +
			'</div></div>'
		);
	}

	function renderPanel() {
		ensureUi();
		var body = document.getElementById('gx-body');
		var count = document.getElementById('gx-count');
		if (!body || !count) return;
		clearPanelStale();
		// Rebuilding innerHTML drops scroll offset and expanded cards; restore both.
		var keepScroll = body.scrollTop;
		var expandedIds = {};
		var wasExpanded = body.querySelectorAll('.gx-card.gx-expanded');
		for (var x = 0; x < wasExpanded.length; x++) {
			expandedIds[wasExpanded[x].getAttribute('data-id')] = true;
		}
		count.textContent = String(cache.length);
		count.title = 'source: ' + cacheSource;
		syncFabBadge();
		renderSummary();
		renderStatus();
		var list = visibleCache();
		if (!list.length) {
			body.innerHTML =
				'<div class="gx-empty-state">' +
				'<svg viewBox="0 0 24 24" width="44" height="44" aria-hidden="true">' +
				'<path fill="currentColor" d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6zm4 18H6V4h7v5h5v11z"/>' +
				'<path fill="currentColor" d="M8 12h8v1.5H8zM8 15h8v1.5H8z" opacity=".55"/>' +
				'</svg>' +
				'<p class="gx-empty-title">' +
				(cache.length ? 'Nothing matches' : 'No tracked changes yet') +
				'</p>' +
				'<p class="gx-empty-sub">' +
				(cache.length
					? 'Try a different filter or clear the search.'
					: 'Turn on <b>Record</b> in the Review tab and start editing — every insert, delete and format change will show up here live.') +
				'</p></div>';
			return;
		}
		var html = '';
		if (groupByAuthor) {
			// stable per-author buckets, in first-seen order
			var order = [];
			var groups = {};
			for (var g = 0; g < list.length; g++) {
				var au = list[g].author;
				if (!groups[au]) { groups[au] = []; order.push(au); }
				groups[au].push(list[g]);
			}
			for (var o = 0; o < order.length; o++) {
				var name = order[o];
				html +=
					'<div class="gx-group-header" data-author="' + escapeHtml(name) + '">' +
					'<span class="gx-avatar ' + authorColorClass(name) + '">' +
					escapeHtml(authorInitials(name)) + '</span>' +
					'<span class="gx-group-name">' + escapeHtml(name) + '</span>' +
					'<span class="gx-group-count">' + groups[name].length + '</span>' +
					'<button type="button" class="gx-mini ok" data-gact="accept" title="Accept all by ' +
					escapeHtml(name) + '">&#10003;&#10003;</button>' +
					'<button type="button" class="gx-mini no" data-gact="reject" title="Reject all by ' +
					escapeHtml(name) + '">&#10005;&#10005;</button>' +
					'</div>';
				for (var q = 0; q < groups[name].length; q++) html += cardHtml(groups[name][q]);
			}
		} else {
			// timeline: bucket by day (Today / Yesterday / date)
			var lastDay = null;
			for (var i = 0; i < list.length; i++) {
				var day = dayLabel(list[i].dateTime);
				if (day !== lastDay) {
					lastDay = day;
					html +=
						'<div class="gx-day"><span class="gx-day-line"></span>' +
						'<span class="gx-day-label">' + escapeHtml(day) + '</span>' +
						'<span class="gx-day-line"></span></div>';
				}
				html += cardHtml(list[i]);
			}
		}
		body.innerHTML = html;
		bindOutsideCollapse();
		bindPanelCardActions(body);
		var cards = body.querySelectorAll('.gx-card');
		for (var j = 0; j < cards.length; j++) {
			if (expandedIds[cards[j].getAttribute('data-id')]) {
				cards[j].classList.add('gx-expanded');
			}
			cards[j].addEventListener('click', onCardClick);
			(function (card) {
				requestAnimationFrame(function () {
					requestAnimationFrame(function () {
						var desc = card.querySelector('.gx-desc.gx-clamp');
						var btn = card.querySelector('.gx-see-more');
						if (!btn) return;
						if (!desc) {
							btn.classList.add('gx-see-more-hidden');
							return;
						}
						var needs =
							card.classList.contains('gx-expanded') ||
							desc.scrollHeight > desc.clientHeight + 4;
						if (needs) btn.classList.remove('gx-see-more-hidden');
						else btn.classList.add('gx-see-more-hidden');
					});
				});
			})(cards[j]);
		}
		var headers = body.querySelectorAll('.gx-group-header');
		for (var h = 0; h < headers.length; h++) {
			headers[h].addEventListener('click', function (ev) {
				var btn = ev.target.closest('.gx-mini');
				if (!btn) return;
				bulkByAuthor(
					ev.currentTarget.getAttribute('data-author'),
					btn.getAttribute('data-gact') === 'reject',
				);
			});
		}
		if (keepScroll) body.scrollTop = keepScroll;
	}

	function bindPanelCardActions(body) {
		if (!body) return;
		var btns = body.querySelectorAll('.gx-card .gx-mini[data-act]');
		for (var b = 0; b < btns.length; b++) {
			btns[b].addEventListener('click', function (ev) {
				ev.preventDefault();
				ev.stopPropagation();
				var card = ev.currentTarget.closest('.gx-card');
				if (!card) return;
				acceptById(
					card.getAttribute('data-id'),
					ev.currentTarget.getAttribute('data-act') === 'reject',
				);
			});
		}
	}

	function onCardClick(ev) {
		var card = ev.currentTarget;
		var id = card.getAttribute('data-id');
		if (ev.target.closest('.gx-mini[data-act]')) return;
		var seeMore = ev.target.closest('.gx-see-more');
		if (seeMore) {
			ev.stopPropagation();
			toggleCardExpanded(card);
			return;
		}
		selectedId = id;
		var cards = panelEl.querySelectorAll('.gx-card');
		for (var i = 0; i < cards.length; i++) {
			cards[i].classList.toggle('active', cards[i] === card);
		}
		expandOnlyCard(card);
		selectInDocument(id);
	}

	function setSeeMoreLabel(card, expanded) {
		var btn = card.querySelector('.gx-see-more');
		var label = expanded ? 'See less' : 'See more';
		if (btn && btn.textContent !== label) btn.textContent = label;
	}

	/* Expand/collapse is drawer-local in this build. The dev branch also drove
	 * Collabora's margin cards from here (relayoutComments / unselect /
	 * annotation wheel sync); that decoration pass is not shipped, so those
	 * hooks would have nothing to talk to. */

	function expandOnlyCard(card) {
		var all = document.querySelectorAll('#gramx-changes-root .gx-card.gx-expanded');
		for (var i = 0; i < all.length; i++) {
			if (all[i] === card) continue;
			all[i].classList.remove('gx-expanded');
			setSeeMoreLabel(all[i], false);
		}
		if (!card) return;
		card.classList.add('gx-expanded');
		setSeeMoreLabel(card, true);
	}

	function collapseExpandedCards() {
		var all = document.querySelectorAll('#gramx-changes-root .gx-card.gx-expanded');
		for (var i = 0; i < all.length; i++) {
			all[i].classList.remove('gx-expanded');
			setSeeMoreLabel(all[i], false);
		}
	}

	function toggleCardExpanded(card) {
		if (!card) return;
		if (card.classList.contains('gx-expanded')) {
			card.classList.remove('gx-expanded');
			setSeeMoreLabel(card, false);
		} else {
			expandOnlyCard(card);
		}
	}

	var outsideCollapseBound = false;
	function bindOutsideCollapse() {
		if (outsideCollapseBound) return;
		outsideCollapseBound = true;
		document.addEventListener(
			'pointerdown',
			function (ev) {
				if (ev.target && ev.target.closest && ev.target.closest('#gramx-changes-root'))
					return;
				collapseExpandedCards();
			},
			true,
		);
	}

	/** Select/scroll to the exact change in the document body.
	 *  Match the redline index against the comment-list section's own data
	 *  (each tracked change has a margin card with trackchange=true), then
	 *  select that card — Collabora scrolls the view and highlights it. */
	function selectInDocument(id) {
		var a = getApp();
		var section = null;
		try {
			section =
				a && a.sectionContainer && a.CSections
					? a.sectionContainer.getSectionWithName(a.CSections.CommentList.name)
					: null;
			var list =
				section && section.sectionProperties && section.sectionProperties.commentList;
			if (list) {
				for (var i = 0; i < list.length; i++) {
					var data = list[i].sectionProperties && list[i].sectionProperties.data;
					if (!data || !data.trackchange) continue;
					if (
						String(data.index) === String(id) ||
						String(data.id) === 'change-' + id
					) {
						if (typeof section.selectById === 'function') {
							section.selectById(data.id);
							return;
						}
						if (typeof section.select === 'function') {
							section.select(list[i]);
							return;
						}
					}
				}
			}
		} catch (e) {
			/* fall through */
		}
		try {
			if (section && typeof section.selectById === 'function') {
				section.selectById('change-' + id);
				return;
			}
		} catch (e2) {
			/* fall through */
		}
		uno('.uno:NextTrackedChange');
	}


	function escapeHtml(s) {
		return String(s)
			.replace(/&/g, '&amp;')
			.replace(/</g, '&lt;')
			.replace(/>/g, '&gt;')
			.replace(/"/g, '&quot;');
	}

	/* ---------------- socket hook ---------------- */

	/** Inspect one incoming server message (from whichever hook saw it). */
	var lastInspected = '';
	function inspectIncoming(text) {
		if (!text) return;
		// both hooks may see the same frame — process once
		if (text === lastInspected) return;
		lastInspected = text;

		if (text.indexOf('commandvalues:') !== -1) {
			dbg('incoming commandvalues:', text.slice(0, 120));
			if (text.indexOf('redlines') !== -1) parseRedlinesMessage(text);
			if (text.indexOf('TrackChanges.ByIndex') !== -1)
				parseDocStructureMessage(text);
		}
		if (text.indexOf('error:') === 0 && text.indexOf('commandvalues') !== -1) {
			console.warn('[gramx-poc] commandvalues error from server:', text);
		}
		if (
			text.indexOf('redlinetablemodified:') === 0 ||
			text.indexOf('redlinetablechanged:') === 0
		) {
			// Live patch from the event itself. A full AcceptTrackedChanges pull
			// re-imports every margin card and used to feedback-loop here.
			if (upsertFromRedlineEvent(text)) {
				dbg('redline table event -> cache upsert');
			} else if (Date.now() >= muteRedlinePullUntil) {
				dbg('redline table event -> debounced full pull');
				scheduleRefresh(1500);
			} else {
				dbg('redline table event ignored (muted after pull)');
			}
		}
		if (harvest && text.indexOf('textselectioncontent:') === 0) {
			var content = text.substr('textselectioncontent:'.length).trim();
			var plain = '';
			if (content.charAt(0) === '{') {
				try {
					var json = JSON.parse(content);
					plain =
						json['text/plain;charset=utf-8'] ||
						stripHtml(json['text/html']) ||
						'';
				} catch (e3) {
					plain = '';
				}
			} else {
				plain = stripHtml(content);
			}
			onHarvestText(plain);
		} else if (text.indexOf('textselectioncontent:') === 0) {
			var content2 = text.substr('textselectioncontent:'.length).trim();
			var plain2 = '';
			if (content2.charAt(0) === '{') {
				try {
					var json2 = JSON.parse(content2);
					plain2 =
						json2['text/plain;charset=utf-8'] ||
						stripHtml(json2['text/html']) ||
						'';
				} catch (e4) {
					plain2 = '';
				}
			} else {
				plain2 = stripHtml(content2);
			}
			if (plain2) lastSelectionText = plain2;
		}
	}

	function textFromEvt(evt) {
		// modern Socket.ts delivers text in evt.textMsg (evt.data can be
		// binary); older builds used a plain string / evt.data; raw WebSocket
		// frames have string data (or ArrayBuffer for tiles - decode prefix)
		if (typeof evt === 'string') return evt;
		if (!evt) return '';
		if (typeof evt.textMsg === 'string') return evt.textMsg;
		if (typeof evt.data === 'string') return evt.data;
		if (evt.data instanceof ArrayBuffer) {
			try {
				// text frames we care about are small-ish; decode a prefix
				var bytes = new Uint8Array(evt.data);
				var head = new TextDecoder().decode(
					bytes.subarray(0, Math.min(bytes.length, 200000)),
				);
				if (/^[\x20-\x7E]/.test(head)) return head;
			} catch (e) {
				/* ignore */
			}
		}
		return '';
	}

	function hookSocket() {
		var sock = getSocket();
		if (!sock) {
			dbg('hookSocket: app.socket NOT available yet');
			return false;
		}

		// hook 1: wrap the app-level message handler (only mark hooked on success)
		if (!sock.__gramxOnMessageHooked) {
			var orig =
				typeof sock._onMessage === 'function'
					? sock._onMessage.bind(sock)
					: typeof sock.onMessage === 'function'
						? sock.onMessage.bind(sock)
						: null;
			if (orig) {
				var wrap = function (evt) {
					var ret = orig(evt);
					try {
						inspectIncoming(textFromEvt(evt));
					} catch (e) {
						/* ignore */
					}
					return ret;
				};
				if (typeof sock._onMessage === 'function') sock._onMessage = wrap;
				else sock.onMessage = wrap;
				sock.__gramxOnMessageHooked = true;
				diag.hooked = true;
				dbg('hookSocket: wrapped app.socket._onMessage');
			} else {
				dbg(
					'hookSocket: no _onMessage/onMessage yet — will retry; trying raw WS',
				);
			}
		} else {
			diag.hooked = true;
		}

		// hook 2 (fallback only): raw WebSocket if _onMessage wasn't available
		if (!sock.__gramxOnMessageHooked) {
			var ws = sock.socket;
			if (ws && !ws.__gramxHooked && typeof ws.addEventListener === 'function') {
				ws.__gramxHooked = true;
				ws.addEventListener('message', function (e) {
					try {
						inspectIncoming(textFromEvt(e));
					} catch (err) {
						/* ignore */
					}
				});
				diag.hooked = true;
				dbg('hookSocket: attached raw WebSocket message listener');
			}
		}

		return diag.hooked;
	}

	/* ---------------- GramX app bar ----------------
	 *
	 * Collabora ships a single 34px .main-nav that mixes the menu with the
	 * mode dropdown, presence avatars and the close button. We put a real
	 * product header above it and *adopt* the Collabora controls into it
	 * (moving a node keeps its listeners, so the Editing dropdown and the
	 * user list keep working). .main-nav is left holding only the menu.
	 */

	/** Filename for the header, from Collabora's own (hidden) title input. */
	function getDocName() {
		var input = document.getElementById('document-name-input');
		var name =
			(input && (input.value || input.getAttribute('data-cooltip'))) || '';
		if (!name) name = (document.title || '').split(' - ')[0];
		return name || 'Untitled document';
	}

	/** 'saved' | 'unsaved' | 'unknown' — from .uno:ModifiedStatus. */
	function getSaveState() {
		try {
			var map = getMap();
			if (!map || !map.stateChangeHandler) return 'unknown';
			var v = map.stateChangeHandler.getItemValue('.uno:ModifiedStatus');
			if (v === undefined || v === null || v === '') return 'unknown';
			var modified = v === true || v === 'true' || v === 1 || v === '1';
			return modified ? 'unsaved' : 'saved';
		} catch (e) {
			return 'unknown';
		}
	}

	function ensureAppBar() {
		if (appbarEl && document.body.contains(appbarEl)) {
			adoptAppBarControls();
			syncAppBar();
			return;
		}
		var nav = document.querySelector('.main-nav');
		if (!nav || !nav.parentNode) return;

		appbarEl = document.createElement('header');
		appbarEl.id = 'gx-appbar';
		appbarEl.innerHTML =
			'<span class="gx-ab-brand" aria-hidden="true">' +
			'<svg viewBox="0 0 24 24" width="17" height="17">' +
			'<path fill="currentColor" d="M6 2h8l6 6v14H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zm7.5 1.8V9H19l-5.5-5.2z"/>' +
			'</svg></span>' +
			'<div class="gx-ab-doc">' +
			'<span class="gx-ab-name" id="gx-ab-name"></span>' +
			'<span class="gx-ab-state" id="gx-ab-state"></span>' +
			'</div>' +
			'<div class="gx-ab-spacer"></div>' +
			'<div class="gx-ab-right" id="gx-ab-right"></div>';
		nav.parentNode.insertBefore(appbarEl, nav);
		appbarRightEl = appbarEl.querySelector('#gx-ab-right');
		document.documentElement.classList.add('gx-has-appbar');

		ensureChangesButton();
		adoptAppBarControls();
		syncAppBar();
	}

	var APPBAR_ORDER = [
		'viewMode',
		'gx-review-record',
		'gx-changes-btn',
		'userListHeader',
		'gx-sidebar-toggle',
	];

	/** Move Collabora's own header controls into our right cluster, in a fixed
	 *  order. Runs on every tick and every observer pass, so it MUST be a no-op
	 *  once satisfied — re-appending unconditionally reshuffled the buttons on
	 *  screen and fed the mutation observer its own tail. */
	function adoptAppBarControls() {
		if (!appbarRightEl) return;
		var desired = [];
		for (var i = 0; i < APPBAR_ORDER.length; i++) {
			var el = document.getElementById(APPBAR_ORDER[i]);
			if (el) desired.push(el);
		}
		var kids = appbarRightEl.children;
		if (kids.length === desired.length) {
			var same = true;
			for (var k = 0; k < desired.length; k++) {
				if (kids[k] !== desired[k]) {
					same = false;
					break;
				}
			}
			if (same) return;
		}
		for (var j = 0; j < desired.length; j++)
			appbarRightEl.appendChild(desired[j]);
	}

	function ensureChangesButton() {
		if (document.getElementById('gx-changes-btn')) return;
		var btn = document.createElement('button');
		btn.type = 'button';
		btn.id = 'gx-changes-btn';
		btn.className = 'gx-ab-btn';
		btn.title = 'Tracked changes';
		btn.setAttribute('aria-label', 'Tracked changes');
		btn.innerHTML =
			'<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">' +
			'<path fill="currentColor" d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/>' +
			'</svg>' +
			'<span class="gx-ab-btn-label">Changes</span>' +
			'<span class="gx-ab-count" id="gx-ab-count">0</span>';
		btn.addEventListener('click', function (ev) {
			ev.preventDefault();
			ev.stopPropagation();
			if (panelIsOpen()) closeChangesPanel();
			else openChangesPanel();
		});
		if (appbarRightEl) appbarRightEl.appendChild(btn);
	}

	/** Cheap header refresh — safe to call from the periodic tick. */
	function syncAppBar() {
		if (!appbarEl) return;
		var nameEl = document.getElementById('gx-ab-name');
		if (nameEl) {
			var name = getDocName();
			if (nameEl.textContent !== name) {
				nameEl.textContent = name;
				nameEl.title = name;
			}
		}
		var stateEl = document.getElementById('gx-ab-state');
		if (stateEl) {
			var state = getSaveState();
			if (stateEl.getAttribute('data-state') !== state) {
				stateEl.setAttribute('data-state', state);
				stateEl.textContent =
					state === 'saved'
						? 'Saved'
						: state === 'unsaved'
							? 'Unsaved changes'
							: '';
			}
		}
		var btn = document.getElementById('gx-changes-btn');
		if (btn) {
			var open = panelIsOpen();
			btn.classList.toggle('gx-on', open);
			btn.setAttribute('aria-pressed', open ? 'true' : 'false');
		}
		syncChangesCount();
	}

	function syncChangesCount() {
		var el = document.getElementById('gx-ab-count');
		if (!el) return;
		var n = cache.length;
		var txt = String(n);
		if (el.textContent !== txt) el.textContent = txt;
		el.classList.toggle('gx-has', n > 0);
	}

	/* ---------------- Review (Record) + header avatars ---------------- */

	function isTrackChangesOn() {
		try {
			var map = getMap();
			if (!map || !map.stateChangeHandler) return false;
			var v = map.stateChangeHandler.getItemValue('.uno:TrackChanges');
			return v === true || v === 'true' || v === 1 || v === '1';
		} catch (e) {
			return false;
		}
	}

	function toggleTrackChangesRecord() {
		var map = getMap();
		if (!map) return;
		try {
			if (typeof map.sendUnoCommand === 'function') {
				map.sendUnoCommand('.uno:TrackChanges');
			} else if (getSocket()) {
				getSocket().sendMessage('uno .uno:TrackChanges');
			}
		} catch (e) {
			console.warn('[gramx-poc] TrackChanges toggle failed', e);
		}
		setTimeout(syncReviewRecordUi, 200);
		setTimeout(syncReviewRecordUi, 800);
	}

	function syncReviewRecordUi() {
		var on = isTrackChangesOn();
		var btn = document.getElementById('gx-review-record');
		if (btn) {
			btn.classList.toggle('gx-on', on);
			btn.setAttribute('aria-pressed', on ? 'true' : 'false');
			btn.title = on
				? 'Recording track changes — click to stop'
				: 'Review (Record) — turn on track changes';
		}
		var items = document.querySelectorAll('.gx-review-item');
		for (var i = 0; i < items.length; i++) {
			items[i].classList.toggle('gx-on', on);
			var check = items[i].querySelector('.gx-review-check');
			if (check) check.textContent = on ? '✓ ' : '';
		}
	}

	function ensureReviewRecordButton() {
		if (document.getElementById('gx-review-record')) {
			syncReviewRecordUi();
			return;
		}
		var btn = document.createElement('button');
		btn.type = 'button';
		btn.id = 'gx-review-record';
		btn.className = 'gx-ab-btn';
		btn.innerHTML =
			'<span class="gx-dot" aria-hidden="true"></span>' +
			'<span class="gx-ab-btn-label">Review</span>';
		btn.addEventListener('click', function (ev) {
			ev.preventDefault();
			ev.stopPropagation();
			toggleTrackChangesRecord();
		});
		// Home is the app bar; fall back to the stock nav if it isn't up yet.
		var viewMode = document.getElementById('viewMode');
		var nav = document.querySelector('.main-nav');
		if (appbarRightEl) {
			appbarRightEl.appendChild(btn);
		} else if (viewMode && viewMode.parentNode) {
			viewMode.parentNode.insertBefore(btn, viewMode.nextSibling);
		} else if (nav) {
			nav.appendChild(btn);
		} else {
			(document.body || document.documentElement).appendChild(btn);
		}
		syncReviewRecordUi();
	}

	/* ---------------- sidebar toggle ---------------- */

	var sidebarOpenedOnce = false;

	function toggleSidebar() {
		var map = getMap();
		if (!map) return;
		try {
			if (typeof map.sendUnoCommand === 'function') {
				map.sendUnoCommand('.uno:SidebarDeck.PropertyDeck');
			}
		} catch (e) {
			try {
				map.sendUnoCommand('.uno:Sidebar');
			} catch (e2) {
				dbg('sidebar toggle failed', e2);
			}
		}
		setTimeout(syncSidebarToggleUi, 300);
	}

	function isSidebarOpen() {
		var dock = document.getElementById('sidebar-dock-wrapper');
		if (!dock) return false;
		var st = window.getComputedStyle(dock);
		if (st.display === 'none' || st.visibility === 'hidden') return false;
		return dock.offsetWidth > 40;
	}

	function syncSidebarToggleUi() {
		var btn = document.getElementById('gx-sidebar-toggle');
		if (!btn) return;
		var open = isSidebarOpen();
		btn.classList.toggle('gx-on', open);
		btn.setAttribute('aria-pressed', open ? 'true' : 'false');
		btn.title = open ? 'Hide sidebar' : 'Show sidebar';
	}

	function ensureSidebarOpenOnce() {
		/* Match Cursor/superb view: keep property deck closed on boot. */
		if (sidebarOpenedOnce) return;
		if (!getMap()) return;
		sidebarOpenedOnce = true;
		if (isSidebarOpen()) toggleSidebar();
		syncSidebarToggleUi();
	}

	function ensureSidebarToggle() {
		if (document.getElementById('gx-sidebar-toggle')) {
			syncSidebarToggleUi();
			return;
		}
		var host =
			appbarRightEl || document.querySelector('.main-nav') || document.body;
		if (!host) return;
		var btn = document.createElement('button');
		btn.type = 'button';
		btn.id = 'gx-sidebar-toggle';
		btn.className = 'gx-ab-icon';
		btn.title = 'Show sidebar';
		btn.setAttribute('aria-label', 'Toggle sidebar');
		btn.innerHTML =
			'<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">' +
			'<path fill="currentColor" d="M3 5h18v2H3V5zm0 6h12v2H3v-2zm0 6h18v2H3v-2z"/>' +
			'<path fill="currentColor" d="M19 9h2v10h-2z"/>' +
			'</svg>';
		btn.addEventListener('click', function (ev) {
			ev.preventDefault();
			ev.stopPropagation();
			toggleSidebar();
		});
		host.appendChild(btn);
		syncSidebarToggleUi();
	}

	/* ---------------- boot ---------------- */

	/** True for a short window after the last keystroke. Used to keep the
	 *  decoration passes off the critical path while the user is typing. */
	function isTyping() {
		return Date.now() - lastKeyAt < TYPING_QUIET_MS;
	}

	function trackTypingActivity() {
		var mark = function () {
			lastKeyAt = Date.now();
		};
		// Capture phase: Collabora stops propagation on the canvas handlers.
		document.addEventListener('keydown', mark, true);
		document.addEventListener('input', mark, true);
	}

	/** Everything that keeps our header present and in sync. Every call in here
	 *  is a no-op once satisfied, so it is cheap to run repeatedly. */
	function ensureChrome() {
		ensureAppBar();
		ensureReviewRecordButton();
		ensureSidebarToggle();
		adoptAppBarControls();
		syncReviewRecordUi();
		syncSidebarToggleUi();
		syncAppBar();
	}

	/* The dev branch observed document.body with subtree:true, which meant
	 * every tile paint, cursor move and annotation update woke our callback —
	 * it had to, because it was re-decorating Collabora's margin cards. This
	 * build owns nothing inside the canvas, so the observer only needs to
	 * notice when Collabora rebuilds the nav (which would drop our adopted
	 * controls). Watching .main-nav plus top-level body children is a tiny
	 * fraction of the mutation volume; the 5s tick is the backstop. */
	function observeChrome() {
		var run = null;
		var mo = new MutationObserver(function () {
			if (!isCustomBrandingEnabled()) return;
			if (Date.now() < selfMutationUntil) return;
			if (isTyping()) return;
			if (run) clearTimeout(run);
			run = setTimeout(function () {
				run = null;
				if (!isCustomBrandingEnabled() || isTyping()) return;
				try {
					ensureChrome();
				} catch (e) {
					dbg('chrome observer', e);
				}
			}, 300);
		});
		// Body: direct children only — catches Collabora replacing the nav or
		// the document row wholesale, without subscribing to the canvas.
		mo.observe(document.body, { childList: true, subtree: false });
		var nav = document.querySelector('.main-nav');
		if (nav) mo.observe(nav, { childList: true, subtree: true });
	}

	var booted = false;
	function boot() {
		try {
			if (!document.body) {
				setTimeout(boot, 300);
				return;
			}
			ensureBrandingToggle();
			applyBrandingMode(getBrandingMode(), { skipBootWork: true });

			if (isCustomBrandingEnabled()) {
				// Collabora may recreate body nodes; recreate panel if missing.
				if (!document.getElementById('gramx-changes-root')) {
					panelEl = null;
					fabEl = null;
				}
				ensureChrome();
				ensureUi();
				renderPanel();
				hookSocket();
				refreshCache();
			}

			if (!booted) {
				booted = true;
				trackTypingActivity();
				if (isCustomBrandingEnabled()) {
					setTimeout(ensureSidebarOpenOnce, 1800);
					setTimeout(function () {
						if (isCustomBrandingEnabled()) getChangesNow();
					}, 2500);
				}
				setInterval(function () {
					try {
						ensureBrandingToggle();
						if (!isCustomBrandingEnabled()) return;
						if (!document.getElementById('gramx-changes-root')) {
							panelEl = null;
							fabEl = null;
							ensureUi();
							renderPanel();
						}
						hookSocket();
						refreshCache(false);
						ensureChrome();
					} catch (e) {
						console.warn('[gramx-poc] tick', e);
					}
				}, 5000);
				observeChrome();
			}
		} catch (e) {
			console.error('[gramx-poc] boot failed', e);
			setTimeout(boot, 1000);
		}
	}

	// Branding can load before or after DOM; hammer boot until it sticks.
	boot();
	if (document.readyState === 'loading') {
		document.addEventListener('DOMContentLoaded', boot);
	}
	window.addEventListener('load', boot);
	setTimeout(boot, 500);
	setTimeout(boot, 1500);
	setTimeout(boot, 3500);
})();
