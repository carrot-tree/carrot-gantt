/* Regression tests for GitHub Issue #2:
 * ProjectWorkflowService vault-wide scans must tolerate unrelated notes with
 * malformed YAML while keeping strict checks on target files (parent / created tasks). */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const FIXED_NOW = new Date(2026, 11, 14, 10, 0, 0).valueOf();
class FrozenDate extends Date {
    constructor(...args) { super(...(args.length ? args : [FIXED_NOW])); }
    static now() { return FIXED_NOW; }
}

class EmptyClass {}
class ItemView { constructor(leaf) { this.leaf = leaf; this.app = leaf.app; } }
class TFile {
    constructor(filePath) {
        this.path = filePath;
        this.basename = path.posix.basename(filePath, '.md');
        this.name = path.posix.basename(filePath);
        this.extension = 'md';
        this.stat = { mtime: 1000, ctime: 1000, size: 100 };
    }
}

class YAMLParseError extends Error {
    constructor(message) {
        super(message);
        this.name = 'YAMLParseError';
    }
}

const parseYamlCalls = [];
function mockParseYaml(raw) {
    parseYamlCalls.push(raw);
    const trimmed = String(raw || '').trim();
    if (!trimmed) return null;
    if (/(?:^|\n)tags:\r?\n\{\}(?:\r?\n|$)/.test(raw)) {
        throw new YAMLParseError('Implicit map keys need to be followed by map values at line 9, column 1:\n\ntags:\n{}\n^^');
    }
    try {
        return JSON.parse(trimmed);
    } catch (err) {
        throw new YAMLParseError(`Invalid YAML frontmatter: ${err.message}`);
    }
}

const notices = [];
const obsidian = {
    Plugin: EmptyClass,
    ItemView,
    TFile,
    Modal: EmptyClass,
    FuzzySuggestModal: EmptyClass,
    PluginSettingTab: EmptyClass,
    Setting: EmptyClass,
    Menu: EmptyClass,
    setIcon() {},
    Notice: class { constructor(message) { notices.push(message); } hide() {} },
    parseYaml: mockParseYaml,
    stringifyYaml: (value) => JSON.stringify(value, null, 2) + '\n'
};

const moduleMock = { exports: {} };
const pluginPath = path.resolve(__dirname, '../main.js');
vm.runInNewContext(
    fs.readFileSync(pluginPath, 'utf8') +
    '\nmodule.exports.__test = { GanttView, ProjectWorkflowService, DEFAULT_GANTT_SETTINGS };',
    {
        module: moduleMock,
        exports: moduleMock.exports,
        require(name) { assert.equal(name, 'obsidian'); return obsidian; },
        console,
        Date: FrozenDate,
        setTimeout: (fn, ms) => { if (ms <= 50) queueMicrotask(fn); return 1; },
        clearTimeout() {},
        document: {},
        window: { setTimeout: () => 1, clearTimeout() {}, confirm: () => true }
    },
    { filename: pluginPath }
);

const { GanttView, ProjectWorkflowService, DEFAULT_GANTT_SETTINGS } = moduleMock.exports.__test;
const makeDoc = (fm, body = '\n') => `---\n${JSON.stringify(fm, null, 2)}\n---\n${body}`;

// Exact reproduction of GitHub Issue #2 (broken `tags:\n{}` at line 9)
const ISSUE_2_BROKEN_NOTE = [
    '---',
    'title: Broken Template',
    'author: someone',
    'created: 2026-01-01',
    'updated: 2026-01-02',
    'category: notes',
    'source: web',
    'aliases: []',
    'tags:',
    '{}',
    '---',
    '# Unrelated note'
].join('\n');

function createEnv({ rawNotes = [], jsonNotes = [], unreadablePaths = new Set(), onCreateTask = null } = {}) {
    const files = new Map();
    const contents = new Map();
    const metadata = new Map();

    for (const note of jsonNotes) {
        const file = new TFile(note.path);
        files.set(file.path, file);
        contents.set(file.path, makeDoc(note.fm, note.body || '\n'));
        metadata.set(file.path, JSON.parse(JSON.stringify(note.fm)));
    }
    for (const note of rawNotes) {
        const file = new TFile(note.path);
        files.set(file.path, file);
        contents.set(file.path, note.text);
    }

    const app = {
        vault: {
            getMarkdownFiles: () => [...files.values()],
            getAbstractFileByPath: (p) => files.get(p) || null,
            read: async (file) => {
                if (unreadablePaths.has(file.path)) throw new Error(`ENOENT: ${file.path}`);
                return contents.get(file.path);
            },
            cachedRead: async (file) => contents.get(file.path),
            process: async (file, fn) => {
                const prev = contents.get(file.path);
                const next = fn(prev);
                if (next !== prev) {
                    contents.set(file.path, next);
                    file.stat.mtime++;
                }
            },
            trash: async (file) => {
                files.delete(file.path);
                contents.delete(file.path);
                metadata.delete(file.path);
            },
            on: () => ({})
        },
        metadataCache: {
            getFileCache: (file) => {
                const fm = metadata.get(file.path);
                return fm ? { frontmatter: fm } : null;
            },
            getFirstLinkpathDest(target) {
                const norm = String(target || '').replace(/\.md$/i, '');
                const all = [...files.values()];
                const byPath = all.find((f) => f.path.replace(/\.md$/i, '') === norm);
                if (byPath) return byPath;
                return all.find((f) => f.basename === norm) || null;
            },
            on: () => ({})
        },
        fileManager: {
            generateMarkdownLink: (file) => `[[${file.path.replace(/\.md$/i, '')}]]`,
            async processFrontMatter(file, callback) {
                const text = contents.get(file.path);
                const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
                const fm = match ? JSON.parse(match[1]) : {};
                callback(fm);
                const body = match ? text.slice(match[0].length) : text;
                contents.set(file.path, makeDoc(fm, body));
                metadata.set(file.path, JSON.parse(JSON.stringify(fm)));
                file.stat.mtime++;
            }
        },
        plugins: {
            plugins: {
                tasknotes: {
                    settings: {
                        taskIdentificationMethod: 'tag',
                        taskTag: 'task',
                        storeTitleInFilename: true,
                        defaultTaskStatus: 'open',
                        defaultTaskPriority: 'normal',
                        customStatuses: [
                            { value: 'open', isCompleted: false },
                            { value: 'done', isCompleted: true }
                        ],
                        fieldMapping: {}
                    },
                    fieldMapper: { toUserField: (k) => k },
                    statusManager: { isCompletedStatus: (s) => s === 'done' },
                    cacheManager: { getCachedTaskInfoSync: () => null },
                    taskService: {
                        createTask: async (payload) => {
                            if (onCreateTask) await onCreateTask(payload, { files, contents, metadata });
                            const safeTitle = String(payload.title || 'task').replace(/[\\/:*?"<>|]/g, '-');
                            let p = `TaskNotes/Tasks/${safeTitle}.md`;
                            let i = 1;
                            while (files.has(p)) { i++; p = `TaskNotes/Tasks/${safeTitle} ${i}.md`; }
                            const fm = {
                                title: payload.title,
                                status: payload.status,
                                priority: payload.priority,
                                ...(payload.scheduled !== undefined ? { scheduled: payload.scheduled } : {}),
                                ...(payload.due !== undefined ? { due: payload.due } : {}),
                                ...(payload.projects !== undefined ? { projects: payload.projects } : {}),
                                ...(payload.customFrontmatter || {})
                            };
                            const file = new TFile(p);
                            files.set(p, file);
                            contents.set(p, makeDoc(fm, `${payload.details || ''}\n`));
                            return { file, taskInfo: { path: p, ...fm } };
                        }
                    }
                }
            }
        },
        workspace: { getLeavesOfType: () => [], on: () => ({}) }
    };

    const plugin = {
        settings: JSON.parse(JSON.stringify(DEFAULT_GANTT_SETTINGS)),
        saveSettings: async () => {},
        refreshCarrotHome: () => {}
    };
    const view = new GanttView({ app }, plugin);
    view.render = async () => {};
    view.board = { mode: 'tasknotes', projects: [], tasks: [] };

    return { app, plugin, view, files, contents, metadata, service: new ProjectWorkflowService(view) };
}

test('Issue #2: creating a general project succeeds when vault contains broken YAML notes and pre-filters unrelated files', async () => {
    const env = createEnv({
        rawNotes: [
            { path: 'Templates/BrokenIssue2.md', text: ISSUE_2_BROKEN_NOTE },
            { path: 'Archive/Unclosed.md', text: '---\ntitle: Unclosed\ntags:\n{}\n' },
            { path: 'Archive/ScalarFm.md', text: '---\n"just-a-string"\n---\nbody\n' },
            { path: 'Archive/ArrayFm.md', text: '---\n["a", "b"]\n---\nbody\n' },
            { path: 'Notes/PlainNote.md', text: '# No frontmatter at all\n' },
            { path: 'Notes/Unreadable.md', text: '---\ntitle: Gone\n---\n' }
        ],
        jsonNotes: [
            { path: 'Projects/OtherProject.md', fm: { title: 'Other', workflow_request_id: 'other-req-999' } },
            { path: 'Notes/Ordinary.md', fm: { title: 'Ordinary', tags: ['daily'] } }
        ],
        unreadablePaths: new Set(['Notes/Unreadable.md'])
    });

    parseYamlCalls.length = 0;
    const parent = await env.service.create('普通项目', {
        workflow: 'general',
        autoCreate: false,
        requestId: 'req-general-1'
    });

    assert.ok(parent instanceof TFile);
    const parentFm = JSON.parse(/^---\n([\s\S]*?)\n---/.exec(env.contents.get(parent.path))[1]);
    assert.equal(parentFm.carrotProject, true);
    assert.equal(parentFm.project_workflow, 'general');
    assert.equal(parentFm.workflow_request_id, 'req-general-1');

    // Pre-filter must skip parseYaml on every unrelated note (only the newly created parent is read strictly)
    assert.ok(parseYamlCalls.every((raw) => raw.includes('req-general-1')), 'unrelated notes must not trigger parseYaml during requestId scan');
});

test('Issue #2: creating a video project succeeds even when broken YAML note also mentions workflow_request_id', async () => {
    const requestId = 'req-video-2';
    const brokenWithRequestId = [
        '---',
        `workflow_request_id: ${requestId}`,
        'tags:',
        '{}',
        '---',
        'corrupted copy'
    ].join('\n');

    const env = createEnv({
        rawNotes: [
            { path: 'Templates/BrokenIssue2.md', text: ISSUE_2_BROKEN_NOTE },
            { path: 'Trash/BrokenMatchingId.md', text: brokenWithRequestId }
        ]
    });

    const parent = await env.service.create('视频项目', {
        isVideo: true,
        workflow: 'video',
        scheduled: '2026-12-15',
        requestId
    });

    assert.ok(parent instanceof TFile);
    const createdTasks = [...env.files.keys()].filter((p) => p.startsWith('TaskNotes/Tasks/'));
    // 1 parent + 5 stages
    assert.equal(createdTasks.length, 6);
    const parentText = env.contents.get(parent.path);
    assert.ok(parentText.includes('## 阶段任务'));
    for (const stageTitle of ['策划：视频项目', '脚本：视频项目', '拍摄：视频项目', '剪辑：视频项目', '发布：视频项目']) {
        assert.ok(parentText.includes(stageTitle), `parent should link stage ${stageTitle}`);
    }
});

test('Issue #2: idempotent retry with same requestId finds existing parent despite broken YAML notes in vault', async () => {
    const requestId = 'req-retry-3';
    const options = {
        isVideo: true,
        workflow: 'video',
        autoCreate: true,
        status: 'open',
        priority: 'normal',
        scheduled: '2026-12-15',
        due: '',
        notes: '重试测试',
        color: '#8ec723',
        requestId
    };
    const signature = JSON.stringify([
        '重试视频', 'video', true, 'open', 'normal', '2026-12-15', '', '重试测试', '#8ec723'
    ]);

    const env = createEnv({
        rawNotes: [
            { path: 'Templates/BrokenIssue2.md', text: ISSUE_2_BROKEN_NOTE },
            { path: 'Templates/BrokenWithSameReq.md', text: `---\nworkflow_request_id: ${requestId}\ntags:\n{}\n---\n` }
        ],
        jsonNotes: [
            {
                path: 'TaskNotes/Tasks/重试视频.md',
                fm: {
                    title: '重试视频',
                    status: 'open',
                    priority: 'normal',
                    scheduled: '2026-12-15',
                    carrotProject: true,
                    project_workflow: 'video',
                    workflow_version: 1,
                    workflow_request_id: requestId,
                    workflow_request_signature: signature
                },
                body: '重试测试\n\n## 目标\n\n## 当前卡点\n'
            },
            {
                path: 'TaskNotes/Tasks/策划：重试视频.md',
                fm: {
                    title: '策划：重试视频',
                    status: 'open',
                    priority: 'normal',
                    projects: ['[[TaskNotes/Tasks/重试视频]]'],
                    workflow_stage: 'planning',
                    workflow_order: 1
                }
            }
        ]
    });

    const parent = await env.service.create('重试视频', options);
    assert.equal(parent.path, 'TaskNotes/Tasks/重试视频.md');
    // Must reuse existing parent & existing planning stage, creating only the 4 missing stages
    const taskPaths = [...env.files.keys()].filter((p) => p.startsWith('TaskNotes/Tasks/'));
    assert.equal(taskPaths.length, 6);
    assert.ok(taskPaths.includes('TaskNotes/Tasks/策划：重试视频.md'));
    assert.ok(taskPaths.includes('TaskNotes/Tasks/脚本：重试视频.md'));
    assert.ok(taskPaths.includes('TaskNotes/Tasks/发布：重试视频.md'));
});

test('previewExisting skips broken YAML unrelated notes and matches all valid link forms without loss', async () => {
    const parentPath = 'Projects/我的 视频.md';
    const brokenWithTaskKeys = [
        '---',
        'status: open',
        'projects: ["[[Projects/我的 视频]]"]',
        'tags:',
        '{}',
        '---',
        'broken task candidate'
    ].join('\n');

    const env = createEnv({
        rawNotes: [
            { path: 'Templates/BrokenIssue2.md', text: ISSUE_2_BROKEN_NOTE },
            { path: 'Tasks/BrokenTaskLike.md', text: brokenWithTaskKeys },
            { path: 'Archive/Scalar.md', text: '---\n"scalar"\n---\n' },
            { path: 'Archive/Unclosed.md', text: '---\nstatus: open\nprojects: ["[[我的 视频]]"]\n' },
            { path: 'Archive/Unreadable.md', text: '---\nstatus: open\n---\n' }
        ],
        jsonNotes: [
            {
                path: parentPath,
                fm: { title: '我的 视频', status: 'open', carrotProject: true },
                body: '\n## 目标\n'
            },
            {
                path: 'Tasks/Stage1-FullWikilink.md',
                fm: { title: '策划：我的 视频', status: 'open', projects: ['[[Projects/我的 视频]]'], workflow_stage: 'planning' }
            },
            {
                path: 'Tasks/Stage2-AliasWikilink.md',
                fm: { title: '脚本：我的 视频', status: 'open', projects: ['[[Projects/我的 视频|项目别名]]'], workflow_stage: 'script' }
            },
            {
                path: 'Tasks/Stage3-ShortName.md',
                fm: { title: '拍摄：我的 视频', status: 'open', projects: ['[[我的 视频]]'], workflow_stage: 'shooting' }
            },
            {
                path: 'Tasks/Stage4-EncodedMdFull.md',
                fm: { title: '剪辑：我的 视频', status: 'open', projects: ['[视频](Projects/%E6%88%91%E7%9A%84%20%E8%A7%86%E9%A2%91.md)'], workflow_stage: 'editing' }
            },
            {
                path: 'Tasks/Stage5-EncodedMdShort.md',
                fm: { title: '发布：我的 视频', status: 'open', projects: ['[视频](%E6%88%91%E7%9A%84%20%E8%A7%86%E9%A2%91.md)'], workflow_stage: 'publish' }
            }
        ],
        unreadablePaths: new Set(['Archive/Unreadable.md'])
    });

    const parent = env.files.get(parentPath);
    const preview = await env.service.previewExisting(parent, 'video');

    const byStage = Object.fromEntries(preview.stages.map((s) => [s.id, Array.from(s.candidates, (c) => c.path)]));
    assert.deepEqual(byStage, {
        planning: ['Tasks/Stage1-FullWikilink.md'],
        script: ['Tasks/Stage2-AliasWikilink.md'],
        shooting: ['Tasks/Stage3-ShortName.md'],
        editing: ['Tasks/Stage4-EncodedMdFull.md'],
        publish: ['Tasks/Stage5-EncodedMdShort.md']
    });
});

test('previewExisting still throws strictly when parent itself has malformed, unclosed, or non-object YAML', async () => {
    const env = createEnv({
        rawNotes: [
            { path: 'Projects/BrokenYamlParent.md', text: ISSUE_2_BROKEN_NOTE },
            { path: 'Projects/UnclosedParent.md', text: '---\ntitle: Unclosed\nstatus: open\n' },
            { path: 'Projects/ArrayParent.md', text: '---\n["not", "a", "map"]\n---\nbody\n' }
        ]
    });

    await assert.rejects(
        () => env.service.previewExisting(env.files.get('Projects/BrokenYamlParent.md'), 'video'),
        (err) => err instanceof YAMLParseError
    );
    await assert.rejects(
        () => env.service.previewExisting(env.files.get('Projects/UnclosedParent.md'), 'video'),
        /笔记属性区格式有误/
    );
    await assert.rejects(
        () => env.service.previewExisting(env.files.get('Projects/ArrayParent.md'), 'video'),
        /笔记属性区格式有误/
    );
});

test('previewExisting still throws ambiguity error from referencesParent alongside broken YAML notes', async () => {
    const env = createEnv({
        rawNotes: [
            { path: 'Templates/BrokenIssue2.md', text: ISSUE_2_BROKEN_NOTE }
        ],
        jsonNotes: [
            { path: 'Projects/同名项目.md', fm: { title: '同名项目', status: 'open', carrotProject: true } },
            { path: 'Archive/同名项目.md', fm: { title: '同名项目', status: 'open' } },
            { path: 'Tasks/AmbiguousStage.md', fm: { title: '策划：同名项目', status: 'open', projects: ['[[同名项目]]'], workflow_stage: 'planning' } }
        ]
    });

    await assert.rejects(
        () => env.service.previewExisting(env.files.get('Projects/同名项目.md'), 'video'),
        /项目关联存在歧义/
    );
});

test('transaction failure cleanup skips concurrently created broken YAML files and still reports residual tx files', async () => {
    let callCount = 0;
    const env = createEnv({
        onCreateTask: async (payload, { files, contents }) => {
            callCount++;
            if (callCount === 2) {
                // Concurrent broken-YAML file created during transaction
                const broken = new TFile('Notes/ConcurrentBroken.md');
                files.set(broken.path, broken);
                contents.set(broken.path, ISSUE_2_BROKEN_NOTE);
                // Orphan file created by provider before throwing
                const orphan = new TFile('TaskNotes/Tasks/OrphanStage.md');
                files.set(orphan.path, orphan);
                contents.set(orphan.path, makeDoc({
                    title: payload.title,
                    workflow_operation_id: payload.customFrontmatter.workflow_operation_id
                }));
                throw new Error('simulated provider crash');
            }
        }
    });

    await assert.rejects(
        () => env.service.create('失败回滚测试', { isVideo: true, workflow: 'video', requestId: 'req-tx-fail' }),
        (err) => {
            assert.match(err.message, /simulated provider crash/);
            assert.ok(Array.isArray(err.residualPaths));
            assert.ok(err.residualPaths.includes('TaskNotes/Tasks/OrphanStage.md'));
            assert.ok(!err.residualPaths.includes('Notes/ConcurrentBroken.md'));
            return true;
        }
    );
});

test('Issue #2: idempotent retry works even when requestId contains non-ASCII or escaped characters', async () => {
    const requestId = 'req "中文" \\ 1';
    const options = { workflow: 'general', autoCreate: false, requestId };
    const signature = JSON.stringify(['特殊ID项目', 'general', false, '', '', '', '', '', '']);
    const env = createEnv({
        rawNotes: [{ path: 'Templates/BrokenIssue2.md', text: ISSUE_2_BROKEN_NOTE }],
        jsonNotes: [{
            path: 'TaskNotes/Tasks/特殊ID项目.md',
            fm: {
                title: '特殊ID项目',
                status: 'open',
                priority: 'normal',
                carrotProject: true,
                project_workflow: 'general',
                workflow_version: 1,
                workflow_request_id: requestId,
                workflow_request_signature: signature
            }
        }]
    });

    const parent = await env.service.create('特殊ID项目', options);
    assert.equal(parent.path, 'TaskNotes/Tasks/特殊ID项目.md');
});

