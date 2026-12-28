import { describe, expect, it } from "vitest";
import { ApiError } from "../lib/api";
import { errorText } from "./data";

describe("errorText", () => {
  it("隐藏内部错误码并拼接去重后的字段明细", () => {
    const error = new ApiError(422, "ARM_PRECHECK_FAILED", "装机前置检查未通过", [
      { path: "/assets/debian_netboot_amd64", message: "镜像源校验失败：404" },
      { path: "/assets/debian_netboot_amd64", message: "镜像源校验失败：404" },
      { path: "/bootnet", message: "引导网络服务异常或未就绪" },
      { path: "/empty", message: "   " },
    ]);
    const text = errorText(error);
    expect(text).toBe("装机前置检查未通过：镜像源校验失败：404；引导网络服务异常或未就绪");
    expect(text).not.toContain("ARM_PRECHECK_FAILED");
  });

  it("无有效字段明细时回退到 message，普通 Error 与未知值正常格式化", () => {
    expect(errorText(new ApiError(400, "BAD_REQUEST", "参数无效", []))).toBe("参数无效");
    expect(errorText(new ApiError(500, "INTERNAL", "服务异常", null))).toBe("服务异常");
    expect(errorText(new Error("网络中断"))).toBe("网络中断");
    expect(errorText("未知错误")).toBe("未知错误");
  });
});
