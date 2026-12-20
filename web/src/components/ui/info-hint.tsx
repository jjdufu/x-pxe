// 顶栏与分区说明入口：使用 Popover 承接说明文本，兼顾键盘与触屏交互。
import { Info } from "lucide-react";
import type { ReactElement } from "react";
import { Popover } from "./overlay";

export function InfoHint({ text, label = "页面说明" }: { text: string; label?: string }): ReactElement {
  return (
    <Popover title={label} content={<p className="muted-text">{text}</p>}>
      <button type="button" className="icon-btn topbar-info-btn" aria-label={label}>
        <Info size={14} aria-hidden="true" />
      </button>
    </Popover>
  );
}
