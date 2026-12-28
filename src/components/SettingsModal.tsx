import { useEffect, useMemo, useRef, useState } from "react";
import type {
  MangaLayout,
  ModelInfo,
  OverlayStyle,
  Profile,
  Settings,
  SourceLanguage,
  TargetLanguage,
} from "@/types";
import { useSettings } from "@/settingsContext";
import { appConfig } from "@/config";
import FontPicker from "@/components/FontPicker";
import { fetchModels } from "@/services/llmClient";
import { buildCommitSha } from "@/utils/buildInfo";
import { errorMessage } from "@/utils/errorMessage";
import {
  describeModelCapability,
  formatContextLength,
  type ModelCapabilitySummary,
} from "@/utils/modelCapabilities";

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

const PROVIDER_PRESETS = [
  { label: "OpenAI", baseUrl: "https://api.openai.com/v1" },
  { label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1" },
  { label: "Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai" },
  { label: "Ollama", baseUrl: "http://localhost:11434/v1" },
  { label: "LM Studio", baseUrl: "http://localhost:1234/v1" },
];

const API_MODES: { value: NonNullable<Profile["apiMode"]>; label: string }[] = [
  { value: "chat", label: "Chat Completions (/chat/completions)" },
  { value: "responses", label: "Responses (/responses)" },
];

function CapabilityNote({ summary }: { summary: ModelCapabilitySummary }) {
  const tone =
    summary.status === "vision"
      ? { bg: "var(--ok-bg)", border: "var(--ok-border)", text: "var(--ok-text)" }
      : summary.status === "text-only" || summary.status === "unset"
        ? { bg: "var(--warn-bg)", border: "var(--warn-border)", text: "var(--warn-text)" }
        : { bg: "var(--surface-muted)", border: "var(--surface-border)", text: "var(--text-secondary)" };

  return (
    <div
      className="mt-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] leading-relaxed"
      style={{ background: tone.bg, borderColor: tone.border, color: tone.text }}
    >
      <div className="flex flex-wrap items-center gap-1.5 font-medium">
        <span>{summary.badge}</span>
        {summary.contextLabel && (
          <span
            className="rounded px-1.5 py-0.5 text-[10px]"
            style={{ background: "color-mix(in srgb, currentColor 12%, transparent)" }}
          >
            {summary.contextLabel}
          </span>
        )}
        {summary.jsonLabel && (
          <span
            className="rounded px-1.5 py-0.5 text-[10px]"
            style={{ background: "color-mix(in srgb, currentColor 12%, transparent)" }}
          >
            {summary.jsonLabel}
          </span>
        )}
      </div>
      <p className="mt-0.5 opacity-90">{summary.note}</p>
    </div>
  );
}

interface Props {
  onClose: () => void;
}

export default function SettingsModal({ onClose }: Props) {
  const { settings, update } = useSettings();
  const [draft, setDraft] = useState<Settings>(settings);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [fetching, setFetching] = useState(false);
  const [modelFilter, setModelFilter] = useState("");
  const [showBrowser, setShowBrowser] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeBtnRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
      if (opener?.isConnected) opener.focus();
    };
  }, [onClose]);

  const active = draft.profiles.find((p) => p.id === draft.activeProfileId) ?? draft.profiles[0];
  const profileModels: ModelInfo[] = useMemo(() => active?.cachedModels ?? [], [active]);

  const textSummary = useMemo(
    () => (active ? describeModelCapability(active.textModel, profileModels, "text") : null),
    [active, profileModels],
  );
  const visionSummary = useMemo(
    () => (active ? describeModelCapability(active.visionModel, profileModels, "vision") : null),
    [active, profileModels],
  );

  const filteredModels = useMemo(() => {
    const q = modelFilter.trim().toLowerCase();
    if (!q) return profileModels;
    return profileModels.filter((m) => m.id.toLowerCase().includes(q));
  }, [profileModels, modelFilter]);

  function patchProfile(id: string, patch: Partial<Profile>) {
    setDraft((prev) => ({
      ...prev,
      profiles: prev.profiles.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    }));
  }

  function addProfile() {
    const profile: Profile = {
      id: crypto.randomUUID(),
      name: `Profile ${draft.profiles.length + 1}`,
      baseUrl: appConfig.defaultBaseUrl,
      apiKey: "",
      apiMode: "chat",
      textModel: appConfig.defaultTextModel,
      visionModel: appConfig.defaultVisionModel,
      cachedModels: [],
    };
    setModelsError(null);
    setDraft({ ...draft, profiles: [...draft.profiles, profile], activeProfileId: profile.id });
  }

  function removeProfile() {
    if (!active) return;
    const remaining = draft.profiles.filter((p) => p.id !== active.id);
    setModelsError(null);
    setDraft({
      ...draft,
      profiles: remaining,
      activeProfileId: remaining[0]?.id ?? null,
    });
  }

  async function handleFetchModels() {
    if (!active) return;
    const targetProfileId = active.id;
    setFetching(true);
    setModelsError(null);
    try {
      const list = await fetchModels(active);
      // Store models strictly on the profile that was fetched.
      // Never auto-switch textModel or visionModel.
      patchProfile(targetProfileId, { cachedModels: list });
      setShowBrowser(true);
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
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
      onClick={onClose}
    >
      <div
        className="themed-card flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-2xl shadow-2xl sm:max-h-[88dvh] sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between gap-2 border-b px-4 py-3 sm:px-5 sm:py-3.5"
          style={{ borderColor: "var(--surface-border)" }}
        >
          <div className="min-w-0">
            <h2 className="text-base font-semibold tracking-tight sm:text-lg">Settings</h2>
            <p className="hidden text-xs sm:block" style={{ color: "var(--text-secondary)" }}>
              Models are stored per provider profile and never switched automatically.
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              className="themed-btn hidden px-2.5 py-1 text-xs sm:inline-block"
              onClick={() => bodyRef.current?.scrollTo({ top: 0, behavior: "smooth" })}
            >
              Top
            </button>
            <button ref={closeBtnRef} type="button" className="themed-btn px-2.5 py-1 text-xs" onClick={onClose}>
              Close
            </button>
          </div>
        </div>

        <div ref={bodyRef} className="flex-1 space-y-6 overflow-auto overscroll-contain p-4 text-sm sm:p-5">
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold">API profiles</h3>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Active profile"
                  className="themed-input px-2.5 py-1.5 text-sm"
                  value={active?.id ?? ""}
                  onChange={(e) => {
                    setModelsError(null);
                    setModelFilter("");
                    setShowBrowser(false);
                    setDraft({ ...draft, activeProfileId: e.target.value || null });
                  }}
                >
                  {draft.profiles.length === 0 && <option value="">No profiles</option>}
                  {draft.profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <button type="button" className="themed-btn-primary px-3 py-1.5 text-xs" onClick={addProfile}>
                  + Add profile
                </button>
                <button
                  type="button"
                  className="themed-btn px-3 py-1.5 text-xs"
                  disabled={!active}
                  onClick={removeProfile}
                >
                  Delete
                </button>
              </div>
            </div>

            {!active && (
              <div
                className="rounded-xl border border-dashed p-5 text-center text-xs"
                style={{ borderColor: "var(--surface-border)", color: "var(--text-secondary)" }}
              >
                Click <strong>+ Add profile</strong> to configure OpenAI, OpenRouter, Gemini, Ollama, LM Studio, or any OpenAI-compatible provider.
              </div>
            )}

            {active && (
              <div
                className="space-y-4 rounded-xl border p-4"
                style={{ borderColor: "var(--surface-border)", background: "var(--surface-bg)" }}
              >
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block">
                    <span className="text-xs font-medium" style={{ color: "var(--text-secondary)" }}>
                      Profile name
                    </span>
                    <input
                      className="themed-input mt-1 w-full px-2.5 py-1.5 text-sm"
                      value={active.name}
                      onChange={(e) => patchProfile(active.id, { name: e.target.value })}
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs font-medium" style={{ color: "var(--text-secondary)" }}>
                      Base URL
                    </span>
                    <input
                      className="themed-input mt-1 w-full px-2.5 py-1.5 text-sm"
                      value={active.baseUrl}
                      onChange={(e) => patchProfile(active.id, { baseUrl: e.target.value })}
                    />
                  </label>
                  <div className="col-span-full flex flex-wrap items-center gap-1.5">
                    <span className="mr-1 text-[11px]" style={{ color: "var(--text-secondary)" }}>
                      URL presets:
                    </span>
                    {PROVIDER_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        className="themed-btn px-2 py-0.5 text-[11px]"
                        onClick={() => patchProfile(active.id, { baseUrl: preset.baseUrl })}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                  <label className="col-span-full block">
                    <span className="text-xs font-medium" style={{ color: "var(--text-secondary)" }}>
                      API endpoint
                    </span>
                    <select
                      className="themed-input mt-1 w-full px-2.5 py-1.5 text-sm"
                      value={active.apiMode ?? "chat"}
                      onChange={(e) =>
                        patchProfile(active.id, { apiMode: e.target.value as Profile["apiMode"] })
                      }
                    >
                      {API_MODES.map((mode) => (
                        <option key={mode.value} value={mode.value}>
                          {mode.label}
                        </option>
                      ))}
                    </select>
                    <span className="mt-1 block text-[11px]" style={{ color: "var(--text-secondary)" }}>
                      Responses sends <code>store: false</code> (stateless). Keep Chat Completions for local
                      servers and OpenAI-compatible providers that do not implement <code>/responses</code>.
                    </span>
                  </label>
                  <label className="col-span-full block">
                    <span className="text-xs font-medium" style={{ color: "var(--text-secondary)" }}>
                      API Key
                    </span>
                    <input
                      type="password"
                      autoComplete="off"
                      placeholder="Optional for local servers (Ollama / LM Studio)"
                      className="themed-input mt-1 w-full px-2.5 py-1.5 text-sm"
                      value={active.apiKey}
                      onChange={(e) => patchProfile(active.id, { apiKey: e.target.value })}
                    />
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    className="themed-btn px-3 py-1.5 text-xs font-medium"
                    disabled={fetching || !active.baseUrl.trim()}
                    onClick={handleFetchModels}
                  >
                    {fetching ? "Fetching models…" : "Fetch models for this profile"}
                  </button>
                  {profileModels.length > 0 && (
                    <button
                      type="button"
                      className="themed-btn px-2.5 py-1.5 text-xs"
                      onClick={() => setShowBrowser((v) => !v)}
                    >
                      {showBrowser ? "Hide" : "Browse"} {profileModels.length} models
                    </button>
                  )}
                  {modelsError && (
                    <span className="text-xs" style={{ color: "var(--danger-text)" }}>
                      {modelsError}
                    </span>
                  )}
                </div>

                {showBrowser && profileModels.length > 0 && (
                  <div
                    className="space-y-2 rounded-lg border p-2.5"
                    style={{ borderColor: "var(--surface-border)", background: "var(--surface-card)" }}
                  >
                    <input
                      className="themed-input w-full px-2.5 py-1 text-xs"
                      placeholder="Filter fetched models…"
                      value={modelFilter}
                      onChange={(e) => setModelFilter(e.target.value)}
                    />
                    <div className="max-h-48 space-y-1 overflow-auto pr-1">
                      {filteredModels.map((m) => {
                        const ctx = formatContextLength(m.contextLength);
                        const isText = active.textModel === m.id;
                        const isVision = active.visionModel === m.id;
                        return (
                          <div
                            key={m.id}
                            className="flex flex-col gap-1.5 rounded-md border px-2.5 py-2 text-xs sm:flex-row sm:items-center sm:gap-2 sm:px-2 sm:py-1"
                            style={{ borderColor: "var(--surface-border)" }}
                          >
                            <span className="min-w-0 flex-1 break-all font-mono text-[11px] sm:truncate sm:break-normal">{m.id}</span>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {m.supportsVision === true && (
                                <span
                                  className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                                  style={{ background: "var(--ok-bg)", color: "var(--ok-text)" }}
                                >
                                  Vision{m.visionSource === "heuristic" ? "?" : ""}
                                </span>
                              )}
                              {m.supportsVision === false && (
                                <span
                                  className="rounded px-1.5 py-0.5 text-[10px]"
                                  style={{ background: "var(--surface-muted)", color: "var(--text-secondary)" }}
                                >
                                  Text
                                </span>
                              )}
                              {ctx && (
                                <span className="text-[10px]" style={{ color: "var(--text-secondary)" }}>
                                  {ctx}
                                </span>
                              )}
                              <button
                                type="button"
                                className={isText ? "themed-btn-primary px-2 py-0.5 text-[10px]" : "themed-btn px-2 py-0.5 text-[10px]"}
                                onClick={() => patchProfile(active.id, { textModel: m.id })}
                              >
                                {isText ? "Text ✓" : "Set Text"}
                              </button>
                              <button
                                type="button"
                                className={isVision ? "themed-btn-primary px-2 py-0.5 text-[10px]" : "themed-btn px-2 py-0.5 text-[10px]"}
                                onClick={() => patchProfile(active.id, { visionModel: m.id })}
                              >
                                {isVision ? "Vision ✓" : "Set Vision"}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                      {filteredModels.length === 0 && (
                        <p className="py-2 text-center text-xs" style={{ color: "var(--text-secondary)" }}>
                          No models match "{modelFilter}".
                        </p>
                      )}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="block">
                      <span className="text-xs font-medium" style={{ color: "var(--text-secondary)" }}>
                        Text translation model
                      </span>
                      <input
                        list={`olt-models-${active.id}`}
                        className="themed-input mt-1 w-full px-2.5 py-1.5 font-mono text-xs"
                        placeholder="e.g. gpt-4o-mini, deepseek-chat"
                        value={active.textModel}
                        onChange={(e) => patchProfile(active.id, { textModel: e.target.value })}
                      />
                    </label>
                    {textSummary && <CapabilityNote summary={textSummary} />}
                  </div>

                  <div>
                    <label className="block">
                      <span className="flex items-center justify-between text-xs font-medium" style={{ color: "var(--text-secondary)" }}>
                        <span>Vision / OCR model</span>
                        {active.textModel && active.visionModel !== active.textModel && (
                          <button
                            type="button"
                            className="text-[11px] underline hover:opacity-80"
                            style={{ color: "var(--accent)" }}
                            onClick={() => patchProfile(active.id, { visionModel: active.textModel })}
                          >
                            Copy text model
                          </button>
                        )}
                      </span>
                      <input
                        list={`olt-models-${active.id}`}
                        className="themed-input mt-1 w-full px-2.5 py-1.5 font-mono text-xs"
                        placeholder="e.g. gpt-4o, gemini-2.5-flash, qwen2.5-vl"
                        value={active.visionModel}
                        onChange={(e) => patchProfile(active.id, { visionModel: e.target.value })}
                      />
                    </label>
                    {visionSummary && <CapabilityNote summary={visionSummary} />}
                  </div>

                  <datalist id={`olt-models-${active.id}`}>
                    {profileModels.map((m) => (
                      <option key={m.id} value={m.id} />
                    ))}
                  </datalist>
                </div>

                <label className="block">
                  <span className="text-xs font-medium" style={{ color: "var(--text-secondary)" }}>
                    Model capability note (optional)
                  </span>
                  <textarea
                    rows={2}
                    className="themed-input mt-1 w-full px-2.5 py-1.5 text-xs"
                    placeholder="Notes for this provider's models (e.g. vision support, JSON quirks, Thai quality, max concurrency)…"
                    value={active.modelNote ?? ""}
                    onChange={(e) => patchProfile(active.id, { modelNote: e.target.value })}
                  />
                </label>
              </div>
            )}

            <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-secondary)" }}>
              Keys stay only in this browser and are sent only to your Base URL. Local servers
              (LM Studio: <code>lms server start --cors</code>; Ollama: <code>OLLAMA_ORIGINS=*</code>)
              require allowing Local / Loopback network access when prompted.
            </p>
          </section>

          <section className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <h3 className="col-span-full font-semibold">Languages</h3>
            <label className="block">
              <span className="text-xs" style={{ color: "var(--text-secondary)" }}>Source language</span>
              <select
                className="themed-input mt-1 w-full px-2.5 py-1.5 text-sm"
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
              <span className="text-xs" style={{ color: "var(--text-secondary)" }}>Target language</span>
              <select
                className="themed-input mt-1 w-full px-2.5 py-1.5 text-sm"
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
            <label
              className="col-span-full flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-xs"
              style={{ borderColor: "var(--surface-border)", background: "var(--surface-bg)" }}
            >
              <input
                type="checkbox"
                className="mt-0.5"
                checked={draft.autoTranslate}
                onChange={(e) => setDraft({ ...draft, autoTranslate: e.target.checked })}
              />
              <span>
                <span className="font-medium">Auto-translate on load</span>
                <span className="mt-0.5 block text-[11px]" style={{ color: "var(--text-secondary)" }}>
                  Start translating chapters and manga pages automatically after they load. Turn off to wait until
                  you click Translate.
                </span>
              </span>
            </label>
          </section>

          <section className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <h3 className="col-span-full font-semibold">Manga & Throughput</h3>
            <label className="block">
              <span className="text-xs" style={{ color: "var(--text-secondary)" }}>
                Parallel requests: {draft.concurrency}
              </span>
              <input
                type="range"
                min={1}
                max={4}
                className="mt-2 w-full"
                value={draft.concurrency}
                onChange={(e) => setDraft({ ...draft, concurrency: Number(e.target.value) })}
              />
              <span className="mt-0.5 block text-[11px]" style={{ color: "var(--text-secondary)" }}>
                Use 1 for local GPUs (Ollama/LM Studio); 2–4 for cloud APIs.
              </span>
            </label>
            <label className="block">
              <span className="text-xs" style={{ color: "var(--text-secondary)" }}>
                Vision max image size
              </span>
              <select
                className="themed-input mt-1 w-full px-2.5 py-1.5 text-sm"
                value={draft.visionMaxDimension}
                onChange={(e) => setDraft({ ...draft, visionMaxDimension: Number(e.target.value) })}
              >
                <option value={1200}>1200px (fastest, smallest payload)</option>
                <option value={1600}>1600px (recommended balance)</option>
                <option value={2048}>2048px (high detail)</option>
                <option value={0}>Original size (largest payload)</option>
              </select>
            </label>
            <label className="block">
              <span className="text-xs" style={{ color: "var(--text-secondary)" }}>
                Manga layout
              </span>
              <select
                className="themed-input mt-1 w-full px-2.5 py-1.5 text-sm"
                value={draft.mangaLayout}
                onChange={(e) => setDraft({ ...draft, mangaLayout: e.target.value as MangaLayout })}
              >
                <option value="webtoon">Seamless webtoon (lazy vertical strips)</option>
                <option value="paged">Paged (lazy with page headers)</option>
                <option value="single">Single page (swipe / tap / lowest memory)</option>
              </select>
            </label>
            <label className="block">
              <span className="text-xs" style={{ color: "var(--text-secondary)" }}>
                Single-page direction
              </span>
              <select
                className="themed-input mt-1 w-full px-2.5 py-1.5 text-sm"
                value={draft.readingDirection}
                onChange={(e) =>
                  setDraft({ ...draft, readingDirection: e.target.value as Settings["readingDirection"] })
                }
              >
                <option value="ltr">Left to right (webtoon / manhwa)</option>
                <option value="rtl">Right to left (manga)</option>
              </select>
            </label>
            <label className="block">
              <span className="text-xs" style={{ color: "var(--text-secondary)" }}>
                Overlay style
              </span>
              <select
                className="themed-input mt-1 w-full px-2.5 py-1.5 text-sm"
                value={draft.overlayStyle}
                onChange={(e) => setDraft({ ...draft, overlayStyle: e.target.value as OverlayStyle })}
              >
                <option value="clean">Clean (matched fill / gradient)</option>
                <option value="subtle">Subtle (translucent + outlined text)</option>
                <option value="original">Original artwork</option>
              </select>
            </label>
            <label className="block">
              <span className="text-xs" style={{ color: "var(--text-secondary)" }}>
                Overlay text scale: {Math.round(draft.overlayFontScale * 100)}%
              </span>
              <input
                type="range"
                min={0.85}
                max={1.5}
                step={0.05}
                className="mt-2 w-full"
                value={draft.overlayFontScale}
                onChange={(e) => setDraft({ ...draft, overlayFontScale: Number(e.target.value) })}
              />
              <span className="mt-0.5 block text-[11px]" style={{ color: "var(--text-secondary)" }}>
                Boost for larger, easier-to-read bubbles on mobile screens.
              </span>
            </label>
            <label
              className="col-span-full flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-xs"
              style={{ borderColor: "var(--surface-border)", background: "var(--surface-bg)" }}
            >
              <input
                type="checkbox"
                className="mt-0.5"
                checked={draft.lowMemoryMode}
                onChange={(e) => setDraft({ ...draft, lowMemoryMode: e.target.checked })}
              />
              <span>
                <span className="font-medium">Low memory mode (recommended for mobile / older devices)</span>
                <span className="mt-0.5 block text-[11px]" style={{ color: "var(--text-secondary)" }}>
                  Tightens lazy canvas buffer (450px), caps canvas size at 1024×2048, caps vision uploads at 1200px,
                  loads and translates pages sequentially (concurrency 1), and disables neighbor prefetching in Single mode.
                </span>
              </span>
            </label>
            <label className="col-span-full block">
              <span className="text-xs" style={{ color: "var(--text-secondary)" }}>
                Manga URL keywords (comma separated)
              </span>
              <input
                className="themed-input mt-1 w-full px-2.5 py-1.5 text-sm"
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
              <span className="mt-1 block text-[11px]" style={{ color: "var(--text-secondary)" }}>
                URLs matching these words (or pages using <code>ts_reader</code>) switch to Manga mode automatically.
              </span>
            </label>
          </section>

          <section className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <h3 className="col-span-full font-semibold">Reader Appearance</h3>
            <label className="block">
              <span className="text-xs" style={{ color: "var(--text-secondary)" }}>Theme</span>
              <select
                className="themed-input mt-1 w-full px-2.5 py-1.5 text-sm"
                value={draft.theme}
                onChange={(e) => setDraft({ ...draft, theme: e.target.value as Settings["theme"] })}
              >
                <option value="light">Light</option>
                <option value="sepia">Sepia</option>
                <option value="dark">Dark</option>
              </select>
            </label>
            <label className="block">
              <span className="text-xs" style={{ color: "var(--text-secondary)" }}>Novel view</span>
              <select
                className="themed-input mt-1 w-full px-2.5 py-1.5 text-sm"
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
            <div className="col-span-full block">
              <span className="text-xs" style={{ color: "var(--text-secondary)" }}>Font family</span>
              <FontPicker
                value={draft.fontFamily}
                onChange={(fontFamily) => setDraft({ ...draft, fontFamily })}
              />
            </div>
            <label className="col-span-full block">
              <span className="text-xs" style={{ color: "var(--text-secondary)" }}>
                Novel font size: {draft.fontSize}px
              </span>
              <input
                type="range"
                min={14}
                max={28}
                className="mt-1.5 w-full"
                value={draft.fontSize}
                onChange={(e) => setDraft({ ...draft, fontSize: Number(e.target.value) })}
              />
            </label>
          </section>
        </div>

        <div
          className="flex flex-wrap items-center justify-between gap-2 border-t px-4 pt-3 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:px-5 sm:py-3.5"
          style={{ borderColor: "var(--surface-border)" }}
        >
          <span
            className="font-mono text-[11px]"
            style={{ color: "var(--text-secondary)" }}
            title="Current build commit"
          >
            Build {buildCommitSha}
          </span>
          <div className="flex gap-2">
            <button type="button" className="themed-btn px-4 py-1.5 text-sm" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="themed-btn-primary px-4 py-1.5 text-sm" onClick={save}>
              Save settings
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
