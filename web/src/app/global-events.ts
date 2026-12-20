// 唯一允许调用 window.addEventListener 的文件（ESLint 强制）。在应用根组件挂载时注册一次、卸载时移除：
// 滚动时收起浮层与右键菜单（passive）。
import { dismissOverlays } from "../lib/overlay-bus";

export function registerGlobalEvents(): () => void {
  const onScroll = () => {
    dismissOverlays();
  };
  window.addEventListener("scroll", onScroll, { passive: true });
  return () => {
    window.removeEventListener("scroll", onScroll);
  };
}
