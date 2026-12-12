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

export interface AudioMetadata { title?: string; artist?: string; album?: string }

export interface AudioFile {
  name: string;
  url: string;
  metadata?: AudioMetadata;
  cover?: string | null;
  warning?: string;
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

export type RecognitionModel = 'turbo' | 'medium-q5';
export type RecognitionDevice = 'gpu' | 'cpu';
export type RecognitionProfile = 'fast' | 'balanced' | 'quality';
export interface RecognitionSetup { requestId: string; model: RecognitionModel; device: RecognitionDevice; replace?: boolean }
export interface RecognitionRequest extends RecognitionSetup { audioUrl: string; language: string; profile?: RecognitionProfile; lyrics: { id: string; text: string }[] }
export interface LyricTiming { id: string; text: string; start: number | null; confidence: number }
export interface RecognitionResult { audioUrl: string; language: string; matches: LyricTiming[] }
export interface RecognitionProgress { requestId: string; stage: string; message: string; percent: number | null }
export interface RecognitionStatus {
  folder: string;
  ffmpegAvailable: boolean;
  models: { id: RecognitionModel; label: string; file: string; size: number; installed: boolean }[];
  profiles: { id: RecognitionProfile; label: string; description: string }[];
  engines: { id: RecognitionDevice; label: string; size: number; installed: boolean }[];
}

export type TranslationMode = 'bilingual' | 'replace';
export type TranslationModel = 'qwen-4b' | 'qwen-8b' | 'qwen-14b';
export type TranslationProfile = 'standard' | 'lyrics';
export interface TranslationSetup { requestId: string; device: RecognitionDevice; model?: TranslationModel; replace?: boolean }
export interface TranslationRequest extends TranslationSetup { target: string; profile?: TranslationProfile; lines: { id: string; text: string }[] }
export interface TranslationLine { id: string; text: string; translation: string }
export interface TranslationResult { target: string; model: TranslationModel; profile: TranslationProfile; lines: TranslationLine[]; stages?: { draft: TranslationLine[]; polished: TranslationLine[] } }
export interface TranslationProgress extends RecognitionProgress {
  elapsedMs?: number;
  stageElapsedMs?: number;
  processRunning?: boolean;
  hasOutput?: boolean;
  outputIdleMs?: number;
  generation?: {
    active: boolean; tokensPerSecond: number | null; generatedTokens: number;
    averageTokensPerSecond: number | null; totalGeneratedTokens: number; ageMs: number;
  };
  gpu?: {
    status: 'loading' | 'ok' | 'unavailable' | 'cpu'; ageMs: number;
    devices: { index: number; name: string; utilization: number | null; memoryUsedMiB: number | null; memoryTotalMiB: number | null }[];
  };
}
export interface TranslationStatus {
  folder: string;
  rulesSupported: boolean;
  stagesSupported: boolean;
  liveProgressSupported: boolean;
  sessionSupported: boolean;
  metricsSupported: boolean;
  models: { id: TranslationModel; label: string; file: string; size: number; installed: boolean; source: string; note?: string }[];
  profiles: { id: TranslationProfile; label: string; description: string }[];
  engines: { id: RecognitionDevice; label: string; size: number; installed: boolean }[];
}

export interface GeminiStatus { model: string; modelSelectionSupported: boolean; keyConfigured: boolean; singleRequestSupported: boolean; browserKeySupported: boolean; promptSupported: boolean; songTranslationSupported: boolean }
export interface GeminiSong {
  id: string; model: string; target: string; stage: 'sentence' | 'complete'; requests: 1 | 2; elapsedMs: number;
  units: { id: number; ids: number[]; translation: string }[];
  aligned: { id: number; translation: string }[];
}
export interface SavedTranslation { index: number; raw: string; translation: { source: string; text: string; target: string } }
export interface DraftSnapshot {
  id: string | null;
  text: string;
  format: Format;
  audioUrl: string | null;
  translations: SavedTranslation[];
}

export interface RecoveredDraft {
  text: string;
  format: Format;
  translations: SavedTranslation[];
  file: FileInfo | null;
  audio: AudioFile | null;
  warning?: string;
}

declare global {
  interface Window {
    desktop: {
      checkForUpdate(automatic?: boolean): Promise<Result<UpdateStatus>>;
      downloadUpdate(): Promise<Result<UpdateStatus>>;
      installUpdate(): Promise<Result<UpdateStatus>>;
      onUpdateStatus(listener: (status: UpdateStatus) => void): () => void;
      openReleases(): Promise<Result<void>>;
      openLyrics(): Promise<Result<(FileInfo & { text: string; audio?: AudioFile | null; translations?: SavedTranslation[]; warning?: string }) | null>>;
      saveLyrics(request: { id: string | null; text: string; saveAs: boolean; format: Format; audioUrl: string | null; translations?: SavedTranslation[] }): Promise<Result<(FileInfo & { audioSaved: boolean; warning?: string }) | null>>;
      recoverDraft(): Promise<Result<RecoveredDraft | null>>;
      writeDraft(draft: DraftSnapshot | null): Promise<Result<void>>;
      openAudio(): Promise<Result<AudioFile | null>>;
      openDroppedAudio(file: File): Promise<Result<AudioFile>>;
      recognitionStatus(): Promise<Result<RecognitionStatus>>;
      installRecognition(request: RecognitionSetup): Promise<Result<RecognitionStatus>>;
      alignLyrics(request: RecognitionRequest): Promise<Result<RecognitionResult>>;
      cancelRecognition(requestId: string): Promise<Result<boolean>>;
      onRecognitionProgress(listener: (progress: RecognitionProgress) => void): () => void;
      translationStatus(): Promise<Result<TranslationStatus>>;
      installTranslation(request: TranslationSetup): Promise<Result<TranslationStatus>>;
      translateLyrics(request: TranslationRequest): Promise<Result<TranslationResult>>;
      cancelTranslation(requestId: string): Promise<Result<boolean>>;
      geminiStatus(): Promise<Result<GeminiStatus>>;
      startGeminiSong(request: { requestId: string; target: string; items: { id: number; text: string }[]; apiKey?: string; prompt?: string; model?: string }): Promise<Result<GeminiSong>>;
      alignGeminiSong(request: { requestId: string; sessionId: string; confirmed: true; apiKey?: string; model?: string }): Promise<Result<GeminiSong>>;
      stopGeminiSong(id: string): Promise<Result<boolean>>;
      cancelGemini(requestId: string): Promise<Result<boolean>>;
      geminiHelp(page: 'apikey' | 'projects'): Promise<Result<void>>;
      onGeminiProgress(listener: (progress: RecognitionProgress) => void): () => void;
      onTranslationProgress(listener: (progress: TranslationProgress) => void): () => void;
      confirmUnsaved(keepDraft?: boolean): Promise<Result<'save' | 'keep' | 'discard' | 'cancel'>>;
      setDirty(dirty: boolean): void;
      closeWindow(): void;
      controlWindow?(action: 'minimize' | 'toggle-maximize' | 'close'): void;
      onWindowMaximized?(listener: (maximized: boolean) => void): () => void;
      onCloseRequest(listener: () => void): () => void;
    };
  }
}
