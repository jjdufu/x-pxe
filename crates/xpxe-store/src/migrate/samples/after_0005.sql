-- 0005 之后的样例数据。
INSERT INTO users (username, password_hash, role, created_at) VALUES ('sample5', 'x', 'viewer', '2026-01-01T00:00:00Z');
INSERT INTO config_objects (kind, name, head_version, archived_at)
  VALUES ('profile', 'archived-sample', 0, '2026-01-02T00:00:00Z');
INSERT INTO bootnet_observations (at, mac, arch, user_class, kind, detail)
  VALUES ('2026-01-02T00:00:00Z', '52:54:00:11:22:44', 'x64-uefi', '', 'dhcp_ignore', '{}');
