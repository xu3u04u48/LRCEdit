export interface Format {
  encoding: 'utf-8' | 'utf-16le' | 'utf-16be';
  bom: boolean;
}

export type UpdateStatus =
  | { status: 'idle' | 'checking' | 'current' }
  | { status: 'error'; message: string }
  | { status: 'available'; latest: string; canDownload: boolean; notes: string; message?: string }
  | { status: 'downloading'; latest: string; percent: number }
  | { status: 'ready' | 'installing'; latest: string; message?: string };

export interface FileInfo {
  id: string;
  name: string;
  path: string;
  format: Format;
}

export interface DesktopPrompt {
  id: string;
  title: string;
  message: string;
  buttons: string[];
  defaultId: number;
  cancelId: number;
  dangerId?: number;
  filename?: string;
  error?: string;
}

export interface AudioMetadata { title?: string; artist?: string; album?: string }

export interface AudioFile {
  name: string;
  url: string;
  metadata?: AudioMetadata;
  cover?: string | null;
  warning?: string;
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

export type RecognitionDevice = 'gpu' | 'cpu';
export interface RecognitionSetup { requestId: string; device: RecognitionDevice; replace?: boolean }
export interface RecognitionRequest extends RecognitionSetup {
  audioUrl: string; language: string; lyrics: { id: string; text: string }[];
}
export interface LyricTiming { id: string; text: string; start: number | null; confidence: number; estimated?: boolean; beatAssisted?: boolean; repaired?: boolean }
export interface RecognitionResult { audioUrl: string; language: string; matches: LyricTiming[]; bpm?: number; diagnostic?: string }
export interface RecognitionProgress { requestId: string; stage: string; message: string; percent: number | null }
export interface RecognitionStatus {
  folder: string;
  ffmpegAvailable: boolean;
  ffmpegDownloadSize?: number;
  model: { label: string; file: string; size: number; installed: boolean };
  profile: { label: string; description: string };
  engines: { id: RecognitionDevice; label: string; size: number; installed: boolean }[];
}

export type TranslationMode = 'bilingual' | 'replace';
export type TranslationModel = 'qwen-4b' | 'qwen-8b' | 'qwen-14b' | 'gemma-4-12b' | 'qwen4-35b';
export type TranslationProfile = 'standard' | 'lyrics';
export interface TranslationSetup { requestId: string; device: RecognitionDevice; model?: TranslationModel; replace?: boolean; importWeights?: boolean }
export interface TranslationRequest extends TranslationSetup {
  target: string; profile?: TranslationProfile; thinking?: boolean; lines: { id: string; text: string; breakBefore?: boolean }[];
}
export interface TranslationLine { id: string; text: string; translation: string }
export interface TranslationResult { target: string; model: TranslationModel; profile: TranslationProfile; lines: TranslationLine[] }
export interface TranslationProgress extends RecognitionProgress {
  elapsedMs?: number;
  stageElapsedMs?: number;
  processRunning?: boolean;
  hasOutput?: boolean;
  outputIdleMs?: number;
  modelLoadMs?: number;
  ram?: { usedBytes: number; totalBytes: number };
  generation?: {
    active: boolean; tokensPerSecond: number | null; generatedTokens: number;
    averageTokensPerSecond: number | null; totalGeneratedTokens: number; ageMs: number;
    promptTokensPerSecond?: number | null;
  };
  gpu?: {
    status: 'loading' | 'ok' | 'unavailable' | 'cpu'; ageMs: number;
    devices: { index: number; name: string; utilization: number | null; memoryUsedMiB: number | null; memoryTotalMiB: number | null }[];
  };
}
export interface TranslationStatus {
  folder: string;
  wholeSongSupported: boolean;
  liveProgressSupported: boolean;
  sessionSupported: boolean;
  metricsSupported: boolean;
  models: { id: TranslationModel; label: string; file: string; size: number; installed: boolean; source: string; release: string;
    engineLabel?: string; thinking: boolean; note?: string; downloadSize?: number }[];
  profiles: { id: TranslationProfile; label: string; description: string }[];
  engineSets: Record<string, { id: RecognitionDevice; label: string; size: number; installed: boolean }[]>;
}

export interface GeminiStatus { model: string; modelSelectionSupported: boolean; keyConfigured: boolean; singleRequestSupported: boolean; browserKeySupported: boolean; promptSupported: boolean }
export interface SavedTranslation { index: number; raw: string; translation: { source: string; text: string; target: string } }
export interface SavedTimingReview { index: number; raw: string; stamps: number[] }

interface OpenedLyrics extends FileInfo {
  text: string;
  audio?: AudioFile | null;
  translations?: SavedTranslation[];
  timingReviews?: SavedTimingReview[];
  warning?: string;
}
export interface DraftSnapshot {
  id: string | null;
  text: string;
  format: Format;
  audioUrl: string | null;
  translations: SavedTranslation[];
  timingReviews?: SavedTimingReview[];
}

export interface RecoveredDraft {
  text: string;
  format: Format;
  translations: SavedTranslation[];
  timingReviews?: SavedTimingReview[];
  file: FileInfo | null;
  audio: AudioFile | null;
  warning?: string;
}

declare global {
  interface Window {
    desktop: {
      uiLanguage?: string;
      setUiLanguage?(language: string): Promise<Result<void>>;
      checkForUpdate(automatic?: boolean): Promise<Result<UpdateStatus>>;
      downloadUpdate(): Promise<Result<UpdateStatus>>;
      installUpdate(): Promise<Result<UpdateStatus>>;
      onUpdateStatus(listener: (status: UpdateStatus) => void): () => void;
      openReleases(): Promise<Result<void>>;
      openLyrics(): Promise<Result<OpenedLyrics | null>>;
      openDroppedLyrics(file: File): Promise<Result<OpenedLyrics>>;
      saveLyrics(request: { id: string | null; text: string; saveAs: boolean; format: Format; audioUrl: string | null; translations?: SavedTranslation[]; timingReviews?: SavedTimingReview[] }): Promise<Result<(FileInfo & { audioSaved: boolean; warning?: string }) | null>>;
      recoverDraft(): Promise<Result<RecoveredDraft | null>>;
      writeDraft(draft: DraftSnapshot | null): Promise<Result<void>>;
      openAudio(documentId: string | null): Promise<Result<AudioFile | null>>;
      openDroppedAudio(file: File, documentId: string | null): Promise<Result<AudioFile | null>>;
      recognitionStatus(): Promise<Result<RecognitionStatus>>;
      installRecognition(request: RecognitionSetup & { component?: 'ffmpeg' }): Promise<Result<RecognitionStatus>>;
      alignLyrics(request: RecognitionRequest): Promise<Result<RecognitionResult>>;
      cancelRecognition(requestId: string): Promise<Result<boolean>>;
      onRecognitionProgress(listener: (progress: RecognitionProgress) => void): () => void;
      translationStatus(): Promise<Result<TranslationStatus>>;
      installTranslation(request: TranslationSetup): Promise<Result<TranslationStatus>>;
      translateLyrics(request: TranslationRequest): Promise<Result<TranslationResult>>;
      cancelTranslation(requestId: string): Promise<Result<boolean>>;
      geminiStatus(): Promise<Result<GeminiStatus>>;
      translateGeminiSong(request: { requestId: string; target: string; items: { id: number; text: string }[]; apiKey?: string; prompt?: string; model?: string }): Promise<Result<{ id: number; translation: string }[]>>;
      cancelGemini(requestId: string): Promise<Result<boolean>>;
      geminiHelp(page: 'apikey' | 'projects'): Promise<Result<void>>;
      onGeminiProgress(listener: (progress: RecognitionProgress) => void): () => void;
      onTranslationProgress(listener: (progress: TranslationProgress) => void): () => void;
      confirmUnsaved(keepDraft?: boolean): Promise<Result<'save' | 'keep' | 'discard' | 'cancel'>>;
      onPrompt?(listener: (prompt: DesktopPrompt) => void): () => void;
      answerPrompt?(id: string, index: number, filename?: string): void;
      setDirty(dirty: boolean): void;
      closeWindow(): void;
      controlWindow?(action: 'minimize' | 'toggle-maximize' | 'close'): void;
      onWindowMaximized?(listener: (maximized: boolean) => void): () => void;
      onCloseRequest(listener: () => void): () => void;
    };
  }
}
