import { describe, expect, it } from "vitest";
import { formatUserAgent } from "./format";

describe("formatUserAgent", () => {
  it("解析主流浏览器与平台", () => {
    expect(
      formatUserAgent(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.86 Safari/537.36",
      ),
    ).toBe("Chrome 131 · macOS");
    expect(
      formatUserAgent("Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0"),
    ).toBe("Firefox 133 · Linux");
    expect(
      formatUserAgent(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
      ),
    ).toBe("Safari 18 · macOS");
    expect(
      formatUserAgent(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.2903.51",
      ),
    ).toBe("Edge 131 · Windows");
  });

  it("解析 curl 并处理空串与未知字符串截断回退", () => {
    expect(formatUserAgent("curl/8.5.0")).toBe("curl 8.5");
    expect(formatUserAgent("")).toBe("—");
    expect(formatUserAgent("   ")).toBe("—");
    expect(formatUserAgent("CustomAgent/1.0")).toBe("CustomAgent/1.0");
    const longUnknown = "A".repeat(40);
    expect(formatUserAgent(longUnknown)).toBe(`${"A".repeat(31)}…`);
  });
});
