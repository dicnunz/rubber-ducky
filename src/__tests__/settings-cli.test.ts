import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";

/**
 * CLI-surface tests for the settings, confirm, and context commands. These
 * are the integration boundary every skill consumes from — exit codes, JSON
 * envelopes, and audit-log side effects are part of the public contract,
 * so they get covered here even though their internals are unit-tested
 * elsewhere.
 */
const CLI_PATH = path.resolve(__dirname, "..", "cli.ts");
const TSX_PATH = path.resolve(__dirname, "..", "..", "node_modules", ".bin", "tsx");

interface RunResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

function runCli(args: string[], cwd?: string): string {
  return execFileSync(TSX_PATH, [CLI_PATH, ...args], {
    encoding: "utf-8",
    cwd,
    env: { ...process.env, NO_COLOR: "1" },
  });
}

function runCliRaw(args: string[], cwd?: string): RunResult {
  try {
    const stdout = execFileSync(TSX_PATH, [CLI_PATH, ...args], {
      encoding: "utf-8",
      cwd,
      env: { ...process.env, NO_COLOR: "1" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    return { status: 0, stdout, stderr: "" };
  } catch (error) {
    const e = error as NodeJS.ErrnoException & {
      status: number | null;
      stdout?: Buffer;
      stderr?: Buffer;
    };
    return {
      status: e.status,
      stdout: e.stdout?.toString("utf-8") ?? "",
      stderr: e.stderr?.toString("utf-8") ?? "",
    };
  }
}

describe("settings CLI", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rd-settings-cli-"));
    runCli(["--json", "init", tmpDir]);
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("get with no path returns the full settings object", () => {
    const out = JSON.parse(runCli(["--json", "settings", "get"], tmpDir));
    expect(out.success).toBe(true);
    expect(out.value.ingest).toBeDefined();
    expect(out.value.ingest.auto_on_wrap_up).toBe(false);
  });

  it("get with a dotted path returns just that value", () => {
    const out = JSON.parse(
      runCli(["--json", "settings", "get", "ingest.auto_on_wrap_up"], tmpDir),
    );
    expect(out.path).toBe("ingest.auto_on_wrap_up");
    expect(out.value).toBe(false);
  });

  it("enable flips the boolean to true and writes the file", () => {
    const out = JSON.parse(
      runCli(["--json", "settings", "enable", "ingest.auto_on_wrap_up"], tmpDir),
    );
    expect(out.previous).toBe(false);
    expect(out.next).toBe(true);
    const after = JSON.parse(
      runCli(["--json", "settings", "get", "ingest.auto_on_wrap_up"], tmpDir),
    );
    expect(after.value).toBe(true);
  });

  it("audit-logs every mutation to wiki/log.md", () => {
    runCli(["--json", "settings", "enable", "ingest.auto_on_wrap_up"], tmpDir);
    const log = fs.readFileSync(path.join(tmpDir, "wiki", "log.md"), "utf-8");
    expect(log).toContain("[settings] enable ingest.auto_on_wrap_up");
  });

  it("set rejects an unknown path with exit code 2", () => {
    const result = runCliRaw(
      ["--json", "settings", "set", "telemetry.enabled", "true"],
      tmpDir,
    );
    expect(result.status).toBe(2);
  });

  it("set accepts a JSON literal argument", () => {
    runCli(
      ["--json", "settings", "set", "ingest.kinds", '["voice"]'],
      tmpDir,
    );
    const after = JSON.parse(
      runCli(["--json", "settings", "get", "ingest.kinds"], tmpDir),
    );
    expect(after.value).toEqual(["voice"]);
  });

  it("set preserves JSONC comments in the file after editing", () => {
    runCli(
      ["--json", "settings", "set", "confirm.jira.comment", '"auto"'],
      tmpDir,
    );
    const raw = fs.readFileSync(path.join(tmpDir, "settings.json"), "utf-8");
    expect(raw).toContain("// settings.json");
    expect(raw).toContain("Per-action confirmation policy");
  });

  it("set ingest.kinds accepts variadic positionals (no JSON quoting needed)", () => {
    runCli(
      ["--json", "settings", "set", "ingest.kinds", "voice", "vocabulary"],
      tmpDir,
    );
    const after = JSON.parse(
      runCli(["--json", "settings", "get", "ingest.kinds"], tmpDir),
    );
    expect(after.value).toEqual(["voice", "vocabulary"]);
  });

  it("enable rejects a non-boolean leaf with a clear error and exit 2", () => {
    const result = runCliRaw(
      ["--json", "settings", "enable", "ingest.kinds"],
      tmpDir,
    );
    expect(result.status).toBe(2);
    expect(result.stdout + result.stderr).toMatch(
      /not a boolean setting|settings set ingest\.kinds/i,
    );
  });

  it("enable supports onboard.completed (first-run marker)", () => {
    const enabled = JSON.parse(
      runCli(
        ["--json", "settings", "enable", "onboard.completed"],
        tmpDir,
      ),
    );
    expect(enabled.next).toBe(true);
    const after = JSON.parse(
      runCli(["--json", "settings", "get", "onboard.completed"], tmpDir),
    );
    expect(after.value).toBe(true);
  });

  it("fails outside a workspace with exit code 3", () => {
    const orphan = fs.mkdtempSync(path.join(os.tmpdir(), "rd-orphan-"));
    try {
      const result = runCliRaw(
        ["--json", "settings", "get", "ingest.auto_on_wrap_up"],
        orphan,
      );
      expect(result.status).toBe(3);
    } finally {
      fs.rmSync(orphan, { recursive: true, force: true });
    }
  });
});

describe("confirm CLI", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rd-confirm-cli-"));
    runCli(["--json", "init", tmpDir]);
    // Pre-authorize the test action so the prompt path doesn't block; the
    // interactive prompt path is exercised by the unit tests, which can
    // synthesize TTY state without spawning a subprocess.
    runCli(
      ["--json", "settings", "set", "confirm.test.action", '"auto"'],
      tmpDir,
    );
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("request returns a token under the auto policy without prompting", () => {
    const out = JSON.parse(
      runCli(
        ["--json", "confirm", "request", "--action", "test.action"],
        tmpDir,
      ),
    );
    expect(out.success).toBe(true);
    expect(out.token).toMatch(/^[a-f0-9]{32}$/);
    expect(out.policy).toBe("auto");
  });

  it("consume validates the token and burns it", () => {
    const request = JSON.parse(
      runCli(
        ["--json", "confirm", "request", "--action", "test.action"],
        tmpDir,
      ),
    );
    const consumed = JSON.parse(
      runCli(
        [
          "--json",
          "confirm",
          "consume",
          "--token",
          request.token,
          "--action",
          "test.action",
        ],
        tmpDir,
      ),
    );
    expect(consumed.success).toBe(true);
    // Second consume must fail (single-use).
    const replay = runCliRaw(
      [
        "--json",
        "confirm",
        "consume",
        "--token",
        request.token,
        "--action",
        "test.action",
      ],
      tmpDir,
    );
    expect(replay.status).not.toBe(0);
  });

  it("consume refuses a token bound to a different action", () => {
    const request = JSON.parse(
      runCli(
        ["--json", "confirm", "request", "--action", "test.action"],
        tmpDir,
      ),
    );
    const result = runCliRaw(
      [
        "--json",
        "confirm",
        "consume",
        "--token",
        request.token,
        "--action",
        "other.action",
      ],
      tmpDir,
    );
    // 7 = StateConflict for action_mismatch.
    expect(result.status).toBe(7);
    // The token file is preserved so the legitimate consumer can still use it.
    const consumed = JSON.parse(
      runCli(
        [
          "--json",
          "confirm",
          "consume",
          "--token",
          request.token,
          "--action",
          "test.action",
        ],
        tmpDir,
      ),
    );
    expect(consumed.success).toBe(true);
  });

  it("request audit-logs the issuance to wiki/log.md", () => {
    runCli(
      ["--json", "confirm", "request", "--action", "test.action"],
      tmpDir,
    );
    const log = fs.readFileSync(path.join(tmpDir, "wiki", "log.md"), "utf-8");
    expect(log).toContain("[confirm] issue test.action");
  });

  it("request emits the bare token on stdout in non-JSON mode (skill-friendly)", () => {
    // No --json: caller can capture the token directly with $(...).
    // Force --no-json since the subprocess pipe is non-TTY which would
    // otherwise auto-enable JSON.
    const out = runCli(
      ["--no-json", "confirm", "request", "--action", "test.action"],
      tmpDir,
    ).trim();
    expect(out).toMatch(/^[a-f0-9]{32}$/);
  });

  it("request under preview policy + non-TTY exits 2 and logs the decline", () => {
    // Default policy for an undeclared action is `preview`. Non-TTY
    // (subprocess pipe) can't answer the prompt, so the command must
    // fail closed and audit-log the decline.
    const result = runCliRaw(
      ["--json", "confirm", "request", "--action", "preview-only.action"],
      tmpDir,
    );
    expect(result.status).toBe(2);
    const log = fs.readFileSync(path.join(tmpDir, "wiki", "log.md"), "utf-8");
    expect(log).toMatch(/\[confirm\] decline preview-only\.action.*non_tty/);
  });
});

describe("context CLI", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rd-context-cli-"));
    runCli(["--json", "init", tmpDir]);
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("init scaffolds the four context pages", () => {
    for (const kind of ["voice", "about", "vocabulary", "preferences"]) {
      expect(fs.existsSync(path.join(tmpDir, "wiki", `${kind}.md`))).toBe(true);
    }
  });

  it("query returns each kind's sections as a JSON envelope", () => {
    const out = JSON.parse(
      runCli(["--json", "context", "query", "voice"], tmpDir),
    );
    expect(out.success).toBe(true);
    expect(out.kind).toBe("voice");
    expect(out.present).toBe(true);
    expect(out.sections).toBeDefined();
    expect(out.sections.Samples).toBeDefined();
  });

  it("query rejects an unknown kind with exit code 2", () => {
    const result = runCliRaw(
      ["--json", "context", "query", "telepathy"],
      tmpDir,
    );
    expect(result.status).toBe(2);
  });
});
