-- 原生 DHCP 服务器租约持久化：ip 为主键，容器重启后恢复分配记录。
CREATE TABLE dhcp_leases (
    ip         TEXT    PRIMARY KEY,
    mac        TEXT    NOT NULL,
    client_id  TEXT,
    hostname   TEXT,
    state      TEXT    NOT NULL CHECK (state IN ('active', 'declined')),
    issued_at  INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
) STRICT;

CREATE INDEX idx_dhcp_leases_mac ON dhcp_leases (mac);
CREATE INDEX idx_dhcp_leases_expires ON dhcp_leases (expires_at);
