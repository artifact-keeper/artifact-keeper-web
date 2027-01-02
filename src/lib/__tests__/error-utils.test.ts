import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  toUserMessage,
  apiErrorHint,
  isForbiddenError,
  isNotFoundError,
  isPasswordReuseError,
  mutationErrorToast,
  PASSWORD_REUSE_MESSAGE,
} from "../error-utils";
import { toast } from "sonner";

vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
  },
}));

describe("toUserMessage", () => {
  const FALLBACK = "Something went wrong";

  // ---- 1. Standard Error instances ----

  it("extracts message from a standard Error", () => {
    expect(toUserMessage(new Error("Network timeout"), FALLBACK)).toBe(
      "Network timeout"
    );
  });

  it("extracts message from an Error subclass", () => {
    expect(toUserMessage(new TypeError("invalid type"), FALLBACK)).toBe(
      "invalid type"
    );
  });

  it("shows the backend's message of an ApiError, not the raw JSON (#1471)", () => {
    const body = '{"code":"VALIDATION_ERROR","message":"SMTP is not configured."}';
    const err = Object.assign(new Error(`API error 400: ${body}`), { status: 400, body });
    expect(toUserMessage(err, FALLBACK)).toBe("SMTP is not configured.");
  });

  it("keeps the ApiError text when the body is not JSON with a message", () => {
    for (const body of ["<html>", '{"code":"X"}', '{"message":""}', ""]) {
      const err = Object.assign(new Error(`API error 400: ${body}`), { status: 400, body });
      expect(toUserMessage(err, FALLBACK)).toBe(`API error 400: ${body}`);
    }
  });

  // ---- 2. Plain strings ----

  it("returns a non-empty string directly", () => {
    expect(toUserMessage("Disk full", FALLBACK)).toBe("Disk full");
  });

  it("falls back for an empty string", () => {
    expect(toUserMessage("", FALLBACK)).toBe(FALLBACK);
  });

  // ---- 3. SDK error objects with .error ----

  it("extracts .error string from an SDK error object", () => {
    expect(
      toUserMessage({ error: "Unauthorized" }, FALLBACK)
    ).toBe("Unauthorized");
  });

  it("falls back when .error is an empty string", () => {
    expect(toUserMessage({ error: "" }, FALLBACK)).toBe(FALLBACK);
  });

  // ---- 4. SDK objects with .message ----

  it("extracts .message string from an object", () => {
    expect(
      toUserMessage({ message: "Not found" }, FALLBACK)
    ).toBe("Not found");
  });

  it("falls back when .message is an empty string", () => {
    expect(toUserMessage({ message: "" }, FALLBACK)).toBe(FALLBACK);
  });

  // ---- 5a. FastAPI-style errors with .detail ----

  it("extracts .detail string from a FastAPI-style error", () => {
    expect(
      toUserMessage({ detail: "plugin requires npm 18+" }, FALLBACK)
    ).toBe("plugin requires npm 18+");
  });

  it("falls back when .detail is an empty string", () => {
    expect(toUserMessage({ detail: "" }, FALLBACK)).toBe(FALLBACK);
  });

  it("prefers .error over .detail when both are present", () => {
    expect(
      toUserMessage({ error: "from error", detail: "from detail" }, FALLBACK)
    ).toBe("from error");
  });

  // ---- 5b. Wrapped HTTP errors: { body: { message | error | detail } } ----

  it("extracts body.message from a wrapped HTTP error", () => {
    expect(
      toUserMessage({ body: { message: "Rate limit exceeded" } }, FALLBACK)
    ).toBe("Rate limit exceeded");
  });

  it("extracts body.error from a wrapped HTTP error", () => {
    expect(
      toUserMessage({ body: { error: "Internal Server Error" } }, FALLBACK)
    ).toBe("Internal Server Error");
  });

  it("extracts body.detail from a wrapped FastAPI error", () => {
    expect(
      toUserMessage({ body: { detail: "validation failed" } }, FALLBACK)
    ).toBe("validation failed");
  });

  it("prefers body.message over body.error and body.detail", () => {
    expect(
      toUserMessage(
        { body: { message: "primary", error: "secondary", detail: "tertiary" } },
        FALLBACK
      )
    ).toBe("primary");
  });

  it("falls back when body.message, body.error, and body.detail are all empty", () => {
    expect(
      toUserMessage({ body: { message: "", error: "", detail: "" } }, FALLBACK)
    ).toBe(FALLBACK);
  });

  it("falls back when body is an empty object", () => {
    expect(toUserMessage({ body: {} }, FALLBACK)).toBe(FALLBACK);
  });

  // ---- 6. Priority: .error takes precedence over .message ----

  it("prefers .error over .message on the same object", () => {
    expect(
      toUserMessage({ error: "err msg", message: "msg msg" }, FALLBACK)
    ).toBe("err msg");
  });

  // ---- 7. Fallback for unrecognized shapes ----

  it("returns fallback for null", () => {
    expect(toUserMessage(null, FALLBACK)).toBe(FALLBACK);
  });

  it("returns fallback for undefined", () => {
    expect(toUserMessage(undefined, FALLBACK)).toBe(FALLBACK);
  });

  it("returns fallback for a number", () => {
    expect(toUserMessage(42, FALLBACK)).toBe(FALLBACK);
  });

  it("returns fallback for a boolean", () => {
    expect(toUserMessage(true, FALLBACK)).toBe(FALLBACK);
  });

  it("returns fallback for an empty object", () => {
    expect(toUserMessage({}, FALLBACK)).toBe(FALLBACK);
  });

  it("returns fallback for an object with non-string .error", () => {
    expect(toUserMessage({ error: 123 }, FALLBACK)).toBe(FALLBACK);
  });

  it("returns fallback for an object with non-string .message", () => {
    expect(toUserMessage({ message: false }, FALLBACK)).toBe(FALLBACK);
  });

  it("returns fallback for an object with body that is not an object", () => {
    expect(toUserMessage({ body: "not-an-object" }, FALLBACK)).toBe(FALLBACK);
  });

  it("returns fallback for an array", () => {
    expect(toUserMessage(["something"], FALLBACK)).toBe(FALLBACK);
  });

  // ---- 8. HTTP status prefix on fallback (#355) ----
  // When the body has no useful message but the error carries an HTTP status,
  // prefix the fallback with "(HTTP <status>)" so a 409 Conflict reads
  // differently from a 500 Internal Server Error in toast text.

  it("prepends HTTP status to fallback when error.status is present", () => {
    expect(toUserMessage({ status: 500 }, FALLBACK)).toBe(`(HTTP 500) ${FALLBACK}`);
  });

  it("prepends HTTP status to fallback when error.statusCode is present", () => {
    expect(toUserMessage({ statusCode: 502 }, FALLBACK)).toBe(`(HTTP 502) ${FALLBACK}`);
  });

  it("prepends HTTP status to fallback when error.body.status is present", () => {
    expect(toUserMessage({ body: { status: 409 } }, FALLBACK)).toBe(`(HTTP 409) ${FALLBACK}`);
  });

  it("does NOT prepend status when backend gave a useful message", () => {
    // Even if status is present, prefer the backend's message verbatim.
    expect(
      toUserMessage({ status: 409, error: "Permission already exists" }, FALLBACK)
    ).toBe("Permission already exists");
  });

  it("does NOT prepend status to a plain string error", () => {
    // Plain strings already came from somewhere with context; don't decorate.
    expect(toUserMessage("Disk full", FALLBACK)).toBe("Disk full");
  });

  it("does NOT prepend status when status is non-numeric or out of range", () => {
    expect(toUserMessage({ status: "oops" }, FALLBACK)).toBe(FALLBACK);
    expect(toUserMessage({ status: 99 }, FALLBACK)).toBe(FALLBACK);
    expect(toUserMessage({ status: 600 }, FALLBACK)).toBe(FALLBACK);
  });

  it("does NOT prepend status for AbortError", () => {
    // AbortError has no useful HTTP status; treat as plain Error.
    const err = new Error("The operation was aborted.");
    err.name = "AbortError";
    expect(toUserMessage(err, FALLBACK)).toBe("The operation was aborted.");
  });

  // ---- 9. Truncation of overlong messages (#356) ----
  // Backends can return 50KB stack traces or HTML 500 pages; rendering them
  // verbatim in a toast produces a wall of text. Cap at 240 characters with
  // an ellipsis + truncated-count suffix so the toast stays readable.

  it("returns short messages unchanged", () => {
    const short = "x".repeat(240);
    expect(toUserMessage(short, FALLBACK)).toBe(short);
  });

  it("truncates messages longer than the cap", () => {
    const long = "x".repeat(500);
    const out = toUserMessage(long, FALLBACK);
    expect(out.length).toBeLessThan(long.length);
    // Output is `<first 240 chars>… [truncated, N more chars]`.
    expect(out).toContain("…");
    expect(out).toContain("260 more");
    expect(out).toMatch(/\[truncated, \d+ more chars\]$/);
  });

  it("truncates a long Error.message", () => {
    const err = new Error("y".repeat(1000));
    const out = toUserMessage(err, FALLBACK);
    expect(out.length).toBeLessThan(1000);
    expect(out).toContain("…");
    expect(out).toContain("more");
  });

  it("truncates a long body.message but does not crash", () => {
    const huge = "z".repeat(50_000);
    const out = toUserMessage({ body: { message: huge } }, FALLBACK);
    // Cap is 240 + suffix; total length should be well under 320.
    expect(out.length).toBeLessThan(320);
    expect(out).toContain("…");
  });

  it("does NOT truncate the fallback string itself", () => {
    // The fallback labels are author-controlled; trust them.
    const longFallback = "Long deliberate fallback ".repeat(20);
    expect(toUserMessage(undefined, longFallback)).toBe(longFallback);
  });
});

describe("isPasswordReuseError", () => {
  it("detects 'password history' in an Error message", () => {
    expect(
      isPasswordReuseError(new Error("Password matches password history"))
    ).toBe(true);
  });

  it("detects 'previously used' in an SDK error object", () => {
    expect(
      isPasswordReuseError({ error: "This password was previously used" })
    ).toBe(true);
  });

  it("detects 'recently used' in a plain string", () => {
    expect(isPasswordReuseError("Password was recently used")).toBe(true);
  });

  it("detects 'password reuse' in a body.message", () => {
    expect(
      isPasswordReuseError({
        body: { message: "password reuse is not allowed" },
      })
    ).toBe(true);
  });

  it("detects 'password was used' in a message field", () => {
    expect(
      isPasswordReuseError({ message: "This password was used before" })
    ).toBe(true);
  });

  it("detects 'already been used' in an error field", () => {
    expect(
      isPasswordReuseError({ error: "Password has already been used" })
    ).toBe(true);
  });

  it("is case-insensitive", () => {
    expect(
      isPasswordReuseError(new Error("PASSWORD HISTORY violation"))
    ).toBe(true);
  });

  it("returns false for unrelated errors", () => {
    expect(isPasswordReuseError(new Error("Invalid credentials"))).toBe(false);
  });

  it("returns false for null", () => {
    expect(isPasswordReuseError(null)).toBe(false);
  });

  it("returns false for undefined", () => {
    expect(isPasswordReuseError(undefined)).toBe(false);
  });

  it("returns false for an empty object", () => {
    expect(isPasswordReuseError({})).toBe(false);
  });

  it("returns false for an empty string", () => {
    expect(isPasswordReuseError("")).toBe(false);
  });
});

describe("PASSWORD_REUSE_MESSAGE", () => {
  it("is a non-empty string", () => {
    expect(typeof PASSWORD_REUSE_MESSAGE).toBe("string");
    expect(PASSWORD_REUSE_MESSAGE.length).toBeGreaterThan(0);
  });
});

describe("mutationErrorToast", () => {
  const errorMock = vi.mocked(toast.error);

  beforeEach(() => {
    errorMock.mockClear();
  });

  it("toasts the Error message when given a standard Error", () => {
    const handler = mutationErrorToast("Failed to do thing");
    handler(new Error("Network down"));
    expect(errorMock).toHaveBeenCalledTimes(1);
    expect(errorMock).toHaveBeenCalledWith("Network down");
  });

  it("toasts the SDK .error string when given an SDK-shaped error", () => {
    const handler = mutationErrorToast("Failed to do thing");
    handler({ error: "Forbidden" });
    expect(errorMock).toHaveBeenCalledWith("Forbidden");
  });

  it("toasts the fallback label for an unrecognized error shape", () => {
    const handler = mutationErrorToast("Failed to delete repository");
    handler({ unrelated: 42 });
    expect(errorMock).toHaveBeenCalledTimes(1);
    expect(errorMock).toHaveBeenCalledWith("Failed to delete repository");
  });

  it("toasts the fallback label for null", () => {
    const handler = mutationErrorToast("Generic failure");
    handler(null);
    expect(errorMock).toHaveBeenCalledWith("Generic failure");
  });

  it("toasts the fallback label for undefined", () => {
    const handler = mutationErrorToast("Generic failure");
    handler(undefined);
    expect(errorMock).toHaveBeenCalledWith("Generic failure");
  });

  it("returns a reusable handler that does not produce closure side effects across calls", () => {
    const handler = mutationErrorToast("Fallback label");
    handler(new Error("first"));
    handler(new Error("second"));
    handler({ error: "third" });
    expect(errorMock).toHaveBeenCalledTimes(3);
    expect(errorMock).toHaveBeenNthCalledWith(1, "first");
    expect(errorMock).toHaveBeenNthCalledWith(2, "second");
    expect(errorMock).toHaveBeenNthCalledWith(3, "third");
  });

  it("each invocation creates an independent handler with its own label", () => {
    const handlerA = mutationErrorToast("Label A");
    const handlerB = mutationErrorToast("Label B");
    handlerA({});
    handlerB({});
    expect(errorMock).toHaveBeenNthCalledWith(1, "Label A");
    expect(errorMock).toHaveBeenNthCalledWith(2, "Label B");
  });
});

describe("isForbiddenError", () => {
  it("detects an HTTP 403 status field", () => {
    expect(isForbiddenError({ status: 403 })).toBe(true);
    expect(isForbiddenError({ statusCode: 403 })).toBe(true);
    expect(isForbiddenError({ body: { status: 403 } })).toBe(true);
  });

  it("detects a forbidden code field", () => {
    expect(isForbiddenError({ code: "FORBIDDEN" })).toBe(true);
    expect(isForbiddenError({ code: "not_authorized" })).toBe(true);
  });

  it("detects authorization phrasing in the message", () => {
    expect(isForbiddenError({ error: "Forbidden" })).toBe(true);
    expect(isForbiddenError({ message: "Admin access required" })).toBe(true);
    expect(isForbiddenError(new Error("Permission denied"))).toBe(true);
    expect(isForbiddenError({ detail: "You are not authorized" })).toBe(true);
    expect(isForbiddenError("(HTTP 403) something")).toBe(true);
  });

  it("returns false for unrelated errors", () => {
    expect(isForbiddenError({ status: 500 })).toBe(false);
    expect(isForbiddenError(new Error("network down"))).toBe(false);
    expect(isForbiddenError("Repository is locked for maintenance")).toBe(false);
    expect(isForbiddenError(null)).toBe(false);
    expect(isForbiddenError(undefined)).toBe(false);
  });
});

// Statuses backend 1.10.0 introduced whose raw body is either structured JSON
// or too terse to act on (web #861).
describe("apiErrorHint", () => {
  const FALLBACK = "Something went wrong";

  it("explains a 423 fail-closed scan hold", () => {
    const hint = apiErrorHint({ status: 423 });
    expect(hint).toMatch(/fail closed/i);
    // ApiError renders the structured body inline; the hint replaces it.
    const apiError = Object.assign(new Error('API error 423: {"scan":"pending"}'), {
      status: 423,
    });
    expect(toUserMessage(apiError, FALLBACK)).toBe(hint);
  });

  it("explains a 451 publish-age hold", () => {
    expect(apiErrorHint({ status: 451 })).toMatch(/publish-age/i);
  });

  it("keeps the server's message for an artifact that exists already (#1493)", () => {
    const message = "Artifact already exists in target repository: cookie/0.4.0/cookie-0.4.0.tgz";
    expect(toUserMessage({ status: 409, error: message }, FALLBACK)).toBe(message);
  });

  it("explains a duplicate SAML name or slug", () => {
    expect(
      toUserMessage(
        { status: 409, error: "a SAML configuration named 'Okta' already exists" },
        FALLBACK,
      ),
    ).toMatch(/name or slug/i);
    expect(
      apiErrorHint({
        status: 409,
        body: { message: "SAML slug 'okta' is already used by another SAML configuration" },
      }),
    ).toMatch(/name or slug/i);
  });

  it("explains an env-pinned token expiry policy", () => {
    expect(
      apiErrorHint({
        status: 409,
        error:
          "The API token expiration policy is pinned by the API_TOKEN_EXPIRATION_* " +
          "environment variables and cannot be changed through the API.",
      }),
    ).toMatch(/environment variables/i);
  });

  it("explains a refused upstream_url origin change in UI terms (#1002)", () => {
    // Backend UPSTREAM_ORIGIN_CHANGE_WITH_AUTH, verbatim: 269 chars, so the
    // raw body would be truncated before its last step.
    const body = {
      code: "CONFLICT",
      message:
        "upstream_url cannot move to a different origin (scheme, host or port) while upstream " +
        "credentials are configured: remove them first (PUT /api/v1/repositories/{key}/upstream-auth " +
        'with auth_type "none"), change upstream_url, then configure credentials for the new upstream',
    };
    for (const err of [{ status: 409, ...body }, body]) {
      // With a status (fetch paths) and without one (an SDK call throws the
      // bare body).
      const msg = toUserMessage(err, FALLBACK);
      expect(msg).toMatch(/Upstream Authentication to None/);
      expect(msg).not.toMatch(/truncated/);
    }
  });

  it("leaves every other conflict and status untouched", () => {
    expect(apiErrorHint({ status: 409, error: "Permission already exists" })).toBeUndefined();
    expect(
      toUserMessage({ status: 409, error: "Permission already exists" }, FALLBACK),
    ).toBe("Permission already exists");
    expect(apiErrorHint({ status: 500 })).toBeUndefined();
    expect(apiErrorHint(new Error("network down"))).toBeUndefined();
    expect(apiErrorHint("locked")).toBeUndefined();
  });
});

describe("toUserMessage: a decision that does not name its repository (409)", () => {
  const BACKEND =
    "This finding's scan has copies in other repositories; say which one is meant with repository_id";

  it("explains it for the bare SDK body, which has no status on it", () => {
    const message = toUserMessage(
      { code: "CONFLICT", message: BACKEND },
      "Failed to acknowledge finding",
    );
    expect(message).toMatch(/copied into other repositories/i);
    expect(message).toMatch(/open .* from the repository/i);
    expect(message).not.toContain("repository_id");
  });

  it("explains it for an error that does carry the status", () => {
    expect(
      toUserMessage({ status: 409, body: { message: BACKEND } }, "Failed"),
    ).toMatch(/copied into other repositories/i);
  });
});

describe("toUserMessage: busy or unavailable server (#1281)", () => {
  const FALLBACK = "Failed to save";

  it("says the server is busy, with the Retry-After wait, for a shed SDK mutation", () => {
    const err = { code: "POOL_EXHAUSTED", message: "Server busy", status: 503, retryAfter: 5 };
    expect(toUserMessage(err, FALLBACK)).toBe("The server is busy. Try again in 5 seconds.");
    expect(toUserMessage({ ...err, retryAfter: 1 }, FALLBACK)).toBe(
      "The server is busy. Try again in 1 second.",
    );
  });

  it("reads the code from an ApiError body", () => {
    // Same shape as ApiError: an Error with status, raw body and retryAfter.
    const body = JSON.stringify({ code: "POOL_EXHAUSTED", message: "busy" });
    const err = Object.assign(new Error(`API error 503: ${body}`), { status: 503, body, retryAfter: 3 });
    expect(toUserMessage(err, FALLBACK)).toBe("The server is busy. Try again in 3 seconds.");
  });

  it("falls back to 'in a moment' without Retry-After", () => {
    expect(toUserMessage({ code: "POOL_EXHAUSTED", status: 503 }, FALLBACK)).toBe(
      "The server is busy. Try again in a moment.",
    );
  });

  it("names the database and storage outages", () => {
    expect(toUserMessage({ code: "DATABASE_UNAVAILABLE", status: 503, retryAfter: 1 }, FALLBACK)).toBe(
      "The server's database is temporarily unavailable. Try again in 1 second.",
    );
    expect(toUserMessage({ code: "STORAGE_UNAVAILABLE", status: 503 }, FALLBACK)).toBe(
      "Storage is temporarily unavailable. Try again in a moment.",
    );
  });

  it("says temporarily unavailable for a bare 503, such as a proxy page", () => {
    expect(toUserMessage({ message: "<html>bad gateway</html>", status: 503, retryAfter: 1 }, FALLBACK)).toBe(
      "The service is temporarily unavailable. Try again in 1 second.",
    );
  });

  it("keeps the backend message for other 503 codes, which name the cause", () => {
    const err = { code: "SERVICE_UNAVAILABLE", message: "Service unavailable: scanning is not configured", status: 503 };
    expect(toUserMessage(err, FALLBACK)).toBe(err.message);
  });

  it("says too many requests for a plain 429, and leaves a coded 429 (quota) alone", () => {
    expect(toUserMessage({ message: "Rate limit exceeded", status: 429, retryAfter: 9 }, FALLBACK)).toBe(
      "Too many requests. Try again in 9 seconds.",
    );
    const quota = { code: "TRANSFER_QUOTA_EXCEEDED", message: "transfer used up", status: 429 };
    expect(toUserMessage(quota, FALLBACK)).toBe("transfer used up");
  });
});

describe("isNotFoundError", () => {
  it("is true for a 404 only, with or without a status (#1384)", () => {
    expect(isNotFoundError({ status: 404 })).toBe(true);
    expect(isNotFoundError({ code: "NOT_FOUND", message: "Repository not found" })).toBe(true);
    expect(isNotFoundError({ code: "INTERNAL_ERROR", message: "not found in cache" })).toBe(false);
    expect(isNotFoundError(new Error("network down"))).toBe(false);
    expect(isNotFoundError(null)).toBe(false);
  });
});
