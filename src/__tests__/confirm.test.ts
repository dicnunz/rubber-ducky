import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import {
  ConfirmError,
  TOKEN_SUBDIR,
  TOKEN_TTL_MS,
  consumeToken,
  issueToken,
  policyFor,
  pruneExpired,
} from "../lib/confirm.js";
import { writeSettingPath } from "../lib/settings.js";

const SESSION_ID_FILE = path.join(".rubber-ducky", "session-id");

/**
 * Confirm-token tests cover the security-relevant invariants: tokens
 * are single-use, action-bound, time-bounded, and never silently
 * upgraded. Each invariant is broken when omitted from the test suite,
 * so each gets a dedicated case.
 */
describe("confirm", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rd-confirm-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  describe("issueToken", () => {
    it("returns a 32-character hex token (128 bits)", () => {
      const rec = issueToken(tmpDir, "jira.comment", "preview");
      expect(rec.token).toMatch(/^[a-f0-9]{32}$/);
      expect(rec.action).toBe("jira.comment");
      expect(rec.policy).toBe("preview");
    });

    it("writes the token record under .rubber-ducky/confirm-tokens/", () => {
      const rec = issueToken(tmpDir, "jira.comment", "auto");
      const tokenFile = path.join(tmpDir, TOKEN_SUBDIR, `${rec.token}.json`);
      expect(fs.existsSync(tokenFile)).toBe(true);
      const parsed = JSON.parse(fs.readFileSync(tokenFile, "utf-8"));
      expect(parsed.token).toBe(rec.token);
      expect(parsed.action).toBe("jira.comment");
    });

    it("each call returns a fresh token (collision-resistant)", () => {
      const a = issueToken(tmpDir, "jira.comment", "preview");
      const b = issueToken(tmpDir, "jira.comment", "preview");
      expect(a.token).not.toBe(b.token);
    });

    it("rejects an empty action descriptor", () => {
      expect(() => issueToken(tmpDir, "", "preview")).toThrow(ConfirmError);
    });

    it("records an expiry exactly TOKEN_TTL_MS ahead of issuance", () => {
      const now = new Date("2026-05-16T10:00:00Z");
      const rec = issueToken(tmpDir, "jira.comment", "preview", now);
      expect(rec.expiresAtMs - rec.issuedAtMs).toBe(TOKEN_TTL_MS);
    });
  });

  describe("consumeToken", () => {
    it("validates and burns a fresh token on success", () => {
      const rec = issueToken(tmpDir, "jira.comment", "preview");
      const consumed = consumeToken(tmpDir, rec.token, "jira.comment");
      expect(consumed.action).toBe("jira.comment");
      const tokenFile = path.join(tmpDir, TOKEN_SUBDIR, `${rec.token}.json`);
      expect(fs.existsSync(tokenFile)).toBe(false);
    });

    it("rejects a token that does not exist", () => {
      const bogus = "f".repeat(32);
      expect(() => consumeToken(tmpDir, bogus, "jira.comment")).toThrow(
        ConfirmError,
      );
    });

    it("rejects a malformed token (non-hex / wrong length)", () => {
      expect(() => consumeToken(tmpDir, "not-a-real-token", "x.y")).toThrow(
        ConfirmError,
      );
      expect(() => consumeToken(tmpDir, "", "x.y")).toThrow(ConfirmError);
    });

    it("rejects a token presented for the wrong action (action-binding)", () => {
      const rec = issueToken(tmpDir, "jira.comment", "preview");
      expect(() => consumeToken(tmpDir, rec.token, "jira.transition")).toThrow(
        ConfirmError,
      );
      // Crucially: the token file is preserved so the legitimate
      // consumer can still use it.
      const tokenFile = path.join(tmpDir, TOKEN_SUBDIR, `${rec.token}.json`);
      expect(fs.existsSync(tokenFile)).toBe(true);
    });

    it("rejects an expired token and burns it", () => {
      const issuedAt = new Date("2026-05-16T10:00:00Z");
      const rec = issueToken(tmpDir, "jira.comment", "preview", issuedAt);
      const later = new Date(rec.expiresAtMs + 1);
      expect(() => consumeToken(tmpDir, rec.token, "jira.comment", later)).toThrow(
        ConfirmError,
      );
      const tokenFile = path.join(tmpDir, TOKEN_SUBDIR, `${rec.token}.json`);
      expect(fs.existsSync(tokenFile)).toBe(false);
    });

    it("rejects a second consumption of the same token (single-use)", () => {
      const rec = issueToken(tmpDir, "jira.comment", "preview");
      consumeToken(tmpDir, rec.token, "jira.comment");
      expect(() => consumeToken(tmpDir, rec.token, "jira.comment")).toThrow(
        ConfirmError,
      );
    });

    it("surfaces reason='missing' for missing/expired and 'action_mismatch' for the bound case", () => {
      const rec = issueToken(tmpDir, "jira.comment", "preview");
      try {
        consumeToken(tmpDir, rec.token, "jira.transition");
        throw new Error("expected throw");
      } catch (error) {
        expect(error).toBeInstanceOf(ConfirmError);
        expect((error as ConfirmError).reason).toBe("action_mismatch");
      }
      try {
        consumeToken(tmpDir, "f".repeat(32), "jira.comment");
        throw new Error("expected throw");
      } catch (error) {
        expect((error as ConfirmError).reason).toBe("missing");
      }
    });
  });

  describe("pruneExpired", () => {
    it("removes only tokens past their expiry", () => {
      const now = new Date("2026-05-16T10:00:00Z");
      const fresh = issueToken(tmpDir, "a.b", "preview", now);
      const stale = issueToken(tmpDir, "c.d", "preview", new Date(now.getTime() - 10 * TOKEN_TTL_MS));
      const removed = pruneExpired(tmpDir, now);
      expect(removed).toBe(1);
      const freshFile = path.join(tmpDir, TOKEN_SUBDIR, `${fresh.token}.json`);
      const staleFile = path.join(tmpDir, TOKEN_SUBDIR, `${stale.token}.json`);
      expect(fs.existsSync(freshFile)).toBe(true);
      expect(fs.existsSync(staleFile)).toBe(false);
    });

    it("returns 0 when the token dir does not exist", () => {
      expect(pruneExpired(tmpDir)).toBe(0);
    });
  });

  describe("session binding", () => {
    it("issues a session id on the first token and reuses it on subsequent ones", () => {
      const a = issueToken(tmpDir, "x.y", "preview");
      const b = issueToken(tmpDir, "x.y", "preview");
      const onDisk = fs.readFileSync(path.join(tmpDir, SESSION_ID_FILE), "utf-8").trim();
      // Both tokens should record the same session id, matching the file.
      const recordA = JSON.parse(
        fs.readFileSync(path.join(tmpDir, TOKEN_SUBDIR, `${a.token}.json`), "utf-8"),
      );
      const recordB = JSON.parse(
        fs.readFileSync(path.join(tmpDir, TOKEN_SUBDIR, `${b.token}.json`), "utf-8"),
      );
      expect(recordA.sessionId).toBe(onDisk);
      expect(recordB.sessionId).toBe(onDisk);
    });

    it("rejects a token whose sessionId does not match this vault", () => {
      const rec = issueToken(tmpDir, "x.y", "preview");
      // Tamper with the on-disk session id (simulate a token leaking
      // from a different vault).
      fs.writeFileSync(path.join(tmpDir, SESSION_ID_FILE), "different-session\n", "utf-8");
      try {
        consumeToken(tmpDir, rec.token, "x.y");
        throw new Error("expected throw");
      } catch (error) {
        expect(error).toBeInstanceOf(ConfirmError);
        expect((error as ConfirmError).reason).toBe("session_mismatch");
      }
      // Token preserved on session mismatch — legitimate consumer in the
      // original vault still needs it.
      expect(fs.existsSync(path.join(tmpDir, TOKEN_SUBDIR, `${rec.token}.json`))).toBe(true);
    });
  });

  describe("policyFor", () => {
    it("returns the default 'preview' for an undeclared action", () => {
      expect(policyFor(tmpDir, "slack.send")).toBe("preview");
    });

    it("returns the policy declared in settings.json", () => {
      writeSettingPath(tmpDir, "confirm.jira.comment", "auto");
      expect(policyFor(tmpDir, "jira.comment")).toBe("auto");
    });
  });
});
