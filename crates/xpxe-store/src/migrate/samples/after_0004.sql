-- 0004 之后的样例数据。
INSERT INTO users (username, password_hash, role, created_at) VALUES ('sample4', 'x', 'viewer', '2026-01-01T00:00:00Z');
INSERT INTO dhcp_leases (ip, mac, client_id, hostname, state, issued_at, expires_at)
  VALUES ('192.168.26.201', '52:54:00:11:22:33', NULL, 'pxe-host', 'active', 1700000000, 1700043200);
