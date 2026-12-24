# deploy

x-pxe 自包含部署包。全部配置、密钥、运行数据与备份均相对本目录存放，可整体迁移。

## 目录结构

```text
deploy/
├── Dockerfile                  # 多阶段构建（FROM scratch：xpxe-control、xpxe-bootnet、xpxe-agent、Web 静态资源）
├── .gitignore                  # 忽略运行数据、备份、.env 与密钥
├── config/
│   ├── compose.yml             # 生产编排（control + bootnet，bind mount）
│   ├── compose.lab.yml         # 验收实验室覆盖（数据隔离至 .lab-data/）
│   └── .env.example            # 环境变量模板（复制为 config/.env 使用）
├── lib/
│   └── common.sh               # 公共校验、strict .env 解析、RUN_UID/RUN_GID 计算、属主守卫
├── scripts/
│   ├── env.sh                  # 加载校验配置并准备 0700 目录
│   ├── init-secrets.sh         # 幂等生成 master_key、admin_initial_password、bootnet_token
│   ├── start.sh                # 校验密钥与属主后启动并等待健康检查
│   ├── stop.sh                 # 停止容器（保留容器与数据）
│   ├── down.sh                 # 下线容器与网络（保留 data/、backups/、secrets/）
│   ├── status.sh               # 容器状态、/healthz 探针与令牌组读核对
│   ├── backup.sh               # 在线备份数据库与 data/assets 至 backups/ 并按天轮转
│   ├── restore.sh              # 校验备份 -> 停服 -> 保存 pre-restore 快照 -> 恢复 -> 启动健康检查
│   └── remove.sh               # 确认后下线；默认保留数据，显式 --purge-data / --purge-secrets 才删除
├── secrets/                    # 0700（不入库）
├── data/                       # 0700，bind -> control:/data（SQLite、资产与缓存）
└── backups/                    # 0700，bind -> control:/backups（在线备份与恢复前快照）
```

## 快速启动

```bash
cp config/.env.example config/.env
chmod 0600 config/.env
vi config/.env                  # 设置 XPXE_VERSION、XPXE_BOOT_BASE_URL、XPXE_BOOTNET_ALLOWED_IFACES

./scripts/init-secrets.sh       # 幂等生成密钥（默认当前用户，无需 sudo）
./scripts/start.sh              # 仅 Redfish：./scripts/start.sh control
./scripts/status.sh
```

## 常用运维

```bash
./scripts/backup.sh                                           # 在线备份 DB + data/assets
./scripts/restore.sh xpxe_<ts>.db --assets xpxe_assets_<ts>.tar.gz
./scripts/stop.sh                                             # 停止容器
./scripts/down.sh                                             # 下线容器与网络（保留数据）
./scripts/remove.sh                                           # 确认后下线（保留数据）
```

## 安全边界与注意事项

- **动态运行用户**：通过 `scripts/*.sh` 运行时，`RUN_UID:RUN_GID` 默认取执行者 UID/GID（`root` 直接执行时默认 `10001:10001`）；直接执行 `docker compose` 时默认 `10001:10001`。
- **属主守卫**：`data/`、`backups/`、`secrets/` 属主与预期 `RUN_UID:RUN_GID` 不符时脚本直接退出，不执行静默 `chown`。
- **令牌组读**：`bootnet` 以 `0:${RUN_GID}` 运行且无 `DAC_OVERRIDE`，`secrets/bootnet_token` 必须保持 `0440` 且属组等于 `RUN_GID`。
- **主密钥隔离**：`backup.sh` 不将 `secrets/master_key` 打入备份包；`master_key` 须与数据库备份分开异地保管。
- **日志管理**：容器输出结构化日志至 stdout，使用 `json-file` 驱动滚动压缩（`20m × 5`），不创建本地 `logs/` 目录。
- **完整运维手册**：见 [`../docs/ops.md`](../docs/ops.md) 与 [`secrets/README.md`](secrets/README.md)。
