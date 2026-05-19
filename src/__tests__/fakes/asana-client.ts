/**
 * In-memory fake of `AsanaClient` for tests.
 *
 * The `implements AsanaClient` clause is load-bearing: it forces every
 * method on the real interface to exist here with the correct signature.
 * When `AsanaClient` grows a method, this class fails to compile until
 * someone implements it — surfacing the drift at compile time instead of
 * as `undefined is not a function` in test output.
 *
 * Tests configure the fake through typed builder methods rather than by
 * hand-rolling object literals, so test setup describes behavior
 * (`withTasks`, `failOn`) instead of restating the interface shape.
 */

import type {
  AsanaAttachment,
  AsanaClient,
  AsanaCreateStoryResult,
  AsanaCreateTaskResult,
  AsanaCustomFieldSetting,
  AsanaProject,
  AsanaSection,
  AsanaStory,
  AsanaTask,
  AsanaUser,
  AsanaWorkspace,
  TaskListOptions,
} from "../../lib/asana-client.js";

type AsanaMethodName = keyof AsanaClient;

/**
 * Strongly-typed `AsanaTask` test builder. The return type is `AsanaTask`,
 * so test data is checked against the real interface at construction
 * (unlike a `Record<string, unknown>` shape, which silently accepts drift).
 */
export function asanaTask(overrides: Partial<AsanaTask> = {}): AsanaTask {
  return {
    gid: "default-gid",
    name: "Default task",
    notes: "",
    completed: false,
    completed_at: null,
    created_at: "2024-01-01T00:00:00.000Z",
    assignee: null,
    due_on: null,
    memberships: [],
    tags: [],
    permalink_url: "https://app.asana.com/0/0/default",
    custom_fields: [],
    ...overrides,
  };
}

export class FakeAsanaClient implements AsanaClient {
  private me: AsanaUser = { gid: "me-gid", name: "Test User", email: "test@example.com" };
  private tasksByGid = new Map<string, AsanaTask>();
  private tasksByCustomId = new Map<string, AsanaTask>();
  private projectTasks = new Map<string, AsanaTask[]>();
  private defaultProjectTasks: AsanaTask[] | undefined;
  private sectionTasks = new Map<string, AsanaTask[]>();
  private defaultSectionTasks: AsanaTask[] | undefined;
  private storiesByTaskGid = new Map<string, AsanaStory[]>();
  private attachmentsByTaskGid = new Map<string, AsanaAttachment[]>();
  private downloads = new Map<string, Buffer>();
  private defaultDownload: Buffer = Buffer.from("");
  /** Map of (method, taskGid-or-customId) → error to throw. */
  private failures = new Map<string, Error>();

  // ---------------------------------------------------------------------
  // Builders — readable, typed test setup
  // ---------------------------------------------------------------------

  withMe(me: AsanaUser): this {
    this.me = me;
    return this;
  }

  withTasks(tasks: AsanaTask[]): this {
    for (const t of tasks) this.tasksByGid.set(t.gid, t);
    return this;
  }

  withProjectTasks(projectGid: string, tasks: AsanaTask[]): this {
    this.projectTasks.set(projectGid, tasks);
    for (const t of tasks) this.tasksByGid.set(t.gid, t);
    return this;
  }

  /** Tasks returned by `getTasksForProject` for any project gid that has no
   *  specific registration. Lets tests avoid pinning the project gid when
   *  they only care about the list of returned tasks. */
  withDefaultProjectTasks(tasks: AsanaTask[]): this {
    this.defaultProjectTasks = tasks;
    for (const t of tasks) this.tasksByGid.set(t.gid, t);
    return this;
  }

  withSectionTasks(sectionGid: string, tasks: AsanaTask[]): this {
    this.sectionTasks.set(sectionGid, tasks);
    for (const t of tasks) this.tasksByGid.set(t.gid, t);
    return this;
  }

  withDefaultSectionTasks(tasks: AsanaTask[]): this {
    this.defaultSectionTasks = tasks;
    for (const t of tasks) this.tasksByGid.set(t.gid, t);
    return this;
  }

  withCustomIdTask(customId: string, task: AsanaTask): this {
    this.tasksByCustomId.set(customId, task);
    return this;
  }

  withStories(taskGid: string, stories: AsanaStory[]): this {
    this.storiesByTaskGid.set(taskGid, stories);
    return this;
  }

  withAttachments(taskGid: string, attachments: AsanaAttachment[]): this {
    this.attachmentsByTaskGid.set(taskGid, attachments);
    return this;
  }

  withDownload(url: string, data: Buffer): this {
    this.downloads.set(url, data);
    return this;
  }

  /** Set the buffer returned by `downloadFile` for URLs without explicit
   *  registrations. Lets tests use a single canned payload without listing
   *  every URL the production code might fetch. */
  withDefaultDownload(data: Buffer): this {
    this.defaultDownload = data;
    return this;
  }

  /**
   * Configure a per-key failure: when `method` is called with first arg
   * equal to `key`, throw `message`. Use `"*"` as the key to fail on every
   * call to the method.
   */
  failOn(method: AsanaMethodName, key: string, message = `fake failure: ${method}(${key})`): this {
    this.failures.set(`${method}:${key}`, new Error(message));
    return this;
  }

  private maybeFail(method: AsanaMethodName, key: string): void {
    const specific = this.failures.get(`${method}:${key}`);
    if (specific) throw specific;
    const wildcard = this.failures.get(`${method}:*`);
    if (wildcard) throw wildcard;
  }

  // ---------------------------------------------------------------------
  // AsanaClient implementation
  // ---------------------------------------------------------------------

  async getMe(): Promise<AsanaUser> {
    this.maybeFail("getMe", "");
    return this.me;
  }

  async getTask(gid: string): Promise<AsanaTask> {
    this.maybeFail("getTask", gid);
    const task = this.tasksByGid.get(gid);
    if (!task) throw new Error(`FakeAsanaClient: no task registered for gid ${gid}`);
    return task;
  }

  async getTaskByCustomId(_workspaceGid: string, customId: string): Promise<AsanaTask> {
    this.maybeFail("getTaskByCustomId", customId);
    const task = this.tasksByCustomId.get(customId);
    if (!task) throw new Error(`Asana API 404: no task for custom_id ${customId}`);
    return task;
  }

  async getStories(taskGid: string): Promise<AsanaStory[]> {
    this.maybeFail("getStories", taskGid);
    return this.storiesByTaskGid.get(taskGid) ?? [];
  }

  async getTasksForProject(projectGid: string, _opts?: TaskListOptions): Promise<AsanaTask[]> {
    this.maybeFail("getTasksForProject", projectGid);
    return this.projectTasks.get(projectGid) ?? this.defaultProjectTasks ?? [];
  }

  async getTasksForSection(sectionGid: string, _opts?: TaskListOptions): Promise<AsanaTask[]> {
    this.maybeFail("getTasksForSection", sectionGid);
    return this.sectionTasks.get(sectionGid) ?? this.defaultSectionTasks ?? [];
  }

  async getAttachments(taskGid: string): Promise<AsanaAttachment[]> {
    this.maybeFail("getAttachments", taskGid);
    return this.attachmentsByTaskGid.get(taskGid) ?? [];
  }

  async downloadFile(url: string): Promise<Buffer> {
    this.maybeFail("downloadFile", url);
    return this.downloads.get(url) ?? this.defaultDownload;
  }

  async createTask(_params: Record<string, unknown>): Promise<AsanaCreateTaskResult> {
    throw new Error("FakeAsanaClient.createTask: not configured for this test");
  }

  async createStory(_taskGid: string, _text: string): Promise<AsanaCreateStoryResult> {
    throw new Error("FakeAsanaClient.createStory: not configured for this test");
  }

  async getWorkspaces(): Promise<AsanaWorkspace[]> {
    return [];
  }

  async getProjects(_workspaceGid: string): Promise<AsanaProject[]> {
    return [];
  }

  async getSections(_projectGid: string): Promise<AsanaSection[]> {
    return [];
  }

  async getProjectUsers(_projectGid: string): Promise<AsanaUser[]> {
    return [];
  }

  async addTaskToSection(_sectionGid: string, _taskGid: string): Promise<void> {
    // no-op by default; tests that care about the call should spy via vi.spyOn
  }

  async getCustomFieldSettings(_projectGid: string): Promise<AsanaCustomFieldSetting[]> {
    return [];
  }
}
