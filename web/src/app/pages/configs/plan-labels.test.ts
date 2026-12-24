import { describe, expect, it } from "vitest";
import { enumLabel, fieldLabel } from "./plan-labels";

describe("plan-labels 路径消歧与字典映射", () => {
  it("消歧全部 5 组同名撞键字段", () => {
    // security × 3
    expect(fieldLabel("security", "/modules/apt_sources/settings/fallback/security")).toBe("安全更新源");
    expect(fieldLabel("security", "/modules/packages/settings/groups/security")).toBe("安全加固");
    expect(fieldLabel("security", "/modules/sysctl/settings/params/security")).toBe("内核安全");

    // extra × 2
    expect(fieldLabel("extra", "/modules/packages/settings/extra")).toBe("额外安装");
    expect(fieldLabel("extra", "/modules/sysctl/settings/extra")).toBe("附加内核参数");

    // groups × 3
    expect(fieldLabel("groups", "/modules/packages/settings/groups")).toBe("软件分组");
    expect(fieldLabel("groups", "/modules/users_keys/settings/users/0/groups")).toBe("附加组");
    expect(fieldLabel("groups", "/modules/users_keys/settings/users/12/groups")).toBe("附加组");
    expect(fieldLabel("groups", "/modules/sudoers/settings/nopasswd_alias/groups")).toBe("适用用户组");

    // key × 2
    expect(fieldLabel("key", "/modules/shell_profile/settings/ssh_agent/key")).toBe("私钥相对路径");
    expect(fieldLabel("key", "/modules/sysctl/settings/extra/0/key")).toBe("参数键");

    // name × 3
    expect(fieldLabel("name", "/modules/sudoers/settings/nopasswd_alias/name")).toBe("别名名称");
    expect(fieldLabel("name", "/modules/custom_snippet/settings/snippets/3/name")).toBe("片段名称");
    expect(fieldLabel("name", "/modules/users_keys/settings/users/1/name")).toBe("用户名");
  });

  it("映射 clear_motd 与枚举值", () => {
    expect(fieldLabel("clear_motd", "/modules/motd/settings/clear_motd")).toBe("清空 /etc/motd");
    expect(fieldLabel("unknown_key", "/modules/other/settings/unknown_key")).toBe("unknown_key");
    expect(enumLabel("deb13_init_scripts")).toBe("默认调优");
    expect(enumLabel("web_server")).toBe("Web 服务器");
    expect(enumLabel("minimal")).toBe("最小调优");
    expect(enumLabel("system_default")).toBe("系统默认");
    expect(enumLabel("bbr")).toBe("BBR + fq");
    expect(enumLabel("cubic")).toBe("CUBIC + fq_codel");
    expect(enumLabel("daily")).toBe("每天");
    expect(enumLabel("weekly")).toBe("每周");
    expect(enumLabel("monthly")).toBe("每月");
    expect(enumLabel("unlimited")).toBe("不限制");
    expect(enumLabel("count")).toBe("固定值");
    expect(enumLabel("timesyncd")).toBe("systemd-timesyncd");
    expect(enumLabel("chrony")).toBe("chrony");
    expect(enumLabel("unmapped_enum")).toBe("unmapped_enum");
  });
});
