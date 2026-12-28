// users_keys 专有表单：全局 Shell/root 公钥/主用户联动、附加用户卡片、UserPassword 三态切换与 CryptSecret 无损往返。
import { Plus, Trash2 } from "lucide-react";
import { useState, useRef } from "react";
import { Button } from "../../../../components/ui/button";
import { Select } from "../../../../components/ui/select";
import { Segmented } from "../../../../components/ui/tabs";
import { LinesInput, ListInput, TextInput } from "../inputs";
import { PasswordHashField } from "../PasswordHashField";
import { PlanSectionCard, SettingList, SettingRow } from "./PlanSection";

export interface CryptSecret {
  secret_ref: string;
  fingerprint: string;
  hash: string;
}

const DEFAULT_SHELL_OPTIONS = [
  { value: "/bin/bash", label: "/bin/bash" },
  { value: "/bin/sh", label: "/bin/sh" },
] as const;

const USER_SHELL_OPTIONS = [
  { value: "/bin/bash", label: "/bin/bash" },
  { value: "/bin/sh", label: "/bin/sh" },
  { value: "/usr/sbin/nologin", label: "/usr/sbin/nologin" },
] as const;

const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

const rotr = (value: number, bits: number): number => (value >>> bits) | (value << (32 - bits));

/** 纯 TS 零依赖 SHA-256 十六进制前 8 位，兼容明文 HTTP 与 jsdom。 */
export function sha256Hex8(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const w15 = w[i - 15] ?? 0;
      const w2 = w[i - 2] ?? 0;
      const s0 = rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3);
      const s1 = rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10);
      w[i] = ((w[i - 16] ?? 0) + s0 + (w[i - 7] ?? 0) + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + (SHA256_K[i] ?? 0) + (w[i] ?? 0)) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }
  return h0.toString(16).padStart(8, "0");
}

/** 生成不与已有用户冲突的合法默认用户名（ops、ops2、ops3…）。 */
export function nextUserName(users: readonly { name?: unknown }[]): string {
  const taken = new Set(users.map((item) => (typeof item.name === "string" ? item.name : "")));
  if (!taken.has("ops")) return "ops";
  let index = 2;
  while (taken.has(`ops${String(index)}`)) {
    index += 1;
  }
  return `ops${String(index)}`;
}

/** 无损构造 CryptSecret：原值未变时直接返回 prev，保留既有 secret_ref 与 fingerprint。 */
export function makeCryptSecret(raw: string, prev?: CryptSecret): CryptSecret {
  if (prev !== undefined && raw === prev.hash) return prev;
  return {
    secret_ref: prev !== undefined && prev.secret_ref !== "" ? prev.secret_ref : "crypt_hash",
    fingerprint: raw === "" ? "" : sha256Hex8(raw),
    hash: raw,
  };
}

function asCryptSecret(raw: unknown): CryptSecret {
  if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    return {
      secret_ref: typeof obj.secret_ref === "string" && obj.secret_ref !== "" ? obj.secret_ref : "crypt_hash",
      fingerprint: typeof obj.fingerprint === "string" ? obj.fingerprint : "",
      hash: typeof obj.hash === "string" ? obj.hash : "",
    };
  }
  return { secret_ref: "crypt_hash", fingerprint: "", hash: "" };
}

function asUserRecord(raw: unknown): Record<string, unknown> {
  return typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
}

function isValidHashPrefix(raw: string): boolean {
  return raw === "" || raw.startsWith("$6$") || raw.startsWith("$y$");
}

export function UsersKeysForm({
  settings,
  onChange,
  errors,
}: {
  settings: Record<string, unknown>;
  onChange: (value: Record<string, unknown>) => void;
  errors: Record<string, string>;
}) {
  const defaultShell = typeof settings.useradd_default_shell === "string" ? settings.useradd_default_shell : "/bin/bash";
  const rootKeys = Array.isArray(settings.root_authorized_keys) ? settings.root_authorized_keys.map(String) : [];
  const syncPrimaryKeys = settings.sync_primary_user_keys !== false;
  const primaryLinger = settings.primary_user_linger !== false;
  const users = Array.isArray(settings.users) ? settings.users.map(asUserRecord) : [];
  const secretCache = useRef<Map<number, CryptSecret>>(new Map());
  const [expandedKeys, setExpandedKeys] = useState<Set<number>>(() => new Set());

  const commitUsers = (nextUsers: Record<string, unknown>[]) => {
    onChange({ ...settings, users: nextUsers });
  };

  const updateUser = (index: number, patch: Record<string, unknown>) => {
    const nextUsers = users.map((item, idx) => (idx === index ? patch : item));
    commitUsers(nextUsers);
  };

  const addUser = () => {
    commitUsers([
      ...users,
      {
        name: nextUserName(users),
        shell: "/bin/bash",
        password: { type: "keep" },
        groups: ["sudo"],
        authorized_keys: [],
        copy_root_keys: true,
        linger: true,
      },
    ]);
  };

  const removeUser = (index: number) => {
    const nextCache = new Map<number, CryptSecret>();
    for (const [key, value] of secretCache.current.entries()) {
      if (key < index) nextCache.set(key, value);
      else if (key > index) nextCache.set(key - 1, value);
    }
    secretCache.current = nextCache;
    setExpandedKeys((prev) => {
      const next = new Set<number>();
      for (const key of prev) {
        if (key < index) next.add(key);
        else if (key > index) next.add(key - 1);
      }
      return next;
    });
    commitUsers(users.filter((_, idx) => idx !== index));
  };

  return (
    <div className="page-stack">
      <PlanSectionCard title="全局设置">
        <div className="page-stack">
          <div className="control-sm" data-path="/modules/users_keys/settings/useradd_default_shell">
            <Select
              label="默认 Shell"
              value={defaultShell}
              options={DEFAULT_SHELL_OPTIONS}
              onChange={(value) => {
                onChange({ ...settings, useradd_default_shell: value });
              }}
              error={errors["/modules/users_keys/settings/useradd_default_shell"]}
            />
          </div>
          <LinesInput
            label="root 公钥"
            path="/modules/users_keys/settings/root_authorized_keys"
            mono
            value={rootKeys}
            onChange={(value) => {
              onChange({ ...settings, root_authorized_keys: value });
            }}
            error={errors["/modules/users_keys/settings/root_authorized_keys"]}
          />
          <div className="plan-section-sep">
            <SettingList>
              <SettingRow
                label="同步 root 公钥到装机主用户"
                dataPath="/modules/users_keys/settings/sync_primary_user_keys"
                checked={syncPrimaryKeys}
                onChange={(checked) => {
                  onChange({ ...settings, sync_primary_user_keys: checked });
                }}
              />
              <SettingRow
                label="装机主用户保持后台会话"
                dataPath="/modules/users_keys/settings/primary_user_linger"
                checked={primaryLinger}
                onChange={(checked) => {
                  onChange({ ...settings, primary_user_linger: checked });
                }}
              />
            </SettingList>
          </div>
        </div>
      </PlanSectionCard>

      <PlanSectionCard
        title="附加用户"
        dataPath="/modules/users_keys/settings/users"
        actions={
          <Button variant="outline" size="sm" onClick={addUser}>
            <Plus size={14} aria-hidden="true" />
            添加用户
          </Button>
        }
      >
        {errors["/modules/users_keys/settings/users"] !== undefined && (
          <span className="ui-error-msg" role="alert">
            {errors["/modules/users_keys/settings/users"]}
          </span>
        )}

        {users.length === 0 ? (
          <p className="muted-text">暂无附加用户</p>
        ) : (
          <div className="page-stack">
            {users.map((user, index) => {
              const name = typeof user.name === "string" ? user.name : "";
              const shell = typeof user.shell === "string" ? user.shell : "/bin/bash";
              const groups = Array.isArray(user.groups) ? user.groups.map(String) : [];
              const keys = Array.isArray(user.authorized_keys) ? user.authorized_keys.map(String) : [];
              const copyRootKeys = user.copy_root_keys !== false;
              const passwordObj =
                typeof user.password === "object" && user.password !== null && !Array.isArray(user.password)
                  ? (user.password as Record<string, unknown>)
                  : { type: "keep" };
              const passwordMode =
                passwordObj.type === "hash" ? "hash" : passwordObj.type === "locked" ? "locked" : "keep";
              const secret = passwordMode === "hash" ? asCryptSecret(passwordObj.hash) : undefined;
              const prefixError =
                secret !== undefined && !isValidHashPrefix(secret.hash)
                  ? "仅支持 $6$（sha512crypt）或 $y$（yescrypt）哈希"
                  : undefined;
              const basePath = `/modules/users_keys/settings/users/${String(index)}`;
              const hashError = prefixError ?? errors[`${basePath}/password/hash`];
              const showExtraKeys = !copyRootKeys || keys.length > 0 || expandedKeys.has(index);

              return (
                <div key={`user-${String(index)}`} className="subcard">
                  <div className="row-between">
                    <strong className="mono">{name !== "" ? name : `用户 ${String(index + 1)}`}</strong>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`移除用户 ${name !== "" ? name : String(index + 1)}`}
                      onClick={() => {
                        removeUser(index);
                      }}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                      移除
                    </Button>
                  </div>

                  <div className="field-grid-3">
                    <TextInput
                      label="用户名"
                      path={`${basePath}/name`}
                      placeholder="ops"
                      value={name}
                      onChange={(value) => {
                        updateUser(index, { ...user, name: value });
                      }}
                      error={errors[`${basePath}/name`]}
                    />
                    <div data-path={`${basePath}/shell`}>
                      <Select
                        label="登录 Shell"
                        value={shell}
                        options={USER_SHELL_OPTIONS}
                        onChange={(value) => {
                          updateUser(index, { ...user, shell: value });
                        }}
                        error={errors[`${basePath}/shell`]}
                      />
                    </div>
                    <ListInput
                      label="附加组"
                      path={`${basePath}/groups`}
                      value={groups}
                      onChange={(items) => {
                        const deduped = Array.from(new Set(items.filter((item) => item !== "")));
                        updateUser(index, { ...user, groups: deduped });
                      }}
                      error={errors[`${basePath}/groups`]}
                    />
                  </div>

                  <div className="plan-section-sep page-stack">
                    <Segmented
                      label="口令策略"
                      value={passwordMode}
                      onChange={(nextMode) => {
                        if (nextMode === "hash") {
                          const restored =
                            secretCache.current.get(index) ??
                            { secret_ref: "crypt_hash", fingerprint: "", hash: "" };
                          updateUser(index, { ...user, password: { type: "hash", hash: restored } });
                        } else {
                          if (secret !== undefined) secretCache.current.set(index, secret);
                          updateUser(index, { ...user, password: { type: nextMode } });
                        }
                      }}
                      options={[
                        { value: "keep", label: "保持原密码" },
                        { value: "locked", label: "禁止密码登录" },
                        { value: "hash", label: "重置密码" },
                      ]}
                    />

                    {passwordMode === "hash" && secret !== undefined && (
                      <PasswordHashField
                        label="用户密码"
                        path={`${basePath}/password/hash`}
                        secret={secret}
                        error={hashError}
                        onChange={(nextSecret) => {
                          secretCache.current.set(index, nextSecret);
                          updateUser(index, {
                            ...user,
                            password: { type: "hash", hash: nextSecret },
                          });
                        }}
                      />
                    )}
                  </div>

                  <div className="plan-section-sep">
                    <SettingList>
                      <SettingRow
                        label="复制 root 公钥"
                        checked={copyRootKeys}
                        onChange={(checked) => {
                          updateUser(index, { ...user, copy_root_keys: checked });
                        }}
                      />
                      <SettingRow
                        label="保持后台会话"
                        checked={user.linger !== false}
                        onChange={(checked) => {
                          updateUser(index, { ...user, linger: checked });
                        }}
                      />
                    </SettingList>
                  </div>

                  {showExtraKeys ? (
                    <LinesInput
                      label={copyRootKeys ? "额外公钥" : "用户公钥"}
                      path={`${basePath}/authorized_keys`}
                      mono
                      value={keys}
                      onChange={(value) => {
                        updateUser(index, { ...user, authorized_keys: value });
                      }}
                      error={errors[`${basePath}/authorized_keys`]}
                    />
                  ) : (
                    <div>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setExpandedKeys((prev) => new Set(prev).add(index));
                        }}
                      >
                        <Plus size={14} aria-hidden="true" />
                        额外公钥
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </PlanSectionCard>
    </div>
  );
}
