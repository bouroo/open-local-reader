import { useState } from "react";
import { loadRecentUrls } from "@/services/storage";

interface Props {
  onUrl: (url: string) => void;
  onFiles: (files: File[]) => void;
}

export default function UrlInputBar({ onUrl, onFiles }: Props) {
  const [value, setValue] = useState("");
  const [focused, setFocused] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);

  function submit() {
    const trimmed = value.trim();
    if (!trimmed) return;
    setValue("");
    onUrl(trimmed);
  }

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-wrap items-center gap-2 px-4 py-3">
      <div className="relative min-w-0 flex-1">
        <input
          type="url"
          aria-label="Chapter or page URL"
          placeholder="Paste a novel chapter or manga page URL"
          className="w-full rounded border border-neutral-300 bg-transparent px-3 py-2 text-sm"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onFocus={() => {
            setFocused(true);
            setRecent(loadRecentUrls());
          }}
          onBlur={() => setFocused(false)}
          onKeyDown={(e) => {
            if (e.key === "Enter") submit();
          }}
        />
        {focused && value === "" && recent.length > 0 && (
          <ul className="absolute left-0 top-full z-30 mt-1 max-h-64 w-full overflow-auto rounded border border-neutral-300 bg-white text-sm shadow-lg dark:border-neutral-700 dark:bg-neutral-900">
            {recent.map((u) => (
              <li key={u}>
                <button
                  type="button"
                  className="block w-full truncate px-3 py-1 text-left hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setValue("");
                    setFocused(false);
                    onUrl(u);
                  }}
                >
                  {u}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <button
        type="button"
        className="rounded bg-blue-600 px-4 py-2 text-sm text-white hover:bg-blue-500"
        onClick={submit}
      >
        Translate
      </button>
      <label className="cursor-pointer rounded border border-neutral-300 px-3 py-2 text-sm hover:bg-neutral-100 dark:hover:bg-neutral-800">
        Upload CBZ / images
        <input
          type="file"
          className="hidden"
          accept=".cbz,.zip,.jpg,.jpeg,.png,.webp"
          multiple
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            if (files.length > 0) onFiles(files);
          }}
        />
      </label>
    </div>
  );
}
