# x-pxe 运维手册

部署单元为一个镜像（`dex2all/xpxe:<标签>`）与 `deploy/` 自包含目录中的两个服务：

| 服务 | 网络 | 端口 | 作用 |
| :--- | :--- | :--- | :--- |
| `control` | `${NAME_PREFIX:-}x-pxe-net`（bridge） | 8088/tcp 管理端（WebUI + API）、8080/tcp 引导端（iPXE/preseed/事件）、8081/tcp 内部 API（仅 `127.0.0.1`） | 认证、配置、资产、状态机、事件、Redfish |
| `bootnet` | `host` | 67/udp ProxyDHCP、69/udp TFTP、4011/udp PXE | 仅在 `XPXE_BOOTNET_ALLOWED_IFACES` 列出的网卡上应答；不发地址，不改现网 DHCP |

镜像 `FROM scratch`，仅含静态二进制（`xpxe-control`、`xpxe-bootnet`、`xpxe-agent`）与 Web 静态文件，无 shell。日志通过 stdout 输出，由 Docker `json-file` 驱动滚动压缩（`20m × 5`）。

## 1. 安装

前提：Linux x86_64，Docker Engine ≥ 24 与 Compose v2，宿主有一块网卡接在 PXE 网段，内核 ≥ 5.7（更低版本见第 7 节）。

```bash
# 1) 取得镜像（二选一；离线环境使用 docker load）
docker pull dex2all/xpxe:v1.3.1
# 或本地构建（须在 config/.env 中同步设置 XPXE_IMAGE=x-pxe 与对应的 XPXE_VERSION）：
docker build -f deploy/Dockerfile -t x-pxe:"$(git describe --always)" .

# 2) 复制自包含部署目录（示例路径 /compose/x-pxe）
mkdir -p /compose/x-pxe && cp -r deploy/. /compose/x-pxe/
cd /compose/x-pxe
cp config/.env.example config/.env && chmod 0600 config/.env
vi config/.env   # XPXE_VERSION、XPXE_BOOT_BASE_URL=http://192.168.2.10:8080、XPXE_BOOTNET_ALLOWED_IFACES=ens192（本地构建同时设 XPXE_IMAGE=x-pxe）

# 3) 幂等生成密钥（默认当前执行者 UID:GID，免 sudo）
./scripts/init-secrets.sh

# 4) 启动并等待健康检查
./scripts/start.sh          # 仅 Redfish：./scripts/start.sh control
./scripts/status.sh

# 5) 查看首次登录初始密码
cat secrets/admin_initial_password; echo
```

浏览器打开 `http://<宿主机>:8088`（配置证书后为 `https://`），用户名 `admin`。首次登录强制改密。

登录后的最少配置顺序：

1. **资产**：获取（或离线上传）iPXE 固件与 Debian netboot 并激活。
2. **装机 Profile**：从 `nexus-lvm` 预设新建，配置目标机可达的 Debian 镜像源（内核 ABI 须与已激活 netboot 一致）。
3. **初始化计划**：从 `deb13-init-scripts` 预设新建，按需调整。
4. **引导网络**：选 ProxyDHCP、复用现有 DHCP 或仅 Redfish。
5. **节点**：登记 MAC、固件、通道（LAN/Redfish），arm 后开机。

## 2. 升级

```bash
cd /compose/x-pxe
# 1) 在线备份数据库与资产
./scripts/backup.sh
# 2) 导入新镜像，更新 config/.env 中的 XPXE_VERSION
vi config/.env
# 3) 重建容器；数据库启动时自动迁移，失败时拒绝启动并保留原库
./scripts/start.sh
docker compose --project-directory config -f config/compose.yml exec control /usr/local/bin/xpxe-control version
```

## 3. 回退

数据库 schema 仅向前迁移，回退须配合升级前备份：

```bash
cd /compose/x-pxe
./scripts/restore.sh xpxe_<时间>.db --assets xpxe_assets_<时间>.tar.gz
# 将 config/.env 中的 XPXE_VERSION 切回旧标签后重启
vi config/.env
./scripts/start.sh
```

`restore.sh` 在覆盖前自动把现有数据库（含 `-wal`/`-shm`）与待替换资产移至 `backups/pre-restore_<时间>/`。

## 4. 备份、恢复与清理

| 内容 | 位置 | 说明 |
| :--- | :--- | :--- |
| 运行数据 | `data/`（容器内 `/data`） | SQLite 数据库（`xpxe.db`）、资产仓（`assets/`）、会话与 ISO 缓存（`cache/`） |
| 常规备份 | `backups/`（容器内 `/backups`） | `scripts/backup.sh` 产出 `xpxe_<ts>.db` 与 `xpxe_assets_<ts>.tar.gz`，按 `BACKUP_RETENTION_DAYS` 轮转 |
| 主密钥 | `secrets/master_key` | 与备份目录**分开**异地保管；缺少主密钥时 BMC 密码不可恢复 |
| 编排与参数 | `config/.env`、`secrets/bootnet_token` | 可重建（重生成 `bootnet_token` 后重启双服务） |

生命周期脚本：

- `./scripts/stop.sh`：停止容器，保留容器、网络与数据。
- `./scripts/down.sh`：下线容器与网络，保留 `data/`、`backups/`、`secrets/`（拒绝 `-v`）。
- `./scripts/remove.sh`：确认后下线容器与网络并保留数据；显式传 `--purge-data` 删除 `data/` 与 `backups/`，显式传 `--purge-secrets` 删除 `secrets/`。

## 5. 证书（管理端 HTTPS）

管理端默认 HTTP，仅应在受信任管理网段发布（`config/.env` 中 `XPXE_ADMIN_PUBLISH=192.168.2.10:8088`）。启用 HTTPS：

```bash
install -m 0400 server.crt /compose/x-pxe/secrets/tls_cert
install -m 0400 server.key /compose/x-pxe/secrets/tls_key
```

在 `config/compose.yml` 的 `secrets:` 中增加 `xpxe_tls_cert: { file: ../secrets/tls_cert }`、`xpxe_tls_key: { file: ../secrets/tls_key }`，并加入 `control.secrets`；在 `config/.env` 设置：

```text
XPXE_TLS_CERT_FILE=/run/secrets/xpxe_tls_cert
XPXE_TLS_KEY_FILE=/run/secrets/xpxe_tls_key
```

执行 `./scripts/start.sh` 后，端口 8088 切换为 HTTPS，会话 Cookie 带 `Secure`。引导端 8080 始终为 HTTP。

## 6. 主密钥轮换

```bash
cd /compose/x-pxe
( umask 077; head -c 32 /dev/urandom > secrets/master_key_new )
chmod 0400 secrets/master_key_new
# 在 config/compose.yml 的 secrets: 中临时增加 xpxe_master_key_new: { file: ../secrets/master_key_new }
# 并加入 control.secrets，然后：
./scripts/stop.sh
docker compose --project-directory config --env-file config/.env -f config/compose.yml run --rm control rotate-master-key \
  --old-file /run/secrets/xpxe_master_key --new-file /run/secrets/xpxe_master_key_new
mv secrets/master_key secrets/master_key.old && mv secrets/master_key_new secrets/master_key
# 移除 config/compose.yml 中临时增加的 secret
./scripts/start.sh
```

确认 BMC 列表可正常探测后，安全销毁 `secrets/master_key.old`。

## 7. 排障

| 现象 | 检查 |
| :--- | :--- |
| 容器不健康 | `./scripts/status.sh`；`docker compose --project-directory config -f config/compose.yml logs control` |
| 属主不匹配退出 | 核对 `data/`、`backups/`、`secrets/` 属主与 `RUN_UID:RUN_GID`；脚本不执行静默 `chown` |
| `bootnet` 无法读取令牌 | 确认 `secrets/bootnet_token` 权限为 `0440` 且属组等于 `RUN_GID`（`bootnet` 运行于 `0:${RUN_GID}`，无 `DAC_OVERRIDE`） |
| 版本与构建信息 | `docker compose --project-directory config -f config/compose.yml exec control /usr/local/bin/xpxe-control version` |
| `bootnet` 不应答 | WebUI“引导网络”页状态与观测表；`docker compose --project-directory config -f config/compose.yml logs bootnet` |
| 现网冲突 DHCP/ProxyDHCP | 引导网络页“探测”；开发工具 `xpxe-lab dhcp-scan --iface <网卡>` |
| 抓包 | `tcpdump -i <网卡> -w pxe.pcap udp port 67 or udp port 68 or udp port 69 or udp port 4011` |
| 装机卡住 | 节点详情抽屉查看事件时间轴、会话日志与截止时间 |
| arm 被拒绝 | 检查错误代码：`ALIGNMENT_UNAVAILABLE`（镜像源与 netboot ABI 不一致）、`BOOTNET_UNHEALTHY`、`AGENT_MISSING` |
| 控制面报 `AGENT_DIGEST_MISMATCH` | 镜像内 `xpxe-agent` 摘要与构建记录不一致，重新导入镜像 |
| 内核 < 5.7 | 在 `config/compose.yml` 的 `bootnet.cap_add` 中追加 `NET_RAW` |
| `exec` 报找不到 shell | 镜像 `FROM scratch` 无 shell，仅直接执行二进制 |
| 大 ISO 空间占用 | `config/.env` 默认单文件 16 GiB、总配额 64 GiB，可根据宿主磁盘余量显式下调 `XPXE_ISO_QUOTA_BYTES` |
