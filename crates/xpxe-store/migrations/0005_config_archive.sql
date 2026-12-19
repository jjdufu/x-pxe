-- 配置对象软归档支持，并幂等清洗历史观测中的 "null" 字符串污染。
ALTER TABLE config_objects ADD COLUMN archived_at TEXT;

UPDATE bootnet_observations SET arch = '' WHERE arch = 'null';
UPDATE bootnet_observations SET user_class = '' WHERE user_class = 'null';
