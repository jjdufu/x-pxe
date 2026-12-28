// docker 专有表单：按需复用计划级网络代理（APT 安装源 / 守护进程 daemon.json）与服务自启开关。
import { Button } from "../../../../components/ui/button";
import { Badge } from "../../../../components/ui/feedback";
import { maskProxyUrl } from "./PlanProxyDialog";
import { PlanSectionCard, SettingList, SettingRow } from "./PlanSection";

export function DockerForm({
  settings,
  onChange,
  proxyUrl = null,
  onOpenProxy,
}: {
  settings: Record<string, unknown>;
  onChange: (value: Record<string, unknown>) => void;
  errors: Record<string, string>;
  proxyUrl?: string | null;
  onOpenProxy?: () => void;
}) {
  return (
    <div className="page-stack">
      <PlanSectionCard
        title="代理设置"
        actions={
          <div className="inline-actions">
            <Badge tone={proxyUrl !== null ? "success" : "outline"}>
              {proxyUrl !== null ? maskProxyUrl(proxyUrl) : "未配置"}
            </Badge>
            {onOpenProxy !== undefined && (
              <Button size="sm" variant="outline" onClick={onOpenProxy}>
                {proxyUrl !== null ? "修改代理" : "配置代理"}
              </Button>
            )}
          </div>
        }
      >
        <SettingList>
          <SettingRow
            label="安装源走代理"
            hint="下载 GPG 公钥并写入 95docker-proxy（仅限 download.docker.com）"
            dataPath="/modules/docker/settings/use_apt_proxy"
            checked={settings.use_apt_proxy === true}
            onChange={(checked) => {
              onChange({ ...settings, use_apt_proxy: checked });
            }}
          />
          <SettingRow
            label="守护进程走代理"
            hint="写入 /etc/docker/daemon.json（http-proxy / https-proxy / no-proxy）"
            dataPath="/modules/docker/settings/use_daemon_proxy"
            checked={settings.use_daemon_proxy === true}
            onChange={(checked) => {
              onChange({ ...settings, use_daemon_proxy: checked });
            }}
          />
        </SettingList>
      </PlanSectionCard>

      <PlanSectionCard title="服务运行">
        <SettingList>
          <SettingRow
            label="启动 Docker 服务"
            hint="安装后启用并启动 docker.service（root 模式）"
            dataPath="/modules/docker/settings/enable_service"
            checked={settings.enable_service !== false}
            onChange={(checked) => {
              onChange({ ...settings, enable_service: checked });
            }}
          />
        </SettingList>
      </PlanSectionCard>
    </div>
  );
}
