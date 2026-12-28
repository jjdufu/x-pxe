// 装机配置钩子专有表单：分区前脚本、装机后脚本与 Debian 附加 preseed 指令。
import { Field, Textarea } from "../../../../components/ui/field";
import { PlanSectionCard } from "../plan-forms/PlanSection";

function hookText(hooks: Record<string, unknown>, key: string): string {
  const value = hooks[key];
  return typeof value === "string" ? value : "";
}

export function ProfileHooksForm({
  hooks,
  isUbuntu,
  errors,
  onChange,
}: {
  hooks: Record<string, unknown>;
  isUbuntu: boolean;
  errors: Record<string, string>;
  onChange: (next: Record<string, unknown>) => void;
}) {
  const prePartition = hookText(hooks, "pre_partition");
  const postInstall = hookText(hooks, "post_install");
  const extraPreseed = hookText(hooks, "extra_preseed");

  const update = (patch: Partial<{ pre_partition: string; post_install: string; extra_preseed: string }>) => {
    onChange({
      pre_partition: patch.pre_partition ?? prePartition,
      post_install: patch.post_install ?? postInstall,
      extra_preseed: patch.extra_preseed ?? extraPreseed,
    });
  };

  return (
    <PlanSectionCard title="装机钩子" dataPath="/hooks">
      <div className="page-stack">
        <div data-path="/hooks/pre_partition">
          <Field
            label="分区前脚本"
            hint={`选盘后注入 ${isUbuntu ? "ubuntu-early.sh" : "partman-early.sh"}，可用 $disk`}
            error={errors["/hooks/pre_partition"]}
          >
            <Textarea
              className="mono"
              rows={Math.max(3, Math.min(12, prePartition.split("\n").length + 1))}
              placeholder='wipefs -a "$disk"'
              value={prePartition}
              onChange={(event) => {
                update({ pre_partition: event.target.value });
              }}
            />
          </Field>
        </div>

        <div data-path="/hooks/post_install">
          <Field
            label="装机后脚本"
            hint={`收尾前注入 late.sh，可用 ${isUbuntu ? "curtin in-target --target=/target --" : "in-target"}`}
            error={errors["/hooks/post_install"]}
          >
            <Textarea
              className="mono"
              rows={Math.max(3, Math.min(12, postInstall.split("\n").length + 1))}
              placeholder={isUbuntu ? "curtin in-target --target=/target -- touch /etc/xpxe-done" : "in-target touch /etc/xpxe-done"}
              value={postInstall}
              onChange={(event) => {
                update({ post_install: event.target.value });
              }}
            />
          </Field>
        </div>

        {!isUbuntu && (
          <div data-path="/hooks/extra_preseed">
            <Field
              label="附加 preseed 指令"
              hint="追加到 preseed.cfg 末尾（保留内置钩子）"
              error={errors["/hooks/extra_preseed"]}
            >
              <Textarea
                className="mono"
                rows={Math.max(3, Math.min(12, extraPreseed.split("\n").length + 1))}
                placeholder="d-i base-installer/install-recommends boolean false"
                value={extraPreseed}
                onChange={(event) => {
                  update({ extra_preseed: event.target.value });
                }}
              />
            </Field>
          </div>
        )}
      </div>
    </PlanSectionCard>
  );
}
