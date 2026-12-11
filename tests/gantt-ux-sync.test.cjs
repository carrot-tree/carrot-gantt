/*
 * Regression tests for:
 * 1. Live sync when creating tasks via TaskNotes (+ 任务) and metadataCache lags
 * 2. Live sync when editing/renaming and completing tasks (no vanishing)
 * 3. Streamlined interactive Project Settings popover (checkboxes, task edit, top +, no workflow repair)
 * 4. Streamlined New Project modal with single Video Project checkbox and default auto-scheduling
 *
 * All notes and settings are fictional and remain in memory.
 */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const NOW = new Date(2026, 11, 11, 12, 0, 0).valueOf(); // 2026-12-11 local noon
class FrozenDate extends Date {
    constructor(...args) { super(...(args.length ? args : [NOW])); }
    static now() { return NOW; }
}
class TFile {
    constructor(filePath, created = NOW) {
        this.path = filePath;
        this.basename = path.posix.basename(filePath, '.md');
        this.extension = 'md';
        this.parent = { path: path.posix.dirname(filePath) === '.' ? '' : path.posix.dirname(filePath) };
        this.stat = { ctime: created, mtime: created, size: 100 };
    }
}
class ItemView { constructor(leaf) { this.app = leaf.app; } }
class Modal {
    constructor(app) {
        this.app = app;
        this.modalEl = new MockEl('div');
        this.titleEl = new MockEl('div');
        this.contentEl = new MockEl('div');
        this.closed = false;
    }
    open() { this.onOpen?.(); }
    close() { this.closed = true; this.onClose?.(); }
}
class EmptyClass {}
class MockEl {
    constructor(tag = 'div', parent = null) {
        this.tagName = tag.toUpperCase();
        this.parentElement = parent;
        this.children = [];
        this.attributes = {};
        this.dataset = {};
        this.style = { setProperty(k, v) { this[k] = v; } };
        this.className = '';
        this.textContent = '';
        this.value = '';
        this.checked = false;
        this.disabled = false;
        this.hidden = false;
        this.isConnected = true;
        this.listeners = new Map();
    }
    createEl(tag) {
        const child = new MockEl(tag, this);
        this.children.push(child);
        return child;
    }
    appendChild(child) {
        if (child.parentElement && Array.isArray(child.parentElement.children)) {
            const idx = child.parentElement.children.indexOf(child);
            if (idx >= 0) child.parentElement.children.splice(idx, 1);
        }
        child.parentElement = this;
        this.children.push(child);
        return child;
    }
    remove() {
        if (this.parentElement && Array.isArray(this.parentElement.children)) {
            const idx = this.parentElement.children.indexOf(this);
            if (idx >= 0) this.parentElement.children.splice(idx, 1);
        }
        this.parentElement = null;
        this.isConnected = false;
    }
    empty() {
        for (const child of this.children) child.isConnected = false;
        this.children = [];
        this.textContent = '';
    }
    setText(text) { this.textContent = text; }
    setAttribute(name, value) { this.attributes[name] = value; }
    getAttribute(name) { return this.attributes[name]; }
    addClass(name) { this.toggleClass(name, true); }
    removeClass(name) { this.toggleClass(name, false); }
    hasClass(name) { return this.className.split(/\s+/).includes(name); }
    toggleClass(name, enabled) {
        const classes = new Set(this.className.split(/\s+/).filter(Boolean));
        if (enabled) classes.add(name); else classes.delete(name);
        this.className = [...classes].join(' ');
    }
    addEventListener(type, fn) {
        if (!this.listeners.has(type)) this.listeners.set(type, []);
        this.listeners.get(type).push(fn);
    }
    async dispatch(type, evt = {}) {
        const event = {
            preventDefault() {},
            stopPropagation() {},
            currentTarget: this,
            target: this,
            ...evt
        };
        for (const fn of this.listeners.get(type) || []) await fn(event);
    }
    contains(target) {
        if (target === this) return true;
        return this.children.some((c) => c.contains(target));
    }
    get options() {
        return this.children.filter((c) => c.tagName === 'OPTION');
    }
    focus() {}
    closest() { return null; }
    getBoundingClientRect() { return { left: 0, top: 0, right: 900, bottom: 600, width: 900, height: 600 }; }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    querySelectorAll(selector) {
        const cls = selector.startsWith('.') ? selector.slice(1) : null;
        const tag = !cls ? selector.toUpperCase() : null;
        const hits = [];
        const walk = (node) => {
            for (const child of node.children) {
                if ((cls && child.hasClass(cls)) || (tag && child.tagName === tag)) hits.push(child);
                walk(child);
            }
        };
        walk(this);
        return hits;
    }
    allText() {
        return [this.textContent, ...this.children.map((c) => c.allText())].filter(Boolean).join(' ');
    }
}

const notices = [];
const obsidian = {
    Plugin: EmptyClass,
    ItemView,
    TFile,
    Modal,
    FuzzySuggestModal: EmptyClass,
    PluginSettingTab: EmptyClass,
    Setting: EmptyClass,
    Menu: EmptyClass,
    setIcon(el, name) { el.setAttribute('data-icon', name); },
    Notice: class { constructor(message) { notices.push(message); } hide() {} },
    parseYaml: JSON.parse,
    stringifyYaml: (value) => JSON.stringify(value, null, 2) + '\n'
};

const moduleMock = { exports: {} };
const pluginPath = path.resolve(__dirname, '../main.js');
const docMock = {
    body: new MockEl('body'),
    activeElement: null,
    documentElement: { clientWidth: 1200, clientHeight: 800 },
    createElement: (tag) => new MockEl(tag),
    createTextNode: (text) => ({ textContent: text }),
    querySelector: () => null
};
vm.runInNewContext(
    fs.readFileSync(pluginPath, 'utf8') +
    '\nmodule.exports.__test = { GanttView, ProjectTaskCreateModal, ProjectWorkflowService, DEFAULT_GANTT_SETTINGS, computeWorkflowStageDates, PROJECT_WORKFLOWS, WORKFLOW_STAGES, taskNoteSnapshot };',
    {
        module: moduleMock,
        exports: moduleMock.exports,
        require(name) { assert.equal(name, 'obsidian'); return obsidian; },
        console,
        Date: FrozenDate,
        setTimeout: (fn, ms) => { if (ms <= 50) queueMicrotask(fn); return 1; },
        clearTimeout() {},
        document: docMock,
        window: {
            innerWidth: 1200,
            innerHeight: 800,
            setTimeout: (fn, ms) => { if (ms <= 50) queueMicrotask(fn); return 1; },
            clearTimeout() {},
            requestAnimationFrame: (fn) => fn(),
            addEventListener() {},
            removeEventListener() {},
            getComputedStyle: () => ({ overflow: '', overflowY: '', overflowX: '' }),
            confirm: () => true
        }
    },
    { filename: pluginPath }
);

const {
    GanttView,
    ProjectTaskCreateModal,
    ProjectWorkflowService,
    DEFAULT_GANTT_SETTINGS,
    computeWorkflowStageDates,
    PROJECT_WORKFLOWS,
    WORKFLOW_STAGES,
    taskNoteSnapshot
} = moduleMock.exports.__test;

const clone = (v) => JSON.parse(JSON.stringify(v));
const makeDoc = (fm, body = '\n') => `---\n${JSON.stringify(fm, null, 2)}\n---\n${body}`;

function createEnv({ notes = [], metadataNullPaths = new Set(), storeTitleInFilename = true } = {}) {
    const files = new Map();
    const contents = new Map();
    const metadata = new Map();
    const vaultListeners = new Map();
    const metaListeners = new Map();
    const workspaceListeners = new Map();
    const repoInvalidations = [];

    for (const note of notes) {
        const file = new TFile(note.path);
        files.set(file.path, file);
        contents.set(file.path, makeDoc(note.fm, note.body || '\n'));
        if (!metadataNullPaths.has(file.path)) metadata.set(file.path, clone(note.fm));
    }

    const emit = (map, event, ...args) => {
        for (const fn of map.get(event) || []) fn(...args);
    };

    const app = {
        vault: {
            getMarkdownFiles: () => [...files.values()],
            getAbstractFileByPath: (p) => files.get(p) || null,
            adapter: {
                exists: async (p) => files.has(p),
                read: async () => { throw new Error('no disk'); }
            },
            read: async (file) => contents.get(file.path),
            cachedRead: async (file) => contents.get(file.path),
            create: async (p, text) => {
                const file = new TFile(p);
                files.set(p, file);
                contents.set(p, text);
                emit(vaultListeners, 'create', file);
                return file;
            },
            process: async (file, fn) => {
                const prev = contents.get(file.path);
                const next = fn(prev);
                if (next !== prev) {
                    contents.set(file.path, next);
                    file.stat.mtime++;
                    if (!metadataNullPaths.has(file.path)) {
                        metadata.set(file.path, taskNoteSnapshot(next).fm);
                    }
                }
            },
            trash: async (file) => {
                files.delete(file.path);
                contents.delete(file.path);
                metadata.delete(file.path);
            },
            on(event, fn) {
                if (!vaultListeners.has(event)) vaultListeners.set(event, []);
                vaultListeners.get(event).push(fn);
                return { event, fn };
            }
        },
        metadataCache: {
            getFileCache: (file) => {
                if (metadataNullPaths.has(file.path)) return null;
                const fm = metadata.get(file.path);
                return fm ? { frontmatter: fm } : null;
            },
            getFirstLinkpathDest(target) {
                const norm = String(target || '').replace(/\.md$/i, '');
                return [...files.values()].find((f) => f.path.replace(/\.md$/i, '') === norm || f.basename === norm) || null;
            },
            on(event, fn) {
                if (!metaListeners.has(event)) metaListeners.set(event, []);
                metaListeners.get(event).push(fn);
                return { event, fn };
            }
        },
        fileManager: {
            generateMarkdownLink: (file) => `[[${file.path.replace(/\.md$/i, '')}]]`,
            async renameFile(file, nextPath) {
                const oldPath = file.path;
                const body = contents.get(oldPath);
                files.delete(oldPath);
                contents.delete(oldPath);
                metadata.delete(oldPath);
                file.path = nextPath;
                file.basename = path.posix.basename(nextPath, '.md');
                files.set(nextPath, file);
                contents.set(nextPath, body);
                // Simulate Obsidian clearing metadataCache transiently on rename when configured
                if (!metadataNullPaths.has(nextPath)) metadata.set(nextPath, taskNoteSnapshot(body).fm);
                emit(vaultListeners, 'rename', file, oldPath);
            },
            async processFrontMatter(file, callback) {
                const snap = taskNoteSnapshot(contents.get(file.path));
                callback(snap.fm);
                contents.set(file.path, makeDoc(snap.fm, snap.body));
                if (!metadataNullPaths.has(file.path)) metadata.set(file.path, clone(snap.fm));
            }
        },
        workspace: {
            getLeavesOfType: () => [],
            on(event, fn) {
                if (!workspaceListeners.has(event)) workspaceListeners.set(event, []);
                workspaceListeners.get(event).push(fn);
                return { event, fn };
            }
        },
        plugins: {
            enabledPlugins: new Set(['tasknotes']),
            plugins: {
                tasknotes: {
                    settings: {
                        taskIdentificationMethod: 'tag',
                        taskTag: 'task',
                        storeTitleInFilename,
                        defaultTaskStatus: 'open',
                        defaultTaskPriority: 'normal',
                        customStatuses: [
                            { value: 'open', label: 'Open', isCompleted: false, order: 0 },
                            { value: 'in-progress', label: 'In progress', isCompleted: false, order: 1 },
                            { value: 'done', label: 'Done', isCompleted: true, order: 2 }
                        ],
                        customPriorities: [
                            { value: 'low', label: 'Low' },
                            { value: 'normal', label: 'Normal' },
                            { value: 'high', label: 'High' }
                        ]
                    },
                    cacheManager: {
                        isValidFile: () => true,
                        isTaskFile: (fm) => Array.isArray(fm?.tags) && fm.tags.includes('task'),
                        getCachedTaskInfoSync: () => null
                    },
                    taskService: {
                        async createTask(payload) {
                            const safe = String(payload.title || 'Task').replace(/[\\/:*?"<>|]/g, '-');
                            const filePath = `TaskNotes/Tasks/${safe}.md`;
                            const fm = {
                                title: payload.title,
                                status: payload.status || 'open',
                                priority: payload.priority || 'normal',
                                tags: ['task'],
                                ...(payload.scheduled !== undefined ? { scheduled: payload.scheduled } : {}),
                                ...(payload.due !== undefined ? { due: payload.due } : {}),
                                ...(payload.projects !== undefined ? { projects: payload.projects } : {}),
                                ...(payload.customFrontmatter || {})
                            };
                            const file = await app.vault.create(filePath, makeDoc(fm, payload.details || ''));
                            return { file, taskInfo: { path: file.path, title: payload.title } };
                        }
                    }
                },
                'carrot-home': {
                    settings: {
                        activeDashboardId: 'dash-1',
                        dashboards: [{ id: 'dash-1', name: 'Home', cards: [{ kind: 'tasks', tasks: { source: 'tasknotes', layout: 'kanban' } }] }]
                    },
                    taskRepository: {
                        entries: () => [],
                        invalidate(file, oldPath, kind) { repoInvalidations.push({ path: file?.path, oldPath, kind }); }
                    },
                    refreshDataCards() {}
                }
            }
        }
    };

    const plugin = {
        app,
        settings: { ...clone(DEFAULT_GANTT_SETTINGS), dataSource: 'tasknotes', showCompletedTasks: true },
        async saveSettings() {},
        refreshCarrotHome() {}
    };

    const view = new GanttView({ app }, plugin);
    view.contentEl = new MockEl('div');
    view.rootEl = new MockEl('div');
    view.registerEvent = () => {};
    view.observeResponsiveMode = () => {};
    view.observeCalendarDate = () => {};
    view.withPageScrollPreserved = async (fn) => fn();

    return {
        app, plugin, view, files, contents, metadata, metadataNullPaths, repoInvalidations,
        emitVault: (e, ...a) => emit(vaultListeners, e, ...a),
        emitMeta: (e, ...a) => emit(metaListeners, e, ...a),
        emitWorkspace: (e, ...a) => emit(workspaceListeners, e, ...a),
        indexFile(file) {
            metadataNullPaths.delete(file.path);
            const fm = taskNoteSnapshot(contents.get(file.path)).fm;
            metadata.set(file.path, fm);
            emit(metaListeners, 'changed', file, contents.get(file.path), { frontmatter: fm });
        }
    };
}

// ---------- Bug 1: + 任务 live sync ----------

test('Bug 1: newly created TaskNotes task triggers live refresh once metadataCache indexes it', async () => {
    const env = createEnv({
        notes: [
            { path: 'Projects/Demo.md', fm: { title: 'Demo', carrotProject: true } }
        ]
    });
    let scheduled = 0;
    env.view.render = async () => { env.view.board = await env.view.loadTaskNotesBoard(); };
    env.view.scheduleRender = () => { scheduled++; };
    await env.view.onOpen();
    assert.equal(env.view.board.projects[0].tasks.length, 0);

    // Simulate TaskNotes creating a task file: vault.create fires BEFORE metadataCache parses frontmatter
    const newPath = 'TaskNotes/Tasks/111.md';
    env.metadataNullPaths.add(newPath);
    const created = await env.app.vault.create(newPath, makeDoc({
        status: 'open',
        priority: 'normal',
        scheduled: '2026-12-11',
        projects: ['[[Projects/Demo]]'],
        tags: ['task']
    }));
    // Not indexed yet, so create tracked it as pending rather than dropping it silently
    assert.equal(scheduled, 0);
    assert.equal(env.view.pendingCreatedPaths.has(newPath), true);

    // Moments later Obsidian parses YAML and fires metadataCache.on('changed')
    env.indexFile(created);
    assert.equal(scheduled, 1);
    assert.equal(env.view.pendingCreatedPaths.has(newPath), false);

    // Re-rendering loads the new task immediately onto the project's Gantt chart
    const refreshed = await env.view.loadTaskNotesBoard();
    assert.deepEqual(Array.from(refreshed.projects[0].tasks, (t) => t.title), ['111']);
});

test('Bug 1: newly created task with delayed link resolution refreshes on metadataCache resolved', async () => {
    const env = createEnv({
        notes: [{ path: 'Projects/Demo.md', fm: { title: 'Demo', carrotProject: true } }]
    });
    let scheduled = 0;
    env.view.render = async () => { env.view.board = await env.view.loadTaskNotesBoard(); };
    env.view.scheduleRender = () => { scheduled++; };
    await env.view.onOpen();

    const newPath = 'TaskNotes/Tasks/DelayedLink.md';
    env.metadataNullPaths.add(newPath);
    const created = await env.app.vault.create(newPath, makeDoc({
        title: 'DelayedLink',
        status: 'open',
        scheduled: '2026-12-11',
        projects: ['[[Projects/Demo]]'],
        tags: ['task']
    }));
    assert.equal(scheduled, 0);

    // metadataCache populated without changed firing -> resolved catches it
    env.metadataNullPaths.delete(newPath);
    env.metadata.set(newPath, taskNoteSnapshot(env.contents.get(newPath)).fm);
    env.emitMeta('resolved');
    assert.equal(scheduled, 1);
});

// ---------- Bug 2: Edit + complete task never disappears ----------

test('Bug 2: editing title and marking task done keeps it visible as done even when metadataCache lags on rename', async () => {
    const env = createEnv({
        notes: [
            { path: 'Projects/Demo.md', fm: { title: 'Demo', carrotProject: true } },
            { path: 'TaskNotes/Tasks/111.md', fm: { title: '111', status: 'open', scheduled: '2026-12-11', projects: ['[[Projects/Demo]]'], tags: ['task'] } }
        ]
    });
    env.view.render = async () => { env.view.board = await env.view.loadTaskNotesBoard(); };
    await env.view.onOpen();
    const task = env.view.board.projects[0].tasks[0];
    assert.equal(task.done, false);

    // Simulate Obsidian returning null cache right after renameFile
    const renamedPath = 'TaskNotes/Tasks/111-改完.md';
    env.metadataNullPaths.add(renamedPath);
    let renderedBoard = null;
    env.view.render = async () => { renderedBoard = await env.view.loadTaskNotesBoard(); env.view.board = renderedBoard; };
    env.view.waitForTaskCacheStates = async () => false; // force cache lag

    const ok = await env.view.updateTaskNotes(task, { title: '111-改完', status: 'done', done: true });
    assert.equal(ok, true);
    assert.ok(renderedBoard, 'render must run after save');

    // Task must NOT vanish; it must appear as completed with updated title and project progress
    const proj = renderedBoard.projects[0];
    assert.equal(proj.tasks.length, 1);
    assert.equal(proj.tasks[0].title, '111-改完');
    assert.equal(proj.tasks[0].done, true);
    assert.equal(proj.tasks[0].status, 'done');
    assert.equal(proj.completedCount, 1);
    assert.equal(proj.progress, 100);

    // Repository invalidation received the oldPath on rename
    assert.equal(env.repoInvalidations.at(-1).oldPath, 'TaskNotes/Tasks/111.md');
    assert.equal(env.repoInvalidations.at(-1).path, renamedPath);

    // Once metadataCache catches up and emits 'changed', the optimistic override reconciles cleanly
    env.indexFile(env.files.get(renamedPath));
    assert.equal(env.view.pendingTaskFrontmatterOverrides.has(renamedPath), false);
});

test('Bug 2: completing a task without rename stays visible as completed even if metadataCache is temporarily stale', async () => {
    const env = createEnv({
        notes: [
            { path: 'Projects/Demo.md', fm: { title: 'Demo', carrotProject: true } },
            { path: 'TaskNotes/Tasks/Step.md', fm: { title: 'Step', status: 'open', scheduled: '2026-12-11', projects: ['[[Projects/Demo]]'], tags: ['task'] } }
        ]
    });
    env.view.board = await env.view.loadTaskNotesBoard();
    const task = env.view.board.projects[0].tasks[0];

    // Freeze stale frontmatter in metadataCache while vault.process updates disk
    const staleFm = clone(env.metadata.get('TaskNotes/Tasks/Step.md'));
    env.app.metadataCache.getFileCache = (file) => file.path === 'TaskNotes/Tasks/Step.md'
        ? { frontmatter: staleFm }
        : { frontmatter: env.metadata.get(file.path) };
    env.view.waitForTaskCacheStates = async () => false;
    let renderedBoard = null;
    env.view.render = async () => { renderedBoard = await env.view.loadTaskNotesBoard(); };

    const ok = await env.view.updateTaskNotes(task, { done: true });
    assert.equal(ok, true);
    assert.equal(renderedBoard.projects[0].tasks.length, 1);
    assert.equal(renderedBoard.projects[0].tasks[0].done, true);
    assert.equal(renderedBoard.projects[0].tasks[0].status, 'done');
    assert.equal(renderedBoard.projects[0].progress, 100);
});

test('Bug 2: beforeRender closes task editor so updateTaskNotes renders immediately instead of deferring', async () => {
    const env = createEnv({
        notes: [
            { path: 'Projects/Demo.md', fm: { title: 'Demo', carrotProject: true } },
            { path: 'TaskNotes/Tasks/Step.md', fm: { title: 'Step', status: 'open', scheduled: '2026-12-11', projects: ['[[Projects/Demo]]'], tags: ['task'] } }
        ]
    });
    env.view.board = await env.view.loadTaskNotesBoard();
    const task = env.view.board.projects[0].tasks[0];
    env.view.taskEditor = { saving: true, isDirty: () => true };
    let renderRanWhileEditorOpen = false;
    let renders = 0;
    env.view.render = async () => {
        if (env.view.taskEditor) renderRanWhileEditorOpen = true;
        renders++;
    };
    const ok = await env.view.updateTaskNotes(task, { done: true }, {
        beforeRender: () => env.view.closePopover({ suppressDeferredRender: true })
    });
    assert.equal(ok, true);
    assert.equal(renders, 1);
    assert.equal(renderRanWhileEditorOpen, false);
    assert.equal(env.view.taskEditor, null);
});

// ---------- Requirement 3: Project Settings popover ----------

test('Req 3: Project Settings popover has interactive task checkboxes, clickable titles, top-right +, and no workflow repair or big add-task button', async () => {
    const env = createEnv({
        notes: [
            { path: 'Projects/Demo.md', fm: { title: 'Demo', carrotProject: true } },
            { path: 'TaskNotes/Tasks/T1.md', fm: { title: 'Task One', status: 'open', scheduled: '2026-12-11', projects: ['[[Projects/Demo]]'], tags: ['task'] } },
            { path: 'TaskNotes/Tasks/T2.md', fm: { title: 'Task Two', status: 'done', scheduled: '2026-12-10', projects: ['[[Projects/Demo]]'], tags: ['task'] } }
        ]
    });
    env.view.board = await env.view.loadTaskNotesBoard();
    const project = env.view.board.projects[0];

    let addedFor = null;
    let openedTask = null;
    const toggled = [];
    env.view.addTask = async (p) => { addedFor = p; };
    env.view.openTaskPopover = (p, t) => { openedTask = { project: p, task: t }; };
    env.view.updateTask = async (t, patch, opts) => {
        toggled.push({ task: t, patch, opts });
        return true;
    };

    const anchor = new MockEl('div');
    env.view.openProjectPopover(project, anchor);
    const pop = env.view.popover;
    assert.ok(pop);

    // No "补齐流程子任务" and no big "+ 添加任务" button anywhere in the popover
    const allText = pop.allText();
    assert.equal(allText.includes('补齐流程子任务'), false);
    assert.equal(allText.includes('+ 添加任务'), false);
    assert.equal(typeof env.view.openProjectWorkflowModal, 'undefined');

    // Top-right small '+' icon button exists inside the associated tasks heading
    const addBtn = pop.querySelector('.hg-project-task-add-btn');
    assert.ok(addBtn);
    assert.equal(addBtn.getAttribute('aria-label'), '添加任务');
    await addBtn.dispatch('click');
    assert.equal(addedFor.title, 'Demo');

    // Checkboxes are interactive buttons and toggle completion with preserveProjectPopover
    const checkboxes = pop.querySelectorAll('.hg-project-task-state');
    assert.equal(checkboxes.length, 2);
    const openRowCheckbox = checkboxes.find((btn) => btn.getAttribute('aria-checked') === 'false');
    assert.ok(openRowCheckbox);
    await openRowCheckbox.dispatch('click');
    assert.equal(toggled.length, 1);
    assert.equal(toggled[0].patch.done, true);
    assert.equal(toggled[0].opts.preserveProjectPopover, true);
    assert.equal(openRowCheckbox.getAttribute('aria-checked'), 'true');
    assert.equal(openRowCheckbox.textContent, '✓');

    // Clicking task title opens task editor
    const taskMains = pop.querySelectorAll('.hg-project-task-main');
    assert.equal(taskMains.length, 2);
    await taskMains[0].dispatch('click');
    assert.ok(openedTask);
    assert.equal(openedTask.project.title, 'Demo');

    // Dangerous actions are grouped inside a collapsible details disclosure
    const dangerDetails = pop.querySelector('.hg-project-danger-disclosure');
    assert.ok(dangerDetails);
    assert.equal(dangerDetails.tagName, 'DETAILS');
});

// ---------- Requirement 4: New Project modal & default video auto-scheduling ----------

test('Req 4: computeWorkflowStageDates handles start-only, start+due, tight due, undated (today), and inverted dates', () => {
    // 1. Filled start date only -> 1 day per stage from start date
    assert.deepEqual(
        Array.from(computeWorkflowStageDates(5, '2026-12-15', '', '2026-12-11')),
        ['2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19']
    );
    // 2. Filled start + due (8-day span) -> evenly distributed from start to due
    assert.deepEqual(
        Array.from(computeWorkflowStageDates(5, '2026-12-11', '2026-12-19', '2026-12-11')),
        ['2026-12-11', '2026-12-13', '2026-12-15', '2026-12-17', '2026-12-19']
    );
    // 3. Filled start + tight due (2-day span) -> stays within [start, due]
    assert.deepEqual(
        Array.from(computeWorkflowStageDates(5, '2026-12-11', '2026-12-13', '2026-12-11')),
        ['2026-12-11', '2026-12-12', '2026-12-12', '2026-12-13', '2026-12-13']
    );
    // 4. Undated -> defaults to today (2026-12-11) sequentially
    assert.deepEqual(
        Array.from(computeWorkflowStageDates(5, '', '', '2026-12-11')),
        ['2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15']
    );
    // 5. Inverted due < start -> falls back to sequential from start
    assert.deepEqual(
        Array.from(computeWorkflowStageDates(5, '2026-12-20', '2026-12-15', '2026-12-11')),
        ['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24']
    );
});

test('Req 4: New Project modal uses a single Video Project checkbox with live date preview and no type dropdown or confusing hints', async () => {
    const submissions = [];
    const modal = new ProjectTaskCreateModal({}, {
        statuses: [{ value: 'open', label: 'Open' }],
        priorities: [{ value: 'normal', label: '普通' }],
        defaultStatus: 'open',
        defaultPriority: 'normal',
        defaultScheduled: '',
        defaultDue: '',
        defaultColor: '#8ec723'
    }, async (title, opts) => { submissions.push({ title, opts }); });

    modal.open();
    const content = modal.contentEl;
    const text = content.allText();

    // Removed old clutter and confusing copy
    assert.equal(content.querySelector('.hg-project-workflow-select'), null);
    assert.equal(content.querySelector('.hg-project-create-desc'), null);
    assert.equal(content.querySelector('.hg-project-task-time'), null);
    assert.equal(text.includes('只创建父项目'), false);
    assert.equal(text.includes('不自动排期'), false);
    assert.equal(text.includes('合作视频'), false);

    // Single Video Project checkbox, unchecked by default with preview hidden
    const videoCheckbox = content.querySelector('.hg-project-video-checkbox');
    const preview = content.querySelector('.hg-project-video-preview');
    assert.ok(videoCheckbox);
    assert.equal(videoCheckbox.checked, false);
    assert.equal(preview.hidden, true);

    // Check Video Project -> reveals 5 stage chips with default today-based dates
    videoCheckbox.checked = true;
    await videoCheckbox.dispatch('change');
    assert.equal(preview.hidden, false);
    const stageNames = preview.querySelectorAll('.hg-project-video-stage-name').map((n) => n.textContent);
    const stageDates = preview.querySelectorAll('.hg-project-video-stage-date').map((n) => n.textContent);
    assert.deepEqual(stageNames, ['策划', '脚本', '拍摄', '剪辑', '发布']);
    assert.deepEqual(stageDates, ['12/11', '12/12', '12/13', '12/14', '12/15']);

    // Update start & due dates -> preview updates live
    const dateInputs = content.querySelectorAll('.hg-project-date-input');
    dateInputs[0].value = '2026-12-20';
    dateInputs[1].value = '2026-12-28';
    await dateInputs[0].dispatch('change');
    const updatedDates = preview.querySelectorAll('.hg-project-video-stage-date').map((n) => n.textContent);
    assert.deepEqual(updatedDates, ['12/20', '12/22', '12/24', '12/26', '12/28']);

    // Submit form -> passes isVideo: true, workflow: 'video', autoCreate: true
    const nameInput = content.querySelector('.hg-input');
    nameInput.value = '年末复盘视频';
    const createBtn = content.querySelector('.hg-primary');
    await createBtn.dispatch('click');
    assert.equal(submissions.length, 1);
    assert.equal(submissions[0].title, '年末复盘视频');
    assert.equal(submissions[0].opts.isVideo, true);
    assert.equal(submissions[0].opts.workflow, 'video');
    assert.equal(submissions[0].opts.autoCreate, true);
    assert.equal(submissions[0].opts.scheduled, '2026-12-20');
    assert.equal(submissions[0].opts.due, '2026-12-28');
});

for (const [label, opts, expectedParentScheduled, expectedStageDates] of [
    ['with start date only', { scheduled: '2026-12-15', due: '' }, '2026-12-15', ['2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19']],
    ['with start and due dates', { scheduled: '2026-12-11', due: '2026-12-19' }, '2026-12-11', ['2026-12-11', '2026-12-13', '2026-12-15', '2026-12-17', '2026-12-19']],
    ['with no dates (defaults to today)', { scheduled: '', due: '' }, '2026-12-11', ['2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15']]
]) {
    test(`Req 4: creating a video project ${label} creates 5 scheduled stage tasks immediately visible on Gantt even before metadataCache indexes`, async () => {
        const env = createEnv();
        // Simulate metadataCache NOT yet indexing any newly created files
        env.app.metadataCache.getFileCache = () => null;
        let renderedBoard = null;
        env.view.render = async () => { renderedBoard = await env.view.loadTaskNotesBoard(); };

        const service = new ProjectWorkflowService(env.view);
        const parent = await service.create('新视频', { isVideo: true, ...opts });
        assert.ok(parent instanceof TFile);

        const parentFm = taskNoteSnapshot(env.contents.get(parent.path)).fm;
        assert.equal(parentFm.scheduled, expectedParentScheduled);
        assert.equal(parentFm.project_workflow, 'video');

        assert.ok(renderedBoard, 'Gantt should render immediately after creation');
        const createdProject = renderedBoard.projects.find((p) => p.title === '新视频');
        assert.ok(createdProject, 'new video project must appear immediately');
        assert.equal(createdProject.tasks.length, 5);
        assert.deepEqual(
            Array.from(createdProject.tasks, (t) => t.title),
            ['策划：新视频', '脚本：新视频', '拍摄：新视频', '剪辑：新视频', '发布：新视频']
        );
        assert.deepEqual(
            Array.from(createdProject.tasks, (t) => t.scheduledDate),
            expectedStageDates
        );
    });
}

// ---------- Follow-up hardening: Popover toggle parity & External/TaskNotes edit boundaries ----------

test('Req 3 (follow-up): toggling task checkbox in Project Settings popover keeps row and title done classes identical to cold render, supports untoggle and rollback', async () => {
    const env = createEnv({
        notes: [
            { path: 'Projects/Demo.md', fm: { title: 'Demo', carrotProject: true } },
            { path: 'TaskNotes/Tasks/OpenTask.md', fm: { title: '撰写大纲与分镜', status: 'open', scheduled: '2026-12-11', projects: ['[[Projects/Demo]]'], tags: ['task'] } },
            { path: 'TaskNotes/Tasks/DoneTask.md', fm: { title: '录制实操演示（终版）', status: 'done', scheduled: '2026-12-10', projects: ['[[Projects/Demo]]'], tags: ['task'] } }
        ]
    });
    env.view.board = await env.view.loadTaskNotesBoard();
    const project = env.view.board.projects[0];
    let shouldSucceed = true;
    env.view.updateTask = async () => shouldSucceed;

    env.view.openProjectPopover(project, new MockEl('div'));
    const pop = env.view.popover;
    const rows = pop.querySelectorAll('.hg-project-task-row');
    const openRow = rows.find((r) => r.querySelector('.hg-project-task-title')?.textContent === '撰写大纲与分镜');
    const coldDoneRow = rows.find((r) => r.querySelector('.hg-project-task-title')?.textContent === '录制实操演示（终版）');
    assert.ok(openRow && coldDoneRow);

    const openTitle = openRow.querySelector('.hg-project-task-title');
    const coldDoneTitle = coldDoneRow.querySelector('.hg-project-task-title');
    const openCheck = openRow.querySelector('.hg-project-task-state');

    // Initial state: cold-rendered done row has .is-done + data-done="true" on both row and title
    assert.equal(coldDoneRow.hasClass('is-done'), true);
    assert.equal(coldDoneTitle.hasClass('is-done'), true);
    assert.equal(coldDoneTitle.getAttribute('data-done'), 'true');
    assert.equal(openRow.hasClass('is-done'), false);
    assert.equal(openTitle.hasClass('is-done'), false);
    assert.equal(openTitle.getAttribute('data-done'), 'false');

    // Click to mark done -> matches cold-rendered done row identically
    await openCheck.dispatch('click');
    assert.equal(openRow.hasClass('is-done'), true);
    assert.equal(openTitle.hasClass('is-done'), true);
    assert.equal(openRow.getAttribute('data-done'), 'true');
    assert.equal(openTitle.getAttribute('data-done'), 'true');
    assert.equal(openCheck.getAttribute('aria-checked'), 'true');
    assert.equal(openCheck.textContent, '✓');

    // Click again to uncheck -> clears .is-done on both row and title
    await openCheck.dispatch('click');
    assert.equal(openRow.hasClass('is-done'), false);
    assert.equal(openTitle.hasClass('is-done'), false);
    assert.equal(openTitle.getAttribute('data-done'), 'false');
    assert.equal(openCheck.getAttribute('aria-checked'), 'false');
    assert.equal(openCheck.textContent, '');

    // Failed save rolls back row, title, and checkbox state cleanly
    shouldSucceed = false;
    await openCheck.dispatch('click');
    assert.equal(openRow.hasClass('is-done'), false);
    assert.equal(openTitle.hasClass('is-done'), false);
    assert.equal(openCheck.getAttribute('aria-checked'), 'false');
    assert.equal(openCheck.textContent, '');
});

test('Bug 2 (external rename + complete): task never disappears during transient null metadataCache and recovers via resolved alone', async () => {
    const env = createEnv({
        notes: [
            { path: 'Projects/Demo.md', fm: { title: 'Demo', carrotProject: true } },
            { path: 'TaskNotes/Tasks/OldExternal.md', fm: { title: 'OldExternal', status: 'open', scheduled: '2026-12-11', projects: ['[[Projects/Demo]]'], tags: ['task'] } }
        ]
    });
    let scheduled = 0;
    env.view.render = async () => { env.view.board = await env.view.loadTaskNotesBoard(); };
    env.view.scheduleRender = () => { scheduled++; };
    await env.view.onOpen();
    assert.equal(env.view.board.projects[0].tasks.length, 1);

    // External tool renames file AND marks it done on disk, while metadataCache transiently returns null
    const oldPath = 'TaskNotes/Tasks/OldExternal.md';
    const newPath = 'TaskNotes/Tasks/NewExternalDone.md';
    const file = env.files.get(oldPath);
    env.metadataNullPaths.add(newPath);
    await env.app.fileManager.renameFile(file, newPath);
    // External modify writes completed status
    env.contents.set(newPath, makeDoc({
        title: 'NewExternalDone',
        status: 'done',
        scheduled: '2026-12-11',
        completedDate: '2026-12-11',
        projects: ['[[Projects/Demo]]'],
        tags: ['task']
    }));
    env.emitVault('modify', file);

    // Wait for rename's migrateProjectViewState microtask
    await new Promise((r) => setTimeout(r, 0));

    // Old path was invalidated in CarrotTaskRepository with real (file, oldPath, 'rename') contract and pending recovery is armed
    assert.ok(env.repoInvalidations.some((entry) => entry.path === newPath && entry.oldPath === oldPath && entry.kind === 'rename'));
    assert.equal(env.view.pendingCreatedPaths.has(newPath), true);

    // Even if a render runs BEFORE metadataCache finishes indexing, the task must NOT vanish
    const midBoard = await env.view.loadTaskNotesBoard();
    assert.equal(midBoard.projects[0].tasks.length, 1);
    assert.equal(midBoard.projects[0].tasks[0].title, 'NewExternalDone');

    // Now Obsidian finishes indexing and emits ONLY 'resolved' (not 'changed')
    const beforeResolvedScheduled = scheduled;
    env.metadataNullPaths.delete(newPath);
    env.metadata.set(newPath, taskNoteSnapshot(env.contents.get(newPath)).fm);
    env.emitMeta('resolved');
    assert.ok(scheduled > beforeResolvedScheduled, 'metadataCache resolved must schedule a render to replace external fallback');
    assert.equal(env.view.pendingExternalFrontmatterFallbacks.has(newPath), false);

    // Fresh render reflects true completed state and new title
    const finalBoard = await env.view.loadTaskNotesBoard();
    assert.equal(finalBoard.projects[0].tasks.length, 1);
    assert.equal(finalBoard.projects[0].tasks[0].title, 'NewExternalDone');
    assert.equal(finalBoard.projects[0].tasks[0].done, true);
    assert.equal(finalBoard.projects[0].tasks[0].status, 'done');
    assert.equal(finalBoard.projects[0].progress, 100);
});

test('Bug 2 (TaskNotes native edit modal): synthesizes live TaskNotes cache info when metadataCache lags on rename+complete without reading disk', async () => {
    const env = createEnv({
        notes: [
            { path: 'Projects/Demo.md', fm: { title: 'Demo', carrotProject: true } },
            { path: 'TaskNotes/Tasks/NativeTask.md', fm: { title: 'NativeTask', status: 'open', scheduled: '2026-12-11', projects: ['[[Projects/Demo]]'], tags: ['task'] } }
        ]
    });
    let vaultReadCount = 0;
    const origRead = env.app.vault.read;
    env.app.vault.read = async (...args) => { vaultReadCount++; return origRead(...args); };

    env.view.render = async () => { env.view.board = await env.view.loadTaskNotesBoard(); };
    await env.view.onOpen();

    // Simulate TaskNotes native Edit modal renaming & marking task done:
    // Obsidian metadataCache is still null for newPath, while TaskNotes cacheManager already has updated TaskInfo
    const oldPath = 'TaskNotes/Tasks/NativeTask.md';
    const newPath = 'TaskNotes/Tasks/NativeTaskDone.md';
    const file = env.files.get(oldPath);
    env.metadataNullPaths.add(newPath);
    env.app.plugins.plugins.tasknotes.cacheManager.getCachedTaskInfoSync = (p) => p === newPath ? {
        path: newPath,
        title: 'NativeTaskDone',
        status: 'done',
        scheduled: '2026-12-11',
        completedDate: '2026-12-11',
        projects: ['[[Projects/Demo]]'],
        tags: ['task']
    } : null;

    await env.app.fileManager.renameFile(file, newPath);
    const board = await env.view.loadTaskNotesBoard();
    assert.equal(vaultReadCount, 0, 'board reload must never read task note bodies from disk');
    assert.equal(board.projects[0].tasks.length, 1);
    assert.equal(board.projects[0].tasks[0].title, 'NativeTaskDone');
    assert.equal(board.projects[0].tasks[0].done, true);
    assert.equal(board.projects[0].progress, 100);
});

test('Bug 2 (external modify with transient null metadataCache): task stays visible during unindexed gap and settles as done on resolved', async () => {
    const env = createEnv({
        notes: [
            { path: 'Projects/Demo.md', fm: { title: 'Demo', carrotProject: true } },
            { path: 'TaskNotes/Tasks/ModTask.md', fm: { title: 'ModTask', status: 'open', scheduled: '2026-12-11', projects: ['[[Projects/Demo]]'], tags: ['task'] } }
        ]
    });
    let scheduled = 0;
    env.view.render = async () => { env.view.board = await env.view.loadTaskNotesBoard(); };
    env.view.scheduleRender = () => { scheduled++; };
    await env.view.onOpen();

    const filePath = 'TaskNotes/Tasks/ModTask.md';
    const file = env.files.get(filePath);
    // Simulate external modify clearing metadataCache temporarily
    env.metadataNullPaths.add(filePath);
    env.contents.set(filePath, makeDoc({
        title: 'ModTask',
        status: 'done',
        scheduled: '2026-12-11',
        projects: ['[[Projects/Demo]]'],
        tags: ['task']
    }));
    env.emitVault('modify', file);

    // Mid-gap render must NOT drop the task
    const midBoard = await env.view.loadTaskNotesBoard();
    assert.equal(midBoard.projects[0].tasks.length, 1);

    // Re-index completes and fires only 'resolved'
    const prevScheduled = scheduled;
    env.metadataNullPaths.delete(filePath);
    env.metadata.set(filePath, taskNoteSnapshot(env.contents.get(filePath)).fm);
    env.emitMeta('resolved');
    assert.ok(scheduled > prevScheduled);

    const finalBoard = await env.view.loadTaskNotesBoard();
    assert.equal(finalBoard.projects[0].tasks.length, 1);
    assert.equal(finalBoard.projects[0].tasks[0].done, true);
});
