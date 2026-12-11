/* Task bar label layout, ellipsis, special-case preservation, and drag interaction regressions. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const MAIN_SOURCE = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
const STYLES_SOURCE = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
const NOW = new Date('2026-12-11T04:00:00.000Z').valueOf();

class FrozenDate extends Date {
    constructor(...args) { super(...(args.length ? args : [NOW])); }
    static now() { return NOW; }
}
class TFile {
    constructor(filePath) {
        this.path = filePath;
        this.basename = path.posix.basename(filePath, '.md');
        this.extension = 'md';
        this.stat = { ctime: NOW, mtime: NOW };
    }
}
class ItemView { constructor(leaf) { this.app = leaf.app; } }
class EmptyClass {}

class DomNode {
    constructor(tag = 'div', parent = null) {
        this.tagName = tag.toUpperCase();
        this.parentElement = parent;
        this.children = [];
        this.childNodes = [];
        this.attributes = {};
        this.className = '';
        this._text = '';
        this.isConnected = true;
        this.listeners = new Map();
        const props = new Map();
        this.style = {
            paddingLeft: '',
            left: '',
            top: '',
            width: '',
            setProperty(name, value) { props.set(name, String(value)); },
            getPropertyValue(name) { return props.get(name) || ''; }
        };
    }
    get textContent() {
        return this._text + this.childNodes.map((n) => n.textContent ?? n.nodeValue ?? '').join('');
    }
    set textContent(value) {
        this._text = String(value ?? '');
        this.children = [];
        this.childNodes = [];
    }
    createEl(tag) {
        const child = new DomNode(tag, this);
        this.children.push(child);
        this.childNodes.push(child);
        return child;
    }
    appendChild(node) {
        this.childNodes.push(node);
        if (node instanceof DomNode) {
            node.parentElement = this;
            this.children.push(node);
        }
        return node;
    }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    getAttribute(name) { return this.attributes[name] ?? null; }
    addClass(name) { this.toggleClass(name, true); }
    removeClass(name) { this.toggleClass(name, false); }
    hasClass(name) { return this.className.split(/\s+/).filter(Boolean).includes(name); }
    toggleClass(name, enabled) {
        const set = new Set(this.className.split(/\s+/).filter(Boolean));
        if (enabled) set.add(name); else set.delete(name);
        this.className = [...set].join(' ');
    }
    addEventListener(type, fn) {
        if (!this.listeners.has(type)) this.listeners.set(type, []);
        this.listeners.get(type).push(fn);
    }
    dispatch(type, evt = {}) {
        const event = {
            button: 0,
            pointerId: 1,
            pointerType: 'mouse',
            clientX: 0,
            preventDefault() {},
            stopPropagation() {},
            currentTarget: this,
            ...evt
        };
        for (const fn of this.listeners.get(type) || []) fn(event);
    }
    setPointerCapture() {}
    releasePointerCapture() {}
    querySelector(selector) {
        if (selector.startsWith('.')) return this.findByClass(selector.slice(1))[0] || null;
        return null;
    }
    findByClass(name) {
        return [this, ...this.children.flatMap((c) => c.findByClass(name))]
            .filter((el) => el.hasClass(name));
    }
}

function createRenderEnv() {
    const windowListeners = new Map();
    const mockWindow = {
        setTimeout: (fn) => { fn(); return 1; },
        clearTimeout() {},
        addEventListener(type, fn) {
            if (!windowListeners.has(type)) windowListeners.set(type, new Set());
            windowListeners.get(type).add(fn);
        },
        removeEventListener(type, fn) {
            windowListeners.get(type)?.delete(fn);
        },
        dispatch(type, evt = {}) {
            for (const fn of [...(windowListeners.get(type) || [])]) fn(evt);
        }
    };
    const mockDocument = {
        createElement: (tag) => new DomNode(tag),
        createTextNode: (value) => ({ nodeValue: String(value ?? ''), textContent: String(value ?? '') })
    };
    const obsidian = {
        Plugin: EmptyClass, ItemView, TFile, Modal: EmptyClass,
        FuzzySuggestModal: EmptyClass, PluginSettingTab: EmptyClass,
        Setting: EmptyClass, Menu: EmptyClass, setIcon() {},
        Notice: class {}, parseYaml: JSON.parse, stringifyYaml: JSON.stringify
    };
    const moduleMock = { exports: {} };
    const ctx = vm.createContext({
        module: moduleMock,
        exports: moduleMock.exports,
        require: (name) => { assert.equal(name, 'obsidian'); return obsidian; },
        console,
        Date: FrozenDate,
        setTimeout,
        clearTimeout,
        window: mockWindow,
        document: mockDocument
    });
    vm.runInContext(
        MAIN_SOURCE + '\nmodule.exports.__test = { GanttView, DEFAULT_GANTT_SETTINGS, taskNotesTimeline };',
        ctx,
        { filename: path.join(ROOT, 'main.js') }
    );
    const { GanttView, DEFAULT_GANTT_SETTINGS, taskNotesTimeline } = moduleMock.exports.__test;

    const app = {
        plugins: { enabledPlugins: new Set(['tasknotes']), plugins: { tasknotes: { settings: {} } } },
        vault: { getMarkdownFiles: () => [], getAbstractFileByPath: () => null },
        metadataCache: { getFileCache: () => null },
        workspace: { getLeavesOfType: () => [], trigger() {} }
    };
    const plugin = { app, settings: { ...DEFAULT_GANTT_SETTINGS, dataSource: 'tasknotes', cellWidth: 58 }, async saveSettings() {}, refreshCarrotHome() {} };
    const view = new GanttView({ app }, plugin);
    view.board = { mode: 'tasknotes', projects: [], tasks: [] };
    view.contentEl = new DomNode('div');
    const updates = [];
    view.updateTask = async (t, patch) => { updates.push({ task: t, patch: JSON.parse(JSON.stringify(patch)) }); return true; };

    const range = { start: new Date('2026-12-01T00:00:00'), days: 31 };
    const project = { id: 'Demo', key: 'file:Projects/Demo.md', title: 'Demo', color: '#9b87f5', tasks: [] };
    const rowLabel = new DomNode('div');
    rowLabel.createEl('div').addClass('hg-project-meta');

    function makeTask(id, opts = {}) {
        const tl = taskNotesTimeline(opts.scheduled || '', opts.due || '', opts.timeEstimate || 0);
        return {
            id,
            title: opts.title || id,
            done: opts.done === true,
            progress: opts.done ? 100 : 0,
            status: opts.done ? 'done' : (opts.status || 'open'),
            statusColor: opts.statusColor ?? '#2563eb',
            ...tl
        };
    }

    return { view, range, project, rowLabel, updates, mockWindow, DomNode, makeTask };
}

test('scheduled tasks with nearby due diamonds (0, 1, 2 days) render titles inside the bar without avoidance padding', () => {
    const env = createRenderEnv();
    const cellWidth = 58;
    const cases = [
        { id: 'gap-1d', title: '剪辑粗剪与精剪调色导出成片', scheduled: '2026-12-13', due: '2026-12-14', dueIdx: 13 },
        { id: 'gap-2d', title: '优化开箱引导与新手首次打开体验', scheduled: '2026-12-10', due: '2026-12-12', dueIdx: 11 }
    ];

    cases.forEach((item, index) => {
        const track = new env.DomNode('div');
        const t = env.makeTask(item.id, item);
        env.view.renderTaskBar(env.project, t, index, env.rowLabel, track, env.range, cellWidth, 14);

        const bars = track.findByClass('hg-task-bar');
        assert.equal(bars.length, 1);
        const bar = bars[0];
        const titles = bar.findByClass('hg-bar-title');
        assert.equal(titles.length, 1, 'title must live inside the task bar');
        assert.equal(titles[0].style.paddingLeft, '', `no due-avoidance inline paddingLeft for ${item.id}`);
        assert.equal(titles[0].textContent, item.title);
        assert.equal(titles[0].findByClass('hg-task-status-dot').length, 1, 'open task keeps status dot inside bar title');
        assert.ok(bar.getAttribute('title').includes(item.title), 'full title preserved in bar tooltip');

        const markers = track.findByClass('hg-task-due-marker');
        assert.equal(markers.length, 1, 'due diamond still renders');
        assert.equal(markers[0].hasClass('is-on-bar'), false, 'off-bar diamond floats on its due column');
        assert.equal(markers[0].style.left, `${item.dueIdx * cellWidth + cellWidth / 2}px`);
        assert.equal(markers[0].style.top, `${14 + index * 42 + 15}px`);
    });
});

test('same-day and in-bar due diamonds perch on the bar top border and transition cleanly while dragging', async () => {
    const env = createRenderEnv();
    const cellWidth = 58;
    const track = new env.DomNode('div');
    const sameDay = env.makeTask('same-day', {
        title: '同日排期截止核对清单',
        scheduled: '2026-12-09',
        due: '2026-12-09'
    });
    env.view.renderTaskBar(env.project, sameDay, 0, env.rowLabel, track, env.range, cellWidth, 14);

    const bar = track.findByClass('hg-task-bar')[0];
    const title = bar.findByClass('hg-bar-title')[0];
    const marker = track.findByClass('hg-task-due-marker')[0];
    const barLeft = 8 * cellWidth + 4;
    const barWidth = cellWidth - 8;
    assert.equal(title.style.paddingLeft, '', 'same-day task title still starts cleanly inside bar');
    assert.equal(marker.hasClass('is-on-bar'), true, 'same-day due marker uses on-bar corner placement');
    assert.equal(marker.style.left, `${barLeft + barWidth - 2}px`, 'same-day diamond pins to top-right corner of 1-day bar');
    assert.equal(marker.style.top, `${14 + 1}px`, 'same-day diamond perches on top border above text');

    // Dragging off the bar transitions marker from on-bar corner to floating row center, then commits
    marker.dispatch('pointerdown', { clientX: 200 });
    env.mockWindow.dispatch('pointermove', { clientX: 200 + cellWidth });
    assert.equal(marker.hasClass('is-on-bar'), false, 'moving off bar clears is-on-bar');
    assert.equal(marker.style.left, `${9 * cellWidth + cellWidth / 2}px`);
    assert.equal(marker.style.top, `${14 + 15}px`);
    env.mockWindow.dispatch('pointerup', { clientX: 200 + cellWidth });
    await Promise.resolve();
    assert.deepEqual(env.updates[0].patch, { due: '2026-12-10' });

    // Multi-day bar with in-bar due date perches on top border at that day's column center
    const multiTrack = new env.DomNode('div');
    const multiTask = env.makeTask('multi-in-bar', {
        title: '跨多日任务中间截止',
        scheduled: '2026-12-07',
        timeEstimate: 5 * 1440,
        due: '2026-12-09'
    });
    env.view.renderTaskBar(env.project, multiTask, 0, env.rowLabel, multiTrack, env.range, cellWidth, 14);
    const multiMarker = multiTrack.findByClass('hg-task-due-marker')[0];
    assert.equal(multiMarker.hasClass('is-on-bar'), true);
    assert.equal(multiMarker.style.left, `${8 * cellWidth + cellWidth / 2}px`);
    assert.equal(multiMarker.style.top, `${14 + 1}px`);
});

test('completed task with nearby due diamond keeps checkmark and title together inside the bar', () => {
    const env = createRenderEnv();
    const track = new env.DomNode('div');
    const t = env.makeTask('done-near-due', {
        title: '收集群友安装反馈与高频问题',
        scheduled: '2026-12-07',
        due: '2026-12-08',
        done: true
    });
    env.view.renderTaskBar(env.project, t, 0, env.rowLabel, track, env.range, 58, 14);

    const bar = track.findByClass('hg-task-bar')[0];
    assert.ok(bar.hasClass('is-done'));
    assert.equal(bar.findByClass('hg-done-mark').length, 1);
    assert.equal(bar.findByClass('hg-done-mark')[0].textContent, '✓');

    const title = bar.findByClass('hg-bar-title')[0];
    assert.equal(title.style.paddingLeft, '', 'completed task title must not shift past due diamond');
    assert.equal(title.textContent, '收集群友安装反馈与高频问题');
    assert.equal(title.findByClass('hg-task-status-dot').length, 0, 'completed task omits open status dot');
    assert.equal(track.findByClass('hg-task-due-marker').length, 1);
});

test('due-only and unscheduled tasks keep their dedicated rendering without regressions', () => {
    const env = createRenderEnv();
    const dueOnlyTrack = new env.DomNode('div');
    const dueOnlyTask = env.makeTask('due-only', {
        title: '纯截止任务：只有截止日没有排期',
        due: '2026-12-10'
    });
    env.view.renderTaskBar(env.project, dueOnlyTask, 0, env.rowLabel, dueOnlyTrack, env.range, 58, 14);

    const dueBar = dueOnlyTrack.findByClass('hg-task-bar')[0];
    assert.ok(dueBar, 'due-only task renders on its due day');
    assert.equal(dueBar.style.left, `${9 * 58 + 4}px`);
    assert.equal(dueBar.findByClass('hg-bar-title')[0].textContent, '纯截止任务：只有截止日没有排期');
    assert.equal(dueBar.findByClass('hg-bar-title')[0].style.paddingLeft, '');
    assert.equal(dueOnlyTrack.findByClass('hg-task-due-marker').length, 0, 'due-only does not duplicate a second diamond');
    assert.equal(dueBar.findByClass('hg-resize-end').length, 0, 'due-only does not expose duration resize handle');

    const unscheduledTrack = new env.DomNode('div');
    const unscheduledTask = env.makeTask('unscheduled', {
        title: '无日期未排期任务'
    });
    env.view.renderTaskBar(env.project, unscheduledTask, 0, env.rowLabel, unscheduledTrack, env.range, 58, 14);
    const btn = unscheduledTrack.findByClass('hg-unscheduled-task')[0];
    assert.ok(btn, 'unscheduled task renders its dedicated pill on today column');
    assert.equal(btn.style.left, `${10 * 58 + 4}px`);
    assert.equal(btn.textContent, '无日期未排期任务 · 未排期');
});

test('due diamond drag, bar resize-end drag, and bar move drag all commit cleanly', async () => {
    const env = createRenderEnv();
    const cellWidth = 58;
    const track = new env.DomNode('div');
    const t = env.makeTask('drag-task', {
        title: '剪辑粗剪与精剪调色导出成片：覆盖截止菱形与缩放手柄位置的长标题',
        scheduled: '2026-12-13',
        due: '2026-12-14'
    });
    env.view.renderTaskBar(env.project, t, 0, env.rowLabel, track, env.range, cellWidth, 14);

    const bar = track.findByClass('hg-task-bar')[0];
    const marker = track.findByClass('hg-task-due-marker')[0];
    const resizeEnd = bar.findByClass('hg-resize-end')[0];

    // 1. Drag due diamond +1 day
    marker.dispatch('pointerdown', { clientX: 100 });
    env.mockWindow.dispatch('pointermove', { clientX: 100 + cellWidth });
    env.mockWindow.dispatch('pointerup', { clientX: 100 + cellWidth });
    await Promise.resolve();
    assert.deepEqual(env.updates[0].patch, { due: '2026-12-15' });

    // 2. Drag resize-end handle +1 day
    resizeEnd.dispatch('pointerdown', { clientX: 100 });
    env.mockWindow.dispatch('pointermove', { clientX: 100 + cellWidth });
    env.mockWindow.dispatch('pointerup', { clientX: 100 + cellWidth });
    await Promise.resolve();
    assert.deepEqual(env.updates[1].patch, { timeEstimate: 2880 });

    // 3. Drag bar body +1 day
    bar.dispatch('pointerdown', { clientX: 100 });
    env.mockWindow.dispatch('pointermove', { clientX: 100 + cellWidth });
    env.mockWindow.dispatch('pointerup', { clientX: 100 + cellWidth });
    await Promise.resolve();
    assert.deepEqual(env.updates[2].patch, { scheduled: '2026-12-14' });
});

test('CSS rules enforce unified inline ellipsis, wide-bar full width, done spacing, and non-blocking pointer layering', () => {
    // No due-marker avoidance offset remains in main.js
    assert.ok(!MAIN_SOURCE.includes('markerOffset'), 'due-marker label avoidance must be removed from main.js');
    assert.ok(!MAIN_SOURCE.includes("toggleClass('is-short'"), 'obsolete 150px is-short cliff must be removed');

    // Task bar allows title overflow while keeping progress fill clipped to the bar and painting above floating diamonds
    const taskBarBlock = /\.hg-task-bar\s*\{[^}]*\}/.exec(STYLES_SOURCE)?.[0] || '';
    assert.match(taskBarBlock, /z-index:\s*3;/);
    assert.match(taskBarBlock, /overflow:\s*visible;/);

    const progressBlock = /\.hg-task-bar\s+\.hg-bar-progress\s*\{[^}]*\}/.exec(STYLES_SOURCE)?.[0] || '';
    assert.match(progressBlock, /overflow:\s*hidden;/);
    assert.match(progressBlock, /max-width:\s*100%;/);

    // Unified title rule: single-line ellipsis, capped on narrow bars, expands to 100% on wide bars, non-blocking pointers
    const titleBlock = /\.hg-task-bar\s+\.hg-bar-title\s*\{[^}]*\}/.exec(STYLES_SOURCE)?.[0] || '';
    assert.match(titleBlock, /box-sizing:\s*border-box;/);
    assert.match(titleBlock, /width:\s*max-content;/);
    assert.match(titleBlock, /max-width:\s*max\(100%,\s*var\(--hg-bar-title-max-width,\s*240px\)\);/);
    assert.match(titleBlock, /overflow:\s*hidden;/);
    assert.match(titleBlock, /text-overflow:\s*ellipsis;/);
    assert.match(titleBlock, /white-space:\s*nowrap;/);
    assert.match(titleBlock, /background:\s*transparent;/);
    assert.match(titleBlock, /pointer-events:\s*none;/);

    // Resize tick stays hidden at rest so it never cuts across overflowing labels, revealing on hover/focus/drag
    assert.match(STYLES_SOURCE, /\.hg-task-bar\s+\.hg-resize::after\s*\{[^}]*opacity:\s*0;/);
    assert.match(STYLES_SOURCE, /\.hg-task-bar:hover\s+\.hg-resize::after[\s\S]*?opacity:\s*1;/);

    // Manual sort order handle stays hidden at rest and reveals a frosted capsule on bar hover/focus/drag
    assert.match(STYLES_SOURCE, /\.hg-task-order-handle\s*\{[^}]*opacity:\s*0;/);
    assert.match(STYLES_SOURCE, /\.hg-task-bar:hover\s+\.hg-task-order-handle[\s\S]*?opacity:\s*1;/);

    // Ensure no trailing .hg-task-bar .hg-bar-title { max-width: 100%; } override remains
    assert.ok(!/\.hg-task-bar\s+\.hg-bar-title\s*\{\s*max-width:\s*100%;\s*\}/.test(STYLES_SOURCE),
        'stale max-width: 100% override must not truncate narrow bars');

    // Completed bar keeps checkmark indentation and line-through on desktop and mobile narrow
    const doneTitleBlock = /\.hg-task-bar\.is-done\s+\.hg-bar-title\s*\{[^}]*\}/.exec(STYLES_SOURCE)?.[0] || '';
    assert.match(doneTitleBlock, /padding-left:\s*20px;/);
    assert.match(doneTitleBlock, /text-decoration:\s*line-through;/);
    assert.match(STYLES_SOURCE, /\.hearth-gantt-view\.is-mobile-narrow\s+\.hg-task-bar\.is-done\s+\.hg-bar-title\s*\{[^}]*padding-left:\s*20px;/);

    // Due diamond layering: floating (2) < task bar text (3) < on-bar corner badge (4) < hover/dragging (5), always pointer-events: auto
    const dueMarkerBlock = /\.hg-task-due-marker\s*\{[^}]*\}/.exec(STYLES_SOURCE)?.[0] || '';
    assert.match(dueMarkerBlock, /z-index:\s*2;/);
    assert.match(dueMarkerBlock, /pointer-events:\s*auto;/);
    assert.match(STYLES_SOURCE, /\.hg-task-due-marker\.is-on-bar\s*\{[^}]*z-index:\s*4;/);
    assert.match(STYLES_SOURCE, /\.hg-task-due-marker:hover,[\s\S]*?\.hg-task-due-marker\.is-dragging\s*\{[^}]*z-index:\s*5;/);
});
