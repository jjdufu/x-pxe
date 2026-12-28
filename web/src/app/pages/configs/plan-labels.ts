// 初始化计划 20 模块全量中文字典与路径消歧（严格对齐 crates/xpxe-domain/src/init/*.rs）。

export const PACKAGE_GROUP_LABELS: Record<string, string> = {
  base_ops: "基础运维",
  net_diag: "网络诊断",
  perf: "性能观测",
  storage: "存储与网络",
  build: "构建开发",
  security: "安全加固",
  headless: "无头浏览",
  docs_fonts: "文档与字体",
};

export const ENUM_LABELS: Record<string, string> = {
  // AptFallback
  official: "官方源",
  profile_mirror: "沿用装机镜像",
  none: "不配置",
  // OfficialSuite
  trixie: "trixie",
  "trixie-updates": "trixie-updates",
  "trixie-backports": "trixie-backports",
  // AptComponent
  main: "main",
  contrib: "contrib",
  non_free: "non-free",
  non_free_firmware: "non-free-firmware",
  // Shell
  "/bin/bash": "/bin/bash",
  "/bin/sh": "/bin/sh",
  "/usr/sbin/nologin": "/usr/sbin/nologin",
  // UserPassword
  keep: "保持原密码",
  locked: "禁止密码登录",
  hash: "重置密码",
  // TimeSyncMode
  timesyncd: "systemd-timesyncd",
  chrony: "chrony",
  // RootLogin
  no: "禁止",
  prohibit_password: "仅公钥",
  yes: "允许",
  // AddressFamily
  any: "默认",
  inet: "仅 IPv4",
  inet6: "仅 IPv6",
  // Fail2banBackend
  systemd: "systemd",
  auto: "自动",
  pyinotify: "pyinotify",
  // RotatePeriod
  daily: "每天",
  weekly: "每周",
  monthly: "每月",
  // SysctlPreset
  deb13_init_scripts: "默认调优",
  web_server: "Web 服务器",
  minimal: "最小调优",
  // Congestion
  system_default: "系统默认",
  bbr: "BBR + fq",
  cubic: "CUBIC + fq_codel",
  // LimitValue
  unlimited: "不限制",
  count: "固定值",
};

/** 归一化数组下标（如 /0 替换为通配星号）后的精确路径消歧表，消除全部 5 组同名撞键。 */
const FIELD_PATH_LABELS: Record<string, string> = {
  // security（3 处）
  "/modules/apt_sources/settings/fallback/security": "安全更新源",
  "/modules/packages/settings/groups/security": "安全加固",
  "/modules/sysctl/settings/params/security": "内核安全",
  // extra（2 处）
  "/modules/packages/settings/extra": "额外安装",
  "/modules/sysctl/settings/extra": "附加内核参数",
  // groups（3 处）
  "/modules/packages/settings/groups": "软件分组",
  "/modules/users_keys/settings/users/*/groups": "附加组",
  "/modules/sudoers/settings/nopasswd_alias/groups": "适用用户组",
  // key（2 处）
  "/modules/shell_profile/settings/ssh_agent/key": "私钥相对路径",
  "/modules/sysctl/settings/extra/*/key": "参数键",
  // name（3 处）
  "/modules/sudoers/settings/nopasswd_alias/name": "别名名称",
  "/modules/custom_snippet/settings/snippets/*/name": "片段名称",
  "/modules/users_keys/settings/users/*/name": "用户名",
  // ensure_installed（3 处）
  "/modules/time_sync/settings/mode/ensure_installed": "确保已安装服务",
  "/modules/fail2ban/settings/ensure_installed": "自动安装 fail2ban",
  "/modules/auditd/settings/ensure_installed": "自动安装 auditd",
  // dropin_name（3 处）
  "/modules/fail2ban/settings/dropin_name": "配置文件名",
};

export const FIELD_LABELS: Record<string, string> = {
  // apt_sources
  disable_cdrom: "禁用光盘源",
  uncomment_http: "恢复 HTTP 源",
  fallback: "兜底源策略",
  autoclean_before_update: "更新前清理缓存",
  disable_http_pipelining: "禁用 HTTP 管线",
  suites: "系统版本",
  components: "仓库组件",
  // packages
  exclude: "排除软件包",
  install_recommends: "安装推荐包",
  zram_tools: "启用 zram-tools",
  base_ops: "基础运维",
  net_diag: "网络诊断",
  perf: "性能观测",
  storage: "存储与网络",
  build: "构建开发",
  headless: "无头浏览",
  docs_fonts: "文档与字体",
  // docker
  proxy: "代理地址",
  url: "代理地址",
  no_proxy: "不走代理",
  use_proxy: "使用计划代理",
  proxy_domains: "作用域名",
  use_apt_proxy: "安装源走代理",
  use_daemon_proxy: "守护进程走代理",
  enable_service: "启动 Docker 服务",
  // users_keys
  useradd_default_shell: "默认 Shell",
  root_authorized_keys: "root 公钥",
  sync_primary_user_keys: "同步 root 公钥到装机主用户",
  primary_user_linger: "装机主用户保持后台会话",
  users: "附加用户",
  shell: "登录 Shell",
  password: "口令策略",
  authorized_keys: "额外公钥",
  copy_root_keys: "复制 root 公钥",
  linger: "保持后台会话",
  hash: "口令哈希",
  // timezone
  zone: "时区",
  rtc_utc: "硬件时钟使用 UTC",
  // time_sync
  mode: "同步方式",
  servers: "NTP 服务器",
  fallback_servers: "备用 NTP 服务器",
  ensure_installed: "确保已安装服务",
  pools: "NTP Pool",
  host: "主机地址",
  iburst: "启用 iburst",
  maxsources: "最大源数量",
  // locale
  lang: "默认语言环境",
  lc_all: "强制覆盖（LC_ALL）",
  language: "语言列表（LANGUAGE）",
  generate: "生成 Locale",
  // systemd_manager
  default_timeout_start_s: "默认启动超时（秒）",
  default_timeout_stop_s: "默认停止超时（秒）",
  default_limit_nofile_soft: "默认 nofile 软限制",
  default_limit_nofile_hard: "默认 nofile 硬限制",
  // ssh_generator_fix
  mask_generator: "屏蔽 ssh-generator",
  mask_sockets: "屏蔽 Socket 单元",
  // sshd
  dropin_name: "Drop-in 文件名",
  address_family: "地址族",
  permit_root_login: "允许 root 登录",
  password_authentication: "密码认证",
  kbd_interactive_authentication: "键盘交互认证",
  x11_forwarding: "X11 转发",
  x11_use_localhost: "X11 仅限本地",
  allow_tcp_forwarding: "TCP 转发",
  allow_agent_forwarding: "Agent 转发",
  ignore_rhosts: "忽略 rhosts",
  gssapi_authentication: "GSSAPI 认证",
  use_dns: "DNS 反向解析",
  compression: "压缩传输",
  tcp_keepalive: "TCP 保活",
  banner: "横幅文件",
  sync_main_config: "同步主配置",
  // sudoers
  defaults: "默认策略",
  env_reset: "重置环境变量",
  env_keep: "保留环境变量",
  env_delete: "删除环境变量",
  passwd_tries: "口令重试次数",
  timestamp_timeout_min: "免密缓存（分钟）",
  secure_path: "安全 PATH",
  use_pty: "使用独立 PTY",
  logfile: "日志文件",
  nopasswd_alias: "免密命令别名",
  commands: "允许命令",
  full_sudo_users: "完整 sudo 用户",
  backup_original: "备份原 sudoers",
  logrotate: "日志轮转",
  period: "轮转周期",
  rotate: "保留份数",
  compress: "压缩归档",
  // fail2ban
  backend: "监控后端",
  ignore_ips: "放行白名单",
  sshd_enabled: "启用 SSH 防护",
  maxretry: "最大失败次数",
  findtime_s: "统计窗口（秒）",
  bantime_s: "封禁时长（秒）",
  // shell_profile
  color_aliases: "彩色别名",
  short_aliases: "简写别名",
  unset_mailcheck: "禁用邮件提醒",
  path_append: "追加 PATH",
  ssh_agent: "SSH Agent",
  enabled: "启用",
  // vimrc
  targets: "写入目标用户",
  // services
  disable_now: "禁用并停止",
  enable_now: "启用并启动",
  mask: "屏蔽单元",
  default_editor: "默认编辑器",
  // motd
  clear_issue: "清空 /etc/issue",
  clear_motd: "清空 /etc/motd",
  disable_update_motd_scripts: "禁用 update-motd 脚本",
  custom_header: "自定义登录头部",
  bar_width: "磁盘条宽度",
  warn_percent: "告警阈值（%）",
  exclude_fs: "排除文件系统",
  // sysctl
  file_name: "配置文件名",
  preset: "调优预设",
  params: "内核参数",
  apply_now: "立即生效",
  forward: "转发与 IPv6",
  ip_forward: "IPv4 转发",
  disable_ipv6: "禁用 IPv6",
  tcp: "TCP 参数",
  syncookies: "SYN Cookies",
  tw_reuse: "TIME_WAIT 复用",
  fin_timeout: "FIN 超时（秒）",
  syn_retries: "SYN 重试次数",
  synack_retries: "SYN-ACK 重试次数",
  fastopen: "TCP Fast Open",
  slow_start_after_idle: "空闲后慢启动",
  keepalive: "TCP 保活参数",
  time: "空闲探测（秒）",
  intvl: "探测间隔（秒）",
  probes: "最大探测次数",
  buffers: "套接字缓冲区",
  tcp_rmem: "TCP 接收缓冲",
  tcp_wmem: "TCP 发送缓冲",
  rmem_default: "默认接收缓冲",
  wmem_default: "默认发送缓冲",
  rmem_max: "最大接收缓冲",
  wmem_max: "最大发送缓冲",
  min: "最小值",
  default: "默认值",
  max: "最大值",
  conn_table: "连接表与端口",
  tcp_max_orphans: "孤儿连接上限",
  tcp_max_syn_backlog: "SYN 半连接队列",
  tcp_max_tw_buckets: "TIME_WAIT 桶上限",
  ip_local_port_range: "本地端口范围",
  low: "起始端口",
  high: "结束端口",
  congestion: "拥塞控制",
  queues: "队列参数",
  netdev_max_backlog: "网卡接收队列",
  somaxconn: "监听队列上限",
  memory: "内存参数",
  max_map_count: "内存映射上限",
  dirty_background_ratio: "后台刷盘比例（%）",
  dirty_ratio: "强制刷盘比例（%）",
  overcommit_memory: "内存超分策略",
  swappiness: "交换倾向",
  min_free_kbytes: "最小空闲内存（KiB）",
  vfs_cache_pressure: "缓存回收倾向",
  watch: "文件监控",
  fanotify_max_queued_events: "fanotify 队列上限",
  inotify_max_user_watches: "inotify 监控上限",
  inotify_max_user_instances: "inotify 实例上限",
  accept_redirects: "接受 ICMP 重定向",
  secure_redirects: "仅接受安全重定向",
  rp_filter: "反向路径过滤",
  value: "参数值",
  // limits
  nofile: "打开文件数（nofile）",
  nproc: "进程数上限（nproc）",
  core: "Core 转储上限",
  include_root: "显式写入 root 行",
  // history_audit
  dir: "历史记录目录",
  dir_mode: "目录权限",
  histsize: "历史条数上限",
  append_only: "仅允许追加",
  timeformat_with_source_ip: "记录来源 IP",
  hardened_mode: "强化防篡改模式",
  // auditd
  rule_file: "规则文件名",
  log_execve: "记录执行调用（execve）",
  watch_paths: "监控路径",
  max_log_file_mb: "单份日志上限（MiB）",
  num_logs: "轮转保留份数",
  // fstrim
  enable_timer: "启用定时 TRIM",
  // custom_snippet
  snippets: "自定义片段",
  body: "脚本内容",
  // cleanup
  remove_trust_files: "删除信任文件",
  apt_clean: "清理 APT 缓存",
  delete_apt_logs: "删除 APT 日志",
  delete_rotated_logs: "删除轮转日志",
  truncate_logs: "清空日志文件",
  clear_tmp: "清空 /tmp",
};

/** 优先按归一化路径消歧同名撞键，未命中回退通用字段字典。 */
export function fieldLabel(key: string, path: string): string {
  const normalized = path.replace(/\/\d+(?=\/|$)/gu, "/*");
  return FIELD_PATH_LABELS[normalized] ?? FIELD_LABELS[key] ?? key;
}

export function enumLabel(value: string): string {
  return ENUM_LABELS[value] ?? value;
}
