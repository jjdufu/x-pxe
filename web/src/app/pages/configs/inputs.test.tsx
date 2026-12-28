import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { TagInput, type TagSplitMode } from "./inputs";

function Harness({
  initial,
  splitMode = "token",
  label = "列表",
}: {
  initial: string[];
  splitMode?: TagSplitMode;
  label?: string;
}) {
  const [value, setValue] = useState<string[]>(initial);
  return (
    <div>
      <TagInput label={label} path="/items" value={value} onChange={setValue} splitMode={splitMode} />
      <pre data-testid="state">{JSON.stringify(value)}</pre>
    </div>
  );
}

const readState = (): string[] => JSON.parse(screen.getByTestId("state").textContent) as string[];

describe("TagInput 标签块输入", () => {
  it("回车成块、失焦自动提交、去重保序、× 删除与空输入 Backspace 删除", async () => {
    const user = userEvent.setup();
    render(<Harness initial={["first"]} label="软件包" />);

    const input = screen.getByLabelText("软件包");
    await user.type(input, "second{Enter}");
    expect(readState()).toEqual(["first", "second"]);

    // 重复值自动忽略且保留原顺序
    await user.type(input, "first{Enter}");
    expect(readState()).toEqual(["first", "second"]);

    // 失焦自动提交未回车的输入
    await user.type(input, "third");
    await user.tab();
    expect(readState()).toEqual(["first", "second", "third"]);

    // 点 × 整体删除
    await user.click(screen.getByRole("button", { name: "移除 second" }));
    expect(readState()).toEqual(["first", "third"]);

    // 输入框为空按 Backspace 删除末尾块
    await user.click(input);
    await user.keyboard("{Backspace}");
    expect(readState()).toEqual(["first"]);
  });

  it("space 模式保留逗号，line 模式保留空格，并支持批量粘贴拆块", () => {
    const { unmount } = render(<Harness initial={[]} splitMode="space" label="控制台" />);
    const consoleInput = screen.getByLabelText("控制台");
    fireEvent.paste(consoleInput, { clipboardData: { getData: () => "ttyS0,115200n8 tty0\nttyS0,115200n8" } });
    expect(readState()).toEqual(["ttyS0,115200n8", "tty0"]);
    unmount();

    render(<Harness initial={[]} splitMode="line" label="排除型号" />);
    const modelInput = screen.getByLabelText("排除型号");
    fireEvent.paste(modelInput, { clipboardData: { getData: () => "Linux File-Stor\nVirtual CDROM\n" } });
    expect(readState()).toEqual(["Linux File-Stor", "Virtual CDROM"]);
  });
});
