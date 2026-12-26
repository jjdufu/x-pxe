// 装机配置附加 APT 仓库专有表单：结构化编辑 URL、Suite、组件与 OpenPGP 公钥。
import { Plus, Trash2 } from "lucide-react";
import { Button } from "../../../../components/ui/button";
import { Checkbox } from "../../../../components/ui/controls";
import { Field, Input, Textarea } from "../../../../components/ui/field";
import { enumLabel } from "../plan-labels";
import { PlanSectionCard } from "../plan-forms/PlanSection";

const COMPONENTS = ["main", "contrib", "non_free", "non_free_firmware"] as const;

function asRecord(raw: unknown): Record<string, unknown> {
  return typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
}

export function ProfileExtraReposForm({
  repos,
  errors,
  onChange,
}: {
  repos: readonly Record<string, unknown>[];
  errors: Record<string, string>;
  onChange: (next: Record<string, unknown>[]) => void;
}) {
  const updateRepo = (index: number, nextRepo: Record<string, unknown>) => {
    onChange(repos.map((item, at) => (at === index ? nextRepo : item)));
  };

  return (
    <PlanSectionCard
      title="附加 APT 仓库"
      dataPath="/extra_repos"
      actions={
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            onChange([
              ...repos,
              {
                url: "",
                suite: "trixie",
                components: { items: ["main"] },
                key: "",
              },
            ]);
          }}
        >
          <Plus size={14} aria-hidden="true" />
          添加仓库
        </Button>
      }
    >
      {repos.length === 0 ? (
        <p className="muted-text">暂无附加仓库</p>
      ) : (
        <div className="page-stack">
          {repos.map((repo, index) => {
            const url = typeof repo.url === "string" ? repo.url : "";
            const suite = typeof repo.suite === "string" ? repo.suite : "";
            const compObj = asRecord(repo.components);
            const items = Array.isArray(compObj.items) ? compObj.items.map(String) : ["main"];
            const key = typeof repo.key === "string" ? repo.key : "";
            const basePath = `/extra_repos/${String(index)}`;

            return (
              <div key={`repo-${String(index)}`} className="subcard">
                <div className="row-between">
                  <span className="muted-text tabular">仓库 #{index + 1}</span>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`移除仓库 ${String(index + 1)}`}
                    onClick={() => {
                      onChange(repos.filter((_, at) => at !== index));
                    }}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                    移除
                  </Button>
                </div>

                <div className="field-grid">
                  <div data-path={`${basePath}/url`}>
                    <Field label="仓库地址" required hint="完整 HTTP/HTTPS 仓库地址" error={errors[`${basePath}/url`]}>
                      <Input
                        className="mono"
                        value={url}
                        onChange={(event) => {
                          updateRepo(index, { ...repo, url: event.target.value });
                        }}
                      />
                    </Field>
                  </div>
                  <div data-path={`${basePath}/suite`}>
                    <Field label="发行套件" required error={errors[`${basePath}/suite`]}>
                      <Input
                        placeholder="trixie"
                        value={suite}
                        onChange={(event) => {
                          updateRepo(index, { ...repo, suite: event.target.value });
                        }}
                      />
                    </Field>
                  </div>
                </div>

                <div className="page-stack" data-path={`${basePath}/components/items`}>
                  <span className="ui-label">仓库组件</span>
                  <div className="plan-check-group">
                    {COMPONENTS.map((comp) => (
                      <Checkbox
                        key={comp}
                        label={enumLabel(comp)}
                        checked={items.includes(comp)}
                        onChange={(checked) => {
                          const nextItems = checked
                            ? COMPONENTS.filter((name) => name === comp || items.includes(name))
                            : items.filter((name) => name !== comp);
                          updateRepo(index, { ...repo, components: { items: nextItems } });
                        }}
                      />
                    ))}
                  </div>
                </div>

                <div data-path={`${basePath}/key`}>
                  <Field label="OpenPGP 公钥" required hint="ASCII-armored PGP 公钥块" error={errors[`${basePath}/key`]}>
                    <Textarea
                      className="mono"
                      rows={4}
                      placeholder="-----BEGIN PGP PUBLIC KEY BLOCK-----"
                      value={key}
                      onChange={(event) => {
                        updateRepo(index, { ...repo, key: event.target.value });
                      }}
                    />
                  </Field>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </PlanSectionCard>
  );
}
