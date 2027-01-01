//! 初始化计划渲染用例。

use std::fs;
use std::path::PathBuf;
use std::process::Command;

use xpxe_domain::init::{Flag, ModuleId, PlainPath, Ranged, ShellText, Snippet, TargetPlan};
use xpxe_domain::{HttpUrl, Profile, SafeText, SessionId, SshPublicKey};
use xpxe_render::init::{
    DEFAULT_LOG_PATH, DiffLine, PlanContext, RenderedPlan, diff_plans, render_plan, sha256_hex,
};
use xpxe_test_support::{TestResult, ensure, ensure_eq};

/// 渲染上下文。
///
/// # Errors
///
/// 解析失败时返回错误。
fn ctx() -> TestResult<PlanContext> {
    Ok(PlanContext {
        session: SessionId::parse("sess01")?,
        events_url: HttpUrl::parse("http://10.77.0.1:8080/p/agent001/events")?,
        log_path: PlainPath::parse(DEFAULT_LOG_PATH)?,
        final_retry_s: 600,
    })
}

/// 渲染某预设。
///
/// # Errors
///
/// 加载或渲染失败时返回错误。
fn render(plan: &TargetPlan) -> TestResult<RenderedPlan> {
    let profile = Profile::load_preset("official-mirror")?;
    Ok(render_plan(plan, &profile, &ctx()?)?)
}

/// 黄金目录。
fn golden_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/init_plan/golden")
}

/// 与黄金文件比较；设置 `XPXE_UPDATE_GOLDEN=1` 时覆盖。
///
/// # Errors
///
/// 内容不一致或文件缺失时返回错误。
fn compare_golden(name: &str, actual: &str) -> TestResult {
    let path = golden_dir().join(name);
    if std::env::var("XPXE_UPDATE_GOLDEN").is_ok() {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::write(&path, actual)?;
        return Ok(());
    }
    let expected = fs::read_to_string(&path)
        .map_err(|error| format!("缺少黄金文件 {name}（{error}），可设 XPXE_UPDATE_GOLDEN=1"))?;
    ensure_eq(actual, expected.as_str(), name)?;
    Ok(())
}

/// 用 `bash -n` 检查语法。
///
/// # Errors
///
/// 语法错误或无法启动 bash 时返回错误。
fn bash_syntax(label: &str, script: &str) -> TestResult {
    let dir = std::env::temp_dir().join(format!("xpxe-init-{}", std::process::id()));
    fs::create_dir_all(&dir)?;
    let file = dir.join(format!("{label}.sh"));
    fs::write(&file, script)?;
    let out = Command::new("bash").arg("-n").arg(&file).output()?;
    ensure(
        out.status.success(),
        &format!(
            "{label}: bash -n 失败：{}",
            String::from_utf8_lossy(&out.stderr)
        ),
    )?;
    Ok(())
}

/// 两个预设的逐模块快照与 `bash -n`。
///
/// # Errors
///
/// 快照不符或语法错误时返回错误。
#[test]
fn presets_snapshot_and_syntax() -> TestResult {
    for preset in TargetPlan::PRESETS {
        let rendered = render(&TargetPlan::load_preset(preset)?)?;
        ensure_eq(&rendered.modules.len(), &23, "23 个模块")?;
        for module in &rendered.modules {
            let label = format!("{preset}-{}", module.id.as_str());
            ensure(module.script.starts_with("#!/bin/bash\n"), &label)?;
            ensure(module.script.contains("\nset -euo pipefail\n"), &label)?;
            bash_syntax(&label, &module.script)?;
            compare_golden(
                &format!("{preset}/{}.sh", module.id.as_str()),
                &module.script,
            )?;
        }
        compare_golden(&format!("{preset}/plan.json"), &rendered.json)?;
    }
    Ok(())
}

/// 计划文件：顺序、哈希、禁用模块为空脚本、收尾与会话字段。
///
/// # Errors
///
/// 字段不符时返回错误。
#[test]
fn plan_file_shape() -> TestResult {
    let rendered = render(&TargetPlan::load_preset("minimal")?)?;
    let file = &rendered.file;
    let ids: Vec<&str> = file.modules.iter().map(|entry| entry.id.as_str()).collect();
    let want: Vec<&str> = ModuleId::ALL.iter().map(|id| id.as_str()).collect();
    ensure_eq(&ids, &want, "顺序")?;
    for entry in &file.modules {
        ensure_eq(
            &entry.sha256,
            &sha256_hex(entry.script.as_bytes()),
            &entry.id,
        )?;
        ensure(
            entry.enabled != entry.script.is_empty(),
            &format!("{} 启用↔有脚本", entry.id),
        )?;
    }
    ensure_eq(
        &file.modules.iter().filter(|entry| entry.enabled).count(),
        &7,
        "minimal 7 个启用",
    )?;
    ensure(!file.finalize.reboot, "默认不二次重启")?;
    ensure_eq(&file.session.as_str(), &"sess01", "会话")?;
    ensure_eq(&file.final_retry_s, &600, "最终重试")?;
    let parsed: xpxe_domain::init::PlanFile = serde_json::from_str(&rendered.json)?;
    ensure_eq(&&parsed, &file, "JSON 往返")?;
    let packages = file.modules.get(1).ok_or("缺 packages")?;
    ensure_eq(&packages.timeout_s, &3600, "packages 默认超时")?;
    Ok(())
}

/// 取出脚本中某个 here-doc 的正文。
fn heredoc<'a>(script: &'a str, opener: &str, end: &str) -> Option<&'a str> {
    let start = script.find(opener)?;
    let body_start = script
        .get(start..)?
        .find('\n')?
        .checked_add(start)?
        .checked_add(1)?;
    let rest = script.get(body_start..)?;
    let stop = rest.find(&format!("\n{end}\n"))?;
    rest.get(..=stop)
}

/// 取出 legacy 中 `cat > <path> << 'EOF'` 的正文。
fn legacy_block<'a>(legacy: &'a str, path: &str) -> Option<&'a str> {
    heredoc(legacy, &format!("cat > {path} << 'EOF'"), "EOF")
}

/// legacy 文件对照表：模块、渲染脚本中的 here-doc 开头、legacy 中的目标路径。
const LEGACY_FILES: [(ModuleId, &str, &str); 13] = [
    (
        ModuleId::Sshd,
        "cat > /etc/ssh/sshd_config.d/jwczjzl.conf << 'XPXE_EOF'",
        "/etc/ssh/sshd_config.d/jwczjzl.conf",
    ),
    (
        ModuleId::Sysctl,
        "cat > /etc/sysctl.d/99-fleet-netvm.conf << 'XPXE_EOF'",
        "/etc/sysctl.d/99-fleet-netvm.conf",
    ),
    (
        ModuleId::Limits,
        "cat > /etc/security/limits.d/90-nofile.conf << 'XPXE_EOF'",
        "/etc/security/limits.d/90-nofile.conf",
    ),
    (
        ModuleId::Sudoers,
        "cat > \"${tmp}\" << 'XPXE_EOF'",
        "/etc/sudoers.d/jwczjzl",
    ),
    (
        ModuleId::Sudoers,
        "cat > /etc/logrotate.d/sudo << 'XPXE_EOF'",
        "/etc/logrotate.d/sudo",
    ),
    (
        ModuleId::ShellProfile,
        "cat > /etc/profile.d/zz-aliases.sh << 'XPXE_EOF'",
        "/etc/profile.d/zz-aliases.sh",
    ),
    (
        ModuleId::ShellProfile,
        "cat > /etc/profile.d/ssh-agent.sh << 'XPXE_EOF'",
        "/etc/profile.d/ssh-agent.sh",
    ),
    (
        ModuleId::HistoryAudit,
        "cat > /etc/profile.d/history-record.sh << 'XPXE_EOF'",
        "/etc/profile.d/history-record.sh",
    ),
    (
        ModuleId::Vimrc,
        "cat > \"${home}/.vimrc\" << 'XPXE_VIMRC'",
        "/root/.vimrc",
    ),
    (
        ModuleId::Locale,
        "cat > /etc/default/locale << 'XPXE_EOF'",
        "/etc/default/locale",
    ),
    (
        ModuleId::SystemdManager,
        "cat > /etc/systemd/system.conf.d/timeout.conf << 'XPXE_EOF'",
        "/etc/systemd/system.conf.d/timeout.conf",
    ),
    (
        ModuleId::TimeSync,
        "cat > /etc/systemd/timesyncd.conf.d/ntp.conf << 'XPXE_EOF'",
        "/etc/systemd/timesyncd.conf.d/ntp.conf",
    ),
    (
        ModuleId::AptSources,
        "cat > /etc/apt/sources.list.d/xpxe-fallback.sources << 'XPXE_EOF'",
        "/etc/apt/sources.list.d/debian.sources",
    ),
];

/// deb13-init-scripts 渲染出的配置文件与 legacy 中的同名文件逐字节一致。
///
/// # Errors
///
/// 内容不一致时返回错误。
#[test]
fn files_match_legacy() -> TestResult {
    let legacy = fs::read_to_string(
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../legacy/init-d13.sh"),
    )?;
    let rendered = render(&TargetPlan::load_preset("deb13-init-scripts")?)?;
    let script = |id: ModuleId| {
        rendered
            .modules
            .iter()
            .find(|module| module.id == id)
            .map_or_else(String::new, |module| module.script.clone())
    };
    for (id, opener, path) in LEGACY_FILES {
        let text = script(id);
        let end = if opener.contains("XPXE_VIMRC") {
            "XPXE_VIMRC"
        } else {
            "XPXE_EOF"
        };
        let ours =
            heredoc(&text, opener, end).ok_or_else(|| format!("{path}: 渲染中没有 here-doc"))?;
        let theirs = legacy_block(&legacy, path).ok_or_else(|| format!("{path}: legacy 中没有"))?;
        ensure_eq(ours, theirs, path)?;
    }
    Ok(())
}

/// 字符串字段中的 shell 元字符只会以单引号转义形式出现，片段正文不以明文出现。
///
/// # Errors
///
/// 出现未转义插值时返回错误。
#[test]
fn injection_is_quoted() -> TestResult {
    let mut plan = TargetPlan::load_preset("deb13-init-scripts")?;
    let evil_key = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIBtCscA5CqkUDclClV2dKSGH4JxR2vLulpTgLR34Pz1l x'$(id)`id`;rm -rf /";
    let key = SshPublicKey::parse(evil_key)?;
    plan.modules.users_keys.settings.root_authorized_keys = vec![key];
    plan.modules.custom_snippet.enabled = Flag::ON;
    plan.modules.custom_snippet.settings.snippets = vec![Snippet {
        name: SafeText::parse("n'$(reboot)")?,
        body: ShellText::parse("echo \"$(uname -r)\"\nif true; then echo ok; fi\n")?,
    }];
    let rendered = render(&plan)?;
    for module in &rendered.modules {
        bash_syntax(&format!("evil-{}", module.id.as_str()), &module.script)?;
    }
    let users = &rendered
        .modules
        .iter()
        .find(|module| module.id == ModuleId::UsersKeys)
        .ok_or("缺 users_keys")?
        .script;
    let quoted = "'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIBtCscA5CqkUDclClV2dKSGH4JxR2vLulpTgLR34Pz1l x'\\''$(id)`id`;rm -rf /'";
    ensure(users.contains(quoted), "公钥被单引号转义")?;
    ensure(!users.contains(&format!("echo {evil_key}")), "没有裸插值")?;
    let snippet = &rendered
        .modules
        .iter()
        .find(|module| module.id == ModuleId::CustomSnippet)
        .ok_or("缺 custom_snippet")?
        .script;
    ensure(!snippet.contains("uname -r"), "片段正文不以明文出现")?;
    ensure(snippet.contains("'n'\\''$(reboot)'"), "片段名被转义")?;
    ensure(
        !snippet.contains("# ---- 片段 1：n'"),
        "注释中的名称被替换为安全字符",
    )?;
    Ok(())
}

/// 结构错误的片段被拒绝；bash 专有语法只给警告。
///
/// # Errors
///
/// 判断不符时返回错误。
#[test]
fn snippet_checks() -> TestResult {
    let mut plan = TargetPlan::load_preset("deb13-init-scripts")?;
    plan.modules.custom_snippet.enabled = Flag::ON;
    plan.modules.custom_snippet.settings.snippets = vec![Snippet {
        name: SafeText::parse("bad")?,
        body: ShellText::parse("if true; then echo x\n")?,
    }];
    let profile = Profile::load_preset("official-mirror")?;
    ensure(
        render_plan(&plan, &profile, &ctx()?).is_err(),
        "未闭合 if 被拒绝",
    )?;
    plan.modules.custom_snippet.settings.snippets = vec![Snippet {
        name: SafeText::parse("bashism")?,
        body: ShellText::parse("if [[ -d /x ]]; then echo y; fi\n")?,
    }];
    let rendered = render_plan(&plan, &profile, &ctx()?)?;
    ensure(
        rendered
            .warnings
            .iter()
            .any(|warning| warning.code == "bashism"),
        "bash 警告",
    )?;
    Ok(())
}

/// 验证 Debian 13 与 Debian 12 运维模板及新增特性渲染结果。
///
/// # Errors
///
/// 关键配置缺失或脚本语法无效时返回错误。
#[test]
fn debian_13_and_12_rendered_features() -> TestResult {
    let find = |plan: &RenderedPlan, id: ModuleId| -> TestResult<String> {
        plan.modules
            .iter()
            .find(|module| module.id == id)
            .map(|module| module.script.clone())
            .ok_or_else(|| format!("缺少模块 {}", id.as_str()).into())
    };
    let d13 = render(&TargetPlan::load_preset("debian-13-ops")?)?;
    let d12 = render(&TargetPlan::load_preset("debian-12-ops")?)?;
    let air = render(&TargetPlan::load_preset("airgapped-ops")?)?;

    ensure(
        find(&d13, ModuleId::Packages)?.contains("libaio1t64"),
        "d13 libaio1t64",
    )?;
    ensure(
        find(&d12, ModuleId::Packages)?.contains("'libaio1'"),
        "d12 libaio1",
    )?;
    ensure(
        find(&d13, ModuleId::Fail2ban)?.contains("backend = systemd"),
        "fail2ban systemd backend",
    )?;
    ensure(
        find(&d13, ModuleId::Auditd)?.contains("/etc/audit/rules.d/50-exec.rules"),
        "auditd rules",
    )?;
    ensure(
        find(&d13, ModuleId::Limits)?.contains("root soft nofile 655350")
            && find(&d13, ModuleId::Limits)?.contains("* soft core   0"),
        "limits root 与 core=0",
    )?;
    ensure(
        find(&d13, ModuleId::SystemdManager)?.contains("DefaultLimitNOFILE=65535:655350"),
        "systemd DefaultLimitNOFILE",
    )?;
    ensure(
        find(&d13, ModuleId::HistoryAudit)?.contains("PROMPT_COMMAND=\"history -a"),
        "history_audit 强化模式",
    )?;
    ensure(
        find(&d13, ModuleId::Sshd)?.contains("AddressFamily inet")
            && find(&d13, ModuleId::Sshd)?.contains("KbdInteractiveAuthentication no"),
        "sshd AddressFamily 与 KbdInteractiveAuthentication",
    )?;
    ensure(
        find(&d13, ModuleId::Sysctl)?.contains("fs.inotify.max_user_instances = 8192"),
        "sysctl inotify 实例上限",
    )?;
    ensure(
        find(&air, ModuleId::AptSources)?.contains("99nopipelining"),
        "airgapped 禁用 HTTP 管线",
    )?;
    Ok(())
}

/// 构造附加用户测试样本。
///
/// # Errors
///
/// 名称或组无效时返回错误。
fn mk_managed_user(
    name: &str,
    password: xpxe_domain::init::UserPassword,
    groups: &[&str],
    copy_root_keys: Flag,
) -> TestResult<xpxe_domain::init::ManagedUser> {
    let mut parsed = Vec::new();
    for group in groups {
        parsed.push(xpxe_domain::UnixGroup::parse(group)?);
    }
    Ok(xpxe_domain::init::ManagedUser {
        name: xpxe_domain::UnixUser::parse(name)?,
        shell: xpxe_domain::init::UserShell::Bash,
        password,
        groups: parsed,
        authorized_keys: Vec::new(),
        copy_root_keys,
        linger: Flag::OFF,
    })
}

/// 取出 `users_keys` 渲染脚本正文。
///
/// # Errors
///
/// 缺失模块时返回错误。
fn users_keys_script(rendered: &RenderedPlan) -> TestResult<String> {
    rendered
        .modules
        .iter()
        .find(|module| module.id == ModuleId::UsersKeys)
        .map(|module| module.script.clone())
        .ok_or_else(|| "缺 users_keys".into())
}

/// 验证装机主用户同步、同名覆盖与附加用户三态口令渲染。
///
/// # Errors
///
/// 渲染内容或脚本语法不符时返回错误。
#[test]
fn users_keys_primary_user_and_password_modes() -> TestResult {
    use xpxe_domain::CryptSecret;
    use xpxe_domain::init::UserPassword;

    let key = SshPublicKey::parse(
        "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIBtCscA5CqkUDclClV2dKSGH4JxR2vLulpTgLR34Pz1l ops@test",
    )?;
    let secret = CryptSecret::parse(
        "$6$xpxesaltxpxesalt$iFdzdNjxB/OBPF2XSlT.u.sRRMJraJo0vQhUZ5SC65wTzKtg3D9EK5pe8kURU4jdOBRVVOFFTXkn0lEjKv7Am.",
    )?;
    let mut plan = TargetPlan::load_preset("minimal")?;
    plan.modules.users_keys.settings.root_authorized_keys = vec![key];
    plan.modules.users_keys.settings.users = vec![
        mk_managed_user("keepuser", UserPassword::Keep, &["sudo"], Flag::ON)?,
        mk_managed_user("lockuser", UserPassword::Locked, &[], Flag::OFF)?,
        mk_managed_user(
            "hashuser",
            UserPassword::Hash { hash: secret },
            &[],
            Flag::OFF,
        )?,
    ];
    let script = users_keys_script(&render(&plan)?)?;
    bash_syntax("users-keys-modes", &script)?;
    ensure(
        script.contains("# ---- 装机主用户：debian ----"),
        "同步主用户",
    )?;
    ensure(
        !script.contains("passwd -l 'debian'") && !script.contains("usermod -p 'debian'"),
        "不改主用户密码",
    )?;
    ensure(
        !script.contains("passwd -l 'keepuser'") && !script.contains("usermod -p 'keepuser'"),
        "Keep 不动密码",
    )?;
    ensure(
        script.contains("passwd -l 'lockuser'"),
        "Locked 执行 passwd -l",
    )?;
    ensure(
        script.contains("usermod -p '$6$xpxesaltxpxesalt$"),
        "Hash 执行 usermod -p",
    )?;
    ensure(
        script.contains("loginctl enable-linger 'debian'"),
        "默认启用 linger",
    )?;
    plan.modules.users_keys.settings.users.push(mk_managed_user(
        "debian",
        UserPassword::Keep,
        &["sudo"],
        Flag::ON,
    )?);
    let overridden = users_keys_script(&render(&plan)?)?;
    bash_syntax("users-keys-override", &overridden)?;
    ensure(
        !overridden.contains("# ---- 装机主用户：debian ----"),
        "同名覆盖主用户块",
    )?;
    Ok(())
}

/// 改一个 sysctl 字段，只有 sysctl 模块出现差异。
///
/// # Errors
///
/// 差异不符时返回错误。
#[test]
fn diff_between_versions() -> TestResult {
    let old_plan = TargetPlan::load_preset("deb13-init-scripts")?;
    let mut new_plan = old_plan.clone();
    new_plan.modules.sysctl.settings.params.memory.swappiness = Ranged::new(1)?;
    let diffs = diff_plans(&render(&old_plan)?, &render(&new_plan)?);
    ensure_eq(&diffs.len(), &1, "一个模块变化")?;
    let first = diffs.first().ok_or("无差异")?;
    ensure_eq(&first.id, &ModuleId::Sysctl, "sysctl")?;
    let changed: Vec<&DiffLine> = first
        .lines
        .iter()
        .filter(|line| !matches!(line, DiffLine::Same(_)))
        .collect();
    ensure_eq(
        &changed,
        &vec![
            &DiffLine::Removed("vm.swappiness = 10".to_owned()),
            &DiffLine::Added("vm.swappiness = 1".to_owned()),
        ],
        "一删一增",
    )?;
    Ok(())
}

/// 取出 Docker 模块脚本正文。
///
/// # Errors
///
/// 缺失模块时返回错误。
fn docker_script(plan: &RenderedPlan) -> TestResult<String> {
    plan.modules
        .iter()
        .find(|module| module.id == ModuleId::Docker)
        .map(|module| module.script.clone())
        .ok_or_else(|| "缺 docker".into())
}

/// 验证 Docker (root) 模块直连与仅 APT 代理渲染。
///
/// # Errors
///
/// 渲染内容或脚本语法不符时返回错误。
#[test]
fn docker_module_direct_and_proxy() -> TestResult {
    use xpxe_domain::init::ProxyUrl;

    let mut plan = TargetPlan::load_preset("minimal")?;
    plan.modules.docker.enabled = Flag::ON;
    let direct = docker_script(&render(&plan)?)?;
    bash_syntax("docker-direct", &direct)?;
    ensure(!direct.contains(" -x "), "直连不含 -x")?;
    ensure(
        direct.contains("rm -f /etc/apt/apt.conf.d/95docker-proxy"),
        "直连清理代理文件",
    )?;
    ensure(
        !direct.contains("/etc/docker/daemon.json"),
        "直连不写 daemon.json",
    )?;
    ensure(
        direct.contains(
            "docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin",
        ),
        "安装 Docker 软件包",
    )?;
    ensure(
        direct.contains("systemctl enable --now docker"),
        "默认启用 docker 服务",
    )?;

    plan.proxy.url = Some(ProxyUrl::parse("http://user:p'a$s@192.168.26.100:7893")?);
    plan.modules.docker.settings.use_apt_proxy = Flag::ON;
    plan.modules.docker.settings.enable_service = Flag::OFF;
    let apt_only = docker_script(&render(&plan)?)?;
    bash_syntax("docker-apt-proxy", &apt_only)?;
    ensure(
        apt_only.contains("-x 'http://user:p'\\''a$s@192.168.26.100:7893'"),
        "curl 代理参数单引号安全转义",
    )?;
    ensure(
        apt_only.contains("<< 'XPXE_EOF'\nAcquire::https::Proxy::download.docker.com \"http://user:p'a$s@192.168.26.100:7893\";\nXPXE_EOF"),
        "APT 代理配置单引号 heredoc",
    )?;
    ensure(
        !apt_only.contains("/etc/docker/daemon.json"),
        "未勾选守护进程代理时不写 daemon.json",
    )?;
    ensure(
        !apt_only.contains("systemctl enable --now docker"),
        "关闭服务自启",
    )?;
    Ok(())
}

/// 验证 Docker (root) 模块守护进程 `daemon.json` 代理与重启生效。
///
/// # Errors
///
/// 渲染内容、JSON 结构或脚本语法不符时返回错误。
#[test]
fn docker_module_daemon_json_proxy() -> TestResult {
    use xpxe_domain::init::{NoProxyEntry, ProxyUrl};

    let mut plan = TargetPlan::load_preset("minimal")?;
    plan.modules.docker.enabled = Flag::ON;
    plan.proxy.url = Some(ProxyUrl::parse("http://user:p'a$s@192.168.26.100:7893")?);
    plan.proxy.no_proxy = vec![
        NoProxyEntry::parse("127.0.0.1")?,
        NoProxyEntry::parse("192.168.26.0/24")?,
        NoProxyEntry::parse(".local")?,
    ];
    plan.modules.docker.settings.use_apt_proxy = Flag::ON;
    plan.modules.docker.settings.use_daemon_proxy = Flag::ON;
    plan.modules.docker.settings.enable_service = Flag::ON;
    let full = docker_script(&render(&plan)?)?;
    bash_syntax("docker-full-proxy", &full)?;
    ensure(
        full.contains("chmod 600 /etc/docker/daemon.json"),
        "daemon.json 仅 root 可读",
    )?;
    ensure(
        full.contains("systemctl enable docker\nsystemctl restart docker"),
        "写 daemon.json 后重启 docker 生效",
    )?;
    let daemon_raw = heredoc(
        &full,
        "cat > /etc/docker/daemon.json << 'XPXE_EOF'",
        "XPXE_EOF",
    )
    .ok_or("缺少 daemon.json heredoc")?;
    let daemon_val: serde_json::Value = serde_json::from_str(daemon_raw)?;
    ensure_eq(
        &daemon_val,
        &serde_json::json!({
            "proxies": {
                "http-proxy": "http://user:p'a$s@192.168.26.100:7893",
                "https-proxy": "http://user:p'a$s@192.168.26.100:7893",
                "no-proxy": "127.0.0.1,192.168.26.0/24,.local"
            }
        }),
        "daemon.json 结构与内容一致",
    )?;
    Ok(())
}

/// 验证 `apt_sources` 按域名与全局模式写入 `95xpxe-proxy` 且位于 `apt-get update` 之前。
///
/// # Errors
///
/// 渲染内容或脚本语法不符时返回错误。
#[test]
fn apt_sources_proxy_rendering() -> TestResult {
    use xpxe_domain::init::{ProxyDomain, ProxyUrl};

    let find = |plan: &RenderedPlan| -> TestResult<String> {
        plan.modules
            .iter()
            .find(|module| module.id == ModuleId::AptSources)
            .map(|module| module.script.clone())
            .ok_or_else(|| "缺 apt_sources".into())
    };

    let mut plan = TargetPlan::load_preset("minimal")?;
    plan.proxy.url = Some(ProxyUrl::parse("http://user:p$s@192.168.26.100:7893")?);
    plan.modules.apt_sources.settings.use_proxy = Flag::ON;

    let global = find(&render(&plan)?)?;
    bash_syntax("apt-proxy-global", &global)?;
    let proxy_pos = global
        .find("/etc/apt/apt.conf.d/95xpxe-proxy")
        .ok_or("缺少 95xpxe-proxy")?;
    let update_pos = global.find("apt-get update").ok_or("缺少 apt-get update")?;
    ensure(proxy_pos < update_pos, "代理配置在 apt-get update 之前")?;
    ensure(
        global.contains("Acquire::https::Proxy \"http://user:p$s@192.168.26.100:7893\";"),
        "全局 HTTPS 代理",
    )?;

    plan.modules.apt_sources.settings.proxy_domains = vec![
        ProxyDomain::parse("download.docker.com")?,
        ProxyDomain::parse("deb.debian.org")?,
    ];
    let scoped = find(&render(&plan)?)?;
    bash_syntax("apt-proxy-scoped", &scoped)?;
    ensure(
        scoped.contains(
            "Acquire::https::Proxy::download.docker.com \"http://user:p$s@192.168.26.100:7893\";",
        ) && scoped.contains(
            "Acquire::https::Proxy::deb.debian.org \"http://user:p$s@192.168.26.100:7893\";",
        ),
        "按域名写 APT 代理",
    )?;
    ensure(
        !scoped.contains("Acquire::http::Proxy \""),
        "按域名模式不写全局代理",
    )?;
    Ok(())
}

/// 验证 `apt_sources`、`packages`、`docker` 具备 APT 超时、重试与退避加固且语法有效。
///
/// # Errors
///
/// 渲染内容或 bash 语法不符时返回错误。
#[test]
fn apt_and_packages_retry_hardening() -> TestResult {
    let mut plan = TargetPlan::load_preset("debian-13-ops")?;
    plan.modules.docker.enabled = Flag::ON;
    let rendered = render(&plan)?;

    let find = |id: ModuleId| -> TestResult<String> {
        rendered
            .modules
            .iter()
            .find(|module| module.id == id)
            .map(|module| module.script.clone())
            .ok_or_else(|| format!("缺少模块 {}", id.as_str()).into())
    };

    let apt_sh = find(ModuleId::AptSources)?;
    bash_syntax("apt-retry-hardened", &apt_sh)?;
    ensure(
        apt_sh.contains("/etc/apt/apt.conf.d/95xpxe-retries")
            && apt_sh.contains("Acquire::Retries \"5\";")
            && apt_sh.contains("Acquire::http::Timeout \"60\";")
            && apt_sh.contains("Acquire::https::Timeout \"60\";"),
        "写入全局 APT 重试与超时配置",
    )?;
    ensure(
        apt_sh.contains("Acquire::http::Pipeline-Depth \"0\";")
            && apt_sh.contains("Acquire::https::Pipeline-Depth \"0\";"),
        "debian-13-ops 默认禁用 HTTP/HTTPS 流水线",
    )?;
    ensure(
        apt_sh.contains("for _attempt in 1 2 3;"),
        "apt-get update 具备退避重试",
    )?;

    let pkg_sh = find(ModuleId::Packages)?;
    bash_syntax("packages-retry-hardened", &pkg_sh)?;
    ensure(
        pkg_sh.contains(
            "-o Acquire::Retries=5 -o Acquire::http::Timeout=60 -o Acquire::https::Timeout=60",
        ) && pkg_sh.contains("for _attempt in 1 2 3;"),
        "packages 显式带重试超时参数并退避重试",
    )?;

    let docker_sh = find(ModuleId::Docker)?;
    bash_syntax("docker-retry-hardened", &docker_sh)?;
    ensure(
        docker_sh.contains("_xpxe_apt_retry()")
            && docker_sh.contains("--connect-timeout 20 --max-time 60"),
        "docker 模块具备 APT 退避重试与 curl 超时",
    )?;
    Ok(())
}
