// 统一密码哈希设置控件：默认提供明文密码+确认密码本地生成 $6$ 哈希（明文不离浏览器），支持切换高级粘贴哈希。
import { Eye, EyeOff } from "lucide-react";
import { useState } from "react";
import { Button } from "../../../components/ui/button";
import { Badge } from "../../../components/ui/feedback";
import { Field, Input, InputGroup } from "../../../components/ui/field";
import { Segmented } from "../../../components/ui/tabs";
import { sha512Crypt } from "../../../lib/sha512crypt";
import { makeCryptSecret, type CryptSecret } from "./plan-forms/UsersKeysForm";

export function isValidCryptPrefix(raw: string): boolean {
  return raw === "" || raw.startsWith("$6$") || raw.startsWith("$y$");
}

export function PasswordHashField({
  label,
  path,
  secret,
  required = false,
  error,
  onChange,
}: {
  label: string;
  path: string;
  secret: CryptSecret;
  required?: boolean;
  error?: string | undefined;
  onChange: (next: CryptSecret) => void;
}) {
  const [mode, setMode] = useState<"password" | "hash">("password");
  const [editing, setEditing] = useState(secret.hash === "");
  const [pwd, setPwd] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPwd, setShowPwd] = useState(false);
  const [localError, setLocalError] = useState<string | undefined>(undefined);

  const hasValidHash = secret.hash !== "" && isValidCryptPrefix(secret.hash);
  const showForm = editing || !hasValidHash;

  const applyPassword = () => {
    if (pwd === "") {
      setLocalError("密码不能为空");
      return;
    }
    if (pwd !== confirm) {
      setLocalError("两次输入密码不一致");
      return;
    }
    const hashed = sha512Crypt(pwd);
    onChange(makeCryptSecret(hashed, secret));
    setPwd("");
    setConfirm("");
    setShowPwd(false);
    setLocalError(undefined);
    setEditing(false);
  };

  return (
    <div className="page-stack" data-path={path}>
      <div className="row-between">
        <span className="ui-label">
          {label}
          {required && (
            <span className="ui-required" aria-hidden="true">
              *
            </span>
          )}
        </span>
        <Segmented
          label={`${label}输入方式`}
          hideLabel
          value={mode}
          onChange={(value) => {
            setMode(value === "hash" ? "hash" : "password");
            setLocalError(undefined);
          }}
          options={[
            { value: "password", label: "设置密码" },
            { value: "hash", label: "粘贴哈希" },
          ]}
        />
      </div>

      {mode === "password" ? (
        !showForm ? (
          <div className="row-between password-status-bar">
            <div className="row-gap">
              <Badge tone="success">已设置密码</Badge>
              {secret.fingerprint !== "" && <span className="mono muted-text">指纹 {secret.fingerprint}</span>}
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setEditing(true);
                setLocalError(undefined);
              }}
            >
              修改密码
            </Button>
          </div>
        ) : (
          <div className="page-stack">
            <div className="field-grid">
              <Field label="新密码" required={required} error={localError ?? error}>
                <InputGroup
                  action={
                    <button
                      type="button"
                      className="input-action-btn"
                      aria-label={showPwd ? "隐藏密码" : "显示密码"}
                      onClick={() => {
                        setShowPwd((prev) => !prev);
                      }}
                    >
                      {showPwd ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
                    </button>
                  }
                >
                  <Input
                    type={showPwd ? "text" : "password"}
                    autoComplete="new-password"
                    placeholder="••••••"
                    value={pwd}
                    onChange={(event) => {
                      setPwd(event.target.value);
                      setLocalError(undefined);
                    }}
                  />
                </InputGroup>
              </Field>
              <Field label="确认密码" required={required}>
                <Input
                  type={showPwd ? "text" : "password"}
                  autoComplete="new-password"
                  placeholder="••••••"
                  value={confirm}
                  onChange={(event) => {
                    setConfirm(event.target.value);
                    setLocalError(undefined);
                  }}
                />
              </Field>
            </div>
            <div className="row-gap">
              <Button size="sm" variant="primary" onClick={applyPassword} disabled={pwd === "" || confirm === ""}>
                应用密码
              </Button>
              {hasValidHash && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setPwd("");
                    setConfirm("");
                    setLocalError(undefined);
                    setEditing(false);
                  }}
                >
                  取消
                </Button>
              )}
            </div>
          </div>
        )
      ) : (
        <div className="page-stack">
          <Field
            label={`${label}哈希`}
            required={required}
            error={error}
            {...(secret.fingerprint !== "" ? { hint: `指纹 ${secret.fingerprint}` } : {})}
          >
            <Input
              className="mono"
              placeholder="$6$... 或 $y$..."
              value={secret.hash}
              onChange={(event) => {
                onChange(makeCryptSecret(event.target.value, secret));
              }}
            />
          </Field>
          {secret.fingerprint !== "" && error !== undefined && <span className="mono muted-text">指纹 {secret.fingerprint}</span>}
        </div>
      )}
    </div>
  );
}
