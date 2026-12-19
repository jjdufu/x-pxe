import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { FileDrop } from "./file-drop";

function fileInput(container: HTMLElement): HTMLInputElement {
  const input = container.querySelector<HTMLInputElement>('input[type="file"]');
  if (input === null) throw new Error("未找到文件输入元素");
  return input;
}

describe("FileDrop 拒收提示", () => {
  it("超限文件展示 FILE_TOO_LARGE 错误并在下次合法选择时清除", async () => {
    const user = userEvent.setup({ applyAccept: false });
    const onFiles = vi.fn();
    const { container } = render(<FileDrop label="上传固件" maxBytes={1024} onFiles={onFiles} />);

    const tooBig = new File([new Uint8Array(2048)], "oversized.kpxe", { type: "application/octet-stream" });
    await user.upload(fileInput(container), tooBig);

    const alert = await screen.findByRole("alert");
    expect(alert.className).toContain("ui-error-msg");
    expect(alert.textContent).toContain("oversized.kpxe");
    expect(alert.textContent).toContain("1.0 KiB");
    expect(onFiles).not.toHaveBeenCalled();

    const valid = new File([new Uint8Array(512)], "undionly.kpxe", { type: "application/octet-stream" });
    await user.upload(fileInput(container), valid);

    expect(screen.queryByRole("alert")).toBeNull();
    expect(onFiles).toHaveBeenCalledTimes(1);
    expect(onFiles).toHaveBeenCalledWith([valid]);
  });

  it("类型不匹配展示 FILE_INVALID_TYPE 错误并在下次合法选择时清除", async () => {
    const user = userEvent.setup({ applyAccept: false });
    const onFiles = vi.fn();
    const { container } = render(<FileDrop label="上传 ISO" accept=".iso,application/x-iso9660-image" maxBytes={4096} onFiles={onFiles} />);

    const wrongType = new File([new Uint8Array(64)], "readme.txt", { type: "text/plain" });
    await user.upload(fileInput(container), wrongType);

    const alert = await screen.findByRole("alert");
    expect(alert.className).toContain("ui-error-msg");
    expect(alert.textContent).toContain("readme.txt");
    expect(alert.textContent).toContain("类型不支持");
    expect(onFiles).not.toHaveBeenCalled();

    const validIso = new File([new Uint8Array(128)], "debian.iso", { type: "application/x-iso9660-image" });
    await user.upload(fileInput(container), validIso);

    expect(screen.queryByRole("alert")).toBeNull();
    expect(onFiles).toHaveBeenCalledTimes(1);
    expect(onFiles).toHaveBeenCalledWith([validIso]);
  });
});
