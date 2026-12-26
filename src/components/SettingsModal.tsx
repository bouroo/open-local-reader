import { useRef, useState } from "react";
import type { Profile, Settings, SourceLanguage, TargetLanguage } from "@/types";
import { useSettings } from "@/settingsContext";
import { fetchModels } from "@/services/llmClient";
import { errorMessage } from "@/utils/errorMessage";

const SOURCE_LANGUAGES: { value: SourceLanguage; label: string }[] = [
  { value: "auto", label: "Auto-detect" },
  { value: "ja", label: "Japanese" },
  { value: "ko", label: "Korean" },
  { value: "zh", label: "Chinese" },
  { value: "en", label: "English" },
];

const TARGET_LANGUAGES: { value: TargetLanguage; label: string }[] = [
  { value: "th", label: "Thai" },
  { value: "en", label: "English" },
  { value: "ja", label: "Japanese" },
  { value: "ko", label: "Korean" },
  { value: "zh", label: "Chinese" },
  { value: "es", label: "Spanish" },
  { value: "fr", label: "French" },
  { value: "de", label: "German" },
];

interface Props {
  onClose: () => void;
}

export default function SettingsModal({ onClose }: Props) {
  const { settings, update } = useSettings();
  const [draft, setDraft] = useState<Settings>(settings);
  const [models, setModels] = useState<string[]>([]);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [fetching, setFetching] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);

  const active = draft.profiles.find((p) => p.id === draft.activeProfileId) ?? draft.profiles[0];

  function patchProfile(patch: Partial<Profile>) {
    if (!active) return;
    setDraft({
      ...draft,
      profiles: draft.profiles.map((p) => (p.id === active.id ? { ...p, ...patch } : p)),
    });
  }

  function addProfile() {
    const profile: Profile = {
      id: crypto.randomUUID(),
      name: `Profile ${draft.profiles.length + 1}`,
      baseUrl: "https://api.openai.com/v1",
      apiKey: "",
      textModel: "",
      visionModel: "",
    };
    setDraft({ ...draft, profiles: [...draft.profiles, profile], activeProfileId: profile.id });
  }

  function removeProfile() {
    if (!active) return;
    const remaining = draft.profiles.filter((p) => p.id !== active.id);
    setDraft({
      ...draft,
      profiles: remaining,
      activeProfileId: remaining[0]?.id ?? null,
    });
  }

  async function handleFetchModels() {
    if (!active) return;
    setFetching(true);
    setModelsError(null);
    try {
      setModels(await fetchModels(active));
    } catch (err) {
      setModelsError(errorMessage(err));
    } finally {
      setFetching(false);
    }
  }

  function save() {
    update(draft);
    onClose();
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-lg border border-neutral-300 bg-white shadow-xl dark:border-neutral-700 dark:bg-neutral-900">
        <div className="flex items-center justify-between border-b border-neutral-200 px-4 py-3 dark:border-neutral-800">
          <h2 className="text-lg font-semibold">Settings</h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="rounded border border-neutral-300 px-2 py-1 text-xs hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
              onClick={() => bodyRef.current?.scrollTo({ top: 0, behavior: "smooth" })}
            >
              Top
            </button>
            <button
              type="button"
              className="rounded px-2 py-1 text-sm hover:bg-neutral-100 dark:hover:bg-neutral-800"
              onClick={onClose}
            >
              Close
            </button>
          </div>
        </div>

        <div ref={bodyRef} className="flex-1 space-y-5 overflow-auto p-4 text-sm">
          <section>
            <h3 className="mb-2 font-semibold">API profiles</h3>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <select
                aria-label="Active profile"
                className="rounded border border-neutral-300 bg-transparent px-2 py-1 text-sm"
                value={active?.id ?? ""}
                onChange={(e) => setDraft({ ...draft, activeProfileId: e.target.value || null })}
              >
                {draft.profiles.length === 0 && <option value="">No profiles</option>}
                {draft.profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="rounded bg-blue-600 px-3 py-1 text-white hover:bg-blue-500"
                onClick={addProfile}
              >
                Add profile
              </button>
              <button
                type="button"
                className="rounded border border-neutral-300 px-3 py-1 hover:bg-neutral-100 disabled:opacity-40 dark:hover:bg-neutral-800"
                disabled={!active}
                onClick={removeProfile}
              >
                Delete profile
              </button>
            </div>

            {active && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="text-xs opacity-70">Name</span>
                  <input
                    className="mt-1 w-full rounded border border-neutral-300 bg-transparent px-2 py-1 text-sm"
                    value={active.name}
                    onChange={(e) => patchProfile({ name: e.target.value })}
                  />
                </label>
                <label className="block">
                  <span className="text-xs opacity-70">Base URL</span>
                  <input
                    className="mt-1 w-full rounded border border-neutral-300 bg-transparent px-2 py-1 text-sm"
                    value={active.baseUrl}
                    onChange={(e) => patchProfile({ baseUrl: e.target.value })}
                  />
                </label>
                <label className="col-span-full block">
                  <span className="text-xs opacity-70">API Key</span>
                  <input
                    type="password"
                    autoComplete="off"
                    className="mt-1 w-full rounded border border-neutral-300 bg-transparent px-2 py-1 text-sm"
                    value={active.apiKey}
                    onChange={(e) => patchProfile({ apiKey: e.target.value })}
                  />
                </label>
                <label className="block">
                  <span className="text-xs opacity-70">Text translation model</span>
                  <input
                    list="olt-models"
                    className="mt-1 w-full rounded border border-neutral-300 bg-transparent px-2 py-1 text-sm"
                    placeholder="gpt-4o-mini"
                    value={active.textModel}
                    onChange={(e) => patchProfile({ textModel: e.target.value })}
                  />
                </label>
                <label className="block">
                  <span className="text-xs opacity-70">Vision / OCR model</span>
                  <input
                    list="olt-models"
                    className="mt-1 w-full rounded border border-neutral-300 bg-transparent px-2 py-1 text-sm"
                    placeholder="gpt-4o, gemini-2.5-flash"
                    value={active.visionModel}
                    onChange={(e) => patchProfile({ visionModel: e.target.value })}
                  />
                </label>
                <datalist id="olt-models">
                  {models.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
                <div className="col-span-full flex items-center gap-3">
                  <button
                    type="button"
                    className="rounded border border-neutral-300 px-3 py-1 hover:bg-neutral-100 disabled:opacity-40 dark:hover:bg-neutral-800"
                    disabled={fetching}
                    onClick={handleFetchModels}
                  >
                    {fetching ? "Fetching…" : "Fetch models"}
                  </button>
                  {modelsError && <span className="text-xs text-red-600">{modelsError}</span>}
                </div>
              </div>
            )}
            <p className="mt-2 text-xs opacity-70">
              Keys are stored only in this browser and sent only to your Base URL.
            </p>
            <p className="mt-1 text-xs opacity-70">
              The Base URL must be reachable from this page and allow CORS. For local servers on
              localhost/LAN, the browser will ask to allow Local network / Loopback network access —
              accept it. Enable CORS on the server: LM Studio <code>lms server start --cors</code>;
              Ollama <code>OLLAMA_ORIGINS=*</code>.
            </p>
          </section>

          <section className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <h3 className="col-span-full font-semibold">Languages</h3>
            <label className="block">
              <span className="text-xs opacity-70">Source language</span>
              <select
                className="mt-1 w-full rounded border border-neutral-300 bg-transparent px-2 py-1 text-sm"
                value={draft.sourceLanguage}
                onChange={(e) =>
                  setDraft({ ...draft, sourceLanguage: e.target.value as SourceLanguage })
                }
              >
                {SOURCE_LANGUAGES.map((l) => (
                  <option key={l.value} value={l.value}>
                    {l.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-xs opacity-70">Target language</span>
              <select
                className="mt-1 w-full rounded border border-neutral-300 bg-transparent px-2 py-1 text-sm"
                value={draft.targetLanguage}
                onChange={(e) =>
                  setDraft({ ...draft, targetLanguage: e.target.value as TargetLanguage })
                }
              >
                {TARGET_LANGUAGES.map((l) => (
                  <option key={l.value} value={l.value}>
                    {l.label}
                  </option>
                ))}
              </select>
            </label>
          </section>

          <section className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <h3 className="col-span-full font-semibold">Reader</h3>
            <label className="block">
              <span className="text-xs opacity-70">Theme</span>
              <select
                className="mt-1 w-full rounded border border-neutral-300 bg-transparent px-2 py-1 text-sm"
                value={draft.theme}
                onChange={(e) => setDraft({ ...draft, theme: e.target.value as Settings["theme"] })}
              >
                <option value="light">Light</option>
                <option value="sepia">Sepia</option>
                <option value="dark">Dark</option>
              </select>
            </label>
            <label className="block">
              <span className="text-xs opacity-70">Font family</span>
              <select
                className="mt-1 w-full rounded border border-neutral-300 bg-transparent px-2 py-1 text-sm"
                value={draft.fontFamily}
                onChange={(e) => setDraft({ ...draft, fontFamily: e.target.value })}
              >
                <option value="serif">Serif</option>
                <option value="sans">Sans</option>
                <option value="sarabun">Sarabun</option>
              </select>
            </label>
            <label className="block">
              <span className="text-xs opacity-70">Font size: {draft.fontSize}px</span>
              <input
                type="range"
                min={14}
                max={28}
                className="mt-2 w-full"
                value={draft.fontSize}
                onChange={(e) => setDraft({ ...draft, fontSize: Number(e.target.value) })}
              />
            </label>
            <label className="col-span-full block">
              <span className="text-xs opacity-70">Manga URL keywords (comma separated)</span>
              <input
                className="mt-1 w-full rounded border border-neutral-300 bg-transparent px-2 py-1 text-sm"
                placeholder="manga, toon"
                value={draft.mangaUrlKeywords.join(", ")}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    mangaUrlKeywords: e.target.value
                      .split(",")
                      .map((k) => k.trim())
                      .filter(Boolean),
                  })
                }
              />
              <span className="mt-1 block text-xs opacity-70">
                URLs containing one of these words (or an image / archive extension) switch to Manga mode.
              </span>
            </label>
            <label className="block">
              <span className="text-xs opacity-70">Novel view</span>
              <select
                className="mt-1 w-full rounded border border-neutral-300 bg-transparent px-2 py-1 text-sm"
                value={draft.viewMode}
                onChange={(e) =>
                  setDraft({ ...draft, viewMode: e.target.value as Settings["viewMode"] })
                }
              >
                <option value="bilingual">Bilingual</option>
                <option value="translated">Translated only</option>
                <option value="side-by-side">Side by side</option>
              </select>
            </label>
          </section>
        </div>

        <div className="flex justify-end gap-2 border-t border-neutral-200 px-4 py-3 dark:border-neutral-800">
          <button
            type="button"
            className="rounded border border-neutral-300 px-4 py-1 hover:bg-neutral-100 dark:hover:bg-neutral-800"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="rounded bg-blue-600 px-4 py-1 text-white hover:bg-blue-500"
            onClick={save}
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
