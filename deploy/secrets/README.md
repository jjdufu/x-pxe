# deploy/secrets

Compose 以只读绑定挂载把本目录下三个文件提供给容器（`/run/secrets/<名称>`）。本目录下除本说明外全部由 `.gitignore` 忽略。

| 文件 | 容器内路径 | 内容 | 用途 |
| :--- | :--- | :--- | :--- |
| `master_key` | `/run/secrets/xpxe_master_key` | 32 字节随机原始字节 | 加密 BMC 密码、会话密钥等敏感字段；丢失后 BMC 密码不可恢复 |
| `admin_initial_password` | `/run/secrets/xpxe_admin_initial_password` | 24 位随机可打印字符 | 首次启动创建 `admin` 初始密码；首次登录强制改密 |
| `bootnet_token` | `/run/secrets/xpxe_bootnet_token` | 32 字节随机数十六进制（64 字符） | `bootnet` 调用控制面内部 API 的 Bearer 令牌；`control` 与 `bootnet` 共用 |

## 生成

```bash
./scripts/init-secrets.sh                        # 默认 <PROJECT_ROOT>/secrets，属主取当前非 root 用户（免 sudo）
./scripts/init-secrets.sh --owner 10001:10001    # 显式指定属主（例如直接 docker compose 或验收环境）
./scripts/init-secrets.sh /compose/x-pxe/secrets # 指定目录
```

脚本仅在文件不存在时生成，不覆盖已有密钥，不触碰 `admin_current_password` 等用户自留文件。

## 权限要求

| 对象 | 属主 | 权限 | 说明 |
| :--- | :--- | :--- | :--- |
| `secrets/` 目录 | `${RUN_UID}:${RUN_GID}` | `0700` | 防止其他用户列举或读取 |
| `master_key` | `${RUN_UID}:${RUN_GID}` | `0400` | 主密钥对组或其他用户可读时控制面会记录告警 |
| `admin_initial_password` | `${RUN_UID}:${RUN_GID}` | `0400` | 仅 `users` 表为空时读取；如需移除，须同步去掉 `config/compose.yml` 中的对应挂载声明 |
| `bootnet_token` | `${RUN_UID}:${RUN_GID}` | `0440` | `bootnet` 以 `0:${RUN_GID}` 运行且无 `DAC_OVERRIDE`，依赖组读位读取令牌 |

## 注意事项

- `RUN_UID` / `RUN_GID` 默认由 `scripts/env.sh` 推导为当前非 root 执行者（直接 `docker compose` 或真实 `root` 执行时回退为 `10001:10001`）。
- 备份数据库时将 `master_key` 与 `backups/` 分开异地保管；主密钥轮换步骤见 `docs/ops.md`。
