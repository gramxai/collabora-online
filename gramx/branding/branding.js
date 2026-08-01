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
		window.__GRAMX_POC_BRANDING = 'v47-stable-comment-layout';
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
			if (!opts.skipBootWork && document.body) {
				try {
					ensureUi();
					renderPanel();
					hookSocket();
					refreshCache();
					decorateChangeCards();
					ensureReviewRecordButton();
					ensureSidebarToggle();
					decorateUserListAvatars();
					hookSelectionAi();
					ensureContextualAiButton();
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
	var modalEl = null;
	var modalSelectedId = null;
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
		if (modalEl && !modalEl.classList.contains('gx-hidden')) renderModal();
		if (!opts.skipEnrich) enrichManageChangesDialog();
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
		if (modalEl && !modalEl.classList.contains('gx-hidden')) renderModal();
		enrichManageChangesDialog();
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
			fabEl = document.getElementById('gramx-changes-fab');
			if (fabEl && panelEl && panelEl.classList.contains('gx-hidden')) {
				fabEl.classList.add('show');
			}
			syncFabBadge();
			return;
		}
		// CSP blocks element.style / style= attributes — classes only (branding.css).
		var host = document.documentElement;
		fabEl = document.createElement('button');
		fabEl.id = 'gramx-changes-fab';
		fabEl.className = 'gx-fab show';
		fabEl.type = 'button';
		fabEl.setAttribute('aria-label', 'Open tracked changes');
		fabEl.innerHTML =
			'<span class="gx-fab-ico" aria-hidden="true">' +
			'<svg viewBox="0 0 24 24" width="18" height="18">' +
			'<path fill="currentColor" d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/>' +
			'</svg></span>' +
			'<span class="gx-fab-label">Changes</span>' +
			'<span class="gx-fab-badge" id="gx-fab-badge">0</span>';
		fabEl.addEventListener('click', function () {
			openChangesPanel();
		});
		host.appendChild(fabEl);

		panelEl = document.createElement('div');
		panelEl.id = 'gramx-changes-root';
		panelEl.className = 'gx-hidden';
		panelEl.setAttribute('role', 'complementary');
		panelEl.setAttribute('aria-label', 'Tracked changes');
		panelEl.innerHTML =
			'<div class="gx-header">' +
			'<span class="gx-logo" aria-hidden="true">' +
			'<svg viewBox="0 0 24 24" width="16" height="16">' +
			'<path fill="currentColor" d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/>' +
			'</svg></span>' +
			'<div class="gx-titles"><h2>Tracked changes</h2>' +
			'<span class="gx-subtitle" id="gx-subtitle">Review inserts, deletes &amp; formats</span></div>' +
			'<span class="gx-count" id="gx-count">0</span>' +
			'<button type="button" id="gx-get-changes" class="gx-iconbtn gx-refresh-btn" title="Refresh changes">&#8635;</button>' +
			'<button type="button" id="gx-collapse" class="gx-iconbtn" title="Close panel">&#10005;</button>' +
			'</div>' +
			'<div class="gx-body" id="gx-body"><div class="gx-empty">Loading changes…</div></div>' +
			'<div class="gx-actions">' +
			'<button type="button" id="gx-accept-all" class="primary">Accept all</button>' +
			'<button type="button" id="gx-reject-all" class="danger">Reject all</button>' +
			'<button type="button" id="gx-prev" title="Previous change">&#8593;</button>' +
			'<button type="button" id="gx-next" title="Next change">&#8595;</button>' +
			'</div>';
		host.appendChild(panelEl);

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
	}

	function openChangesPanel() {
		ensureUi();
		if (!panelEl) return;
		panelEl.classList.remove('gx-hidden');
		if (fabEl) fabEl.classList.remove('show');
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
		if (fabEl) fabEl.classList.add('show');
	}

	function syncFabBadge() {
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
		if (!cache.length) {
			if (el) el.innerHTML = '';
			if (sub) sub.textContent = 'Review inserts, deletes & formats';
			return;
		}
		var c = countsSummary(cache);
		var authors = {};
		for (var i = 0; i < cache.length; i++) authors[cache[i].author] = 1;
		var nAuthors = Object.keys(authors).length;
		var fmt = c.format + c.other;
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
		// live counts on filter chips (if present)
		var chips = panelEl ? panelEl.querySelectorAll('#gx-chips .gx-chip[data-kind]') : [];
		for (var j = 0; j < chips.length; j++) {
			var k = chips[j].getAttribute('data-kind');
			if (k === 'all') chips[j].textContent = 'All (' + cache.length + ')';
			else if (k === 'insert') chips[j].textContent = 'Inserted (' + c.insert + ')';
			else if (k === 'delete') chips[j].textContent = 'Deleted (' + c['delete'] + ')';
			else if (k === 'format') chips[j].textContent = 'Formatted (' + fmt + ')';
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
		decorateChangeCards();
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

	function getCommentListSection() {
		try {
			var a = getApp();
			if (!a || !a.sectionContainer) return null;
			var name =
				(a.CSections && a.CSections.CommentList && a.CSections.CommentList.name) ||
				'comment list';
			return a.sectionContainer.getSectionWithName(name) || null;
		} catch (e) {
			return null;
		}
	}

	/**
	 * The comment column positions each card from getCommentHeight(), so any
	 * height we change afterwards leaves stale coordinates — the cards then
	 * jumped on the next native layout (hover, scroll, select). Re-layout
	 * immediately instead, and only when a height actually changed.
	 */
	function relayoutComments() {
		if (relayoutTimer) return;
		relayoutTimer = setTimeout(function () {
			relayoutTimer = null;
			var section = getCommentListSection();
			if (!section) return;
			try {
				if (typeof section.layout === 'function') section.layout();
				else if (typeof section.update === 'function') section.update();
			} catch (e) {
				dbg('relayoutComments failed', e);
			}
		}, 0);
	}

	/** Collabora moves selected margin cards left via annotation-active.
	 *  Outside-click must call CommentList.unselect() — removing our CSS alone
	 *  is not enough (scroll already triggers layout/unselect). */
	function unselectCollaboraAnnotation() {
		var section = getCommentListSection();
		if (section && typeof section.unselect === 'function') {
			try {
				section.unselect();
				return;
			} catch (e) {
				/* fall through */
			}
		}
		var actives = document.querySelectorAll(
			'.cool-annotation.annotation-active',
		);
		for (var i = 0; i < actives.length; i++) {
			actives[i].classList.remove('annotation-active');
		}
	}

	function expandOnlyCard(card) {
		var all = document.querySelectorAll(
			'.gx-card.gx-expanded, .cool-annotation.gx-expanded',
		);
		for (var i = 0; i < all.length; i++) {
			if (all[i] === card) continue;
			all[i].classList.remove('gx-expanded');
			all[i].removeAttribute('data-gx-seemore-sig');
			setSeeMoreLabel(all[i], false);
		}
		if (!card) return;
		card.classList.add('gx-expanded');
		card.removeAttribute('data-gx-seemore-sig');
		setSeeMoreLabel(card, true);
		relayoutComments();
	}

	function collapseExpandedCards() {
		var all = document.querySelectorAll(
			'.gx-card.gx-expanded, .cool-annotation.gx-expanded',
		);
		for (var i = 0; i < all.length; i++) {
			all[i].classList.remove('gx-expanded');
			all[i].removeAttribute('data-gx-seemore-sig');
			setSeeMoreLabel(all[i], false);
		}
		unselectCollaboraAnnotation();
		if (all.length) relayoutComments();
	}

	function toggleCardExpanded(card) {
		if (!card) return;
		if (card.classList.contains('gx-expanded')) {
			card.classList.remove('gx-expanded');
			card.removeAttribute('data-gx-seemore-sig');
			setSeeMoreLabel(card, false);
			unselectCollaboraAnnotation();
			relayoutComments();
		} else {
			expandOnlyCard(card);
		}
	}

	function isInsideAnnotationUi(target) {
		if (!target || !target.closest) return false;
		return !!target.closest(
			'.cool-annotation, .gx-card, .gx-see-more, .jsdialog-container, .ui-dialog, .lokdialog_container, #gramx-changes-root',
		);
	}

	var outsideCollapseBound = false;
	function bindOutsideCollapse() {
		if (outsideCollapseBound) return;
		outsideCollapseBound = true;

		function onOutside(ev) {
			if (isInsideAnnotationUi(ev.target)) return;
			collapseExpandedCards();
		}

		// Capture so we beat Collabora's limited #document-canvas-only handler.
		document.addEventListener('mousedown', onOutside, true);
		document.addEventListener('pointerdown', onOutside, true);

		var docContainer = document.getElementById('document-container');
		if (docContainer) {
			docContainer.addEventListener('click', onOutside, true);
		}

		// Map/tile scroll already repositions; also clear expanded state.
		var mapEl = document.getElementById('map');
		if (mapEl) {
			mapEl.addEventListener(
				'wheel',
				function () {
					/* keep Collabora scroll behavior; sync our See more state */
					var expanded = document.querySelectorAll(
						'.cool-annotation.gx-expanded',
					);
					for (var i = 0; i < expanded.length; i++) {
						if (!expanded[i].classList.contains('annotation-active')) {
							expanded[i].classList.remove('gx-expanded');
							expanded[i].removeAttribute('data-gx-seemore-sig');
							setSeeMoreLabel(expanded[i], false);
						}
					}
				},
				{ passive: true },
			);
		}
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

	/* ---------------- Manage Changes modal (custom, with details) ---------------- */

	function ensureModal() {
		if (modalEl && document.body.contains(modalEl)) return modalEl;
		modalEl = document.createElement('div');
		modalEl.id = 'gramx-manage-modal';
		modalEl.className = 'gx-modal-overlay gx-hidden';
		modalEl.innerHTML =
			'<div class="gx-modal" role="dialog" aria-modal="true" aria-label="Manage tracked changes">' +
			'<div class="gx-modal-header">' +
			'<div class="gx-modal-titles">' +
			'<h2>Manage tracked changes</h2>' +
			'<p class="gx-modal-sub">Review every change, jump to it, accept or reject</p>' +
			'</div>' +
			'<span class="gx-count" id="gx-modal-count">0</span>' +
			'<button type="button" id="gx-modal-get" class="gx-iconbtn wide" title="Fetch all tracked changes">&#8635; Refresh</button>' +
			'<button type="button" id="gx-modal-fetch-text" class="gx-iconbtn" title="Fetch the real inserted/deleted text">Aa</button>' +
			'<button type="button" id="gx-modal-close" class="gx-iconbtn" title="Close">&#10005;</button>' +
			'</div>' +
			'<div class="gx-modal-body">' +
			'<table class="gx-table">' +
			'<thead><tr>' +
			'<th>Type</th><th>Change</th><th>Author</th><th>When</th><th>Comment</th><th></th>' +
			'</tr></thead>' +
			'<tbody id="gx-modal-rows"></tbody>' +
			'</table>' +
			'</div>' +
			'<div class="gx-modal-details" id="gx-modal-details">' +
			'<span class="gx-empty">Select a change to see its details.</span>' +
			'</div>' +
			'<div class="gx-actions gx-modal-actions">' +
			'<button type="button" id="gx-modal-accept-all" class="primary">Accept all</button>' +
			'<button type="button" id="gx-modal-reject-all" class="danger">Reject all</button>' +
			'<button type="button" id="gx-modal-export">Export JSON</button>' +
			'</div>' +
			'</div>';
		document.documentElement.appendChild(modalEl);

		modalEl.addEventListener('click', function (ev) {
			if (ev.target === modalEl) closeModal();
		});
		document.getElementById('gx-modal-close').addEventListener('click', closeModal);
		document.getElementById('gx-modal-fetch-text').addEventListener('click', function () {
			window.gramxFetchChangeTexts();
		});
		document.getElementById('gx-modal-get').addEventListener('click', function () {
			getChangesNow();
			setTimeout(renderModal, 1400);
		});
		document.getElementById('gx-modal-export').addEventListener('click', exportJson);
		document.getElementById('gx-modal-accept-all').addEventListener('click', function () {
			uno('.uno:AcceptAllTrackedChanges');
			scheduleRefresh(600);
		});
		document.getElementById('gx-modal-reject-all').addEventListener('click', function () {
			uno('.uno:RejectAllTrackedChanges');
			scheduleRefresh(600);
		});
		document.addEventListener('keydown', function (ev) {
			if (ev.key === 'Escape' && modalEl && !modalEl.classList.contains('gx-hidden'))
				closeModal();
		});
		return modalEl;
	}

	function openModal() {
		ensureModal();
		requestRedlines();
		renderModal();
		modalEl.classList.remove('gx-hidden');
		requestStructured();
		var missing = false;
		for (var i = 0; i < cache.length; i++) if (!cache[i].text) missing = true;
		if (missing && !engineExtractSupported) setTimeout(startHarvest, 800);
	}

	function closeModal() {
		if (modalEl) modalEl.classList.add('gx-hidden');
	}

	function renderModal() {
		if (!modalEl) return;
		var rows = document.getElementById('gx-modal-rows');
		var count = document.getElementById('gx-modal-count');
		if (!rows || !count) return;
		count.textContent = String(cache.length);
		if (!cache.length) {
			rows.innerHTML =
				'<tr><td colspan="6" class="gx-empty">No tracked changes in the document.</td></tr>';
			renderModalDetails(null);
			return;
		}
		var html = '';
		for (var i = 0; i < cache.length; i++) {
			var c = cache[i];
			html +=
				'<tr class="gx-row' +
				(modalSelectedId === c.id ? ' active' : '') +
				'" data-id="' + escapeHtml(c.id) + '">' +
				'<td><span class="gx-kind ' + c.kind + '">' + c.kind + '</span></td>' +
				'<td class="gx-td-desc" title="' + escapeHtml(c.text || c.description) + '">' +
				(c.text
					? '<span class="gx-quote ' + c.kind + '">&#8220;' + escapeHtml(c.text) + '&#8221;</span>'
					: escapeHtml(c.description)) +
				'</td>' +
				'<td><span class="gx-avatar ' + authorColorClass(c.author) + '">' +
				escapeHtml(authorInitials(c.author)) + '</span>' +
				escapeHtml(c.author) + '</td>' +
				'<td title="' + escapeHtml(formatWhen(c.dateTime)) + '">' +
				escapeHtml(relativeWhen(c.dateTime) || formatWhen(c.dateTime)) + '</td>' +
				'<td class="gx-td-comment">' + escapeHtml(c.comment || '') + '</td>' +
				'<td class="gx-td-actions">' +
				'<button type="button" class="gx-mini ok" data-act="accept" title="Accept">&#10003;</button>' +
				'<button type="button" class="gx-mini no" data-act="reject" title="Reject">&#10005;</button>' +
				'</td></tr>';
		}
		rows.innerHTML = html;
		var trs = rows.querySelectorAll('.gx-row');
		for (var j = 0; j < trs.length; j++) {
			trs[j].addEventListener('click', function (ev) {
				var tr = ev.currentTarget;
				var id = tr.getAttribute('data-id');
				var btn = ev.target.closest('.gx-mini');
				if (btn) {
					acceptById(id, btn.getAttribute('data-act') === 'reject');
					ev.stopPropagation();
					return;
				}
				modalSelectedId = id;
				var all = rows.querySelectorAll('.gx-row');
				for (var k = 0; k < all.length; k++)
					all[k].classList.toggle('active', all[k] === tr);
				var found = null;
				for (var m = 0; m < cache.length; m++)
					if (cache[m].id === id) found = cache[m];
				renderModalDetails(found);
				selectInDocument(id);
			});
		}
		// keep details in sync after refresh
		var still = null;
		for (var n = 0; n < cache.length; n++)
			if (cache[n].id === modalSelectedId) still = cache[n];
		renderModalDetails(still);
	}

	function _pageLabel(n) {
		return 'page ' + escapeHtml(String(n));
	}

	function renderModalDetails(c) {
		var box = document.getElementById('gx-modal-details');
		if (!box) return;
		if (!c) {
			box.innerHTML =
				'<span class="gx-empty">Select a change to see its details.</span>';
			return;
		}
		box.innerHTML =
			'<span class="gx-kind ' + c.kind + '">' + c.kind + '</span>' +
			'<span class="gx-avatar ' + authorColorClass(c.author) + '">' +
			escapeHtml(authorInitials(c.author)) + '</span>' +
			'<span class="gx-details-meta">' +
			escapeHtml(c.author) + ' &middot; ' + escapeHtml(formatWhen(c.dateTime)) +
			(relativeWhen(c.dateTime) ? ' (' + escapeHtml(relativeWhen(c.dateTime)) + ')' : '') +
			' &middot; redline #' + escapeHtml(c.id) +
			(c.type ? ' &middot; ' + escapeHtml(c.type) : '') +
			(c.page ? ' &middot; ' + _pageLabel(c.page) : '') +
			'</span>' +
			(c.ctxBefore || c.ctxAfter
				? '<div class="gx-details-ctx">&#8230;' +
					escapeHtml((c.ctxBefore || '').slice(-60)) +
					'<span class="gx-quote ' + c.kind + '">' + escapeHtml(c.text || '') + '</span>' +
					escapeHtml((c.ctxAfter || '').slice(0, 60)) + '&#8230;</div>'
				: '') +
			(c.text
				? '<div class="gx-details-desc"><span class="gx-quote ' + c.kind + '">&#8220;' +
					escapeHtml(c.text) + '&#8221;</span></div>'
				: '<div class="gx-details-desc">' + escapeHtml(c.description) +
					' <button type="button" class="gx-linkbtn" id="gx-details-fetch">fetch text</button></div>') +
			(c.comment
				? '<div class="gx-details-comment">&#128172; ' + escapeHtml(c.comment) + '</div>'
				: '');
		var fetchLink = document.getElementById('gx-details-fetch');
		if (fetchLink)
			fetchLink.addEventListener('click', function () {
				window.gramxFetchChangeTexts();
			});
	}

	function escapeHtml(s) {
		return String(s)
			.replace(/&/g, '&amp;')
			.replace(/</g, '&lt;')
			.replace(/>/g, '&gt;')
			.replace(/"/g, '&quot;');
	}

	/* ---------------- Manage Changes dialog enrich ---------------- */

	/**
	 * Stock Manage Changes puts user comments in column 3 (often empty).
	 * Kit already has descriptions like Insert "text"  fill empty cells by row order.
	 */
	function enrichManageChangesDialog() {
		if (!cache.length) return;
		var dialogs = document.querySelectorAll(
			'.jsdialog-container, .lokdialog_container, .ui-dialog, [role="dialog"]',
		);
		for (var d = 0; d < dialogs.length; d++) {
			var dlg = dialogs[d];
			var title = (dlg.querySelector('.ui-dialog-title, .jsdialog-header, .ui-widget-header') || {})
				.textContent;
			if (!title || title.toLowerCase().indexOf('manage change') === -1) {
				// Also match Accept/Reject Changes titles
				if (!title || title.toLowerCase().indexOf('change') === -1) continue;
			}
			var rows = dlg.querySelectorAll(
				'.ui-treeview-entry, .ui-treeview tr, [role="row"], .ui-listview-entry',
			);
			var idx = 0;
			for (var r = 0; r < rows.length && idx < cache.length; r++) {
				var row = rows[r];
				// Prefer last text cell (Comment column)
				var cells = row.querySelectorAll(
					'.ui-treeview-cell-text, .ui-treeview-cell, td, [role="gridcell"]',
				);
				if (!cells.length) continue;
				var commentCell = cells[cells.length - 1];
				var text = (commentCell.textContent || '').trim();
				if (text && text.length > 2) {
					idx++;
					continue;
				}
				commentCell.textContent = cache[idx].description;
				commentCell.classList.add('gramx-enriched');
				commentCell.title = cache[idx].description;
				idx++;
			}
		}
	}

	/* ---------------- margin change-card decoration ----------------
	 * Restyles Collabora's track-change margin cards (mockup style):
	 * avatar initials, bold author, and colored change text. Consecutive
	 * delete+insert pairs by the same author read as: Replaced "old" with "new".
	 */

	function quotedFromDescription(desc) {
		var m = /[“"']([\s\S]*?)[”"']/.exec(String(desc || ''));
		return m ? m[1] : '';
	}

	/** Collabora descriptions often mid-truncate: "The leas...DEPOSIT". */
	function isMidTruncated(s) {
		return /\S\.\.\.\S/.test(String(s || '')) || /\S…\S/.test(String(s || ''));
	}

	function changeTextOf(c) {
		var fromText = c && c.text ? String(c.text) : '';
		var fromDesc = quotedFromDescription(c && c.description);
		// Prefer real extracted text; avoid Collabora's mid-truncated descriptions.
		if (fromText && !isMidTruncated(fromText)) return fromText;
		if (fromText) return fromText;
		if (fromDesc && !isMidTruncated(fromDesc)) return fromDesc;
		return fromDesc || '';
	}

	function findPair(c) {
		// consecutive del+ins (either order) by same author within 3 minutes
		var idx = cache.indexOf(c);
		var neighbors = [cache[idx - 1], cache[idx + 1]];
		for (var i = 0; i < neighbors.length; i++) {
			var n = neighbors[i];
			if (!n || n.author !== c.author) continue;
			var pairKinds =
				(c.kind === 'delete' && n.kind === 'insert') ||
				(c.kind === 'insert' && n.kind === 'delete');
			if (!pairKinds) continue;
			var t1 = new Date(String(c.dateTime).replace(/,.*/, '')).getTime();
			var t2 = new Date(String(n.dateTime).replace(/,.*/, '')).getTime();
			if (!isNaN(t1) && !isNaN(t2) && Math.abs(t1 - t2) > 180000) continue;
			return n;
		}
		return null;
	}

	function changeCardHtml(c) {
		var pair = findPair(c);
		if (pair) {
			var del = c.kind === 'delete' ? c : pair;
			var ins = c.kind === 'insert' ? c : pair;
			var delText = changeTextOf(del);
			var insText = changeTextOf(ins);
			if (delText && insText)
				return (
					'Replaced <span class="gx-rl-del">&#8220;' + escapeHtml(delText) +
					'&#8221;</span> with <span class="gx-rl-ins">&#8220;' +
					escapeHtml(insText) + '&#8221;</span>'
				);
		}
		var text = changeTextOf(c);
		if (c.kind === 'delete')
			return text
				? 'Removed <span class="gx-rl-del">&#8220;' + escapeHtml(text) + '&#8221;</span>'
				: escapeHtml(c.description);
		if (c.kind === 'insert')
			return text
				? 'Added <span class="gx-rl-ins">&#8220;' + escapeHtml(text) + '&#8221;</span>'
				: escapeHtml(c.description);
		return escapeHtml(c.description || 'Formatting change');
	}

	function formatCardWhen(iso) {
		if (!iso) return '';
		try {
			var d = new Date(String(iso).replace(/,/g, ''));
			var months = [
				'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
				'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
			];
			if (isNaN(d.getTime())) {
				// Collabora often uses "Thu, 16 Jul 2026, 03:08"
				var m = String(iso).match(
					/(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4}).*?(\d{1,2}):(\d{2})/,
				);
				if (m) {
					var h0 = parseInt(m[4], 10);
					var ap0 = h0 >= 12 ? 'PM' : 'AM';
					var h12_0 = h0 % 12 || 12;
					return h12_0 + ':' + m[5] + ap0 + ' ' + m[2] + ' ' + m[1];
				}
				return String(iso);
			}
			var hours = d.getHours();
			var ap = hours >= 12 ? 'PM' : 'AM';
			var h12 = hours % 12 || 12;
			var mm = String(d.getMinutes()).padStart(2, '0');
			// Mockup: "9:00AM Jul 23"
			return h12 + ':' + mm + ap + ' ' + months[d.getMonth()] + ' ' + d.getDate();
		} catch (e) {
			return String(iso);
		}
	}

	/** Put avatar initials + name/date stack into the Collabora annotation card. */
	function ensureCardChrome(card, authorName, dateIso) {
		if (!card) return;
		var imgTd = card.querySelector('.cool-annotation-img');
		var authorTd = card.querySelector('.cool-annotation-author');
		var name =
			authorName ||
			((card.querySelector('.cool-annotation-content-author') || {}).textContent) ||
			'?';

		if (imgTd) {
			imgTd.classList.add('gx-no-stock-avatar');
			var stockImgs = imgTd.querySelectorAll('img');
			for (var si = 0; si < stockImgs.length; si++) {
				if (stockImgs[si].style.display !== 'none') {
					stockImgs[si].style.display = 'none';
					stockImgs[si].setAttribute('aria-hidden', 'true');
				}
			}
			var av = imgTd.querySelector('.gx-avatar');
			if (!av) {
				av = document.createElement('span');
				av.className = 'gx-avatar gx-avatar-lg gx-avatar-mock';
				imgTd.appendChild(av);
			} else if (av.className !== 'gx-avatar gx-avatar-lg gx-avatar-mock') {
				av.className = 'gx-avatar gx-avatar-lg gx-avatar-mock';
			}
			var letter = authorAvatarLetter(name);
			if (av.textContent !== letter) av.textContent = letter;
			if (av.getAttribute('aria-hidden') !== 'true') {
				av.setAttribute('aria-hidden', 'true');
			}
			var avatarCss =
				'display:inline-flex!important;align-items:center;justify-content:center;' +
				'visibility:visible!important;opacity:1!important;' +
				'width:26px;height:26px;min-width:26px;min-height:26px;' +
				'border:0!important;border-radius:50%!important;box-shadow:none!important;' +
				'background:#5c6370!important;background-color:#5c6370!important;' +
				'color:#fff!important;-webkit-text-fill-color:#fff!important;' +
				'font-size:12px!important;font-weight:700!important;line-height:1;' +
				'text-transform:lowercase;';
			if (av.getAttribute('data-gx-css') !== '1') {
				av.style.cssText = avatarCss;
				av.setAttribute('data-gx-css', '1');
			}
		}

		if (authorTd) {
			var authorEl = authorTd.querySelector('.cool-annotation-content-author');
			if (authorEl && authorEl.textContent !== name) {
				authorEl.textContent = name;
				authorEl.setAttribute('title', name);
			}
			var dateEl = authorTd.querySelector('.gx-meta-date');
			var footerDate = card.querySelector('.cool-annotation-footer .cool-annotation-date');
			var raw =
				dateIso ||
				(footerDate && footerDate.textContent) ||
				(dateEl && dateEl.getAttribute('data-raw')) ||
				'';
			var pretty = formatCardWhen(raw);
			if (!dateEl) {
				dateEl = document.createElement('div');
				dateEl.className = 'gx-meta-date';
				authorTd.appendChild(dateEl);
			}
			if (pretty && dateEl.textContent !== pretty) {
				dateEl.setAttribute('data-raw', raw);
				dateEl.textContent = pretty;
			}
		}

		/* Drop any previously injected Ask AI chips */
		var aiBtns = card.querySelectorAll('.gx-ask-ai');
		for (var ai = 0; ai < aiBtns.length; ai++) {
			aiBtns[ai].parentNode.removeChild(aiBtns[ai]);
		}
	}

	/** Give regular comment cards (and edit/reply boxes) the same card look
	 *  plus initials avatars when there is no real user avatar. */
	function decorateCommentCards() {
		var cards = document.querySelectorAll(
			'.cool-annotation:not([id^="comment-container-change-"])',
		);
		for (var i = 0; i < cards.length; i++) {
			var card = cards[i];
			card.classList.add('gx-comment-card');
			var authorEl = card.querySelector('.cool-annotation-content-author');
			var name = (authorEl && authorEl.textContent) || '?';
			ensureCardChrome(card, name, null);
		}
	}

	function askAiForChange(c) {
		var context = '';
		if (c) {
			context =
				(c.text && String(c.text).trim()) ||
				(c.description && String(c.description).trim()) ||
				'';
			if (c.kind) context = '[' + c.kind + '] ' + context;
		}
		openSelectionAiDialog({
			context: context,
			mode: 'suggest',
			prompt:
				'Suggest a clearer alternative for this tracked change. Keep legal meaning.',
		});
	}

	function ensureAskAiButton(card, c) {
		if (!card || card.querySelector('.gx-ask-ai')) return;
		var menubar =
			card.querySelector('.cool-annotation-menubar') ||
			card.querySelector('.cool-annotation-content-wrapper') ||
			card;
		var btn = document.createElement('button');
		btn.type = 'button';
		btn.className = 'gx-ask-ai';
		btn.title = 'Ask AI about this change';
		btn.setAttribute('aria-label', 'Ask AI about this change');
		btn.textContent = 'AI';
		btn.addEventListener('click', function (ev) {
			ev.preventDefault();
			ev.stopPropagation();
			askAiForChange(c);
		});
		menubar.appendChild(btn);
	}

	/* ---------------- selection AI (context toolbar + dialog) ---------------- */

	var lastSelectionText = '';
	var selectionAiPending = false;
	var selectionAiHost =
		(window.brandProductURL || 'http://localhost:3200/').replace(/\/$/, '');
	var pendingAiRequests = Object.create(null);
	var aiRequestSeq = 0;

	/** Collabora CSP connect-src is 'self' only — proxy AI via parent host. */
	function completeAiViaHost(payload, cb) {
		var id = 'gx-ai-' + String(++aiRequestSeq) + '-' + String(Date.now());
		pendingAiRequests[id] = cb;
		try {
			window.parent.postMessage(
				JSON.stringify({
					MessageId: 'GramX_AIComplete',
					SendTime: Date.now(),
					Values: {
						requestId: id,
						mode: payload.mode || 'rewrite',
						context: payload.context || '',
						prompt: payload.prompt || '',
					},
				}),
				'*',
			);
		} catch (e) {
			delete pendingAiRequests[id];
			cb(e, null);
			return;
		}
		setTimeout(function () {
			if (!pendingAiRequests[id]) return;
			delete pendingAiRequests[id];
			cb(new Error('AI request timed out'), null);
		}, 60000);
	}

	function onHostAiResult(values) {
		var id = values && values.requestId;
		var cb = id && pendingAiRequests[id];
		if (!cb) return;
		delete pendingAiRequests[id];
		if (values.error) cb(new Error(String(values.error)), null);
		else cb(null, values);
	}

	if (!window.__gxHostAiListener) {
		window.__gxHostAiListener = true;
		window.addEventListener('message', function (ev) {
			var msg = ev.data;
			if (typeof msg === 'string') {
				try {
					msg = JSON.parse(msg);
				} catch (eParse) {
					return;
				}
			}
			if (!msg || msg.MessageId !== 'GramX_AICompleteResult') return;
			onHostAiResult(msg.Values || {});
		});
	}

	function readClipboardSelection() {
		try {
			var map = getMap();
			if (map && map._clip && map._clip._selectionPlainTextContent)
				return String(map._clip._selectionPlainTextContent).trim();
			if (map && map._docLayer && map._docLayer._selectedTextContent)
				return stripHtml(map._docLayer._selectedTextContent);
		} catch (e) {
			/* ignore */
		}
		return '';
	}

	function parseSelectionContentPayload(raw) {
		var content = String(raw || '');
		if (content.indexOf('textselectioncontent:') === 0)
			content = content.substr('textselectioncontent:'.length).trim();
		if (!content) return '';
		if (content.charAt(0) === '{') {
			try {
				var json = JSON.parse(content);
				return (
					json['text/plain;charset=utf-8'] ||
					json['text/markdown;charset=utf-8'] ||
					stripHtml(json['text/html'] || '') ||
					''
				).trim();
			} catch (e) {
				return stripHtml(content);
			}
		}
		return stripHtml(content);
	}

	/**
	 * Fetch current document selection (Collabora AIChatSidebar pattern):
	 * listen for map `textselectioncontent`, then send gettextselection.
	 */
	function requestSelectionText(cb) {
		var existing = readClipboardSelection() || lastSelectionText;
		if (existing && existing.length > 0) {
			lastSelectionText = existing;
			if (cb) cb(existing);
			// still refresh in background so dialog stays accurate
		}
		var map = getMap();
		var sock = getSocket();
		if (!map || !sock) {
			if (cb) cb(existing || '');
			return;
		}
		if (selectionAiPending) {
			if (cb && existing) cb(existing);
			return;
		}
		selectionAiPending = true;
		var done = false;
		function finish(text) {
			if (done) return;
			done = true;
			selectionAiPending = false;
			try {
				map.off('textselectioncontent', onSel);
			} catch (eOff) {
				/* ignore */
			}
			var plain = String(text || '').trim();
			if (plain) lastSelectionText = plain;
			if (cb) cb(lastSelectionText || plain || existing || '');
		}
		function onSel(e) {
			var msg = (e && e.msg) || '';
			var plain =
				(e && e.plainText) ||
				(e && e.text) ||
				parseSelectionContentPayload(msg) ||
				(e && e.html && stripHtml(e.html)) ||
				'';
			finish(plain);
		}
		try {
			map.on('textselectioncontent', onSel);
		} catch (eOn) {
			/* ignore */
		}
		try {
			sock.sendMessage(
				'gettextselection mimetype=text/html,text/plain;charset=utf-8',
			);
		} catch (eSend) {
			finish(existing || '');
			return;
		}
		setTimeout(function () {
			finish(readClipboardSelection() || lastSelectionText || existing || '');
		}, 1200);
	}

	function prefetchSelectionOnChange() {
		try {
			var a = getApp();
			if (
				a &&
				a.activeDocument &&
				a.activeDocument.activeView &&
				a.activeDocument.activeView.hasTextSelection
			) {
				requestSelectionText(function (t) {
					if (t) lastSelectionText = t;
				});
			}
		} catch (e) {
			/* ignore */
		}
	}

	function ensureTrackChangesOn() {
		if (isTrackChangesOn()) {
			syncReviewRecordUi();
			return;
		}
		toggleTrackChangesRecord();
		setTimeout(syncReviewRecordUi, 250);
	}

	function pasteAsTrackedChange(text) {
		if (!text) return;
		ensureTrackChangesOn();
		setTimeout(function () {
			var sock = getSocket();
			try {
				if (sock) {
					var blob = new Blob([
						'paste mimetype=text/plain;charset=utf-8\n',
						text,
					]);
					sock.sendMessage(blob);
					dbg('AI paste as tracked change', text.slice(0, 80));
					return;
				}
			} catch (e) {
				dbg('AI paste failed', e);
			}
			try {
				window.parent.postMessage(
					JSON.stringify({
						MessageId: 'GramX_PasteAI',
						SendTime: Date.now(),
						Values: { text: text },
					}),
					'*',
				);
			} catch (e2) {
				/* ignore */
			}
		}, 350);
	}

	function ensureSelectionAiDialog() {
		if (document.getElementById('gx-sel-ai')) return;
		var root = document.createElement('div');
		root.id = 'gx-sel-ai';
		root.className = 'gx-sel-ai gx-hidden';
		root.innerHTML =
			'<div class="gx-sel-ai-card" role="dialog" aria-labelledby="gx-sel-ai-title">' +
			'<header><div><h2 id="gx-sel-ai-title">AI Assistant</h2>' +
			'<div class="gx-sel-ai-meta">Selection rewrite · inserts as track change</div></div>' +
			'<button type="button" class="gx-sel-ai-x" id="gx-sel-ai-close" aria-label="Close">✕</button></header>' +
			'<label>Selected text</label>' +
			'<textarea id="gx-sel-ai-context" placeholder="Loading selection…"></textarea>' +
			'<div class="gx-sel-ai-modes">' +
			'<button type="button" data-mode="rewrite" class="active">Rewrite</button>' +
			'<button type="button" data-mode="suggest">Suggest</button>' +
			'<button type="button" data-mode="explain">Explain</button></div>' +
			'<label>Instruction</label>' +
			'<textarea id="gx-sel-ai-prompt">Improve clarity while keeping legal meaning.</textarea>' +
			'<label>Result <span class="gx-sel-ai-hint">(click result to replace selection)</span></label>' +
			'<textarea id="gx-sel-ai-output" placeholder="Generated text…"></textarea>' +
			'<div class="gx-sel-ai-err" id="gx-sel-ai-err"></div>' +
			'<div class="gx-sel-ai-actions">' +
			'<button type="button" id="gx-sel-ai-gen">Generate</button>' +
			'<button type="button" id="gx-sel-ai-apply" disabled>Replace selection</button>' +
			'</div></div>';
		document.documentElement.appendChild(root);

		var mode = 'rewrite';
		root.querySelector('#gx-sel-ai-close').addEventListener('click', closeSelectionAiDialog);
		root.addEventListener('click', function (ev) {
			if (ev.target === root) closeSelectionAiDialog();
		});
		var modeBtns = root.querySelectorAll('.gx-sel-ai-modes button');
		for (var i = 0; i < modeBtns.length; i++) {
			modeBtns[i].addEventListener('click', function (ev) {
				mode = ev.currentTarget.getAttribute('data-mode') || 'rewrite';
				for (var j = 0; j < modeBtns.length; j++)
					modeBtns[j].classList.toggle(
						'active',
						modeBtns[j].getAttribute('data-mode') === mode,
					);
			});
		}
		root.querySelector('#gx-sel-ai-gen').addEventListener('click', function () {
			var err = root.querySelector('#gx-sel-ai-err');
			var out = root.querySelector('#gx-sel-ai-output');
			var apply = root.querySelector('#gx-sel-ai-apply');
			var gen = root.querySelector('#gx-sel-ai-gen');
			var selectedText = root.querySelector('#gx-sel-ai-context').value.trim();
			err.textContent = '';
			if (!selectedText) {
				err.textContent = 'No selected text yet — wait a moment or re-select in the document.';
				requestSelectionText(function (t) {
					root.querySelector('#gx-sel-ai-context').value = t || '';
				});
				return;
			}
			gen.disabled = true;
			apply.disabled = true;
			completeAiViaHost(
				{
					mode: mode,
					context: selectedText,
					prompt: root.querySelector('#gx-sel-ai-prompt').value,
				},
				function (e, d) {
					gen.disabled = false;
					if (e) {
						err.textContent = e.message || String(e);
						return;
					}
					out.value = (d && d.text) || '';
					apply.disabled = !out.value.trim() || mode === 'explain';
				},
			);
		});
		function applyReplacement() {
			var text = root.querySelector('#gx-sel-ai-output').value.trim();
			if (!text) return;
			// Keep selected-text field in sync with what we are about to paste.
			root.querySelector('#gx-sel-ai-context').value = text;
			pasteAsTrackedChange(text);
			closeSelectionAiDialog();
		}
		root.querySelector('#gx-sel-ai-apply').addEventListener('click', applyReplacement);
		// Click generated result → copy into Selected text + replace document selection.
		root.querySelector('#gx-sel-ai-output').addEventListener('click', function () {
			var text = root.querySelector('#gx-sel-ai-output').value.trim();
			if (!text) return;
			root.querySelector('#gx-sel-ai-context').value = text;
			applyReplacement();
		});
	}

	function openSelectionAiDialog(seed) {
		ensureSelectionAiDialog();
		var root = document.getElementById('gx-sel-ai');
		if (!root) return;
		root.classList.remove('gx-hidden');
		var ctx = root.querySelector('#gx-sel-ai-context');
		var prompt = root.querySelector('#gx-sel-ai-prompt');
		var out = root.querySelector('#gx-sel-ai-output');
		var apply = root.querySelector('#gx-sel-ai-apply');
		var err = root.querySelector('#gx-sel-ai-err');
		out.value = '';
		apply.disabled = true;
		err.textContent = '';
		if (seed && seed.prompt) prompt.value = seed.prompt;
		if (seed && seed.mode) {
			var modeBtns = root.querySelectorAll('.gx-sel-ai-modes button');
			for (var i = 0; i < modeBtns.length; i++)
				modeBtns[i].classList.toggle(
					'active',
					modeBtns[i].getAttribute('data-mode') === seed.mode,
				);
		}
		// Instant fill from cache, then hard-refresh from engine selection.
		var instant =
			(seed && seed.context) ||
			readClipboardSelection() ||
			lastSelectionText ||
			'';
		ctx.value = instant;
		ctx.placeholder = instant ? '' : 'Loading selection…';
		requestSelectionText(function (text) {
			var t = (text || (seed && seed.context) || '').trim();
			if (t) {
				ctx.value = t;
				lastSelectionText = t;
				ctx.placeholder = '';
			} else if (!ctx.value) {
				err.textContent =
					'Could not read selection. Select text again, then click AI.';
			}
		});
	}

	function closeSelectionAiDialog() {
		var root = document.getElementById('gx-sel-ai');
		if (root) root.classList.add('gx-hidden');
	}

	function ensureContextualAiButton() {
		var map = getMap();
		if (!map || !map.contextToolbar) return;
		if (map.__gxAiCtxBtn) return;
		try {
			map.contextToolbar.insertAdditionalContextButton({
				id: 'gx_ai_sel',
				label: 'AI',
				hint: 'Rewrite selection with AI (track changes)',
				imgurl: selectionAiHost + '/ai-sparkle.svg',
			});
			map.__gxAiCtxBtn = true;
			dbg('registered selection AI context button');
		} catch (e) {
			dbg('context AI button failed', e);
		}
	}

	function injectDomAiIntoContextToolbar() {
		var bar = document.getElementById('context-toolbar');
		if (!bar || bar.classList.contains('hidden')) return;
		if (bar.querySelector('#gx-ai-ctx-dom')) return;
		var btn = document.createElement('button');
		btn.type = 'button';
		btn.id = 'gx-ai-ctx-dom';
		btn.className = 'gx-ai-ctx-dom';
		btn.title = 'Rewrite with AI';
		btn.innerHTML = '<span>✦ AI</span>';
		btn.addEventListener('mousedown', function (ev) {
			ev.preventDefault();
			ev.stopPropagation();
		});
		btn.addEventListener('click', function (ev) {
			ev.preventDefault();
			ev.stopPropagation();
			openSelectionAiDialog({
				mode: 'rewrite',
				prompt: 'Improve clarity while keeping legal meaning.',
			});
		});
		bar.appendChild(btn);
	}

	function hookSelectionAi() {
		var map = getMap();
		if (!map || map.__gxSelAiHooked) return;
		map.__gxSelAiHooked = true;
		ensureContextualAiButton();
		if (typeof map.on === 'function') {
			map.on('postMessage', function (e) {
				var id =
					(e && e.args && (e.args.Id || e.args.id)) ||
					(e && e.Values && (e.Values.Id || e.Values.id));
				var msgId = (e && (e.msgId || e.MessageId)) || '';
				if (
					msgId === 'Clicked_Button' &&
					(id === 'gx_ai_sel' || id === 'gx_ai_assistant')
				) {
					openSelectionAiDialog({
						mode: 'rewrite',
						prompt: 'Improve clarity while keeping legal meaning.',
					});
				}
			});
			map.on('textselection', function () {
				injectDomAiIntoContextToolbar();
				prefetchSelectionOnChange();
			});
			map.on('textselectioncontent', function (e) {
				var plain =
					(e && e.plainText) ||
					(e && e.text) ||
					parseSelectionContentPayload((e && e.msg) || '') ||
					(e && e.html && stripHtml(e.html)) ||
					'';
				if (plain) lastSelectionText = String(plain).trim();
			});
		}
	}

	function bindMarginRedlineActions(card, id) {
		if (!card) return;
		var norm = normalizeRedlineIndex(id);
		if (isNaN(norm)) return;
		var boundKey = String(norm);
		if (card.getAttribute('data-gx-ar-bound') === boundKey) return;
		card.setAttribute('data-gx-ar-bound', boundKey);
		var acceptBtn = card.querySelector('.cool-redline-accept-button');
		var rejectBtn = card.querySelector('.cool-redline-reject-button');
		if (acceptBtn && !acceptBtn.getAttribute('data-gx-ar-bound')) {
			acceptBtn.setAttribute('data-gx-ar-bound', '1');
			acceptBtn.addEventListener(
				'click',
				function (ev) {
					ev.preventDefault();
					ev.stopImmediatePropagation();
					acceptById(norm, false);
				},
				true,
			);
		}
		if (rejectBtn && !rejectBtn.getAttribute('data-gx-ar-bound')) {
			rejectBtn.setAttribute('data-gx-ar-bound', '1');
			rejectBtn.addEventListener(
				'click',
				function (ev) {
					ev.preventDefault();
					ev.stopImmediatePropagation();
					acceptById(norm, true);
				},
				true,
			);
		}
	}

	function decorateChangeCards() {
		if (!isCustomBrandingEnabled()) return;
		selfMutationUntil = Date.now() + 150;
		decorateCommentCards();
		bindOutsideCollapse();
		var cards = document.querySelectorAll(
			'.cool-annotation[id^="comment-container-change-"]',
		);
		for (var i = 0; i < cards.length; i++) {
			var card = cards[i];
			var id = card.id.replace('comment-container-change-', '');
			var c = null;
			for (var j = 0; j < cache.length; j++)
				if (cache[j].id === String(id)) c = cache[j];

			card.classList.add('gx-redline-card');

			var authorEl = card.querySelector('.cool-annotation-content-author');
			var name =
				(c && c.author) || (authorEl ? authorEl.textContent : '') || '?';
			ensureCardChrome(card, name, c && c.dateTime);
			bindMarginRedlineActions(card, c ? c.id : id);

			// colored change text — refresh when full extract text arrives
			if (c) {
				var content = card.querySelector('.cool-annotation-content');
				if (content) {
					var html =
						'<div class="gx-rl-text gx-clamp">' + changeCardHtml(c) + '</div>';
					var existing = content.querySelector('.gx-rl-text');
					var nextSig = changeTextOf(c) + '|' + (findPair(c) && changeTextOf(findPair(c)));
					var prevSig = content.getAttribute('data-gx-text-sig') || '';
					if (!existing || prevSig !== nextSig) {
						content.innerHTML = html;
						content.setAttribute('data-gx-text-sig', nextSig);
						card.removeAttribute('data-gx-seemore-sig');
						relayoutComments();
					}
					if (isMidTruncated(changeTextOf(c)) || isMidTruncated(c.description)) {
						requestStructured();
					}
				}
			}
			ensureMarginSeeMore(card);
		}
	}

	function ensureMarginSeeMore(card) {
		if (!card) return;
		var content =
			card.querySelector('.cool-annotation-content .gx-rl-text') ||
			card.querySelector('.cool-annotation-content');
		if (!content) return;
		content.classList.add('gx-clamp');

		var btn = card.querySelector('.gx-see-more');
		if (!btn) {
			btn = document.createElement('button');
			btn.type = 'button';
			btn.className = 'gx-see-more gx-see-more-hidden';
			btn.setAttribute('data-see-more', '1');
			btn.textContent = 'See more';
			var contentEl = card.querySelector('.cool-annotation-content');
			if (contentEl && contentEl.parentNode) {
				contentEl.parentNode.insertBefore(btn, contentEl.nextSibling);
			} else {
				card.appendChild(btn);
			}
			btn.addEventListener('click', function (ev) {
				ev.preventDefault();
				ev.stopPropagation();
				toggleCardExpanded(card);
			});
		}

		if (!card.getAttribute('data-gx-expand-bound')) {
			card.setAttribute('data-gx-expand-bound', '1');
			card.addEventListener('click', function (ev) {
				if (
					ev.target.closest(
						'.gx-see-more, .gx-mini, .cool-redline-accept-button, .cool-redline-reject-button, .cool-annotation-menu, .cool-annotation-menu-redline, .gx-ask-ai',
					)
				)
					return;
				expandOnlyCard(card);
			});
		}

		// Re-measuring on every decoration pass toggled the button, which changed
		// the card height behind Collabora's layout. Measure once per content
		// state, and tell the comment column when the height really moved.
		var expanded = card.classList.contains('gx-expanded');
		var sig =
			(expanded ? 'e|' : 'c|') +
			(content.getAttribute('data-gx-text-sig') || content.textContent || '').length;
		if (card.getAttribute('data-gx-seemore-sig') === sig) return;
		// A hidden card measures 0 — leave the signature unset so it is measured
		// again once Collabora shows it.
		if (!content.clientHeight) return;
		card.setAttribute('data-gx-seemore-sig', sig);

		var needs = expanded || content.scrollHeight > content.clientHeight + 4;
		var wasHidden = btn.classList.contains('gx-see-more-hidden');
		if (needs === wasHidden) {
			btn.classList.toggle('gx-see-more-hidden', !needs);
			relayoutComments();
		}
		setSeeMoreLabel(card, expanded);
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
		if (text.indexOf('jsdialog:') !== -1) {
			setTimeout(enrichManageChangesDialog, 120);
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
		var host =
			document.getElementById('viewMode') ||
			document.getElementById('permissionmode-container') ||
			document.getElementById('userListHeader') ||
			document.querySelector('#toolbar-wrapper') ||
			document.body;
		if (!host) return;
		var btn = document.createElement('button');
		btn.type = 'button';
		btn.id = 'gx-review-record';
		btn.innerHTML = '<span class="gx-dot" aria-hidden="true"></span>Review (Record)';
		btn.addEventListener('click', function (ev) {
			ev.preventDefault();
			ev.stopPropagation();
			toggleTrackChangesRecord();
		});
		// Prefer sitting next to the Editing dropdown
		var editing =
			document.getElementById('viewModeDropdownButton') ||
			document.getElementById('viewModeDropdown');
		var viewMode = document.getElementById('viewMode');
		var nav = document.querySelector('.main-nav');
		if (viewMode && viewMode.parentNode) {
			// Keep Review in the right cluster, after Editing
			viewMode.parentNode.insertBefore(btn, viewMode.nextSibling);
		} else if (editing && editing.parentNode) {
			editing.parentNode.insertBefore(btn, editing.nextSibling);
		} else if (nav) {
			nav.appendChild(btn);
		} else {
			host.appendChild(btn);
		}
		syncReviewRecordUi();
	}

	/** When the Viewing/Editing popup opens, inject a Review (Record) row. */
	function injectReviewIntoModeMenu() {
		var menus = document.querySelectorAll(
			'.entrypoint-menu, .jsdialog.ui-menu, .ui-menu, [role="menu"], .jsdialog-window',
		);
		for (var m = 0; m < menus.length; m++) {
			var menu = menus[m];
			var text = (menu.textContent || '').toLowerCase();
			if (
				text.indexOf('editing') === -1 &&
				text.indexOf('viewing') === -1 &&
				text.indexOf('edit mode') === -1
			)
				continue;
			if (menu.querySelector('.gx-review-item')) {
				syncReviewRecordUi();
				continue;
			}
			var on = isTrackChangesOn();
			var item = document.createElement('div');
			item.className = 'ui-menu-entry gx-review-item' + (on ? ' gx-on' : '');
			item.setAttribute('role', 'menuitem');
			item.style.cssText =
				'padding:8px 14px;cursor:pointer;font-size:13px;display:flex;align-items:center;gap:6px;';
			item.innerHTML =
				'<span class="gx-review-check">' +
				(on ? '✓ ' : '') +
				'</span><span>Review (Record)</span>';
			item.addEventListener('click', function (ev) {
				ev.preventDefault();
				ev.stopPropagation();
				toggleTrackChangesRecord();
				// close popup if Collabora left a dismissible overlay
				var overlay = document.querySelector('.jsdialog-overlay, .modalpopup');
				if (overlay) overlay.click();
			});
			menu.appendChild(item);
		}
	}

	function decorateUserListAvatars() {
		/* Header presence avatars stay as Collabora stock images.
		 * Remove any initials chips we may have injected earlier. */
		var header = document.getElementById('userListHeader');
		if (!header) return;
		var chips = header.querySelectorAll('.gx-avatar');
		for (var i = 0; i < chips.length; i++) chips[i].remove();
		var marked = header.querySelectorAll('.gx-no-stock-avatar');
		for (var j = 0; j < marked.length; j++)
			marked[j].classList.remove('gx-no-stock-avatar');
	}

	/* ---------------- zoom / sidebar (UI only — never touch TC / mode) ---------------- */

	var zoomDone = false;
	var zoomKillTimer = null;
	var sidebarOpenedOnce = false;

	function disableFeedbackPrefs() {
		try {
			var prefs =
				(window.L && window.L.prefs) ||
				window.prefs ||
				(window.app && window.app.prefs);
			if (prefs && typeof prefs.set === 'function') {
				prefs.set('WSDFeedbackEnabled', false);
				if (typeof prefs.remove === 'function')
					prefs.remove('WSDFeedbackCount');
			}
		} catch (e) {
			/* ignore */
		}
	}

	function dismissFeedback() {
		try {
			disableFeedbackPrefs();
			var wraps = document.querySelectorAll(
				'#iframe-feedback, .iframe-feedback, [id="iframe-feedback"]',
			);
			for (var j = 0; j < wraps.length; j++)
				wraps[j].style.setProperty('display', 'none', 'important');
			var never = document.getElementById('feedback-never');
			if (never) {
				try {
					never.click();
				} catch (e1) {
					/* ignore */
				}
			}
			var closes = document.querySelectorAll(
				'#iframe-feedback .close-button, #iframe-feedback .ui-dialog-titlebar-close, [id="iframe-feedback"] .close-button',
			);
			for (var i = 0; i < closes.length; i++) {
				try {
					closes[i].click();
				} catch (e2) {
					/* ignore */
				}
			}
		} catch (e3) {
			/* ignore */
		}
	}

	function dismissWelcome() {
		try {
			var wraps = document.querySelectorAll(
				'.iframe-welcome-wrap, #iframe-welcome-content',
			);
			for (var j = 0; j < wraps.length; j++)
				wraps[j].style.setProperty('display', 'none', 'important');
			var closes = document.querySelectorAll(
				'.iframe-welcome-wrap .close-button, .about-dialog .ui-dialog-titlebar-close',
			);
			for (var i = 0; i < closes.length; i++) {
				try {
					closes[i].click();
				} catch (e) {
					/* ignore */
				}
			}
		} catch (e2) {
			/* ignore */
		}
	}

	function dismissNags() {
		dismissWelcome();
		dismissFeedback();
	}

	function isZoomDialog(el) {
		if (!el || !el.textContent) return false;
		/* Never treat menubutton / mode dropdown popups as zoom dialogs */
		if (el.classList && el.classList.contains('modalpopup')) return false;
		if (el.id && /viewMode|Dropdown/i.test(el.id)) return false;
		var t = el.textContent;
		return /Zoom\s*&\s*View Layout|Zoom Factor/i.test(t);
	}

	/** Instantly kill Zoom dialog — Cancel / X / remove. Never send Zoom UNO. */
	function killZoomDialog() {
		try {
			var dialogs = document.querySelectorAll(
				'.ui-dialog, .jsdialog-container, .lokdialog_container, .jsdialog-overlay',
			);
			for (var i = 0; i < dialogs.length; i++) {
				var d = dialogs[i];
				if (d.classList && d.classList.contains('modalpopup')) continue;
				if (d.id && /viewMode|Dropdown/i.test(d.id)) continue;
				if (!isZoomDialog(d) && !(d.classList && d.classList.contains('jsdialog-overlay')))
					continue;
				if (d.classList && d.classList.contains('jsdialog-overlay')) {
					var open = document.querySelectorAll(
						'.ui-dialog:not(.modalpopup), .jsdialog-container:not(.modalpopup)',
					);
					var anyZoom = false;
					for (var k = 0; k < open.length; k++)
						if (isZoomDialog(open[k])) anyZoom = true;
					if (!anyZoom) continue;
				}
				var cancel =
					d.querySelector('#cancel') ||
					d.querySelector('button#cancel') ||
					d.querySelector('.ui-dialog-titlebar-close') ||
					d.querySelector('[aria-label="Close"]');
				if (!cancel) {
					var btns = d.querySelectorAll('button');
					for (var b = 0; b < btns.length; b++) {
						var lab = (btns[b].textContent || '').trim();
						if (/^cancel$/i.test(lab) || lab === '×' || lab === '✕') {
							cancel = btns[b];
							break;
						}
					}
				}
				if (cancel) {
					try {
						cancel.click();
					} catch (eC) {
						/* ignore */
					}
				}
				try {
					if (d.parentNode && isZoomDialog(d)) d.parentNode.removeChild(d);
				} catch (eR) {
					try {
						d.style.setProperty('display', 'none', 'important');
					} catch (eS) {
						/* ignore */
					}
				}
			}
		} catch (e) {
			/* ignore */
		}
	}

	function startZoomDialogKiller() {
		if (zoomKillTimer) return;
		zoomKillTimer = setInterval(killZoomDialog, 250);
	}

	/**
	 * Reach ~100% without ANY .uno:Zoom* command (those open the dialog).
	 * Uses map tile zoom default + status-bar zoomreset if present.
	 */
	function ensureZoom100() {
		if (zoomDone) {
			killZoomDialog();
			return true;
		}
		var map = getMap();
		if (!map) return false;

		try {
			if (typeof map.setZoom === 'function') {
				var target =
					typeof map.options.defaultZoom === 'number'
						? map.options.defaultZoom
						: typeof map.options.zoom === 'number'
							? map.options.zoom
							: null;
				if (target !== null) {
					map.setZoom(target, { animate: false }, false);
					dbg('map.setZoom → defaultZoom', target);
				}
			}
		} catch (e0) {
			/* ignore */
		}

		try {
			var reset =
				document.querySelector('#toolbar-down #zoomreset') ||
				document.querySelector('#toolbar-down .unoZoomReset') ||
				document.querySelector('#toolbar-down [id*="zoomreset" i]') ||
				document.querySelector('#toolbar-down [title*="Reset zoom" i]') ||
				document.querySelector('#toolbar-down [title*="100%" i]');
			if (reset) reset.click();
		} catch (e1) {
			/* ignore */
		}

		zoomDone = true;
		killZoomDialog();
		return true;
	}

	function scheduleZoom100() {
		startZoomDialogKiller();
		dismissNags();

		var fired = false;
		function once() {
			if (fired) return;
			fired = true;
			ensureZoom100();
			dismissNags();
			killZoomDialog();
		}
		setTimeout(once, 1200);
		var map = getMap();
		if (map && typeof map.on === 'function' && !map.__gxZoomHooked) {
			map.__gxZoomHooked = true;
			map.on('docloaded', function () {
				setTimeout(once, 800);
			});
		}
	}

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
		var nav = document.querySelector('.main-nav') || document.body;
		if (!nav) return;
		var btn = document.createElement('button');
		btn.type = 'button';
		btn.id = 'gx-sidebar-toggle';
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
		var review = document.getElementById('gx-review-record');
		if (review && review.parentNode === nav) nav.appendChild(btn);
		else nav.appendChild(btn);
		syncSidebarToggleUi();
	}

	/* ---------------- boot ---------------- */

	var booted = false;
	function boot() {
		try {
			if (!document.body) {
				setTimeout(boot, 300);
				return;
			}
			ensureBrandingToggle();
			disableFeedbackPrefs();
			dismissNags();
			applyBrandingMode(getBrandingMode(), { skipBootWork: true });

			if (isCustomBrandingEnabled()) {
				// Collabora may recreate body nodes; recreate panel if missing.
				if (!document.getElementById('gramx-changes-root')) {
					panelEl = null;
					fabEl = null;
				}
				ensureUi();
				renderPanel();
				hookSocket();
				refreshCache();
				ensureReviewRecordButton();
				ensureSidebarToggle();
				decorateUserListAvatars();
				injectReviewIntoModeMenu();
				hookSelectionAi();
				ensureContextualAiButton();
				injectDomAiIntoContextToolbar();
			}

			if (!booted) {
				booted = true;
				if (isCustomBrandingEnabled()) {
					scheduleZoom100();
					setTimeout(ensureSidebarOpenOnce, 1800);
					setTimeout(ensureContextualAiButton, 2000);
					setTimeout(hookSelectionAi, 2000);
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
						ensureReviewRecordButton();
						ensureSidebarToggle();
						decorateUserListAvatars();
						injectReviewIntoModeMenu();
						syncReviewRecordUi();
						syncSidebarToggleUi();
						decorateChangeCards();
						hookSelectionAi();
						ensureContextualAiButton();
						injectDomAiIntoContextToolbar();
						killZoomDialog();
						dismissNags();
					} catch (e) {
						console.warn('[gramx-poc] tick', e);
					}
				}, 5000);
				var mo = new MutationObserver(function () {
					if (!isCustomBrandingEnabled()) return;
					// Skip the echo of our own decoration writes; the periodic
					// tick still catches anything genuinely new.
					if (Date.now() < selfMutationUntil) return;
					if (decorateTimer) clearTimeout(decorateTimer);
					decorateTimer = setTimeout(function () {
						decorateTimer = null;
						if (!isCustomBrandingEnabled()) return;
						enrichManageChangesDialog();
						decorateChangeCards();
						decorateUserListAvatars();
						injectReviewIntoModeMenu();
						ensureReviewRecordButton();
						ensureSidebarToggle();
						injectDomAiIntoContextToolbar();
						killZoomDialog();
						dismissNags();
					}, 400);
				});
				mo.observe(document.body, { childList: true, subtree: true });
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
