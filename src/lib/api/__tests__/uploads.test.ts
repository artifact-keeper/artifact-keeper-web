import { describe, it, expect, vi, beforeEach } from "vitest";

// ---------------------------------------------------------------------------
// Mocks - declared before imports so vitest hoists them
// ---------------------------------------------------------------------------

const mockRenewSession = vi.fn();
vi.mock("@/lib/sdk-client", () => ({
  getActiveInstanceBaseUrl: () => "http://localhost:8080",
  CSRF_HEADER_NAME: "X-Requested-With",
  CSRF_HEADER_VALUE: "XMLHttpRequest",
  renewSession: (...args: unknown[]) => mockRenewSession(...args),
}));

// Mock the SDK functions that the refactored module now calls
const mockCreateSession = vi.fn();
const mockGetSessionStatus = vi.fn();
const mockComplete = vi.fn();
const mockCancel = vi.fn();
vi.mock("@artifact-keeper/sdk", () => ({
  createSession: (...args: unknown[]) => mockCreateSession(...args),
  getSessionStatus: (...args: unknown[]) => mockGetSessionStatus(...args),
  complete: (...args: unknown[]) => mockComplete(...args),
  cancel: (...args: unknown[]) => mockCancel(...args),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import {
  createUploadSession,
  uploadChunk,
  getUploadSession,
  completeUploadSession,
  cancelUploadSession,
  UploadSessionExpiredError,
  ChecksumMismatchError,
} from "../uploads";
import { QuotaRefusalError } from "@/lib/quota";
import type {
  CreateSessionResponse,
  ChunkResult,
  UploadSession,
  CompleteResult,
} from "../uploads";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function mockResponse(options: {
  ok?: boolean;
  status?: number;
  json?: unknown;
  text?: string;
  textRejects?: boolean;
}): Response {
  const {
    ok = true,
    status = 200,
    json,
    text = "",
    textRejects = false,
  } = options;

  return {
    ok,
    status,
    json: vi.fn().mockResolvedValue(json),
    text: textRejects
      ? vi.fn().mockRejectedValue(new Error("body read failed"))
      : vi.fn().mockResolvedValue(text),
    headers: new Headers(),
  } as unknown as Response;
}

/** Build an SDK-style success result ({ data, error: undefined, response }). */
function sdkOk<T>(data: T, status = 200) {
  return {
    data,
    error: undefined,
    response: mockResponse({ ok: true, status, json: data }),
  };
}

/** Build an SDK-style error result ({ data: undefined, error, response }). */
function sdkErr(error: unknown, status: number) {
  return {
    data: undefined,
    error,
    response: mockResponse({ ok: false, status }),
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("uploads API client", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // ---- createUploadSession ----

  describe("createUploadSession", () => {
    it("calls SDK createSession with correct body and returns data", async () => {
      const responseData: CreateSessionResponse = {
        session_id: "sess-001",
        chunk_count: 4,
        chunk_size: 8388608,
        expires_at: "2026-03-25T00:00:00Z",
      };
      mockCreateSession.mockResolvedValue(sdkOk(responseData, 201));

      const result = await createUploadSession({
        repository_key: "my-repo",
        artifact_path: "pkg/foo-1.0.tar.gz",
        total_size: 33554432,
        checksum_sha256: "abcdef1234567890",
        chunk_size: 8388608,
        content_type: "application/gzip",
      });

      expect(mockCreateSession).toHaveBeenCalledWith({
        body: {
          repository_key: "my-repo",
          artifact_path: "pkg/foo-1.0.tar.gz",
          total_size: 33554432,
          checksum_sha256: "abcdef1234567890",
          chunk_size: 8388608,
          content_type: "application/gzip",
        },
      });
      expect(result).toEqual(responseData);
    });

    it("refuses an answer that carries no session", async () => {
      mockCreateSession.mockResolvedValue(
        sdkOk({ already_present: true, artifact_id: "a1", checksum_sha256: "abc", path: "a", size: 1 }),
      );
      await expect(
        createUploadSession({ repository_key: "r", artifact_path: "a", total_size: 1, checksum_sha256: "abc" }),
      ).rejects.toThrow("the server returned no session");
    });

    it("throws on SDK error", async () => {
      mockCreateSession.mockResolvedValue(
        sdkErr({ code: "INTERNAL", message: "internal" }, 500)
      );

      await expect(
        createUploadSession({
          repository_key: "r",
          artifact_path: "a",
          total_size: 100,
          checksum_sha256: "abc",
        })
      ).rejects.toThrow("Failed to create upload session: internal");
    });
  });

  // ---- uploadChunk ----

  describe("uploadChunk", () => {
    it("sends the same chunk again after the session was refreshed (#1381)", async () => {
      mockRenewSession.mockResolvedValue(true);
      mockFetch
        .mockResolvedValueOnce(new Response("expired", { status: 401 }))
        .mockResolvedValueOnce(new Response('{"chunk_index":0}', { status: 200 }));

      const blob = new Blob(["x"]);
      await expect(uploadChunk("sess-001", 0, 1, 1, blob)).resolves.toEqual({ chunk_index: 0 });

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(mockFetch.mock.calls[1]).toEqual(mockFetch.mock.calls[0]);
      expect(mockFetch.mock.calls[1][1].body).toBe(blob);
    });

    it("sends PATCH with correct Content-Range header", async () => {
      const chunkResult: ChunkResult = {
        chunk_index: 0,
        bytes_received: 8388608,
        chunks_completed: 1,
        chunks_remaining: 3,
      };
      mockFetch.mockResolvedValue(
        mockResponse({ ok: true, status: 200, json: chunkResult })
      );

      const blob = new Blob(["x".repeat(100)]);
      const result = await uploadChunk("sess-001", 0, 8388608, 33554432, blob);

      expect(mockFetch).toHaveBeenCalledWith(
        "http://localhost:8080/api/v1/uploads/sess-001",
        expect.objectContaining({
          method: "PATCH",
          credentials: "include",
          body: blob,
        })
      );

      // Verify Content-Range header format: "bytes start-end/total"
      const callArgs = mockFetch.mock.calls[0];
      const headers = callArgs[1].headers;
      expect(headers["Content-Range"]).toBe("bytes 0-8388607/33554432");
      expect(headers["Content-Type"]).toBe("application/octet-stream");

      expect(result).toEqual(chunkResult);
    });

    it("throws UploadSessionExpiredError on 410 status", async () => {
      mockFetch.mockResolvedValue(
        mockResponse({ ok: false, status: 410, text: "gone" })
      );

      const blob = new Blob(["data"]);
      await expect(
        uploadChunk("expired-sess", 0, 100, 200, blob)
      ).rejects.toThrow(UploadSessionExpiredError);
    });

    it("throws generic error with status and body for other failures", async () => {
      mockFetch.mockResolvedValue(
        mockResponse({ ok: false, status: 500, text: "server error" })
      );

      const blob = new Blob(["data"]);
      await expect(
        uploadChunk("sess-001", 0, 100, 200, blob)
      ).rejects.toThrow("Chunk upload failed (500): server error");
    });

    it("throws with empty body when response.text() fails", async () => {
      mockFetch.mockResolvedValue(
        mockResponse({ ok: false, status: 502, textRejects: true })
      );

      const blob = new Blob(["data"]);
      await expect(
        uploadChunk("sess-001", 0, 100, 200, blob)
      ).rejects.toThrow("Chunk upload failed (502): ");
    });

    it("computes correct Content-Range for middle chunk", async () => {
      const chunkResult: ChunkResult = {
        chunk_index: 2,
        bytes_received: 24000,
        chunks_completed: 3,
        chunks_remaining: 1,
      };
      mockFetch.mockResolvedValue(
        mockResponse({ ok: true, status: 200, json: chunkResult })
      );

      const blob = new Blob(["chunk"]);
      await uploadChunk("sess-001", 16000, 24000, 32000, blob);

      const callArgs = mockFetch.mock.calls[0];
      expect(callArgs[1].headers["Content-Range"]).toBe(
        "bytes 16000-23999/32000"
      );
    });
  });

  // ---- getUploadSession ----

  describe("getUploadSession", () => {
    it("calls SDK getSessionStatus and returns data", async () => {
      const session: UploadSession = {
        session_id: "sess-001",
        status: "in_progress",
        total_size: 33554432,
        bytes_received: 8388608,
        chunks_completed: 1,
        chunks_total: 4,
        repository_key: "my-repo",
        artifact_path: "pkg/foo-1.0.tar.gz",
        created_at: "2026-03-24T10:00:00Z",
        expires_at: "2026-03-25T10:00:00Z",
      };
      mockGetSessionStatus.mockResolvedValue(sdkOk(session));

      const result = await getUploadSession("sess-001");

      expect(mockGetSessionStatus).toHaveBeenCalledWith({
        path: { session_id: "sess-001" },
      });
      expect(result).toEqual(session);
    });

    it.each([404, 410])("throws UploadSessionExpiredError on %i status", async (status) => {
      mockGetSessionStatus.mockResolvedValue(
        sdkErr({ error: "session not found" }, status)
      );

      await expect(getUploadSession("old-sess")).rejects.toThrow(
        UploadSessionExpiredError
      );
    });

    it("throws generic error for other failure statuses", async () => {
      mockGetSessionStatus.mockResolvedValue(
        sdkErr({ code: "INTERNAL", message: "internal" }, 500)
      );

      await expect(getUploadSession("sess-001")).rejects.toThrow(
        "Failed to get upload session: internal"
      );
    });
  });

  // ---- completeUploadSession ----

  describe("completeUploadSession", () => {
    it("calls SDK complete and returns result", async () => {
      const completeResult: CompleteResult = {
        artifact_id: "art-001",
        path: "pkg/foo-1.0.tar.gz",
        size: 33554432,
        checksum_sha256: "abcdef1234567890",
      };
      mockComplete.mockResolvedValue(sdkOk(completeResult));

      const result = await completeUploadSession("sess-001");

      expect(mockComplete).toHaveBeenCalledWith({
        path: { session_id: "sess-001" },
      });
      expect(result).toEqual(completeResult);
    });

    it("does not report an upload that is still being processed as finished", async () => {
      mockComplete.mockResolvedValue(sdkOk({
          session_id: "sess-001",
          status: "finalizing",
          repository_key: "r",
          artifact_path: "a",
          total_size: 1,
          bytes_received: 1,
          chunks_total: 1,
          chunks_completed: 1,
          created_at: "2026-01-01T00:00:00Z",
          expires_at: "2026-01-02T00:00:00Z",
        }, 202));
      await expect(completeUploadSession("sess-001")).rejects.toThrow("still processing");
    });

    it("throws ChecksumMismatchError on a 409 whose body is a checksum mismatch", async () => {
      // Exact shape of backend `UploadError::ChecksumMismatch` (upload.rs map_upload_err).
      mockComplete.mockResolvedValue(
        sdkErr({ error: "checksum mismatch: expected aaa, got bbb" }, 409)
      );

      await expect(completeUploadSession("sess-001")).rejects.toThrow(
        ChecksumMismatchError
      );
    });

    it("recognises a checksum mismatch carried in the message field", async () => {
      mockComplete.mockResolvedValue(
        sdkErr({ code: "CONFLICT", message: "Checksum mismatch" }, 409)
      );

      await expect(completeUploadSession("sess-001")).rejects.toThrow(
        ChecksumMismatchError
      );
    });

    it("shows the backend message for an immutable-version 409 (#894)", async () => {
      // Exact shape of backend `AppError::Conflict` from enforce_path_immutability.
      mockComplete.mockResolvedValue(
        sdkErr(
          {
            code: "CONFLICT",
            message: "Artifact version already exists and is immutable",
          },
          409
        )
      );

      const err = await completeUploadSession("sess-001").catch((e: unknown) => e);
      expect(err).toBeInstanceOf(Error);
      expect(err).not.toBeInstanceOf(ChecksumMismatchError);
      expect((err as Error).message).toBe(
        "Artifact version already exists and is immutable"
      );
    });

    it.each([
      ["an empty body (the SDK yields {})", {}],
      ["a blank message", { code: "CONFLICT", message: "  " }],
      ["a non-JSON text body", "Conflict"],
    ])("shows a generic 409 message for %s, never the checksum wording", async (_label, body) => {
      mockComplete.mockResolvedValue(sdkErr(body, 409));

      const err = await completeUploadSession("sess-001").catch((e: unknown) => e);
      expect(err).not.toBeInstanceOf(ChecksumMismatchError);
      expect((err as Error).message).toBe(
        "Failed to finalize upload (HTTP 409 Conflict)"
      );
      expect((err as Error).message).not.toMatch(/checksum/i);
    });

    it("throws UploadSessionExpiredError on 410 status", async () => {
      mockComplete.mockResolvedValue(
        sdkErr({ code: "EXPIRED", message: "expired" }, 410)
      );

      await expect(completeUploadSession("sess-001")).rejects.toThrow(
        UploadSessionExpiredError
      );
    });

    it("throws generic error for other failure statuses", async () => {
      mockComplete.mockResolvedValue(
        sdkErr({ code: "INTERNAL", message: "internal error" }, 500)
      );

      await expect(completeUploadSession("sess-001")).rejects.toThrow(
        "Failed to finalize upload: internal error"
      );
    });
  });

  it.each([
    // Exact shape of the upload endpoints' errors (upload.rs map_upload_err).
    [{ error: "invalid chunk: artifact_path must be relative" }, "invalid chunk: artifact_path must be relative"],
    [{}, "the server gave no reason"],
  ])("names the backend's reason for %j (#1398)", async (body, reason) => {
    for (const mock of [mockCreateSession, mockGetSessionStatus, mockComplete, mockCancel]) {
      mock.mockResolvedValue(sdkErr(body, 400));
    }
    const params = { repository_key: "r", artifact_path: "/a", total_size: 1, checksum_sha256: "c" };
    await expect(createUploadSession(params)).rejects.toThrow(`Failed to create upload session: ${reason}`);
    await expect(getUploadSession("s")).rejects.toThrow(`Failed to get upload session: ${reason}`);
    await expect(completeUploadSession("s")).rejects.toThrow(`Failed to finalize upload: ${reason}`);
    await expect(cancelUploadSession("s")).rejects.toThrow(`Failed to cancel upload: ${reason}`);
  });

  // ---- quota and size refusals ----

  describe("quota refusals", () => {
    const storageBody = {
      code: "STORAGE_QUOTA_EXCEEDED",
      message: "Storage quota of 10 GiB reached",
      scope: "instance",
      limit_bytes: 10,
      used_bytes: 10,
      help_url: "https://example.com/quota",
    };

    it("createUploadSession throws the server's quota message", async () => {
      mockCreateSession.mockResolvedValue(sdkErr(storageBody, 403));
      const err = await createUploadSession({
        repository_key: "r",
        artifact_path: "a",
        total_size: 100,
        checksum_sha256: "abc",
      }).catch((e) => e);
      expect(err).toBeInstanceOf(QuotaRefusalError);
      expect(err.message).toBe("Storage quota of 10 GiB reached");
      expect(err.helpUrl).toBe("https://example.com/quota");
    });

    it("uploadChunk throws a QuotaRefusalError for a 413", async () => {
      mockFetch.mockResolvedValue(
        mockResponse({
          ok: false,
          status: 413,
          text: JSON.stringify({ code: "PAYLOAD_TOO_LARGE", message: "Upload exceeds 2 GiB", limit_bytes: 2 }),
        })
      );
      const err = await uploadChunk("s", 0, 10, 10, new Blob(["x"])).catch((e) => e);
      expect(err).toBeInstanceOf(QuotaRefusalError);
      expect(err).toMatchObject({ kind: "upload_size", message: "Upload exceeds 2 GiB" });
    });

    it("completeUploadSession throws the server's quota message", async () => {
      mockComplete.mockResolvedValue(sdkErr({ code: "QUOTA_EXCEEDED", message: "Repository quota reached" }, 403));
      await expect(completeUploadSession("sess-001")).rejects.toMatchObject({
        name: "QuotaRefusalError",
        kind: "repository",
        message: "Repository quota reached",
      });
    });
  });

  // ---- cancelUploadSession ----

  describe("cancelUploadSession", () => {
    it("calls SDK cancel with session path", async () => {
      mockCancel.mockResolvedValue({
        data: undefined,
        error: undefined,
        response: mockResponse({ ok: true, status: 204 }),
      });

      await cancelUploadSession("sess-001");

      expect(mockCancel).toHaveBeenCalledWith({
        path: { session_id: "sess-001" },
      });
    });

    it("throws on SDK error", async () => {
      mockCancel.mockResolvedValue(
        sdkErr({ code: "NOT_FOUND", message: "Not Found" }, 404)
      );

      await expect(cancelUploadSession("no-such")).rejects.toThrow(
        "Failed to cancel upload: Not Found"
      );
    });
  });

  // ---- Error classes ----

  describe("UploadSessionExpiredError", () => {
    it("includes session ID in message", () => {
      const err = new UploadSessionExpiredError("sess-123");
      expect(err.message).toBe("Upload session sess-123 has expired");
      expect(err.name).toBe("UploadSessionExpiredError");
      expect(err).toBeInstanceOf(Error);
    });
  });

  describe("ChecksumMismatchError", () => {
    it("has a descriptive message", () => {
      const err = new ChecksumMismatchError();
      expect(err.message).toBe(
        "File checksum does not match. The file may have changed during upload."
      );
      expect(err.name).toBe("ChecksumMismatchError");
      expect(err).toBeInstanceOf(Error);
    });
  });
});
