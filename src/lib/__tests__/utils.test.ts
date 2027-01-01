import { describe, it, expect } from "vitest";
import { cn, formatBytes, formatDate, formatNumber, isSafeUrl, isValidInstanceUrl, localStorageBytes, REPO_TYPE_COLORS } from "../utils";

describe("localStorageBytes", () => {
  it("is the total minus the proxy bytes", () => {
    expect(localStorageBytes(1000, 400)).toBe(600);
    expect(localStorageBytes(1000, 1000)).toBe(0);
  });

  it("clamps at 0 when proxy bytes exceed the total (#1214)", () => {
    expect(localStorageBytes(400, 1000)).toBe(0);
  });
});

describe("formatBytes", () => {
  it("returns '0 B' for zero bytes", () => {
    expect(formatBytes(0)).toBe("0 B");
  });

  it("formats bytes below 1 KiB", () => {
    expect(formatBytes(500)).toBe("500 B");
    expect(formatBytes(1)).toBe("1 B");
  });

  it("formats kilobytes", () => {
    expect(formatBytes(1024)).toBe("1 KiB");
    expect(formatBytes(1536)).toBe("1.5 KiB");
  });

  it("formats megabytes", () => {
    expect(formatBytes(1048576)).toBe("1 MiB");
    expect(formatBytes(1572864)).toBe("1.5 MiB");
  });

  it("formats gigabytes", () => {
    expect(formatBytes(1073741824)).toBe("1 GiB");
  });

  it("formats terabytes", () => {
    expect(formatBytes(1099511627776)).toBe("1 TiB");
  });

  it("trims trailing zeros in decimal part", () => {
    // 2048 bytes = 2.00 KiB, should display as "2 KiB"
    expect(formatBytes(2048)).toBe("2 KiB");
  });

  it("handles large byte counts with decimal precision", () => {
    // 1.23 MiB
    expect(formatBytes(1289748)).toBe("1.23 MiB");
  });

  // ---- Hardening (#348) ----
  // formatBytes accepts any `number`; the original implementation produced
  // nonsense like "NaN undefined" / "Infinity undefined" / "-1 B" for
  // pathological inputs. The hardened version returns a single sentinel "--"
  // for everything that isn't a finite, non-negative byte count.

  it("returns the missing-value sentinel for NaN", () => {
    expect(formatBytes(NaN)).toBe("--");
  });

  it("returns the missing-value sentinel for Infinity", () => {
    expect(formatBytes(Infinity)).toBe("--");
  });

  it("returns the missing-value sentinel for -Infinity", () => {
    expect(formatBytes(-Infinity)).toBe("--");
  });

  it("returns the missing-value sentinel for negative byte counts", () => {
    expect(formatBytes(-1)).toBe("--");
    expect(formatBytes(-1024)).toBe("--");
  });

  it("formats pebibyte values and clamps beyond the unit table", () => {
    // 1 PiB = 1024^5. Values past the last unit must not index off the end
    // of the array and render "X undefined"; they stay in PiB.
    expect(formatBytes(1125899906842624)).toBe("1 PiB");
    expect(formatBytes(1125899906842624 * 2048)).toBe("2048 PiB");
  });

  it("labels binary sizes with IEC units (11,274,290,864 bytes is 10.5 GiB)", () => {
    expect(formatBytes(11274290864)).toBe("10.5 GiB");
  });

  it("handles non-integer byte counts", () => {
    // Real backends sometimes report fractional bytes (e.g. averages).
    expect(formatBytes(1024.5)).toBe("1 KiB");
  });

  it("handles sub-byte fractional values without overflowing the unit table", () => {
    // 0 < bytes < 1 produces a negative rawIndex; the clamp must floor it
    // at 0 (B) so we don't index off the front of the units table.
    expect(formatBytes(0.5)).toBe("0.5 B");
    expect(formatBytes(0.1)).toBe("0.1 B");
  });
});

describe("formatDate", () => {
  it("formats an ISO date string", () => {
    // Use a fixed date to avoid timezone issues in the en-US short format
    const result = formatDate("2024-06-15T12:00:00Z");
    expect(result).toContain("Jun");
    expect(result).toContain("15");
    expect(result).toContain("2024");
  });

  it("formats another date correctly", () => {
    // Use midday UTC to avoid timezone-boundary shifts
    const result = formatDate("2023-01-15T12:00:00Z");
    expect(result).toContain("Jan");
    expect(result).toContain("2023");
  });

  it("keeps date-only strings on the stated calendar day", () => {
    expect(formatDate("2025-12-25")).toBe("Dec 25, 2025");
    expect(formatDate("2026-12-30")).toBe("Dec 30, 2026");
  });

  it.each(["2026-12-30T00:30:00Z", "2026-12-30T23:30:00-05:00"])(
    "formats timestamps in the local timezone (%s)",
    (timestamp) => {
      const localDate = new Date(timestamp).toLocaleDateString("en-US", {
        year: "numeric",
        month: "short",
        day: "numeric",
      });
      expect(formatDate(timestamp)).toBe(localDate);
    },
  );
});

describe("formatNumber", () => {
  it("returns small numbers as-is", () => {
    expect(formatNumber(0)).toBe("0");
    expect(formatNumber(1)).toBe("1");
    expect(formatNumber(999)).toBe("999");
  });

  it("formats thousands with K suffix", () => {
    expect(formatNumber(1000)).toBe("1.0K");
    expect(formatNumber(1500)).toBe("1.5K");
    expect(formatNumber(10000)).toBe("10.0K");
    expect(formatNumber(999999)).toBe("1000.0K");
  });

  it("formats millions with M suffix", () => {
    expect(formatNumber(1000000)).toBe("1.0M");
    expect(formatNumber(2500000)).toBe("2.5M");
    expect(formatNumber(1000000000)).toBe("1000.0M");
  });
});

describe("cn", () => {
  it("merges class names", () => {
    expect(cn("foo", "bar")).toBe("foo bar");
  });

  it("handles falsy values by omitting them", () => {
    const isHidden = false;
    expect(cn("base", isHidden && "hidden", "visible")).toBe("base visible");
  });

  it("resolves Tailwind conflicts by keeping the last one", () => {
    // tailwind-merge should resolve p-4 vs p-2 to p-2 (last wins)
    expect(cn("p-4", "p-2")).toBe("p-2");
  });

  it("resolves conflicting text colors", () => {
    expect(cn("text-red-500", "text-blue-500")).toBe("text-blue-500");
  });

  it("preserves non-conflicting classes", () => {
    expect(cn("p-4", "m-2", "text-red-500")).toBe("p-4 m-2 text-red-500");
  });

  it("handles undefined and null inputs", () => {
    expect(cn("foo", undefined, null, "bar")).toBe("foo bar");
  });

  it("handles empty string input", () => {
    expect(cn("")).toBe("");
  });

  it("handles array inputs via clsx", () => {
    expect(cn(["foo", "bar"])).toBe("foo bar");
  });
});

describe("REPO_TYPE_COLORS", () => {
  it("has local, remote, and virtual keys", () => {
    expect(REPO_TYPE_COLORS).toHaveProperty("local");
    expect(REPO_TYPE_COLORS).toHaveProperty("remote");
    expect(REPO_TYPE_COLORS).toHaveProperty("virtual");
  });

  it("each value is a non-empty string of Tailwind classes", () => {
    for (const key of ["local", "remote", "virtual"]) {
      const value = REPO_TYPE_COLORS[key];
      expect(typeof value).toBe("string");
      expect(value.length).toBeGreaterThan(0);
      // Should contain at least bg- and text- classes
      expect(value).toMatch(/bg-/);
      expect(value).toMatch(/text-/);
    }
  });
});

describe("isSafeUrl", () => {
  it("accepts http URLs", () => {
    expect(isSafeUrl("http://example.com")).toBe(true);
    expect(isSafeUrl("http://example.com/path?q=1")).toBe(true);
  });

  it("accepts https URLs", () => {
    expect(isSafeUrl("https://example.com")).toBe(true);
    expect(isSafeUrl("https://artifacts.example.com:8443/api")).toBe(true);
  });

  it("rejects dangerous protocols", () => {
    expect(isSafeUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeUrl("data:text/html,<h1>hi</h1>")).toBe(false);
    expect(isSafeUrl("ftp://files.example.com")).toBe(false);
    expect(isSafeUrl("file:///etc/passwd")).toBe(false);
  });

  it("returns false for invalid URLs", () => {
    expect(isSafeUrl("not-a-url")).toBe(false);
    expect(isSafeUrl("")).toBe(false);
  });
});

describe("isValidInstanceUrl", () => {
  it("accepts valid public URLs", () => {
    expect(isValidInstanceUrl("https://artifacts.example.com")).toBe(true);
    expect(isValidInstanceUrl("https://registry.corp.io:8443")).toBe(true);
    expect(isValidInstanceUrl("http://artifacts.example.com")).toBe(true);
  });

  it("rejects non-HTTP protocols", () => {
    expect(isValidInstanceUrl("ftp://example.com")).toBe(false);
    expect(isValidInstanceUrl("javascript:alert(1)")).toBe(false);
    expect(isValidInstanceUrl("data:text/html,test")).toBe(false);
  });

  it("rejects localhost and loopback addresses", () => {
    expect(isValidInstanceUrl("http://localhost")).toBe(false);
    expect(isValidInstanceUrl("http://localhost:8080")).toBe(false);
    expect(isValidInstanceUrl("http://127.0.0.1")).toBe(false);
    expect(isValidInstanceUrl("http://127.0.0.1:8080")).toBe(false);
    expect(isValidInstanceUrl("http://[::1]")).toBe(false);
    expect(isValidInstanceUrl("http://[::1]:8080")).toBe(false);
  });

  it("rejects private IP ranges", () => {
    // 10.x.x.x
    expect(isValidInstanceUrl("http://10.0.0.1")).toBe(false);
    expect(isValidInstanceUrl("http://10.255.255.255")).toBe(false);
    // 192.168.x.x
    expect(isValidInstanceUrl("http://192.168.0.1")).toBe(false);
    expect(isValidInstanceUrl("http://192.168.1.100")).toBe(false);
    // 172.16-31.x.x
    expect(isValidInstanceUrl("http://172.16.0.1")).toBe(false);
    expect(isValidInstanceUrl("http://172.31.255.255")).toBe(false);
  });

  it("allows 172.x outside the private range", () => {
    expect(isValidInstanceUrl("http://172.15.0.1")).toBe(true);
    expect(isValidInstanceUrl("http://172.32.0.1")).toBe(true);
  });

  it("rejects AWS metadata endpoint", () => {
    expect(isValidInstanceUrl("http://169.254.169.254")).toBe(false);
    expect(isValidInstanceUrl("http://169.254.169.254/latest/meta-data")).toBe(false);
  });

  it("returns false for invalid URLs", () => {
    expect(isValidInstanceUrl("not-a-url")).toBe(false);
    expect(isValidInstanceUrl("")).toBe(false);
  });
});
