import { describe, it, expect } from "vitest";
import { useTranslations } from "next-intl";

describe("global next-intl test mock", () => {
  const t = useTranslations("app/(app)/(admin)/format-handlers/page");

  it("formats ICU arguments with the real formatter", () => {
    expect(t("handlerMeta", { extensions: ".whl", priority: 1000 })).toBe(
      ".whl · priority 1000",
    );
  });

  it("throws on a missing argument", () => {
    expect(() => t("enableLabel")).toThrow("FORMATTING_ERROR");
  });

  it("throws on an unknown key or namespace", () => {
    expect(() => t("nope")).toThrow("MISSING_MESSAGE");
    expect(() => useTranslations("nope")("title")).toThrow("MISSING_MESSAGE");
  });

  it("returns a stable translator, like the real hook", () => {
    expect(useTranslations("app/(app)/(admin)/format-handlers/page")).toBe(t);
  });
});
