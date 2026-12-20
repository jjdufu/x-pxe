//! 命令行解析测试。

use std::path::PathBuf;

use xpxe_test_support::{TestResult, ensure, ensure_eq};

use super::{Command, parse};

/// 把字面量转为参数列表。
fn args(words: &[&str]) -> Vec<String> {
    words.iter().map(|word| (*word).to_owned()).collect()
}

/// 子命令解析。
///
/// # Errors
///
/// 断言失败时返回错误。
#[test]
fn parses_subcommands() -> TestResult {
    ensure_eq(&parse(&args(&["serve"])), &Ok(Command::Serve), "serve")?;
    ensure_eq(
        &parse(&args(&[
            "rotate-master-key",
            "--old-file",
            "/a",
            "--new-file",
            "/b",
        ])),
        &Ok(Command::Rotate {
            old: PathBuf::from("/a"),
            new: PathBuf::from("/b"),
        }),
        "rotate",
    )?;
    ensure_eq(
        &parse(&args(&["backup", "--out", "/x.db"])),
        &Ok(Command::Backup {
            out: PathBuf::from("/x.db"),
        }),
        "backup",
    )?;
    ensure(parse(&args(&["backup"])).is_err(), "backup 缺 --out")?;
    ensure(parse(&args(&["bogus"])).is_err(), "未知子命令")?;
    Ok(())
}

/// 版本行包含包名、版本与构建信息字段。
///
/// # Errors
///
/// 断言失败时返回错误。
#[test]
fn version_line_has_build_fields() -> TestResult {
    let line = super::version_line();
    ensure(line.starts_with("xpxe-control "), "包名")?;
    ensure(line.contains("commit "), "提交")?;
    ensure(line.contains("built "), "构建时间")?;
    Ok(())
}
