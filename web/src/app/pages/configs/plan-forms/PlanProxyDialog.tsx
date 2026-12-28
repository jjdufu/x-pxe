// 计划级网络代理弹窗：统一维护代理地址与不走代理列表，供 APT、Docker 等模块按需勾选复用（不写全局环境变量）。
import { Button } from "../../../../components/ui/button";
import { Dialog } from "../../../../components/ui/dialog";
import { ListInput, TextInput } from "../inputs";

export const DEFAULT_NO_PROXY = [
  "127.0.0.1",
  "localhost",
  "10.0.0.0/8",
  "172.16.0.0/12",
  "192.168.0.0/16",
  ".local",
] as const;

export interface PlanProxyState {
  url: string;
  noProxy: string[];
}

export function readPlanProxy(doc: Record<string, unknown>): PlanProxyState {
  const raw = doc.proxy;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { url: "", noProxy: [...DEFAULT_NO_PROXY] };
  }
  const obj = raw as Record<string, unknown>;
  const url = typeof obj.url === "string" ? obj.url : "";
  const noProxy = Array.isArray(obj.no_proxy) ? obj.no_proxy.map(String) : [...DEFAULT_NO_PROXY];
  return { url, noProxy };
}

/** 遮蔽代理地址中的账号与密码，用于模块卡片摘要展示。 */
export function maskProxyUrl(raw: string): string {
  const sep = raw.indexOf("://");
  if (sep === -1) return raw;
  const restStart = sep + 3;
  const at = raw.lastIndexOf("@");
  if (at === -1 || at < restStart) return raw;
  return `${raw.slice(0, restStart)}***@${raw.slice(at + 1)}`;
}

export function PlanProxyDialog({
  open,
  onOpenChange,
  url,
  noProxy,
  errors,
  onChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  url: string;
  noProxy: string[];
  errors: Record<string, string>;
  onChange: (next: PlanProxyState) => void;
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="网络代理"
      size="md"
      footer={
        <>
          {url !== "" && (
            <Button
              variant="outline"
              onClick={() => {
                onChange({ url: "", noProxy });
              }}
            >
              清空代理
            </Button>
          )}
          <Button
            variant="primary"
            onClick={() => {
              onOpenChange(false);
            }}
          >
            完成
          </Button>
        </>
      }
    >
      <div className="page-stack">
        <TextInput
          label="代理地址"
          path="/proxy/url"
          placeholder="socks5h://user:pass@192.168.1.1:7890"
          hint="支持 http / https / socks5 / socks5h，仅由勾选代理的模块使用"
          value={url}
          onChange={(nextUrl) => {
            onChange({ url: nextUrl.trim(), noProxy });
          }}
          error={errors["/proxy/url"]}
        />
        <ListInput
          label="不走代理"
          path="/proxy/no_proxy"
          mono
          placeholder="192.168.26.0/24"
          hint="回车添加"
          value={noProxy}
          onChange={(nextList) => {
            onChange({ url, noProxy: nextList });
          }}
          error={errors["/proxy/no_proxy"]}
        />
      </div>
    </Dialog>
  );
}
