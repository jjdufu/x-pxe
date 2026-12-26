// 装机配置账户专有表单：root 口令策略 + 可选主用户，整对象替换与 CryptSecret 无损往返。
import { useRef } from "react";
import { Alert } from "../../../../components/ui/feedback";
import { Field, Input } from "../../../../components/ui/field";
import { Segmented } from "../../../../components/ui/tabs";
import { ListInput, TextInput } from "../inputs";
import { PlanSectionCard, SettingList, SettingRow } from "../plan-forms/PlanSection";
import { makeCryptSecret, type CryptSecret } from "../plan-forms/UsersKeysForm";

function asRecord(raw: unknown): Record<string, unknown> {
  return typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
}

function asCryptSecret(raw: unknown): CryptSecret {
  const obj = asRecord(raw);
  return {
    secret_ref: typeof obj.secret_ref === "string" && obj.secret_ref !== "" ? obj.secret_ref : "crypt_hash",
    fingerprint: typeof obj.fingerprint === "string" ? obj.fingerprint : "",
    hash: typeof obj.hash === "string" ? obj.hash : "",
  };
}

function isValidHashPrefix(raw: string): boolean {
  return raw === "" || raw.startsWith("$6$") || raw.startsWith("$y$");
}

interface PrimaryUserState {
  name: string;
  full_name: string;
  hash: CryptSecret;
  groups: string[];
}

function readPrimaryUser(raw: unknown): PrimaryUserState | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  return {
    name: typeof obj.name === "string" ? obj.name : "",
    full_name: typeof obj.full_name === "string" ? obj.full_name : "",
    hash: asCryptSecret(obj.hash),
    groups: Array.isArray(obj.groups) ? obj.groups.map(String) : [],
  };
}

const DEFAULT_PRIMARY_USER: PrimaryUserState = {
  name: "debian",
  full_name: "Debian Admin",
  hash: { secret_ref: "crypt_hash", fingerprint: "", hash: "" },
  groups: ["sudo"],
};

export function ProfileAccountsForm({
  accounts,
  errors,
  onChange,
}: {
  accounts: Record<string, unknown>;
  errors: Record<string, string>;
  onChange: (next: Record<string, unknown>) => void;
}) {
  const rootObj = asRecord(accounts.root);
  const rootMode = rootObj.type === "hash" ? "hash" : "disabled";
  const rootSecret = rootMode === "hash" ? asCryptSecret(rootObj.hash) : null;
  const primary = readPrimaryUser(accounts.primary_user);

  const rootCache = useRef<CryptSecret | null>(rootSecret);
  const primaryCache = useRef<PrimaryUserState | null>(primary);

  const rootPrefixError =
    rootSecret !== null && !isValidHashPrefix(rootSecret.hash)
      ? "仅支持 $6$（sha512crypt）或 $y$（yescrypt）哈希"
      : undefined;
  const rootHashError = rootPrefixError ?? errors["/accounts/root/hash"] ?? errors["/accounts/root"];

  const primaryPrefixError =
    primary !== null && !isValidHashPrefix(primary.hash.hash)
      ? "仅支持 $6$（sha512crypt）或 $y$（yescrypt）哈希"
      : undefined;
  const primaryHashError = primaryPrefixError ?? errors["/accounts/primary_user/hash"];

  const needsSudoPrimary = rootMode === "disabled" && (primary === null || !primary.groups.includes("sudo"));

  const commitPrimary = (next: PrimaryUserState | null) => {
    if (next !== null) primaryCache.current = next;
    onChange({ ...accounts, primary_user: next });
  };

  return (
    <div className="page-stack" data-path="/accounts">
      {needsSudoPrimary && (
        <Alert tone="warn" title="需要 sudo 主用户">
          禁用 root 登录时，必须启用主用户并将其加入 sudo 组。
        </Alert>
      )}

      <PlanSectionCard title="root 账户" dataPath="/accounts/root">
        <div className="page-stack">
          <Segmented
            label="登录策略"
            value={rootMode}
            onChange={(mode) => {
              if (mode === "disabled") {
                if (rootSecret !== null) rootCache.current = rootSecret;
                onChange({ ...accounts, root: { type: "disabled" } });
              } else {
                const restored = rootCache.current ?? { secret_ref: "crypt_hash", fingerprint: "", hash: "" };
                onChange({ ...accounts, root: { type: "hash", hash: restored } });
              }
            }}
            options={[
              { value: "disabled", label: "禁用登录" },
              { value: "hash", label: "启用并设置口令哈希" },
            ]}
          />

          {rootMode === "hash" && rootSecret !== null && (
            <div className="page-stack" data-path="/accounts/root/hash">
              <Field
                label="root 口令哈希"
                required
                error={rootHashError}
                {...(rootSecret.fingerprint !== "" ? { hint: `指纹 ${rootSecret.fingerprint}` } : {})}
              >
                <Input
                  className="mono"
                  placeholder="$6$... 或 $y$..."
                  value={rootSecret.hash}
                  onChange={(event) => {
                    const nextSecret = makeCryptSecret(event.target.value, rootSecret);
                    rootCache.current = nextSecret;
                    onChange({ ...accounts, root: { type: "hash", hash: nextSecret } });
                  }}
                />
              </Field>
              {rootSecret.fingerprint !== "" && rootHashError !== undefined && (
                <span className="mono muted-text">指纹 {rootSecret.fingerprint}</span>
              )}
            </div>
          )}
        </div>
      </PlanSectionCard>

      <PlanSectionCard title="安装期主用户" dataPath="/accounts/primary_user">
        <div className="page-stack">
          <SettingList>
            <SettingRow
              label="创建主用户"
              hint="在 Debian 安装期同步创建非 root 运维账号"
              checked={primary !== null}
              onChange={(checked) => {
                if (!checked) {
                  if (primary !== null) primaryCache.current = primary;
                  commitPrimary(null);
                } else {
                  commitPrimary(primaryCache.current ?? { ...DEFAULT_PRIMARY_USER, groups: [...DEFAULT_PRIMARY_USER.groups] });
                }
              }}
            />
          </SettingList>

          {errors["/accounts/primary_user"] !== undefined && (
            <span className="ui-error-msg" role="alert">
              {errors["/accounts/primary_user"]}
            </span>
          )}

          {primary !== null && (
            <div className="plan-section-sep page-stack">
              <div className="field-grid-3">
                <TextInput
                  label="用户名"
                  path="/accounts/primary_user/name"
                  placeholder="debian"
                  value={primary.name}
                  onChange={(value) => {
                    commitPrimary({ ...primary, name: value });
                  }}
                  error={errors["/accounts/primary_user/name"]}
                />
                <TextInput
                  label="全名"
                  path="/accounts/primary_user/full_name"
                  placeholder="Debian Admin"
                  value={primary.full_name}
                  onChange={(value) => {
                    commitPrimary({ ...primary, full_name: value });
                  }}
                  error={errors["/accounts/primary_user/full_name"]}
                />
                <ListInput
                  label="附加组"
                  path="/accounts/primary_user/groups"
                  value={primary.groups}
                  onChange={(items) => {
                    const deduped = Array.from(new Set(items.filter((item) => item !== "")));
                    commitPrimary({ ...primary, groups: deduped });
                  }}
                  error={errors["/accounts/primary_user/groups"]}
                />
              </div>

              <div className="page-stack" data-path="/accounts/primary_user/hash">
                <Field
                  label="主用户口令哈希"
                  required
                  error={primaryHashError}
                  {...(primary.hash.fingerprint !== "" ? { hint: `指纹 ${primary.hash.fingerprint}` } : {})}
                >
                  <Input
                    className="mono"
                    placeholder="$6$... 或 $y$..."
                    value={primary.hash.hash}
                    onChange={(event) => {
                      const nextSecret = makeCryptSecret(event.target.value, primary.hash);
                      commitPrimary({ ...primary, hash: nextSecret });
                    }}
                  />
                </Field>
                {primary.hash.fingerprint !== "" && primaryHashError !== undefined && (
                  <span className="mono muted-text">指纹 {primary.hash.fingerprint}</span>
                )}
              </div>
            </div>
          )}
        </div>
      </PlanSectionCard>
    </div>
  );
}
