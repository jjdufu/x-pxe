import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { copyText } from "../../lib/clipboard";
import { CodeBlock, CopyButton } from "./code";

describe("CopyButton / copyText", () => {
  const setClipboard = (value: unknown) => {
    Object.defineProperty(navigator, "clipboard", { value, configurable: true });
  };

  afterEach(() => {
    vi.restoreAllMocks();
    setClipboard(undefined);
  });

  it("navigator.clipboard 不存在时走 textarea + execCommand('copy')", async () => {
    setClipboard(undefined);
    const exec = vi.fn(() => true);
    Object.defineProperty(document, "execCommand", { value: exec, configurable: true });
    render(<CopyButton value="sha256:abc" />);
    await userEvent.click(screen.getByRole("button", { name: "复制" }));
    await waitFor(() => {
      expect(exec).toHaveBeenCalledWith("copy");
    });
    expect(document.querySelector("textarea")).toBeNull();
    expect(await screen.findByText("已复制")).toBeTruthy();
  });

  it("writeText 被拒绝时同样降级", async () => {
    setClipboard({ writeText: vi.fn(() => Promise.reject(new Error("denied"))) });
    Object.defineProperty(document, "execCommand", { value: vi.fn(() => true), configurable: true });
    await expect(copyText("x")).resolves.toBe("fallback");
  });

  it("优先使用异步剪贴板 API", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    setClipboard({ writeText });
    await expect(copyText("x")).resolves.toBe("clipboard");
    expect(writeText).toHaveBeenCalledWith("x");
  });

  it("两种方式都失败时返回 failed", async () => {
    setClipboard(undefined);
    Object.defineProperty(document, "execCommand", { value: vi.fn(() => false), configurable: true });
    await expect(copyText("x")).resolves.toBe("failed");
  });
});

describe("CodeBlock", () => {
  it("渲染独立头栏、保留 pre aria-label 并支持软换行切换", async () => {
    const user = userEvent.setup();
    const { container } = render(<CodeBlock code="echo very-long-line" label="脚本预览" />);
    const headerEl = container.querySelector(".code-wrap > .code-header");
    expect(headerEl).not.toBeNull();
    expect(headerEl?.querySelector(".code-label")?.textContent).toBe("脚本预览");
    expect(headerEl?.querySelector(".code-actions")).not.toBeNull();

    const pre = container.querySelector('pre[aria-label="脚本预览"]');
    expect(pre).not.toBeNull();
    expect(pre?.classList.contains("is-wrapped")).toBe(false);

    const wrapBtn = screen.getByRole("button", { name: "换行" });
    expect(wrapBtn.getAttribute("aria-pressed")).toBe("false");

    await user.click(wrapBtn);
    expect(wrapBtn.getAttribute("aria-pressed")).toBe("true");
    expect(pre?.classList.contains("is-wrapped")).toBe(true);

    await user.click(wrapBtn);
    expect(wrapBtn.getAttribute("aria-pressed")).toBe("false");
    expect(pre?.classList.contains("is-wrapped")).toBe(false);
  });
});
