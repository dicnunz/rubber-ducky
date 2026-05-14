/**
 * In-memory fake of `JiraClient` for tests.
 *
 * The `implements JiraClient` clause is load-bearing: it forces every
 * method on the real interface to exist here with the correct signature.
 * When `JiraClient` grows a method, this class fails to compile until
 * someone implements it — surfacing the drift at compile time instead of
 * as `undefined is not a function` in test output.
 *
 * Tests configure the fake through typed builder methods rather than by
 * hand-rolling object literals, so test setup describes behavior
 * (`withIssues`, `failOn`) instead of restating the interface shape.
 */

import type {
  JiraClient,
  JiraComment,
  JiraIssue,
  JiraProject,
  JiraSearchResult,
  JiraTransition,
  JiraUser,
} from "../../lib/jira-client.js";

type JiraMethodName = keyof JiraClient;

export class FakeJiraClient implements JiraClient {
  private me: JiraUser = { displayName: "Test User", emailAddress: "test@example.com" };
  private issuesByKey = new Map<string, JiraIssue>();
  private defaultIssue: JiraIssue | undefined;
  private commentsByKey = new Map<string, JiraComment[]>();
  private defaultComments: JiraComment[] | undefined;
  private searchResults: JiraIssue[] = [];
  private capturedJql: string | undefined;
  /** Map of (method, key-or-*) → error to throw. */
  private failures = new Map<string, Error>();

  // ---------------------------------------------------------------------
  // Builders — readable, typed test setup
  // ---------------------------------------------------------------------

  withMe(me: JiraUser): this {
    this.me = me;
    return this;
  }

  withIssues(issues: JiraIssue[]): this {
    for (const i of issues) this.issuesByKey.set(i.key, i);
    this.searchResults = issues;
    return this;
  }

  /** Issue returned by `getIssue` when no specific key is registered. Lets
   *  tests avoid pinning the issue key when only the returned data matters. */
  withDefaultIssue(issue: JiraIssue): this {
    this.defaultIssue = issue;
    return this;
  }

  withComments(issueKey: string, comments: JiraComment[]): this {
    this.commentsByKey.set(issueKey, comments);
    return this;
  }

  /** Comments returned by `getComments` for any issue key without a specific
   *  registration. */
  withDefaultComments(comments: JiraComment[]): this {
    this.defaultComments = comments;
    return this;
  }

  /**
   * Configure a per-key failure: when `method` is called with first arg
   * equal to `key`, throw `message`. Use `"*"` as the key to fail on every
   * call to the method.
   */
  failOn(method: JiraMethodName, key: string, message = `fake failure: ${method}(${key})`): this {
    this.failures.set(`${method}:${key}`, new Error(message));
    return this;
  }

  /** Most recent JQL passed to `searchIssues`, for assertions. */
  lastJql(): string | undefined {
    return this.capturedJql;
  }

  private maybeFail(method: JiraMethodName, key: string): void {
    const specific = this.failures.get(`${method}:${key}`);
    if (specific) throw specific;
    const wildcard = this.failures.get(`${method}:*`);
    if (wildcard) throw wildcard;
  }

  // ---------------------------------------------------------------------
  // JiraClient implementation
  // ---------------------------------------------------------------------

  async getMyself(): Promise<JiraUser> {
    this.maybeFail("getMyself", "");
    return this.me;
  }

  async getIssue(issueKey: string): Promise<JiraIssue> {
    this.maybeFail("getIssue", issueKey);
    const issue = this.issuesByKey.get(issueKey) ?? this.defaultIssue;
    if (!issue) throw new Error(`FakeJiraClient: no issue registered for key ${issueKey}`);
    return issue;
  }

  async getComments(issueKey: string): Promise<JiraComment[]> {
    this.maybeFail("getComments", issueKey);
    return this.commentsByKey.get(issueKey) ?? this.defaultComments ?? [];
  }

  async searchIssues(jql: string, _options?: { maxResults?: number }): Promise<JiraSearchResult> {
    this.maybeFail("searchIssues", jql);
    this.capturedJql = jql;
    return { issues: this.searchResults };
  }

  async createIssue(_fields: Record<string, unknown>): Promise<{ key: string; id: string; self: string }> {
    throw new Error("FakeJiraClient.createIssue: not configured for this test");
  }

  async addComment(_issueKey: string, _body: string): Promise<{ id: string }> {
    throw new Error("FakeJiraClient.addComment: not configured for this test");
  }

  async getTransitions(_issueKey: string): Promise<JiraTransition[]> {
    return [];
  }

  async transitionIssue(_issueKey: string, _transitionId: string): Promise<void> {
    throw new Error("FakeJiraClient.transitionIssue: not configured for this test");
  }

  async getProjects(): Promise<JiraProject[]> {
    return [];
  }
}
