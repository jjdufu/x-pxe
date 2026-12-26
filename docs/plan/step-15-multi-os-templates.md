# Step 15：多发行版模板、Ubuntu Autoinstall、扁平软件包与配置导入导出

## 1. 目标与边界

| 维度 | 能力 |
| :--- | :--- |
| 装机引擎 | `debian_preseed`（Debian 12 `bookworm` / Debian 13 `trixie`）、`ubuntu_autoinstall`（Ubuntu 24.04 `noble` / Ubuntu 26.04 `resolute`） |
| 资产管理 | Debian `netboot` 与 `firmware.cpio.gz` 按 `suite` 分频道共存激活与独立回滚；Ubuntu 直接复用 ISO 库与内核/initrd 抽取产物 |
| 软件包模型 | 装机配置提供 `preinstall_packages`；系统优化统一为扁平可编辑 `items` 列表，附跨发行版快捷包集一键追加 |
| 模板与迁移 | 4 套 Profile 预设 + 3 套系统优化预设；`Profile` 与 `TargetPlan` 均通过 `schema 1 → 2` 无损自动迁移 |
| 配置流转 | 列表与编辑器均支持 JSON 导入、导出（默认移除密码哈希）、克隆与字段级校验 |
| 目标机优化 | `xpxe-agent` 为 musl 全静态二进制，Debian 与 Ubuntu 共用同一套首次启动模块与日志回报 |

## 2. 数据契约与兼容策略

### 2.1 Profile（`schema = 2`）

- `engine`: `"debian_preseed"`（默认）或 `"ubuntu_autoinstall"`。
- `suite`: `SuiteName`（`[a-z0-9][a-z0-9._-]{0,63}`，默认 `"trixie"`）。
- `kernel_package`: `PackageName`（默认 `"linux-image-amd64"`；Ubuntu 模板为 `"linux-generic"`）。
- `preinstall_packages`: `Vec<PackageName>`（Debian 渲染为 `d-i pkgsel/include`，Ubuntu 渲染为 `autoinstall.packages`）。
- `ubuntu`: `Option<UbuntuOptions>`，含 `iso_sha256`、`kernel_path`（默认 `/casper/vmlinuz`）、`initrd_path`（默认 `/casper/initrd`）、`offline_fallback`（默认 `true`）、`components`（`main` / `restricted` / `universe` / `multiverse`）。
- 约束：`engine = ubuntu_autoinstall` 时必须填写 `accounts.primary_user`（Subiquity `identity` 要求非 root 用户）。
- 兼容：全部新增字段带 `#[serde(default)]`，`v1` 配置文档可直接反序列化升级为 `v2`。

### 2.2 TargetPlan（`schema = 2`）

- `modules.packages.settings` 改为 `{ items: PackageName[], install_recommends: Flag, zram_tools: Flag }`。
- `modules.apt_sources.settings.fallback.Official` 改为 `{ suite: Option<SuiteName>, updates: Flag, backports: Flag, security: Flag, components: String[] }`。
- `TargetPlan::migrate_json` 自动完成两项无损转换：
  1. 旧 `{ groups, extra, exclude }` 展开合并为扁平 `items`；
  2. 旧 `Official.suites` 转换为 `suite: None` + `updates` + `backports` + 连字符归一化 `components`。

### 2.3 AssetChannels 多套件并存

- 新增 `suite_channels: BTreeMap<String, ChannelEntry>`，键格式为 `<kind>:<suite>`（例如 `debian_netboot_amd64:bookworm`）。
- `trixie` 激活时同步写入旧 `channels[kind]` 以保持向后兼容；读取 `get_for_suite(kind, suite)` 先查 `suite_channels`，缺失且 `suite == "trixie"` 时回退 `channels`。

### 2.4 NodeSpec.os_family

- 扩展为 `auto`（默认）、`debian13`、`debian12`、`debian`、`ubuntu`，反序列化缺省回退 `auto`。

## 3. 预置模板清单

### 装机配置（Profile）

| 模板 ID | 引擎 | 套件 | 内核包 |
| :--- | :--- | :--- | :--- |
| `debian-13-trixie` | `debian_preseed` | `trixie` | `linux-image-amd64` |
| `debian-12-bookworm` | `debian_preseed` | `bookworm` | `linux-image-amd64` |
| `ubuntu-26.04-resolute` | `ubuntu_autoinstall` | `resolute` | `linux-generic` |
| `ubuntu-24.04-noble` | `ubuntu_autoinstall` | `noble` | `linux-generic` |

### 系统优化（TargetPlan）

| 模板 ID | APT 兜底策略 | 时间同步 | 软件包 |
| :--- | :--- | :--- | :--- |
| `common-ops` | 官方源（跟随装机配置） | `timesyncd` | 跨 Debian/Ubuntu 通用运维包列表 |
| `airgapped-ops` | 跟随装机镜像源 | `chrony` | 跨 Debian/Ubuntu 通用运维包列表 |
| `minimal` | 不写兜底源 | `timesyncd` | 空列表 |

## 4. 会话产物与引导端点

### Debian Preseed

- `GET /p/{token}/preseed.cfg`（一次性，二次请求返回 `410`）
- `GET /p/{token}/partman-early.sh`、`disk-select.sh`、`late.sh`
- `GET /p/{token}/linux`、`initrd.gz`、`firmware.cpio.gz`（来自 `assets` 目录）

### Ubuntu Autoinstall

- 内核参数携带 `url=${base}/install.iso autoinstall ds=nocloud-net;s=${base}/autoinstall/` 与静态/DHCP `ip=`。
- `GET /p/{token}/autoinstall/user-data`（可重入读取，幂等记录 `preseed_served_at`）
- `GET /p/{token}/autoinstall/meta-data`（可重入读取）
- `GET /p/{token}/autoinstall/vendor-data`（返回空 `200`）
- `GET /p/{token}/ubuntu-early.sh`（运行 `disk-select.sh`，按 UEFI/BIOS 与分区方案动态重写 `/autoinstall.yaml`）
- `GET /p/{token}/install.iso`（Range 流式读取 ISO 库文件）
- `GET /p/{token}/linux`、`initrd.gz`（来自 ISO 抽取缓存目录）
- `late.sh` 注入 `xpxe-agent`、`plan.json`、`xpxe-firstboot.service`，按需通过 `chpasswd -e` 写入 `root` 密码哈希并配置串口/VGA 控制台。

## 5. 配置导入/导出信封格式

```json
{
  "kind": "profile",
  "schema": 2,
  "exported_at": "2026-12-26T00:00:00Z",
  "document": {}
}
```

- 导入同时兼容信封格式与裸 `document` JSON。
- 导出默认开启「移除密码哈希」：Profile 禁用 `root` 哈希并清空 `primary_user.hash`，系统优化将受管用户密码设为 `locked`；关闭开关可原样导出完整备份。
- 导入前调用 `POST /api/v1/configs/{kind}/validate` 做字段级校验，支持 `init_plan` 旧 `v1` JSON 自动迁移。

## 6. 注意事项

- Ubuntu `casper` HTTP `url=` 启动会将完整 Live Server ISO 加载至内存，目标机内存需至少 4 GiB。
- 浏览器端导入导出与校验均运行在明文 HTTP 环境，不依赖 `crypto.subtle` 与 `navigator.locks`。

## 7. 验收清单

- [x] `crates/xpxe-domain` 单测通过（`SuiteName`、4+3 预设、`v1 → v2` 迁移、Ubuntu `primary_user` 约束）
- [x] `crates/xpxe-assets` 单测通过（多 `suite` 并存激活与独立回滚）
- [x] `crates/xpxe-render` 单测与 golden 全部通过（Debian 12/13 + Ubuntu DHCP/Static/LVM/Plain/Custom）
- [x] `crates/xpxe-control` 与 `crates/xpxe-e2e` 全部通过（含 Ubuntu 重入端点与 `install.iso` Range）
- [x] `scripts/gate.sh` 全部通过
- [x] Web `typecheck`、`lint --max-warnings 0`、`vitest`、`build`、`build:gallery`、`scan`、`contrast`、`e2e` 全部通过
- [x] `lint_copy.py` 0 告警
- [ ] 发布 `v1.5.0` 并完成部署机升级与接口抽查
