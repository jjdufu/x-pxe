// 参考实现：.dropzone（拖放或点击选择）。
import { FileUpload } from "@ark-ui/react/file-upload";
import { Upload } from "lucide-react";
import { useState } from "react";
import { fmtBytes } from "../../lib/format";

const PROMPT = "拖放文件到此处，或点击选择文件";

function rejectReason(file: File, errors: readonly string[], maxBytes?: number, accept?: string): string {
  if (errors.includes("FILE_TOO_LARGE")) {
    return maxBytes === undefined
      ? `文件「${file.name}」超出大小限制`
      : `文件「${file.name}」（${fmtBytes(file.size)}）超出上限 ${fmtBytes(maxBytes)}`;
  }
  if (errors.includes("FILE_INVALID_TYPE")) {
    return accept === undefined
      ? `文件「${file.name}」类型不支持`
      : `文件「${file.name}」类型不支持，仅允许 ${accept}`;
  }
  if (errors.includes("TOO_MANY_FILES")) return "仅允许上传单个文件";
  return `文件「${file.name}」无法上传`;
}

/** 拖放区本身就是按钮（点击或 Enter/Space 打开文件选择），内部不再嵌套按钮。 */
export function FileDrop({ label, accept, maxBytes, onFiles }: { label: string; accept?: string; maxBytes?: number; onFiles: (files: File[]) => void }) {
  const [error, setError] = useState<string | null>(null);
  return (
    <FileUpload.Root
      className="form-field"
      maxFiles={1}
      {...(accept === undefined ? {} : { accept })}
      {...(maxBytes === undefined ? {} : { maxFileSize: maxBytes })}
      onFileAccept={(details) => {
        setError(null);
        onFiles(details.files);
      }}
      onFileReject={(details) => {
        const first = details.files[0];
        if (first !== undefined) setError(rejectReason(first.file, first.errors, maxBytes, accept));
      }}
    >
      <FileUpload.Label className="ui-label">{label}</FileUpload.Label>
      <FileUpload.Dropzone className="dropzone" aria-label={`${label}：${PROMPT}`}>
        <Upload size={18} aria-hidden="true" />
        <div>{PROMPT}</div>
      </FileUpload.Dropzone>
      {error !== null && (
        <div className="ui-error-msg" role="alert">
          {error}
        </div>
      )}
      <FileUpload.ItemGroup className="file-list">
        <FileUpload.Context>
          {(context) =>
            context.acceptedFiles.map((file) => (
              <FileUpload.Item key={file.name} file={file} className="file-item">
                <FileUpload.ItemName />
                <FileUpload.ItemSizeText className="muted-text tabular" />
              </FileUpload.Item>
            ))
          }
        </FileUpload.Context>
      </FileUpload.ItemGroup>
      <FileUpload.HiddenInput />
    </FileUpload.Root>
  );
}
