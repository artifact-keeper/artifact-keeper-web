import { describe, it, expect } from "vitest";
import { bytesToLimitInput, limitInputToBytes } from "../upstream-limits";

const MiB = 1024 ** 2;
const GiB = 1024 ** 3;
const TiB = 1024 ** 4;

describe("bytesToLimitInput", () => {
  it.each([
    [null, { value: "", unit: "GiB" }],
    [0, { value: "", unit: "GiB" }],
    [2 * GiB, { value: "2", unit: "GiB" }],
    [500 * GiB, { value: "500", unit: "GiB" }],
    [3 * TiB, { value: "3", unit: "TiB" }],
    [1536 * MiB, { value: "1536", unit: "MiB" }],
    [1000, { value: "0.001", unit: "MiB" }],
  ])("%s bytes", (bytes, expected) => {
    expect(bytesToLimitInput(bytes)).toEqual(expected);
  });
});

describe("limitInputToBytes", () => {
  it.each([
    [{ value: "", unit: "GiB" as const }, null],
    [{ value: "  ", unit: "GiB" as const }, null],
    [{ value: "0", unit: "TiB" as const }, null],
    [{ value: "2", unit: "GiB" as const }, 2 * GiB],
    [{ value: "1.5", unit: "GiB" as const }, 1536 * MiB],
    [{ value: "500", unit: "MiB" as const }, 500 * MiB],
    [{ value: "8191", unit: "TiB" as const }, 8191 * TiB],
    [{ value: "0.1", unit: "MiB" as const }, Math.round(0.1 * MiB)],
  ])("%j", (input, bytes) => {
    expect(limitInputToBytes(input)).toEqual({ bytes });
  });

  it.each(["-1", "abc", "1e400", "Infinity"])("refuses %s", (value) => {
    expect(limitInputToBytes({ value, unit: "GiB" })).toEqual({ error: expect.stringMatching(/positive number/) });
  });

  it("refuses a value past what a browser number holds exactly", () => {
    expect(limitInputToBytes({ value: "8192", unit: "TiB" })).toEqual({ error: expect.stringMatching(/at most 8191 TiB/) });
  });

  it("round-trips every whole stored value", () => {
    for (const bytes of [MiB, 7 * MiB, GiB, 2 * GiB + MiB, 5 * TiB]) {
      expect(limitInputToBytes(bytesToLimitInput(bytes))).toEqual({ bytes });
    }
  });
});
