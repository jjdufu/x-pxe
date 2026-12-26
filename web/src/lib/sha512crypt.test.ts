import { describe, expect, it } from "vitest";
import { sha512Crypt } from "./sha512crypt";

describe("sha512Crypt（glibc $6$）", () => {
  it("命中 Ulrich Drepper / OpenSSL 官方 SHA-512 crypt 基准向量", () => {
    expect(sha512Crypt("Hello world!", "saltstring")).toBe(
      "$6$saltstring$svn8UoSVapNtMuq1ukKS4tPQd8iKwSMHWjl/O817G3uBnIFNjnQJuesI68u4OTLiBFdcbYEdFCoEOfaS35inz1",
    );
    expect(sha512Crypt("Hello world!", "saltstringsaltstring")).toBe(
      "$6$saltstringsaltst$e.3mR68CqZEpesEX1HlFZT6sEanSOjM/b5UoDyDo00a8syek2cJldMjrbtKP86.FJvzluVR7nc3DNzelAwTxj.",
    );
    expect(sha512Crypt("xpxe-test-123", "xpxesaltxpxesalt")).toBe(
      "$6$xpxesaltxpxesalt$UKCOYsRkJr21YDbVq30EtxG/tuPrVE4olqVQtn1LJmNHG8SfJm5/zAB3nOJ2KDsovtq0hEIyEGIhyg7yoJ.dA1",
    );
  });

  it("未提供盐时自动生成 16 字符随机盐并输出标准 86 位哈希", () => {
    const first = sha512Crypt("Admin@123456");
    const second = sha512Crypt("Admin@123456");
    expect(first).toMatch(/^\$6\$[./0-9A-Za-z]{16}\$[./0-9A-Za-z]{86}$/u);
    expect(second).toMatch(/^\$6\$[./0-9A-Za-z]{16}\$[./0-9A-Za-z]{86}$/u);
    expect(first).not.toBe(second);
  });
});
