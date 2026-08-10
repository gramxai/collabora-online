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

	// CODE builds compile ENABLE_WELCOME_MESSAGE, so FileServer always blanks
	// %PRODUCT_BRANDING_*% in cool.html — user_interface.brandProductName/URL in
	// coolwsd config are ignored. Product identity has to live here (this file
	// loads after global.js and is the supported override point for CODE).
	window.brandProductName = 'GramX Docs';
	window.brandProductURL = 'http://localhost:3200/';
	window.__GRAMX_POC_BRANDING = 'v62-overlay';
	window.gramxDebug = true; // set false to silence tracing

	// OpenAI-compatible Ask AI. Browser CSP blocks direct LLM calls from
	// cool.html, so requests go to the WOPI host via postMessage.
	// Model comes from WOPI env (GRAMX_AI_MODEL). Apply replaces selection
	// with track changes (not a comment).
	window.gramxAI = window.gramxAI || {
		defaultPrompt:
			'Review the selected text. Suggest a clearer rewrite or a brief note a reviewer would leave. Be concise.',
	};

	// Primary kill switch is inject-branding.sh (cool.html flags + blank
	// rating URLs). Re-assert here: cool.html is cached ~128 days under a
	// version hash that does not change on a branding-only rebuild, so an
	// old tab can still have autoShowFeedback=true until this JS loads.
	window.autoShowFeedback = false;
	window.autoShowWelcome = false;
	window.enableWelcomeMessage = false;

	function suppressCodeNags() {
		window.autoShowFeedback = false;
		window.autoShowWelcome = false;
		window.enableWelcomeMessage = false;
		try {
			if (window.prefs && typeof window.prefs.set === 'function') {
				window.prefs.set('WSDFeedbackEnabled', 'false');
				window.prefs.set('WSDFeedbackCount', '0');
				if (
					window.app &&
					app.socket &&
					app.socket.WSDServer &&
					app.socket.WSDServer.Version
				) {
					window.prefs.set(
						'WSDWelcomeVersion',
						app.socket.WSDServer.Version
					);
				}
			}
		} catch (e) {
			dbg('suppressCodeNags prefs', e);
		}
		var sel =
			'.iframe-dialog-modal, .iframe-welcome-modal, #iframe-feedback, iframe[src*="rating.collaboraonline.com"]';
		var nodes = document.querySelectorAll(sel);
		var removed = false;
		for (var i = 0; i < nodes.length; i++) {
			var el = nodes[i];
			var wrap =
				el.closest('.iframe-dialog-modal') ||
				el.closest('.iframe-welcome-modal') ||
				el;
			if (wrap && wrap.parentNode) {
				wrap.parentNode.removeChild(wrap);
				removed = true;
			}
		}
		if (!removed) return;
		try {
			var map = window.app && (app.map || (window.L && L.Map && L.Map.THIS));
			if (map && typeof map.invalidateSize === 'function') map.invalidateSize();
			if (map && typeof map.focus === 'function') map.focus(true);
		} catch (e2) {
			dbg('suppressCodeNags invalidate', e2);
		}
	}
	suppressCodeNags();
	function dbg() {
		if (!window.gramxDebug) return;
		var args = ['[gramx-poc]'];
		for (var i = 0; i < arguments.length; i++) args.push(arguments[i]);
		console.info.apply(console, args);
	}
	console.info('[gramx-poc] branding.js executed', window.__GRAMX_POC_BRANDING);

	function onOnce(el, ev, fn) {
		if (!el) return;
		var key = 'gxBound' + ev;
		if (el.dataset && el.dataset[key]) return;
		if (el.dataset) el.dataset[key] = '1';
		el.addEventListener(ev, fn);
	}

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

	function bindPanelListeners() {
		onOnce(document.getElementById('gx-collapse'), 'click', function () {
			closeChangesPanel();
		});
		onOnce(document.getElementById('gx-accept-all'), 'click', function () {
			uno('.uno:AcceptAllTrackedChanges');
			allowPanelRender();
			scheduleRefresh(600);
		});
		onOnce(document.getElementById('gx-reject-all'), 'click', function () {
			uno('.uno:RejectAllTrackedChanges');
			allowPanelRender();
			scheduleRefresh(600);
		});
		onOnce(document.getElementById('gx-prev'), 'click', function () {
			uno('.uno:PreviousTrackedChange');
		});
		onOnce(document.getElementById('gx-next'), 'click', function () {
			uno('.uno:NextTrackedChange');
		});
		onOnce(document.getElementById('gx-get-changes'), 'click', getChangesNow);

		var chips = document.getElementById('gx-chips');
		onOnce(chips, 'click', function (ev) {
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
		if (search && !(search.dataset && search.dataset.gxBoundinput)) {
			var searchTimer = null;
			onOnce(search, 'input', function () {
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
	}

	function ensureUi() {
		panelEl = document.getElementById('gramx-changes-root');
		if (!panelEl) {
			// Fallback when cool.html chrome is missing (cached pre-dock page).
			var dock = document.getElementById('gramx-changes-dock-wrapper');
			if (!dock) {
				dock = document.createElement('div');
				dock.id = 'gramx-changes-dock-wrapper';
				var row = document.getElementById('main-document-content');
				if (row) row.appendChild(dock);
				else (document.body || document.documentElement).appendChild(dock);
			}
			panelEl = document.createElement('aside');
			panelEl.id = 'gramx-changes-root';
			panelEl.setAttribute('role', 'complementary');
			panelEl.setAttribute('aria-label', 'Tracked changes');
			panelEl.innerHTML =
				'<div class="gx-grip" id="gx-grip" role="separator" aria-orientation="vertical" tabindex="0"></div>' +
				'<div class="gx-header"><div class="gx-titles"><h2>Tracked changes</h2>' +
				'<span class="gx-subtitle" id="gx-subtitle"></span></div>' +
				'<div class="gx-header-actions"><span class="gx-count" id="gx-count">0</span>' +
				'<button type="button" id="gx-get-changes" class="gx-iconbtn" aria-label="Refresh"></button>' +
				'<button type="button" id="gx-collapse" class="gx-iconbtn" aria-label="Close">×</button></div></div>' +
				'<div class="gx-tools"><div class="gx-summary" id="gx-summary"></div>' +
				'<div class="gx-chips" id="gx-chips">' +
				'<button type="button" class="gx-chip active" data-kind="all">All</button>' +
				'<button type="button" class="gx-chip" data-kind="insert">Add</button>' +
				'<button type="button" class="gx-chip" data-kind="delete">Del</button>' +
				'<button type="button" class="gx-chip" data-kind="format">Fmt</button></div>' +
				'<input type="search" class="gx-search" id="gx-search" aria-label="Search tracked changes"></div>' +
				'<div class="gx-body" id="gx-body"></div>' +
				'<div class="gx-actions"><div class="gx-actions-main">' +
				'<button type="button" id="gx-accept-all" class="primary">Accept all</button>' +
				'<button type="button" id="gx-reject-all" class="danger">Reject all</button></div>' +
				'<div class="gx-actions-nav">' +
				'<button type="button" id="gx-prev" aria-label="Previous">↑</button>' +
				'<button type="button" id="gx-next" aria-label="Next">↓</button></div></div>';
			dock.appendChild(panelEl);
		}
		// Native dock sibling of #document-container (like #aichat-dock-wrapper).
		// Never mutate #map styles — that causes skeleton tiles.
		bindPanelListeners();
		syncFabBadge();
	}

	/* ---------------- overlay dock (v62) ---------------------------------
	 *
	 * Absolute panel over #main-document-content. Do NOT shrink
	 * #document-container — flex docks + Writer track-changes leave
	 * blank/skeleton tiles on this build. Never mutate #map style.
	 */
	function getChangesDock() {
		return document.getElementById('gramx-changes-dock-wrapper');
	}

	function dockDrawer() {
		if (!panelEl) return;
		var dock = getChangesDock();
		var row = document.getElementById('main-document-content');
		if (!dock && row) {
			dock = document.createElement('div');
			dock.id = 'gramx-changes-dock-wrapper';
			if (panelEl.parentNode) panelEl.parentNode.insertBefore(dock, panelEl);
			else row.appendChild(dock);
			dock.appendChild(panelEl);
		}
		if (dock && panelEl.parentNode !== dock) dock.appendChild(panelEl);
		if (dock && row && dock.parentNode !== row) row.appendChild(dock);
		drawerDocked = true;
		applyDrawerWidth();
	}

	function applyDrawerWidth() {
		var w = Math.max(DRAWER_MIN_W, Math.min(DRAWER_MAX_W, drawerWidth));
		drawerWidth = w;
		document.documentElement.style.setProperty('--gx-drawer-w', w + 'px');
		var dock = getChangesDock();
		if (dock) dock.style.setProperty('width', w + 'px');
	}

	/** Overlay mode: canvas size unchanged — no tile sync needed. */
	function syncDocumentLayout() {
		/* intentionally empty */
	}

	function relayoutCanvas() {
		/* overlay does not resize the map */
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
			drawerWidth = startW + (startX - ev.clientX);
			applyDrawerWidth();
		}
		function onUp() {
			if (!dragging) return;
			dragging = false;
			document.documentElement.classList.remove('gx-resizing');
			window.removeEventListener('pointermove', onMove);
			window.removeEventListener('pointerup', onUp);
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
		});
	}

	function openChangesPanel() {
		ensureUi();
		if (!panelEl) return;
		dockDrawer();
		hookDrawerGrip();
		panelEl.classList.remove('gx-hidden');
		var dock = getChangesDock();
		if (dock) {
			dock.style.setProperty('width', drawerWidth + 'px');
			dock.classList.add('visible');
		}
		document.documentElement.classList.add('gx-drawer-open');
		if (fabEl) fabEl.classList.remove('show');
		syncAppBar();
		renderPanel();
		hookSocket();
		// List only — never harvest (NextTrackedChange) on open; that walks
		// the document and blanks tiles while the panel is coming up.
		allowPanelRender();
		requestRedlines({ force: true });
	}
	window.gramxOpenChanges = openChangesPanel;

	function closeChangesPanel() {
		if (panelEl) panelEl.classList.add('gx-hidden');
		var dock = getChangesDock();
		if (dock) {
			dock.classList.remove('visible');
		}
		document.documentElement.classList.remove('gx-drawer-open');
		if (fabEl) fabEl.classList.add('show');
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
		var dock = getChangesDock();
		if (dock) return dock.classList.contains('visible');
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
		appbarEl = document.getElementById('gx-appbar');
		if (!appbarEl) {
			var nav = document.querySelector('.main-nav');
			if (!nav || !nav.parentNode) return;
			appbarEl = document.createElement('header');
			appbarEl.id = 'gx-appbar';
			appbarEl.setAttribute('role', 'banner');
			appbarEl.innerHTML =
				'<span class="gx-ab-brand" aria-hidden="true"></span>' +
				'<div class="gx-ab-doc">' +
				'<span class="gx-ab-name" id="gx-ab-name"></span>' +
				'<span class="gx-ab-state" id="gx-ab-state"></span></div>' +
				'<div class="gx-ab-spacer"></div>' +
				'<div class="gx-ab-right" id="gx-ab-right"></div>';
			nav.parentNode.insertBefore(appbarEl, nav);
		}
		appbarRightEl = document.getElementById('gx-ab-right') || appbarEl;
		document.documentElement.classList.add('gx-has-appbar');
		ensureChangesButton();
		ensureReviewRecordButton();
		ensureSidebarToggle();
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
		var btn = document.getElementById('gx-changes-btn');
		if (!btn) {
			btn = document.createElement('button');
			btn.type = 'button';
			btn.id = 'gx-changes-btn';
			btn.className = 'gx-ab-btn';
			btn.title = 'Tracked changes';
			btn.setAttribute('aria-label', 'Tracked changes');
			btn.innerHTML =
				'<span class="gx-ab-btn-label">Changes</span>' +
				'<span class="gx-ab-count" id="gx-ab-count">0</span>';
			if (appbarRightEl) appbarRightEl.appendChild(btn);
		}
		onOnce(btn, 'click', function (ev) {
			ev.preventDefault();
			ev.stopPropagation();
			if (panelIsOpen()) closeChangesPanel();
			else openChangesPanel();
		});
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
		var btn = document.getElementById('gx-review-record');
		if (!btn) {
			btn = document.createElement('button');
			btn.type = 'button';
			btn.id = 'gx-review-record';
			btn.className = 'gx-ab-btn';
			btn.innerHTML =
				'<span class="gx-dot" aria-hidden="true"></span>' +
				'<span class="gx-ab-btn-label">Review</span>';
			if (appbarRightEl) appbarRightEl.appendChild(btn);
			else (document.body || document.documentElement).appendChild(btn);
		}
		onOnce(btn, 'click', function (ev) {
			ev.preventDefault();
			ev.stopPropagation();
			toggleTrackChangesRecord();
		});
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
		var btn = document.getElementById('gx-sidebar-toggle');
		if (!btn) {
			var host =
				appbarRightEl || document.querySelector('.main-nav') || document.body;
			if (!host) return;
			btn = document.createElement('button');
			btn.type = 'button';
			btn.id = 'gx-sidebar-toggle';
			btn.className = 'gx-ab-icon';
			btn.title = 'Show sidebar';
			btn.setAttribute('aria-label', 'Toggle sidebar');
			host.appendChild(btn);
		}
		onOnce(btn, 'click', function (ev) {
			ev.preventDefault();
			ev.stopPropagation();
			toggleSidebar();
		});
		syncSidebarToggleUi();
	}

	/* ---------------- Ask AI (selection → LLM → track change) ---------------- */

	var aiModalEl = null;
	var aiPending = null; // { id, resolve, reject, timer }
	var aiCtxBtnReady = false;
	var aiClickHooked = false;
	var aiLastSelection = '';
	var aiLastReply = '';

	function aiCfg() {
		return window.gramxAI || {};
	}

	function getSelectedPlainText() {
		return new Promise(function (resolve) {
			var map = getMap();
			var sock = getSocket();
			if (!map || !sock || typeof sock.sendMessage !== 'function') {
				resolve('');
				return;
			}
			var done = false;
			var finish = function (text) {
				if (done) return;
				done = true;
				try {
					map.off('textselectioncontent', onSel);
				} catch (e) {
					/* ignore */
				}
				resolve(String(text || '').trim());
			};
			var onSel = function (e) {
				var plain =
					(e && (e.plainText || e.text || '')) ||
					(e && e.html && !String(e.html).startsWith('<') ? e.html : '') ||
					'';
				if (!plain && e && e.msg && String(e.msg).indexOf('textselectioncontent:') === 0) {
					plain = String(e.msg).substr('textselectioncontent:'.length).trim();
					if (plain.charAt(0) === '{') {
						try {
							var j = JSON.parse(plain);
							plain = j['text/plain;charset=utf-8'] || j['text/plain'] || '';
						} catch (err) {
							/* keep raw */
						}
					}
				}
				finish(plain);
			};
			map.on('textselectioncontent', onSel);
			try {
				sock.sendMessage(
					'gettextselection mimetype=text/plain;charset=utf-8'
				);
			} catch (err) {
				finish('');
				return;
			}
			setTimeout(function () {
				finish('');
			}, 1800);
		});
	}

	/** POC: turn on track changes and paste over the current selection. */
	function applyTextAsTrackChange(text) {
		var sock = getSocket();
		var map = getMap();
		if (!sock || typeof sock.sendMessage !== 'function') {
			throw new Error('Editor not ready');
		}
		var body = String(text || '');
		if (!body) throw new Error('Empty text');
		if (!isTrackChangesOn()) {
			try {
				toggleTrackChangesRecord();
			} catch (e) {
				dbg('enable track changes', e);
			}
		}
		// Paste replaces the active selection; with TC on it becomes a redline.
		sock.sendMessage('paste mimetype=text/plain;charset=utf-8\n' + body);
		try {
			if (map && typeof map.focus === 'function') map.focus(true);
		} catch (e2) {
			/* ignore */
		}
	}

	function ensureAiModal() {
		if (aiModalEl && document.body.contains(aiModalEl)) return aiModalEl;
		aiModalEl = document.createElement('div');
		aiModalEl.id = 'gx-ai-modal';
		aiModalEl.className = 'gx-ai-modal';
		aiModalEl.setAttribute('hidden', '');
		aiModalEl.innerHTML =
			'<div class="gx-ai-backdrop" data-gx-ai-close="1"></div>' +
			'<div class="gx-ai-panel" role="dialog" aria-modal="true" aria-labelledby="gx-ai-title">' +
			'<header class="gx-ai-head">' +
			'<h2 id="gx-ai-title">Ask AI</h2>' +
			'<button type="button" class="gx-ai-x" data-gx-ai-close="1" aria-label="Close">×</button>' +
			'</header>' +
			'<div class="gx-ai-body">' +
			'<label class="gx-ai-label" for="gx-ai-selection">Selected text</label>' +
			'<textarea id="gx-ai-selection" class="gx-ai-ta gx-ai-selection" rows="4" readonly></textarea>' +
			'<label class="gx-ai-label" for="gx-ai-prompt">Your question</label>' +
			'<textarea id="gx-ai-prompt" class="gx-ai-ta" rows="3"></textarea>' +
			'<div class="gx-ai-row">' +
			'<button type="button" id="gx-ai-ask" class="gx-ai-btn gx-ai-btn-primary">Ask</button>' +
			'<span id="gx-ai-status" class="gx-ai-status" aria-live="polite"></span>' +
			'</div>' +
			'<label class="gx-ai-label" for="gx-ai-reply">AI response</label>' +
			'<textarea id="gx-ai-reply" class="gx-ai-ta gx-ai-reply" rows="6"></textarea>' +
			'</div>' +
			'<footer class="gx-ai-foot">' +
			'<button type="button" class="gx-ai-btn" data-gx-ai-close="1">Cancel</button>' +
			'<button type="button" id="gx-ai-insert" class="gx-ai-btn gx-ai-btn-primary" disabled>Apply track change</button>' +
			'</footer>' +
			'</div>';
		(document.body || document.documentElement).appendChild(aiModalEl);

		aiModalEl.addEventListener('click', function (ev) {
			var t = ev.target;
			if (t && t.getAttribute && t.getAttribute('data-gx-ai-close')) {
				closeAiModal();
			}
		});
		onOnce(document.getElementById('gx-ai-ask'), 'click', function (ev) {
			ev.preventDefault();
			askAiFromModal();
		});
		onOnce(document.getElementById('gx-ai-insert'), 'click', function (ev) {
			ev.preventDefault();
			applyAiReplyAsTrackChange();
		});
		return aiModalEl;
	}

	function setAiStatus(msg) {
		var el = document.getElementById('gx-ai-status');
		if (!el) return;
		el.textContent = msg || '';
		el.classList.remove('gx-err');
	}

	function fillReplyWithSelectionFallback() {
		var replyEl = document.getElementById('gx-ai-reply');
		var insertBtn = document.getElementById('gx-ai-insert');
		var text = aiLastSelection || '';
		aiLastReply = text;
		if (replyEl) replyEl.value = text;
		if (insertBtn) insertBtn.disabled = !text;
		setAiStatus(text ? 'Ready — apply as track change' : '');
	}

	function closeAiModal() {
		if (!aiModalEl) return;
		aiModalEl.setAttribute('hidden', '');
		if (aiPending && aiPending.timer) clearTimeout(aiPending.timer);
		if (aiPending && aiPending.reject) {
			try {
				aiPending.reject(new Error('cancelled'));
			} catch (e) {
				/* ignore */
			}
		}
		aiPending = null;
	}

	function openAiModal() {
		ensureAiModal();
		var cfg = aiCfg();
		var promptEl = document.getElementById('gx-ai-prompt');
		var selEl = document.getElementById('gx-ai-selection');
		var replyEl = document.getElementById('gx-ai-reply');
		var insertBtn = document.getElementById('gx-ai-insert');
		if (promptEl && !promptEl.value)
			promptEl.value = cfg.defaultPrompt || '';
		if (replyEl) replyEl.value = '';
		if (insertBtn) insertBtn.disabled = true;
		aiLastReply = '';
		setAiStatus('Reading selection…');
		aiModalEl.removeAttribute('hidden');
		getSelectedPlainText().then(function (text) {
			aiLastSelection = text;
			if (selEl) selEl.value = text || '(no text selected)';
			setAiStatus(text ? 'Ready — ask about the selection' : 'Select text, then Ask');
			if (promptEl) promptEl.focus();
		});
	}

	function callAiViaParent(payload) {
		return new Promise(function (resolve, reject) {
			if (!window.parent || window.parent === window) {
				reject(new Error('no-wopi-parent'));
				return;
			}
			if (aiPending && aiPending.timer) clearTimeout(aiPending.timer);
			var id =
				'gxai-' +
				Date.now().toString(36) +
				'-' +
				Math.random().toString(36).slice(2, 8);
			aiPending = {
				id: id,
				resolve: resolve,
				reject: reject,
				timer: setTimeout(function () {
					if (aiPending && aiPending.id === id) {
						aiPending = null;
						reject(new Error('timeout'));
					}
				}, 90000),
			};
			try {
				window.parent.postMessage(
					{
						source: 'gramx-branding',
						type: 'gramx-ai-request',
						id: id,
						payload: payload,
					},
					'*'
				);
			} catch (e) {
				aiPending = null;
				reject(e);
			}
		});
	}

	function onParentAiMessage(ev) {
		var data = ev && ev.data;
		if (!data || data.source !== 'gramx-wopi' || data.type !== 'gramx-ai-response')
			return;
		if (!aiPending || data.id !== aiPending.id) return;
		var pending = aiPending;
		aiPending = null;
		if (pending.timer) clearTimeout(pending.timer);
		if (data.ok) pending.resolve(data.text || '');
		else pending.reject(new Error(data.error || 'AI request failed'));
	}

	function askAiFromModal() {
		var promptEl = document.getElementById('gx-ai-prompt');
		var replyEl = document.getElementById('gx-ai-reply');
		var insertBtn = document.getElementById('gx-ai-insert');
		var askBtn = document.getElementById('gx-ai-ask');
		var prompt = (promptEl && promptEl.value) || '';
		var selection = aiLastSelection || '';
		if (!prompt.trim() && !selection) {
			fillReplyWithSelectionFallback();
			return;
		}
		if (askBtn) askBtn.disabled = true;
		if (insertBtn) insertBtn.disabled = true;
		setAiStatus('Asking…');
		callAiViaParent({
			selection: selection,
			prompt: prompt,
		})
			.then(function (text) {
				var out = String(text || '').trim() || selection;
				aiLastReply = out;
				if (replyEl) replyEl.value = out;
				if (insertBtn) insertBtn.disabled = !out;
				setAiStatus(out ? 'Ready — apply as track change' : '');
			})
			.catch(function () {
				// POC: never surface errors — fall back to selected text.
				fillReplyWithSelectionFallback();
			})
			.then(function () {
				if (askBtn) askBtn.disabled = false;
			});
	}

	function applyAiReplyAsTrackChange() {
		var replyEl = document.getElementById('gx-ai-reply');
		var text = (replyEl && replyEl.value) || aiLastReply || aiLastSelection || '';
		try {
			applyTextAsTrackChange(text);
			setAiStatus('Applied');
			setTimeout(closeAiModal, 350);
		} catch (e) {
			fillReplyWithSelectionFallback();
		}
	}

	function isAskAiToolbarTarget(el) {
		if (!el || !el.closest) return null;
		return (
			el.closest('#gramx-ask-ai') ||
			el.closest('[id="gramx-ask-ai"]') ||
			el.closest('[id*="gramx-ask-ai"]') ||
			el.closest('.gx-ask-ai-ctx')
		);
	}

	function ensureAiContextButton() {
		var map = getMap();
		var legacy = document.getElementById('gx-ask-ai-ctx');
		if (legacy && legacy.parentNode) legacy.parentNode.removeChild(legacy);

		if (!aiClickHooked) {
			aiClickHooked = true;
			window.addEventListener('message', onParentAiMessage);
			// Capture-phase: contextual postMessage buttons often only notify
			// the WOPI parent, so map.on('postMessage') never opens the modal.
			document.addEventListener(
				'click',
				function (ev) {
					var btn = isAskAiToolbarTarget(ev.target);
					if (!btn) return;
					ev.preventDefault();
					ev.stopPropagation();
					openAiModal();
				},
				true
			);
		}

		if (map && !aiCtxBtnReady) {
			aiCtxBtnReady = true;
			try {
				map.on('postMessage', function (e) {
					var id = e && e.args && (e.args.Id || e.args.id);
					if (
						e &&
						(e.msgId === 'Clicked_ContextualButton' ||
							e.msgId === 'Clicked_Button') &&
						id === 'gramx-ask-ai'
					) {
						openAiModal();
					}
				});
			} catch (err) {
				dbg('ai postMessage hook', err);
			}
		}

		try {
			var ct = map && map.contextToolbar;
			if (ct && typeof ct.insertAdditionalContextButton === 'function') {
				ct.insertAdditionalContextButton({
					id: 'gramx-ask-ai',
					label: 'Ask AI',
					hint: 'Ask AI about selection',
				});
			}
		} catch (e2) {
			dbg('insertAdditionalContextButton', e2);
		}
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
		ensureAiContextButton();
		ensureAiModal();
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
			if (Date.now() < selfMutationUntil) return;
			if (isTyping()) return;
			if (run) clearTimeout(run);
			run = setTimeout(function () {
				run = null;
				if (isTyping()) return;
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
			// Collabora may recreate body nodes; recreate panel if missing.
			if (!document.getElementById('gramx-changes-root')) {
				panelEl = null;
				fabEl = null;
			}
			// App bar + nag suppress only on first paint. Do not pull tracked
			// changes or touch #map sizing until the user opens Changes —
			// that was stalling tiles on the skeleton loader.
			ensureChrome();
			ensureUi();
			suppressCodeNags();

			if (!booted) {
				booted = true;
				trackTypingActivity();
				setTimeout(ensureSidebarOpenOnce, 1800);
				setInterval(function () {
					try {
						if (!document.getElementById('gramx-changes-root')) {
							panelEl = null;
							fabEl = null;
							ensureUi();
						}
						ensureChrome();
						suppressCodeNags();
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
