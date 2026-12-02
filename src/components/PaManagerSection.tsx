import React, { useState, useRef, useMemo, useEffect } from 'react';
import {
  FolderOpen,
  FolderPlus,
  FileArchive,
  HardDrive,
  Trash2,
  Undo2,
  Download,
  Copy,
  AlertTriangle,
  CheckCircle2,
  Search,
  Usb,
  Cpu,
  ChevronDown,
  ChevronUp,
  Layers,
  Check,
  X,
  Music2,
  Play,
  Square,
  Volume2,
  FileAudio,
  Upload,
} from 'lucide-react';
import {
  IndividualSoundInspectionResult,
  KORG_CANONICAL_FOLDERS,
  KORG_TARGET_MODELS,
  KorgFolderName,
  KorgSetFileEntry,
  KorgTargetModelId,
  LoadedKorgSet,
  TargetKorgSet,
  buildTargetSetZipBlob,
  computeTargetSetStats,
  copyIndividualSoundsIntoTargetSet,
  copyItemsIntoTargetSet,
  createEmptyTargetSet,
  deleteFileFromTargetSet,
  exportTargetSetZipNative,
  formatFileSize,
  inspectIndividualSoundsInBinaryFile,
  isCapacitorNativePlatform,
  normalizeSetName,
  patchKorgHeaderFirst32Bytes,
  previewHeaderPatches,
  readSetFromDirectoryHandle,
  readSetFromFileList,
  readSetFromZip,
  triggerWebBlobDownload,
  writeTargetSetFolderNative,
  writeTargetSetToDirectoryHandle,
  IndividualSoundEntry,
} from '../services/korgSetEngine';
import {
  ExtractedKorgAudioSample,
  KorgPcmExtractionResult,
  exportExtractedWavFile,
  extractBestSampleForIndividualSound,
  extractRealSamplesFromPcmEntry,
  extractSamplesForKmpEntry,
} from '../services/korgPcmWavExtractor';
import {
  UnifiedExtractorCategory,
  UnifiedExtractorItem,
  UnifiedExtractorOutcome,
  exportUnifiedExtractorItem,
  extractUnifiedMediaFromFileList,
  extractUnifiedMediaFromLoadedSet,
} from '../services/yamahaAndStyleExtractor';
import { YamahaModelId } from '../services/yamahaMidi';

interface PaManagerSectionProps {
  isPro: boolean;
  onRequirePro: (featureLabel?: string) => void;
  onPadsImported: () => void;
  onGoToStage: () => void;
  lang: 'ar' | 'en';
  activeBrand?: 'korg' | 'yamaha';
  yamahaModel?: YamahaModelId;
}

const FOLDER_LABELS: Record<KorgFolderName | 'OTHER', { ar: string; en: string }> = {
  STYLE: { ar: 'STYLE (إيقاعات)', en: 'STYLE' },
  SOUND: { ar: 'SOUND (أصوات)', en: 'SOUND' },
  PERFORM: { ar: 'PERFORM (أداء)', en: 'PERFORM' },
  PAD: { ar: 'PAD (بادات)', en: 'PAD' },
  MULTISMP: { ar: 'MULTISMP (ملتي سامبل)', en: 'MULTISMP' },
  PCM: { ar: 'PCM (عينات الصوت)', en: 'PCM' },
  GLOBAL: { ar: 'GLOBAL (الإعدادات)', en: 'GLOBAL' },
  OTHER: { ar: 'أخرى', en: 'OTHER' },
};

const MODEL_ORDER: KorgTargetModelId[] = ['pa3x', 'pa4x', 'pa600', 'pa700', 'pa900', 'pa1000'];

export const PaManagerSection: React.FC<PaManagerSectionProps> = ({
  lang,
}) => {
  const isAr = lang === 'ar';

  // Source SET state (loaded strictly from real user files/folders/ZIP)
  const [sourceSet, setSourceSet] = useState<LoadedKorgSet | null>(null);
  const [sourceFolderTab, setSourceFolderTab] = useState<KorgFolderName | 'OTHER'>('STYLE');
  const [sourceSearch, setSourceSearch] = useState<string>('');
  const [selectedSourcePaths, setSelectedSourcePaths] = useState<Set<string>>(new Set());
  const [includeDependencies, setIncludeDependencies] = useState<boolean>(true);
  const [isLoadingSource, setIsLoadingSource] = useState<boolean>(false);
  const [sourceError, setSourceError] = useState<string | null>(null);

  // Target New .SET state + Undo history stack
  const [targetSet, setTargetSet] = useState<TargetKorgSet>(() => createEmptyTargetSet('MY_CUSTOM.SET'));
  const [undoStack, setUndoStack] = useState<TargetKorgSet[]>([]);
  const [targetFolderTab, setTargetFolderTab] = useState<KorgFolderName | 'OTHER'>('STYLE');
  const [targetSearch, setTargetSearch] = useState<string>('');
  const [targetModel, setTargetModel] = useState<KorgTargetModelId>('pa3x');

  // Header inspector & export state
  const [expandedHeaderPath, setExpandedHeaderPath] = useState<string | null>(null);
  const [showPatchPreview, setShowPatchPreview] = useState<boolean>(false);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [exportProgress, setExportProgress] = useState<{ current: number; total: number; file: string } | null>(null);
  const [statusMessage, setStatusMessage] = useState<{ type: 'ok' | 'warn' | 'err'; text: string } | null>(null);

  // Individual Sound / Performance Inspector modal state
  const [soundInspection, setSoundInspection] = useState<IndividualSoundInspectionResult | null>(null);
  const [selectedIndividualSoundIds, setSelectedIndividualSoundIds] = useState<Set<string>>(new Set());
  const [soundInspectorSearch, setSoundInspectorSearch] = useState<string>('');

  // Real PCM/KMP -> WAV Extractor & Audio Preview state
  const [pcmExtractorResult, setPcmExtractorResult] = useState<KorgPcmExtractionResult | null>(null);
  const [pcmExtractorSearch, setPcmExtractorSearch] = useState<string>('');
  const [playingSampleId, setPlayingSampleId] = useState<string | null>(null);
  const [busyWavId, setBusyWavId] = useState<string | null>(null);
  const extractedSampleCacheRef = useRef<Map<string, ExtractedKorgAudioSample>>(new Map());
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewObjectUrlRef = useRef<string | null>(null);
  const previewCtxRef = useRef<AudioContext | null>(null);
  const previewSourceRef = useRef<AudioBufferSourceNode | null>(null);

  // Independent Workspace Tab & Standalone Kronos / Korg Pa / Yamaha Audio & Style Extractor Panel
  const [paWorkspaceTab, setPaWorkspaceTab] = useState<'manager' | 'extractor'>('manager');
  const [unifiedOutcome, setUnifiedOutcome] = useState<UnifiedExtractorOutcome | null>(null);
  const [extractorFilter, setExtractorFilter] = useState<'all' | UnifiedExtractorCategory>('all');
  const [batchSearch, setBatchSearch] = useState<string>('');
  const [isBatchExtracting, setIsBatchExtracting] = useState<boolean>(false);
  const stylePreviewTimersRef = useRef<number[]>([]);

  const bankFilesInputRef = useRef<HTMLInputElement>(null);
  const zipInputRef = useRef<HTMLInputElement>(null);
  const extractorFilesInputRef = useRef<HTMLInputElement>(null);
  const extractorZipInputRef = useRef<HTMLInputElement>(null);

  const stopWavPreview = () => {
    if (stylePreviewTimersRef.current.length > 0) {
      stylePreviewTimersRef.current.forEach((tid) => window.clearTimeout(tid));
      stylePreviewTimersRef.current = [];
    }
    if (previewAudioRef.current) {
      try {
        previewAudioRef.current.pause();
        previewAudioRef.current.src = '';
      } catch {}
      previewAudioRef.current = null;
    }
    if (previewObjectUrlRef.current) {
      try {
        URL.revokeObjectURL(previewObjectUrlRef.current);
      } catch {}
      previewObjectUrlRef.current = null;
    }
    if (previewSourceRef.current) {
      try {
        previewSourceRef.current.stop();
        previewSourceRef.current.disconnect();
      } catch {}
      previewSourceRef.current = null;
    }
    setPlayingSampleId(null);
  };

  useEffect(() => {
    return () => {
      stopWavPreview();
      if (previewCtxRef.current) {
        previewCtxRef.current.close().catch(() => {});
        previewCtxRef.current = null;
      }
    };
  }, []);

  const playExtractedWavSample = async (playKey: string, sample: ExtractedKorgAudioSample) => {
    if (playingSampleId === playKey) {
      stopWavPreview();
      return;
    }
    stopWavPreview();

    try {
      const url = URL.createObjectURL(sample.wavBlob);
      previewObjectUrlRef.current = url;
      const audio = new Audio(url);
      previewAudioRef.current = audio;
      audio.onended = () => stopWavPreview();
      audio.onerror = () => stopWavPreview();
      setPlayingSampleId(playKey);
      await audio.play();
    } catch {
      // Fallback: decode the exact WAV bytes via WebAudio AudioContext
      try {
        stopWavPreview();
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!previewCtxRef.current) {
          previewCtxRef.current = new AudioCtx();
        }
        const ctx = previewCtxRef.current;
        if (ctx.state === 'suspended') {
          await ctx.resume();
        }
        const decoded = await ctx.decodeAudioData(sample.wavBytes.slice().buffer);
        const src = ctx.createBufferSource();
        src.buffer = decoded;
        src.connect(ctx.destination);
        src.onended = () => stopWavPreview();
        previewSourceRef.current = src;
        setPlayingSampleId(playKey);
        src.start(0);
      } catch {
        stopWavPreview();
        setStatusMessage({
          type: 'err',
          text: isAr
            ? `تعذر تشغيل معاينة ${sample.name} على هذا المتصفح، يمكنك تصديره كملف .WAV مباشرة.`
            : `Audio preview failed for ${sample.name}; you can still export the real .WAV file directly.`,
        });
      }
    }
  };

  const resolveSampleForEntry = async (
    entry: KorgSetFileEntry
  ): Promise<ExtractedKorgAudioSample | null> => {
    const cached = extractedSampleCacheRef.current.get(entry.id);
    if (cached) return cached;

    const result =
      entry.folder === 'PCM' || entry.ext === 'PCM'
        ? await extractRealSamplesFromPcmEntry(entry)
        : await extractSamplesForKmpEntry(entry, sourceSet);

    if (result.samples.length === 0) {
      setStatusMessage({
        type: 'warn',
        text: isAr
          ? result.errorAr || `لم يتم العثور على عينات PCM صالحة داخل ${entry.fileName}.`
          : result.errorEn || `No valid PCM samples found inside ${entry.fileName}.`,
      });
      return null;
    }
    extractedSampleCacheRef.current.set(entry.id, result.samples[0]);
    return result.samples[0];
  };

  const handleOpenPcmExtractorModal = async (entry: KorgSetFileEntry) => {
    setBusyWavId(`extract_${entry.id}`);
    try {
      const result =
        entry.folder === 'PCM' || entry.ext === 'PCM'
          ? await extractRealSamplesFromPcmEntry(entry)
          : await extractSamplesForKmpEntry(entry, sourceSet);
      setPcmExtractorSearch('');
      setPcmExtractorResult(result);
      if (result.samples.length > 0) {
        extractedSampleCacheRef.current.set(entry.id, result.samples[0]);
      }
    } finally {
      setBusyWavId(null);
    }
  };

  const handlePreviewEntryWav = async (entry: KorgSetFileEntry) => {
    const playKey = `entry_${entry.id}`;
    if (playingSampleId === playKey) {
      stopWavPreview();
      return;
    }
    setBusyWavId(playKey);
    try {
      const sample = await resolveSampleForEntry(entry);
      if (sample) {
        await playExtractedWavSample(playKey, sample);
      }
    } finally {
      setBusyWavId(null);
    }
  };

  const handleExportEntryWav = async (entry: KorgSetFileEntry) => {
    const busyKey = `export_${entry.id}`;
    setBusyWavId(busyKey);
    try {
      const result =
        entry.folder === 'PCM' || entry.ext === 'PCM'
          ? await extractRealSamplesFromPcmEntry(entry)
          : await extractSamplesForKmpEntry(entry, sourceSet);

      if (result.samples.length === 0) {
        setStatusMessage({
          type: 'warn',
          text: isAr
            ? result.errorAr || `لا توجد عينة PCM غير مشفرة قابلة للتصدير في ${entry.fileName}.`
            : result.errorEn || `No exportable unencrypted PCM sample in ${entry.fileName}.`,
        });
        return;
      }

      if (result.samples.length > 1) {
        setPcmExtractorSearch('');
        setPcmExtractorResult(result);
        setStatusMessage({
          type: 'ok',
          text: isAr
            ? `تم استخراج ${result.samples.length} عينة حقيقية من ${entry.fileName}. استمع لأي عينة وصدّرها بصيغة .WAV للأورج.`
            : `Extracted ${result.samples.length} real samples from ${entry.fileName}. Preview and export any sample as .WAV.`,
        });
        return;
      }

      const exp = await exportExtractedWavFile(
        result.samples[0],
        isAr ? `حفظ / مشاركة عينة ${result.samples[0].name} (.WAV للأورج)` : `Save / Share ${result.samples[0].name} (.WAV)`
      );
      setStatusMessage({
        type: 'ok',
        text: exp.nativeShared
          ? isAr
            ? `تم استخراج ${exp.fileName} (44100 Hz 16-bit Mono WAV) وحفظه في Cache وفتح نافذة الحفظ/المشاركة للأورج.`
            : `Extracted ${exp.fileName} (44100 Hz 16-bit Mono WAV) to Cache and opened share sheet.`
          : isAr
          ? `تم تصدير ملف الصوت الحقيقي ${exp.fileName} (44100 Hz 16-bit Mono WAV · ${formatFileSize(result.samples[0].wavBytes.byteLength)}) جاهز للاستيراد في الأورج.`
          : `Exported real WAV ${exp.fileName} (44100 Hz 16-bit Mono WAV · ${formatFileSize(result.samples[0].wavBytes.byteLength)}).`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (!/cancel|abort/i.test(msg)) {
        setStatusMessage({
          type: 'err',
          text: msg || (isAr ? 'تعذر تصدير ملف .WAV.' : 'Failed exporting .WAV file.'),
        });
      }
    } finally {
      setBusyWavId(null);
    }
  };

  const handleExportSampleDirectWav = async (sample: ExtractedKorgAudioSample) => {
    setBusyWavId(`sample_export_${sample.id}`);
    try {
      const exp = await exportExtractedWavFile(
        sample,
        isAr ? `حفظ / مشاركة ${sample.name} (.WAV للأورج)` : `Save / Share ${sample.name} (.WAV)`
      );
      setStatusMessage({
        type: 'ok',
        text: exp.nativeShared
          ? isAr
            ? `تم حفظ ${exp.fileName} (44100 Hz 16-bit Mono · ${sample.durationSeconds.toFixed(2)}s) في Cache وفتح نافذة المشاركة.`
            : `Saved ${exp.fileName} (44100 Hz 16-bit Mono · ${sample.durationSeconds.toFixed(2)}s) to Cache and opened share sheet.`
          : isAr
          ? `تم تصدير ${exp.fileName} (44100 Hz 16-bit Mono · ${sample.durationSeconds.toFixed(2)}s) جاهز لـ Import WAV في الأورج.`
          : `Exported ${exp.fileName} (44100 Hz 16-bit Mono · ${sample.durationSeconds.toFixed(2)}s) for Korg Import WAV.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (!/cancel|abort/i.test(msg)) {
        setStatusMessage({
          type: 'err',
          text: msg || (isAr ? 'تعذر تصدير ملف .WAV.' : 'WAV export failed.'),
        });
      }
    } finally {
      setBusyWavId(null);
    }
  };

  const handleExtractorFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    stopWavPreview();
    setIsBatchExtracting(true);
    setBatchSearch('');
    setExtractorFilter('all');
    try {
      const outcome = await extractUnifiedMediaFromFileList(files);
      setUnifiedOutcome(outcome);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      setUnifiedOutcome({
        sourceLabel: files[0]?.name || 'KORG / YAMAHA',
        filesScanned: files.length,
        items: [],
        skippedEncryptedFiles: [],
        errorAr: msg || 'تعذر قراءة الملفات المختارة لاستخراج العينات والإيقاعات.',
        errorEn: msg || 'Failed to read selected files for audio & style extraction.',
      });
    } finally {
      setIsBatchExtracting(false);
    }
  };

  const handleExtractFromOpenedSourceSet = async () => {
    if (!sourceSet) return;
    stopWavPreview();
    setIsBatchExtracting(true);
    setBatchSearch('');
    setExtractorFilter('all');
    try {
      const outcome = await extractUnifiedMediaFromLoadedSet(sourceSet);
      setUnifiedOutcome(outcome);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      setUnifiedOutcome({
        sourceLabel: sourceSet.setName,
        filesScanned: sourceSet.files.length,
        items: [],
        skippedEncryptedFiles: [],
        errorAr: msg || 'تعذر استخراج العينات الصوتية والإيقاعات من السيت المفتوح.',
        errorEn: msg || 'Failed to extract audio samples and styles from loaded SET.',
      });
    } finally {
      setIsBatchExtracting(false);
    }
  };

  const handleExtractorDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const dtFiles = e.dataTransfer?.files;
    if (dtFiles && dtFiles.length > 0 && Array.from(dtFiles).every((f) => f.size > 0 || /\./.test(f.name))) {
      const items = e.dataTransfer?.items;
      const hasDirectory =
        items &&
        Array.from(items).some((it) => {
          const entry = it.webkitGetAsEntry?.();
          return Boolean(entry?.isDirectory);
        });
      if (!hasDirectory) {
        await handleExtractorFilesSelected(dtFiles);
        return;
      }
    }

    const items = e.dataTransfer?.items;
    if (items && items.length > 0) {
      const collected: Array<{ relativePath: string; file: File }> = [];
      const walkEntry = async (entry: FileSystemEntry, prefix: string): Promise<void> => {
        if (entry.isFile) {
          await new Promise<void>((resolve) => {
            (entry as FileSystemFileEntry).file(
              (file) => {
                collected.push({ relativePath: `${prefix}${file.name}`, file });
                resolve();
              },
              () => resolve()
            );
          });
        } else if (entry.isDirectory) {
          const reader = (entry as FileSystemDirectoryEntry).createReader();
          const children: FileSystemEntry[] = [];
          while (true) {
            const batch = await new Promise<FileSystemEntry[]>((resolve) =>
              reader.readEntries(resolve, () => resolve([]))
            );
            if (batch.length === 0) break;
            children.push(...batch);
          }
          for (const child of children) {
            await walkEntry(child, `${prefix}${entry.name}/`);
          }
        }
      };

      stopWavPreview();
      setIsBatchExtracting(true);
      setBatchSearch('');
      setExtractorFilter('all');
      try {
        for (let i = 0; i < items.length; i++) {
          const entry = items[i].webkitGetAsEntry?.();
          if (entry) await walkEntry(entry, '');
        }
        if (collected.length > 0) {
          const { readSetFromRawEntries } = await import('../services/korgSetEngine');
          const loaded = await readSetFromRawEntries(
            collected,
            collected[0].relativePath.split('/')[0] || 'KORG_YAMAHA_PACK',
            'folder'
          );
          const outcome = await extractUnifiedMediaFromLoadedSet(loaded);
          setUnifiedOutcome(outcome);
          return;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        setUnifiedOutcome({
          sourceLabel: 'PACK',
          filesScanned: 0,
          items: [],
          skippedEncryptedFiles: [],
          errorAr: msg || 'تعذر قراءة المجلد المسحوب.',
          errorEn: msg || 'Failed reading dropped folder.',
        });
      } finally {
        setIsBatchExtracting(false);
      }
    }

    if (dtFiles && dtFiles.length > 0) {
      await handleExtractorFilesSelected(dtFiles);
    }
  };

  const playStyleMidiPreview = async (item: UnifiedExtractorItem) => {
    if (playingSampleId === item.id) {
      stopWavPreview();
      return;
    }
    stopWavPreview();

    const events = (item.previewEvents || []).filter((e) => e.timeSec <= 16);
    if (events.length === 0) return;

    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!previewCtxRef.current) {
        previewCtxRef.current = new AudioCtx();
      }
      const ctx = previewCtxRef.current;
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }

      setPlayingSampleId(item.id);
      const t0 = ctx.currentTime + 0.04;
      let maxEnd = 0.5;

      events.slice(0, 600).forEach((ev) => {
        const startAt = t0 + ev.timeSec;
        const velGain = Math.max(0.05, Math.min(0.42, (ev.velocity / 127) * 0.35));
        const dur = Math.max(0.05, Math.min(0.8, ev.durationSec));
        if (ev.timeSec + dur > maxEnd) maxEnd = ev.timeSec + dur;

        if (ev.channel === 10 || ev.channel === 9) {
          // Real MIDI percussion preview mapped by drum note
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          const isKick = ev.note === 35 || ev.note === 36 || ev.note === 61 || ev.note === 64;
          const isHat = ev.note === 42 || ev.note === 44 || ev.note === 46 || ev.note === 49;
          osc.type = isKick ? 'sine' : isHat ? 'square' : 'triangle';
          const baseFreq = isKick ? 135 : isHat ? 620 : 240 + (ev.note % 16) * 24;
          osc.frequency.setValueAtTime(baseFreq, startAt);
          if (isKick) {
            osc.frequency.exponentialRampToValueAtTime(48, startAt + 0.11);
          } else {
            osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.55, startAt + 0.08);
          }
          gain.gain.setValueAtTime(velGain * 0.9, startAt);
          gain.gain.exponentialRampToValueAtTime(0.001, startAt + (isKick ? 0.14 : 0.09));
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(startAt);
          osc.stop(startAt + (isKick ? 0.16 : 0.1));
        } else {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = ev.channel === 2 ? 'triangle' : 'sine';
          const freq = 440 * Math.pow(2, (ev.note - 69) / 12);
          osc.frequency.setValueAtTime(freq, startAt);
          gain.gain.setValueAtTime(0.001, startAt);
          gain.gain.linearRampToValueAtTime(velGain * 0.55, startAt + 0.015);
          gain.gain.exponentialRampToValueAtTime(0.001, startAt + dur);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(startAt);
          osc.stop(startAt + dur + 0.02);
        }
      });

      const endTimer = window.setTimeout(() => {
        setPlayingSampleId((cur) => (cur === item.id ? null : cur));
      }, Math.ceil((maxEnd + 0.25) * 1000));
      stylePreviewTimersRef.current.push(endTimer);
    } catch {
      stopWavPreview();
    }
  };

  const handlePlayUnifiedItem = async (item: UnifiedExtractorItem) => {
    if (item.category === 'style_mid') {
      await playStyleMidiPreview(item);
      return;
    }
    if (item.wavSample) {
      await playExtractedWavSample(item.id, item.wavSample);
    }
  };

  const handleExportUnifiedItem = async (item: UnifiedExtractorItem) => {
    setBusyWavId(`sample_export_${item.id}`);
    try {
      const exp = await exportUnifiedExtractorItem(
        item,
        isAr
          ? `حفظ / مشاركة ${item.displayTitle}`
          : `Save / Share ${item.displayTitle}`
      );
      setStatusMessage({
        type: 'ok',
        text: exp.nativeShared
          ? isAr
            ? `تم حفظ ${exp.fileName} في Cache وفتح نافذة المشاركة للأورج.`
            : `Saved ${exp.fileName} to Cache and opened native share sheet.`
          : isAr
          ? `تم تصدير ${exp.fileName} جاهزاً للاستيراد في الأورج.`
          : `Exported ${exp.fileName} ready for keyboard import.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (!/cancel|abort/i.test(msg)) {
        setStatusMessage({
          type: 'err',
          text: msg || (isAr ? 'تعذر تصدير الملف.' : 'Export failed.'),
        });
      }
    } finally {
      setBusyWavId(null);
    }
  };

  const matchesSampleQuery = (s: ExtractedKorgAudioSample, rawQuery: string): boolean => {
    const q = rawQuery.trim().toLowerCase();
    if (!q) return true;
    const fields = [
      s.displayTitle,
      s.name,
      s.instrumentName || '',
      s.multisampleName || '',
      s.programName || '',
      s.sourceFileName,
      s.rootKeyLabel || '',
      s.rootKeyLabel ? `درجة: ${s.rootKeyLabel}` : '',
      s.rootKeyLabel ? `root: ${s.rootKeyLabel}` : '',
      s.suggestedFileName,
    ];
    return fields.some((f) => f.toLowerCase().includes(q));
  };

  const extractorCounts = useMemo(() => {
    const items = unifiedOutcome?.items || [];
    return {
      all: items.length,
      voice_wav: items.filter((i) => i.category === 'voice_wav').length,
      drum_wav: items.filter((i) => i.category === 'drum_wav').length,
      style_mid: items.filter((i) => i.category === 'style_mid').length,
    };
  }, [unifiedOutcome]);

  const filteredUnifiedItems = useMemo(() => {
    if (!unifiedOutcome) return [];
    const q = batchSearch.trim().toLowerCase();
    return unifiedOutcome.items.filter((item) => {
      if (extractorFilter !== 'all' && item.category !== extractorFilter) return false;
      if (!q) return true;
      if (item.wavSample && matchesSampleQuery(item.wavSample, q)) return true;
      const fields = [
        item.displayTitle,
        item.sourceFileName,
        item.platformBadge,
        item.styleName || '',
        item.rootKeyLabel || '',
        item.suggestedFileName,
        ...(item.sectionNames || []),
      ];
      return fields.some((f) => f.toLowerCase().includes(q));
    });
  }, [unifiedOutcome, extractorFilter, batchSearch]);

  const resolveIndividualSoundWavSample = async (
    snd: IndividualSoundEntry
  ): Promise<ExtractedKorgAudioSample | null> => {
    const cacheKey = `ind_${snd.id}`;
    const cached = extractedSampleCacheRef.current.get(cacheKey);
    if (cached) return cached;

    const res = await extractBestSampleForIndividualSound(snd, sourceSet);
    if (!res.sample) {
      setStatusMessage({
        type: 'warn',
        text: isAr
          ? res.errorAr || `لا توجد عينة PCM خارجية مرتبطة بالصوت ${snd.name}.`
          : res.errorEn || `No external PCM sample linked to ${snd.name}.`,
      });
      return null;
    }
    extractedSampleCacheRef.current.set(cacheKey, res.sample);
    return res.sample;
  };

  const handlePreviewIndividualSoundWav = async (snd: IndividualSoundEntry) => {
    const playKey = `ind_${snd.id}`;
    if (playingSampleId === playKey) {
      stopWavPreview();
      return;
    }
    setBusyWavId(playKey);
    try {
      const sample = await resolveIndividualSoundWavSample(snd);
      if (sample) {
        await playExtractedWavSample(playKey, sample);
      }
    } finally {
      setBusyWavId(null);
    }
  };

  const handleExportIndividualSoundWav = async (snd: IndividualSoundEntry) => {
    const busyKey = `ind_exp_${snd.id}`;
    setBusyWavId(busyKey);
    try {
      const res = await extractBestSampleForIndividualSound(snd, sourceSet);
      if (!res.sample) {
        setStatusMessage({
          type: 'warn',
          text: isAr
            ? res.errorAr || `لا توجد عينة PCM مرتبطة بالصوت ${snd.name}.`
            : res.errorEn || `No linked PCM sample for ${snd.name}.`,
        });
        return;
      }
      extractedSampleCacheRef.current.set(`ind_${snd.id}`, res.sample);
      await handleExportSampleDirectWav(res.sample);
    } finally {
      setBusyWavId(null);
    }
  };

  const filteredExtractorSamples = useMemo(() => {
    if (!pcmExtractorResult) return [];
    return pcmExtractorResult.samples.filter((s) => matchesSampleQuery(s, pcmExtractorSearch));
  }, [pcmExtractorResult, pcmExtractorSearch]);

  const applyLoadedSourceSet = (loaded: LoadedKorgSet) => {
    stopWavPreview();
    extractedSampleCacheRef.current.clear();
    setSourceSet(loaded);
    setSelectedSourcePaths(new Set());
    setSourceSearch('');
    setSourceError(null);

    // Automatically select the first folder tab that actually contains files
    const firstNonEmpty =
      KORG_CANONICAL_FOLDERS.find((folder) => loaded.files.some((f) => f.folder === folder)) ||
      (loaded.files.some((f) => f.folder === 'OTHER') ? 'OTHER' : 'STYLE');
    setSourceFolderTab(firstNonEmpty);

    const hiddenMsg =
      loaded.ignoredHiddenCount > 0
        ? isAr
          ? ` (تم تجاهل ${loaded.ignoredHiddenCount} ملف نظام مخفي)`
          : ` (${loaded.ignoredHiddenCount} hidden metadata files stripped)`
        : '';

    setStatusMessage({
      type: 'ok',
      text: isAr
        ? `تم فتح ${loaded.setName}: ${loaded.files.length} ملف حقيقي (${formatFileSize(loaded.totalBytes)})${hiddenMsg}.`
        : `Opened ${loaded.setName}: ${loaded.files.length} real files (${formatFileSize(loaded.totalBytes)})${hiddenMsg}.`,
    });
  };

  const handleOpenFolderViaPicker = async () => {
    const win = window as unknown as {
      showDirectoryPicker?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
    };

    if (typeof win.showDirectoryPicker === 'function') {
      try {
        const dirHandle = await win.showDirectoryPicker({ mode: 'read' });
        setIsLoadingSource(true);
        setSourceError(null);
        const loaded = await readSetFromDirectoryHandle(dirHandle);
        applyLoadedSourceSet(loaded);
        setIsLoadingSource(false);
        return;
      } catch (err) {
        setIsLoadingSource(false);
        if (err instanceof DOMException && err.name === 'AbortError') return;
      }
    }
    bankFilesInputRef.current?.click();
  };

  const handleFileListSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setIsLoadingSource(true);
    setSourceError(null);
    try {
      const loaded = await readSetFromFileList(files);
      applyLoadedSourceSet(loaded);
    } catch (err) {
      setSourceError(
        err instanceof Error
          ? err.message
          : isAr
          ? 'تعذر قراءة مجلد السيت أو ملف الأرشيف. تأكد من اختيار مجلد .SET أو ملف .ZIP صالح.'
          : 'Failed to read .SET folder or .ZIP archive.'
      );
    } finally {
      setIsLoadingSource(false);
    }
  };

  const handleZipSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    setIsLoadingSource(true);
    setSourceError(null);
    try {
      const loaded = await readSetFromZip(file);
      applyLoadedSourceSet(loaded);
    } catch (err) {
      setSourceError(
        err instanceof Error
          ? err.message
          : isAr
          ? 'تعذر فك وقراءة ملف .ZIP. تأكد أنه يحتوي ملفات KORG حقيقية.'
          : 'Failed to open .ZIP archive.'
      );
    } finally {
      setIsLoadingSource(false);
    }
  };

  const handleDropSource = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const dtFiles = e.dataTransfer?.files;
    if (dtFiles && dtFiles.length === 1 && /\.zip$/i.test(dtFiles[0].name)) {
      await handleZipSelected(dtFiles);
      return;
    }

    const items = e.dataTransfer?.items;
    if (items && items.length > 0) {
      const collected: Array<{ relativePath: string; file: File }> = [];
      const walkEntry = async (entry: FileSystemEntry, prefix: string): Promise<void> => {
        if (entry.isFile) {
          await new Promise<void>((resolve) => {
            (entry as FileSystemFileEntry).file(
              (file) => {
                collected.push({ relativePath: `${prefix}${file.name}`, file });
                resolve();
              },
              () => resolve()
            );
          });
        } else if (entry.isDirectory) {
          const reader = (entry as FileSystemDirectoryEntry).createReader();
          const children: FileSystemEntry[] = [];
          while (true) {
            const batch = await new Promise<FileSystemEntry[]>((resolve) =>
              reader.readEntries(resolve, () => resolve([]))
            );
            if (batch.length === 0) break;
            children.push(...batch);
          }
          for (const child of children) {
            await walkEntry(child, `${prefix}${entry.name}/`);
          }
        }
      };

      setIsLoadingSource(true);
      setSourceError(null);
      try {
        for (let i = 0; i < items.length; i++) {
          const entry = items[i].webkitGetAsEntry?.();
          if (entry) await walkEntry(entry, '');
        }
        if (collected.length > 0) {
          const { readSetFromRawEntries } = await import('../services/korgSetEngine');
          const loaded = await readSetFromRawEntries(collected, collected[0].relativePath.split('/')[0] || 'DROPPED_SET', 'folder');
          applyLoadedSourceSet(loaded);
          return;
        }
      } catch (err) {
        setSourceError(err instanceof Error ? err.message : 'Failed reading dropped files');
      } finally {
        setIsLoadingSource(false);
      }
    }

    if (dtFiles && dtFiles.length > 0) {
      await handleFileListSelected(dtFiles);
    }
  };

  // Source folder counts & visible rows
  const sourceFolderCounts = useMemo(() => {
    const counts: Record<KorgFolderName | 'OTHER', number> = {
      STYLE: 0,
      SOUND: 0,
      PERFORM: 0,
      PAD: 0,
      MULTISMP: 0,
      PCM: 0,
      GLOBAL: 0,
      OTHER: 0,
    };
    if (!sourceSet) return counts;
    for (const f of sourceSet.files) {
      counts[f.folder] = (counts[f.folder] || 0) + 1;
    }
    return counts;
  }, [sourceSet]);

  const visibleSourceFiles = useMemo(() => {
    if (!sourceSet) return [];
    const q = sourceSearch.trim().toLowerCase();
    return sourceSet.files.filter((f) => {
      if (f.folder !== sourceFolderTab) return false;
      if (!q) return true;
      return f.fileName.toLowerCase().includes(q) || f.relativePath.toLowerCase().includes(q);
    });
  }, [sourceSet, sourceFolderTab, sourceSearch]);

  // Target stats, visible rows, and header patch preview
  const targetStats = useMemo(
    () => computeTargetSetStats(targetSet, targetModel),
    [targetSet, targetModel]
  );

  const visibleTargetFiles = useMemo(() => {
    const q = targetSearch.trim().toLowerCase();
    return targetSet.files.filter((f) => {
      if (f.folder !== targetFolderTab) return false;
      if (!q) return true;
      return f.fileName.toLowerCase().includes(q) || f.relativePath.toLowerCase().includes(q);
    });
  }, [targetSet, targetFolderTab, targetSearch]);

  const headerPatchReports = useMemo(
    () => previewHeaderPatches(targetSet, targetModel),
    [targetSet, targetModel]
  );

  const pushUndoSnapshot = (snapshot: TargetKorgSet) => {
    setUndoStack((prev) => [...prev.slice(-19), snapshot]);
  };

  const handleCreateNewSet = () => {
    if (targetSet.files.length > 0) {
      pushUndoSnapshot(targetSet);
    }
    const baseName = `NEW_${KORG_TARGET_MODELS[targetModel].headerTag.toUpperCase()}.SET`;
    setTargetSet(createEmptyTargetSet(baseName));
    setTargetFolderTab('STYLE');
    setStatusMessage({
      type: 'ok',
      text: isAr
        ? `تم إنشاء سيت جديد فارغ (${baseName}). افتح أي سيت من المصدر وانسخ الإيقاعات والأصوات إليه.`
        : `Created empty target SET (${baseName}). Load any source SET and copy items into it.`,
    });
  };

  const handleCopyPathsToTarget = (pathsToCopy: string[]) => {
    if (!sourceSet || pathsToCopy.length === 0) return;

    pushUndoSnapshot(targetSet);
    const { nextTarget, summary } = copyItemsIntoTargetSet(
      targetSet,
      sourceSet,
      pathsToCopy,
      includeDependencies
    );
    setTargetSet(nextTarget);

    // Switch target tab to match first copied primary file if target tab is empty
    const firstCopied = sourceSet.files.find((f) => f.relativePath === pathsToCopy[0]);
    if (firstCopied) {
      setTargetFolderTab(firstCopied.folder);
    }

    const parts: string[] = [];
    parts.push(
      isAr
        ? `تم نسخ ${summary.copiedPrimaryCount} ملف`
        : `Copied ${summary.copiedPrimaryCount} file(s)`
    );
    if (summary.copiedKmpCount > 0 || summary.copiedPcmCount > 0) {
      parts.push(
        isAr
          ? `+ ${summary.copiedKmpCount} MULTISMP و ${summary.copiedPcmCount} PCM`
          : `+ ${summary.copiedKmpCount} MULTISMP & ${summary.copiedPcmCount} PCM`
      );
    }
    if (summary.reusedDuplicateDepsCount > 0) {
      parts.push(
        isAr
          ? `(تم تفادي تكرار ${summary.reusedDuplicateDepsCount} عينة موجودة)`
          : `(${summary.reusedDuplicateDepsCount} duplicate deps deduplicated)`
      );
    }
    if (summary.renamedCollisions.length > 0) {
      const sampleRename = summary.renamedCollisions
        .slice(0, 2)
        .map((r) => `${r.from.split('/').pop()} → ${r.to.split('/').pop()}`)
        .join(', ');
      parts.push(
        isAr
          ? `· إعادة تسمية تلقائية لمنع الاستبدال: ${sampleRename}`
          : `· Auto-renamed collisions: ${sampleRename}`
      );
    }

    setStatusMessage({
      type: 'ok',
      text: parts.join(' '),
    });
  };

  const handleDeleteTargetFile = (relativePath: string) => {
    pushUndoSnapshot(targetSet);
    setTargetSet((prev) => deleteFileFromTargetSet(prev, relativePath));
    setStatusMessage({
      type: 'ok',
      text: isAr
        ? `تم حذف ${relativePath} من السيت الهدف (يمكنك التراجع عبر Undo).`
        : `Deleted ${relativePath} from target SET (Undo available).`,
    });
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const previous = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    setTargetSet(previous);
    setStatusMessage({
      type: 'ok',
      text: isAr ? 'تم التراجع واسترجاع الحالة السابقة للسيت الهدف.' : 'Restored previous target SET state.',
    });
  };

  const toggleSourcePathSelection = (relativePath: string) => {
    setSelectedSourcePaths((prev) => {
      const next = new Set(prev);
      if (next.has(relativePath)) next.delete(relativePath);
      else next.add(relativePath);
      return next;
    });
  };

  const handleSelectAllVisibleSource = () => {
    setSelectedSourcePaths((prev) => {
      const next = new Set(prev);
      visibleSourceFiles.forEach((f) => next.add(f.relativePath));
      return next;
    });
  };

  const handleClearVisibleSource = () => {
    setSelectedSourcePaths((prev) => {
      const next = new Set(prev);
      visibleSourceFiles.forEach((f) => next.delete(f.relativePath));
      return next;
    });
  };

  const filteredInspectorSounds = useMemo(() => {
    if (!soundInspection) return [];
    const q = soundInspectorSearch.trim().toLowerCase();
    if (!q) return soundInspection.sounds;
    return soundInspection.sounds.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.locationLabel.toLowerCase().includes(q) ||
        String(s.programNumber).includes(q)
    );
  }, [soundInspection, soundInspectorSearch]);

  const handleOpenSoundInspector = (entry: KorgSetFileEntry) => {
    const result = inspectIndividualSoundsInBinaryFile(entry, sourceSet);
    setSoundInspection(result);
    setSelectedIndividualSoundIds(new Set());
    setSoundInspectorSearch('');
  };

  const toggleIndividualSoundSelection = (soundId: string) => {
    setSelectedIndividualSoundIds((prev) => {
      const next = new Set(prev);
      if (next.has(soundId)) next.delete(soundId);
      else next.add(soundId);
      return next;
    });
  };

  const handleCopySelectedIndividualSounds = () => {
    if (!sourceSet || !soundInspection || selectedIndividualSoundIds.size === 0) return;

    pushUndoSnapshot(targetSet);
    const selectedIds = Array.from(selectedIndividualSoundIds);
    const { nextTarget, summary } = copyIndividualSoundsIntoTargetSet(
      targetSet,
      sourceSet,
      soundInspection,
      selectedIds,
      includeDependencies
    );
    setTargetSet(nextTarget);
    setTargetFolderTab(soundInspection.entry.folder);

    const parts: string[] = [];
    parts.push(
      isAr
        ? `تم نسخ ${selectedIds.length} صوتاً فردياً من ${soundInspection.entry.fileName}`
        : `Copied ${selectedIds.length} individual sound(s) from ${soundInspection.entry.fileName}`
    );
    if (summary.copiedKmpCount > 0 || summary.copiedPcmCount > 0) {
      parts.push(
        isAr
          ? `+ ${summary.copiedKmpCount} MULTISMP و ${summary.copiedPcmCount} PCM مرتبطة بها`
          : `+ ${summary.copiedKmpCount} linked MULTISMP & ${summary.copiedPcmCount} PCM`
      );
    }
    if (summary.reusedDuplicateDepsCount > 0) {
      parts.push(
        isAr
          ? `(تفادي تكرار ${summary.reusedDuplicateDepsCount} عينة موجودة)`
          : `(${summary.reusedDuplicateDepsCount} existing samples reused)`
      );
    }

    setStatusMessage({
      type: 'ok',
      text: parts.join(' '),
    });
    setSoundInspection(null);
    setSelectedIndividualSoundIds(new Set());
  };

  const handleWriteDirectToDisk = async () => {
    if (targetSet.files.length === 0) {
      setStatusMessage({
        type: 'warn',
        text: isAr ? 'السيت الهدف فارغ! انسخ ملفاً واحداً على الأقل أولاً.' : 'Target SET is empty.',
      });
      return;
    }

    if (isCapacitorNativePlatform()) {
      try {
        setIsExporting(true);
        setExportProgress({ current: 0, total: targetSet.files.length, file: '' });
        const res = await writeTargetSetFolderNative(
          targetSet,
          targetModel,
          (current, total, file) => setExportProgress({ current, total, file }),
          isAr ? 'مشاركة وحفظ مجلد السيت .SET' : 'Share & Save KORG .SET Folder'
        );
        setStatusMessage({
          type: 'ok',
          text: isAr
            ? `تم حفظ مجلد السيت كاملاً (${res.writtenFiles} ملفاً حقيقياً) في المسار: ${res.fullPathLabel} (تحديث ترويسة ${res.patchedCount} ملف) وفتح نافذة المشاركة.`
            : `Saved complete .SET folder (${res.writtenFiles} real files) at: ${res.fullPathLabel} (${res.patchedCount} headers patched) and opened share sheet.`,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (!/cancel|abort/i.test(msg)) {
          setStatusMessage({
            type: 'err',
            text:
              msg ||
              (isAr
                ? 'تعذر حفظ مجلد .SET في ذاكرة الهاتف. جرّب تصدير .SET.ZIP.'
                : 'Failed saving .SET folder to Android storage; try Export .SET.ZIP.'),
          });
        }
      } finally {
        setIsExporting(false);
        setExportProgress(null);
      }
      return;
    }

    const win = window as unknown as {
      showDirectoryPicker?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
    };
    if (typeof win.showDirectoryPicker === 'function') {
      try {
        const dirHandle = await win.showDirectoryPicker({ mode: 'readwrite' });
        setIsExporting(true);
        setExportProgress({ current: 0, total: targetSet.files.length, file: '' });
        const res = await writeTargetSetToDirectoryHandle(
          targetSet,
          targetModel,
          dirHandle,
          (current, total, file) => setExportProgress({ current, total, file })
        );
        setStatusMessage({
          type: 'ok',
          text: isAr
            ? `تم حفظ مجلد ${res.rootName} (${res.writtenFiles} ملفاً حقيقياً) مباشرة في القرص المختار (تعديل ترويسة ${res.patchedCount} ملف).`
            : `Wrote ${res.rootName} (${res.writtenFiles} real files) directly to selected drive (${res.patchedCount} headers patched).`,
        });
      } catch (err) {
        if (!(err instanceof DOMException && err.name === 'AbortError')) {
          setStatusMessage({
            type: 'err',
            text:
              err instanceof Error
                ? err.message
                : isAr
                ? 'تعذر الكتابة المباشرة للمجلد. استخدم زر تصدير .SET.ZIP.'
                : 'Direct folder write blocked; use .SET.ZIP export.',
          });
        }
      } finally {
        setIsExporting(false);
        setExportProgress(null);
      }
      return;
    }

    setStatusMessage({
      type: 'warn',
      text: isAr
        ? 'المتصفح الحالي لا يدعم الكتابة المباشرة للمجلدات؛ استخدم زر "تصدير .SET.ZIP".'
        : 'Current browser does not support showDirectoryPicker write mode; use Export .SET.ZIP.',
    });
  };

  const handleExportZip = async () => {
    if (targetSet.files.length === 0) {
      setStatusMessage({
        type: 'warn',
        text: isAr ? 'السيت الهدف فارغ! انسخ ملفاً واحداً على الأقل قبل التصدير.' : 'Target SET is empty.',
      });
      return;
    }

    setIsExporting(true);
    try {
      if (isCapacitorNativePlatform()) {
        const res = await exportTargetSetZipNative(
          targetSet,
          targetModel,
          isAr ? 'حفظ / مشاركة ملف .SET.ZIP (OTG / ZArchiver)' : 'Save / Share .SET.ZIP'
        );
        setStatusMessage({
          type: 'ok',
          text: isAr
            ? `تم حفظ ${res.filename} في Cache (${res.totalFiles} ملف · تحديث ${res.patchedCount} ترويسة) وفتح نافذة الحفظ/المشاركة.`
            : `Saved ${res.filename} to Cache (${res.totalFiles} files · ${res.patchedCount} headers patched) and opened share sheet.`,
        });
      } else {
        const { blob, filename, patchedCount, totalFiles } = await buildTargetSetZipBlob(targetSet, targetModel);
        triggerWebBlobDownload(blob, filename);
        setStatusMessage({
          type: 'ok',
          text: isAr
            ? `تم تصدير ${filename} بنجاح (${totalFiles} ملف · تحديث ترويسة ${patchedCount} ملف لموديل ${KORG_TARGET_MODELS[targetModel].name}).`
            : `Exported ${filename} (${totalFiles} files · ${patchedCount} headers patched for ${KORG_TARGET_MODELS[targetModel].name}).`,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ZIP export failed';
      if (!/cancel|abort/i.test(msg)) {
        setStatusMessage({
          type: 'err',
          text: msg,
        });
      }
    } finally {
      setIsExporting(false);
    }
  };

  const renderHeaderInspector = (entry: KorgSetFileEntry) => {
    const isExpanded = expandedHeaderPath === entry.id;
    const { patchedBytes, report } = patchKorgHeaderFirst32Bytes(entry, targetModel);
    void patchedBytes;

    return (
      <div className="mt-1.5 pt-1.5 border-t border-white/10 text-[11px] font-mono text-neutral-300 space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-2 text-neutral-400">
          <span>
            Magic: <strong className="text-amber-300">{entry.header.magic}</strong>
            {entry.header.detectedModelHint ? ` · ${entry.header.detectedModelHint}` : ''}
          </span>
          <button
            type="button"
            onClick={() => setExpandedHeaderPath(isExpanded ? null : entry.id)}
            className="text-amber-300 hover:text-amber-200 underline underline-offset-2 text-[10px] whitespace-nowrap"
          >
            {isExpanded
              ? isAr
                ? 'إخفاء 32B Header'
                : 'Hide 32B Header'
              : isAr
              ? 'فحص 32B Header'
              : 'Inspect 32B Header'}
          </button>
        </div>
        {isExpanded && (
          <div className="bg-black/80 border border-amber-500/25 rounded-lg p-2 space-y-1 overflow-x-auto">
            <div className="text-[10px] text-neutral-400">
              {isAr ? 'أول 32 بايت (Original Hex):' : 'First 32 Bytes (Original Hex):'}
            </div>
            <div className="text-[10px] text-amber-200 break-all">{report.beforeHex}</div>
            {report.wasPatched && (
              <>
                <div className="text-[10px] text-emerald-400 pt-1">
                  {isAr
                    ? `بعد تحديث التوقيع لـ ${KORG_TARGET_MODELS[targetModel].name}:`
                    : `After patching for ${KORG_TARGET_MODELS[targetModel].name}:`}
                </div>
                <div className="text-[10px] text-emerald-300 break-all">{report.afterHex}</div>
              </>
            )}
            <div className="text-[10px] text-neutral-500">{report.note}</div>
          </div>
        )}
      </div>
    );
  };

  const selectedModelSpec = KORG_TARGET_MODELS[targetModel];
  const isNativeAndroid = isCapacitorNativePlatform();
  const canUseWebDirPickerWrite =
    typeof window !== 'undefined' &&
    typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function';
  const canWriteDirectFolder = isNativeAndroid || canUseWebDirPickerWrite;

  return (
    <div className="space-y-4">
      {/* Hidden Real Bank / Set File Inputs (No webkitdirectory for Android WebView compatibility) */}
      <input
        ref={bankFilesInputRef}
        type="file"
        multiple
        accept=".sty,.pcg,.prf,.pad,.kmp,.pcm,.set,.zip"
        onChange={(e) => {
          handleFileListSelected(e.target.files);
          e.target.value = '';
        }}
        className="hidden"
      />
      <input
        ref={zipInputRef}
        type="file"
        accept=".zip,application/zip"
        onChange={(e) => {
          handleZipSelected(e.target.files);
          e.target.value = '';
        }}
        className="hidden"
      />
      <input
        ref={extractorFilesInputRef}
        type="file"
        multiple
        accept=".ksc,.ksf,.kmp,.pcm,.pcg,.sty,.ppf,.uvn,.uvd,.tvn,.tvd,.udr,.tdr,.wav,.zip,.set"
        onChange={(e) => {
          handleExtractorFilesSelected(e.target.files);
          e.target.value = '';
        }}
        className="hidden"
      />
      <input
        ref={extractorZipInputRef}
        type="file"
        accept=".zip,.ppf,application/zip"
        onChange={(e) => {
          handleExtractorFilesSelected(e.target.files);
          e.target.value = '';
        }}
        className="hidden"
      />

      {/* Korg Pa5X Royal Black & Gold Two-Panel Switcher */}
      <div className="oled-metal-panel border border-amber-500/45 rounded-2xl p-1.5 grid grid-cols-1 sm:grid-cols-2 gap-2 shadow-xl">
        <button
          type="button"
          onClick={() => setPaWorkspaceTab('manager')}
          className={`px-4 py-3 rounded-xl font-black text-xs sm:text-sm flex items-center justify-center gap-2.5 transition-all active-press ${
            paWorkspaceTab === 'manager'
              ? 'hardware-keycap-gold text-black shadow-lg'
              : 'bg-black/60 hover:bg-neutral-900 text-amber-200/80 border border-white/10'
          }`}
        >
          <HardDrive className="w-4 h-4 shrink-0" />
          <span>{isAr ? 'مدير السيتات والبنوك' : 'Pa Set & Bank Manager'}</span>
        </button>

        <button
          type="button"
          onClick={() => setPaWorkspaceTab('extractor')}
          className={`px-4 py-3 rounded-xl font-black text-xs sm:text-sm flex items-center justify-center gap-2.5 transition-all active-press ${
            paWorkspaceTab === 'extractor'
              ? 'hardware-keycap-gold text-black shadow-lg'
              : 'bg-black/60 hover:bg-neutral-900 text-amber-200/80 border border-white/10'
          }`}
        >
          <FileAudio className="w-4 h-4 shrink-0" />
          <span>
            {isAr
              ? 'مستخرج الأصوات والطبلة والإيقاعات (Kronos / Pa / Yamaha)'
              : 'Kronos, Korg Pa & Yamaha Audio & Style Extractor'}
          </span>
        </button>
      </div>

      {paWorkspaceTab === 'manager' && (
        <>
      {/* Top Royal Black & Gold Toolbar */}
      <section className="oled-metal-panel border border-amber-500/35 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-3 border-b border-white/10">
          <div>
            <h2 className="text-lg sm:text-xl font-black text-amber-300 flex items-center gap-2">
              <HardDrive className="w-5 h-5 text-amber-400 shrink-0" />
              <span>{isAr ? 'مدير السيتات الحقيقي — KORG Set Manager' : 'KORG Set Manager — Real Binary Engine'}</span>
            </h2>
            <p className="text-xs text-neutral-400 mt-1">
              {isAr
                ? 'قراءة ودمج وتعديل ملفات السيت والبنوك الحقيقية (.STY / .PCG / .PRF / .PAD / .KMP / .PCM / .ZIP) والكتابة المباشرة إلى فلاشة USB OTG أو قرص الأورج.'
                : 'Read, merge, edit, inspect headers, and write real KORG .SET bank files & .ZIP archives directly to USB OTG or KORG DISK.'}
            </p>
          </div>

          {/* Primary Real Action Controls */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={isLoadingSource}
              onClick={() => bankFilesInputRef.current?.click()}
              className="hardware-keycap-gold active-press px-3.5 py-2.5 rounded-xl text-black font-black text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <FolderOpen className="w-4 h-4 shrink-0" />
              <span>
                {isLoadingSource
                  ? isAr
                    ? 'جاري القراءة...'
                    : 'Reading...'
                  : isAr
                  ? 'فتح بنوك وملفات سيت'
                  : 'Select .SET / Bank Files'}
              </span>
            </button>

            {canUseWebDirPickerWrite && (
              <button
                type="button"
                disabled={isLoadingSource}
                onClick={handleOpenFolderViaPicker}
                className="hardware-keycap-dark active-press px-3.5 py-2.5 rounded-xl text-amber-200 font-bold text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <Layers className="w-4 h-4 text-amber-400 shrink-0" />
                <span>{isAr ? 'استعراض المجلد (OTG)' : 'Browse Folder (OTG)'}</span>
              </button>
            )}

            <button
              type="button"
              disabled={isLoadingSource}
              onClick={() => zipInputRef.current?.click()}
              className="hardware-keycap-dark active-press px-3.5 py-2.5 rounded-xl text-amber-200 font-bold text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <FileArchive className="w-4 h-4 text-amber-400 shrink-0" />
              <span>{isAr ? 'فتح ملف .ZIP' : 'Open .ZIP'}</span>
            </button>

            <button
              type="button"
              onClick={handleCreateNewSet}
              className="px-3.5 py-2.5 rounded-xl bg-neutral-900 hover:bg-neutral-800 border border-amber-400/50 text-amber-300 font-black text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 active-press"
            >
              <FolderPlus className="w-4 h-4 shrink-0" />
              <span>{isAr ? '+ إنشاء سيت جديد (.SET)' : '+ Create New .SET'}</span>
            </button>
          </div>
        </div>

        {/* Target Model & Real RAM Capacity Bar */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
          <div className="md:col-span-4 space-y-1">
            <label className="text-[11px] font-bold text-neutral-400 block">
              {isAr ? 'اسم السيت الجديد (.SET)' : 'Target .SET Folder Name'}
            </label>
            <input
              type="text"
              value={targetSet.setName}
              onChange={(e) =>
                setTargetSet((prev) => ({ ...prev, setName: e.target.value }))
              }
              onBlur={(e) =>
                setTargetSet((prev) => ({
                  ...prev,
                  setName: normalizeSetName(e.target.value),
                }))
              }
              dir="ltr"
              className="w-full px-3 py-2 rounded-xl bg-black border border-amber-500/35 text-amber-200 font-mono text-xs focus:outline-none focus:border-amber-400"
            />
          </div>

          <div className="md:col-span-4 space-y-1">
            <label className="text-[11px] font-bold text-neutral-400 block">
              {isAr ? 'موديل الأورج المستهدف (ترويسة + ذاكرة RAM)' : 'Target Korg Model (Header & RAM)'}
            </label>
            <select
              value={targetModel}
              onChange={(e) => setTargetModel(e.target.value as KorgTargetModelId)}
              className="w-full px-3 py-2 rounded-xl bg-black border border-amber-500/35 text-amber-200 font-bold text-xs focus:outline-none focus:border-amber-400"
            >
              {MODEL_ORDER.map((id) => {
                const spec = KORG_TARGET_MODELS[id];
                return (
                  <option key={id} value={id}>
                    {spec.ramCompressedMb && spec.maxSamples
                      ? isAr
                        ? `${spec.name} (${spec.ramMb} MB / ${spec.ramCompressedMb} MB مضغوط · ${spec.maxSamples} سامبل)`
                        : `${spec.name} (${spec.ramMb} MB / ${spec.ramCompressedMb} MB compressed · ${spec.maxSamples} samples)`
                      : `${spec.name} (${spec.ramMb} MB RAM)`}
                  </option>
                );
              })}
            </select>
          </div>

          <div className="md:col-span-4 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] gap-2">
              <span className="font-bold text-neutral-300 flex items-center gap-1.5">
                <Cpu className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span>{isAr ? 'استهلاك ذاكرة السامبل (PCM/KMP)' : 'PCM / KMP RAM Usage'}</span>
              </span>
              <span
                className={`font-mono tabular-nums font-bold ${
                  targetStats.exceedsRam ? 'text-rose-400' : 'text-amber-300'
                }`}
              >
                {targetStats.ramUsedMb.toFixed(2)} MB / {targetStats.ramCapacityMb} MB
              </span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-neutral-900 border border-white/10 overflow-hidden">
              <div
                className={`h-full transition-all duration-200 ${
                  targetStats.exceedsRam || targetStats.exceedsSamples
                    ? 'bg-rose-500'
                    : targetStats.ramPercent > 80
                    ? 'bg-amber-400'
                    : 'bg-gradient-to-r from-amber-500 to-yellow-300'
                }`}
                style={{ width: `${Math.min(100, Math.max(0, targetStats.ramPercent))}%` }}
              />
            </div>
            <div className="text-[10px] text-neutral-400 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 font-mono tabular-nums">
              <span className={targetStats.exceedsRam || targetStats.exceedsSamples ? 'text-rose-400 font-bold' : ''}>
                {targetStats.exceedsRam
                  ? isAr
                    ? `تحذير: يتجاوز سعة ${selectedModelSpec.name} (${targetStats.ramCapacityMb} MB)!`
                    : `Warning: Exceeds ${selectedModelSpec.name} (${targetStats.ramCapacityMb} MB)!`
                  : targetStats.exceedsSamples
                  ? isAr
                    ? `تحذير: يتجاوز حد ${targetStats.maxSamples} سامبل لـ ${selectedModelSpec.name}!`
                    : `Warning: Exceeds ${targetStats.maxSamples} sample limit!`
                  : isAr
                  ? `المتبقي: ${Math.max(0, targetStats.ramCapacityMb - targetStats.ramUsedMb).toFixed(2)} MB`
                  : `Free: ${Math.max(0, targetStats.ramCapacityMb - targetStats.ramUsedMb).toFixed(2)} MB`}
              </span>
              {targetStats.maxSamples !== null && (
                <span className={targetStats.exceedsSamples ? 'text-rose-400 font-bold' : 'text-amber-200'}>
                  {isAr
                    ? `السامبلات: ${targetStats.samplesCount} / ${targetStats.maxSamples}`
                    : `Samples: ${targetStats.samplesCount} / ${targetStats.maxSamples}`}
                </span>
              )}
              <span>{targetStats.ramPercent.toFixed(1)}%</span>
            </div>
            {selectedModelSpec.ramSummaryAr && (
              <div className="text-[10px] text-amber-300/90 font-bold">
                {isAr ? selectedModelSpec.ramSummaryAr : selectedModelSpec.ramSummaryEn}
              </div>
            )}
          </div>
        </div>

        {/* Status / Error Banner */}
        {(sourceError || statusMessage) && (
          <div
            className={`p-3 rounded-xl border text-xs flex items-start justify-between gap-2 ${
              sourceError || statusMessage?.type === 'err'
                ? 'bg-rose-950/50 border-rose-500/50 text-rose-200'
                : statusMessage?.type === 'warn'
                ? 'bg-amber-950/50 border-amber-500/50 text-amber-200'
                : 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200'
            }`}
          >
            <div className="flex items-start gap-2">
              {sourceError || statusMessage?.type === 'err' || statusMessage?.type === 'warn' ? (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>{sourceError || statusMessage?.text}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setSourceError(null);
                setStatusMessage(null);
              }}
              className="text-neutral-400 hover:text-white shrink-0"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
      </section>

      {/* Dual-Pane Workstation: Left = Source Set Explorer, Right = Target New .SET Builder */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-stretch">
        {/* LEFT PANE: Source SET Explorer */}
        <section
          onDragOver={(e) => e.preventDefault()}
          onDrop={handleDropSource}
          className="retina-gold-card rounded-2xl p-4 flex flex-col justify-between space-y-3"
        >
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-white/10">
              <div>
                <h3 className="text-sm font-black text-amber-300">
                  {isAr ? '1. السيت المصدر (قراءة حقيقية)' : '1. Source .SET Explorer'}
                </h3>
                {sourceSet ? (
                  <div className="text-[11px] text-neutral-400 font-mono tabular-nums mt-0.5">
                    {sourceSet.setName} · {sourceSet.files.length} {isAr ? 'ملف' : 'files'} ·{' '}
                    {formatFileSize(sourceSet.totalBytes)}
                  </div>
                ) : (
                  <div className="text-[11px] text-neutral-500 mt-0.5">
                    {isAr
                      ? 'افتح سيت 1 ثم سيت 2 ثم سيت 3 لدمجهم في السيت الهدف'
                      : 'Open Set 1, Set 2, Set 3 sequentially to merge into Target'}
                  </div>
                )}
              </div>

              {sourceSet && (
                <label className="inline-flex items-center gap-1.5 text-[11px] text-amber-200 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={includeDependencies}
                    onChange={(e) => setIncludeDependencies(e.target.checked)}
                    className="accent-amber-400 w-3.5 h-3.5"
                  />
                  <span>
                    {isAr ? 'نسخ MULTISMP و PCM تلقائياً' : 'Auto-copy MULTISMP & PCM'}
                  </span>
                </label>
              )}
            </div>

            {sourceSet ? (
              <>
                {/* Source Subdirectory Tabs */}
                <div className="flex flex-wrap gap-1.5">
                  {[...KORG_CANONICAL_FOLDERS, ...(sourceFolderCounts.OTHER > 0 ? (['OTHER'] as const) : [])].map(
                    (folder) => {
                      const count = sourceFolderCounts[folder] || 0;
                      const active = sourceFolderTab === folder;
                      return (
                        <button
                          key={folder}
                          type="button"
                          onClick={() => setSourceFolderTab(folder)}
                          className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-colors whitespace-nowrap shrink-0 tabular-nums border ${
                            active
                              ? 'bg-amber-400 text-black border-amber-300'
                              : 'bg-neutral-950 text-neutral-300 border-white/10 hover:border-amber-500/40'
                          }`}
                        >
                          {folder} ({count})
                        </button>
                      );
                    }
                  )}
                </div>

                {/* Search & Select All */}
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[180px]">
                    <Search className="w-3.5 h-3.5 text-neutral-500 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
                    <input
                      type="text"
                      value={sourceSearch}
                      onChange={(e) => setSourceSearch(e.target.value)}
                      placeholder={
                        isAr
                          ? `بحث داخل ${sourceFolderTab}...`
                          : `Filter ${sourceFolderTab}...`
                      }
                      className="w-full ps-8 pe-3 py-1.5 rounded-lg bg-black border border-white/15 text-xs text-white placeholder:text-neutral-500 focus:outline-none focus:border-amber-400"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleSelectAllVisibleSource}
                    disabled={visibleSourceFiles.length === 0}
                    className="px-2.5 py-1.5 rounded-lg bg-neutral-900 border border-white/15 text-[11px] font-bold text-neutral-200 hover:border-amber-400/50 disabled:opacity-40 whitespace-nowrap"
                  >
                    {isAr ? 'تحديد الكل' : 'Select All'}
                  </button>
                  <button
                    type="button"
                    onClick={handleClearVisibleSource}
                    disabled={selectedSourcePaths.size === 0}
                    className="px-2.5 py-1.5 rounded-lg bg-neutral-900 border border-white/15 text-[11px] font-bold text-neutral-400 hover:text-white disabled:opacity-40 whitespace-nowrap"
                  >
                    {isAr ? 'إلغاء' : 'Clear'}
                  </button>
                </div>

                {/* Real Source Files List */}
                <div
                  className="max-h-[380px] overflow-y-auto space-y-1.5 pe-1 stage-smooth-surface"
                  style={{ touchAction: 'pan-y' }}
                >
                  {visibleSourceFiles.length === 0 ? (
                    <div className="py-10 text-center text-xs text-neutral-500 border border-dashed border-white/10 rounded-xl">
                      {isAr
                        ? `لا توجد ملفات حقيقية في مجلد ${FOLDER_LABELS[sourceFolderTab].ar} داخل هذا السيت.`
                        : `No real files inside ${sourceFolderTab} in this SET.`}
                    </div>
                  ) : (
                    visibleSourceFiles.map((file) => {
                      const isChecked = selectedSourcePaths.has(file.relativePath);
                      return (
                        <div
                          key={file.id}
                          className={`p-2.5 rounded-xl border transition-colors ${
                            isChecked
                              ? 'bg-amber-500/10 border-amber-400/60'
                              : 'bg-neutral-950/90 border-white/10 hover:border-white/25'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => toggleSourcePathSelection(file.relativePath)}
                              className="flex items-center gap-2.5 text-start min-w-0 flex-1"
                            >
                              <span
                                className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 ${
                                  isChecked
                                    ? 'bg-amber-400 border-amber-300 text-black'
                                    : 'bg-black border-neutral-600'
                                }`}
                              >
                                {isChecked && <Check className="w-3 h-3 stroke-[3]" />}
                              </span>
                              <div className="min-w-0">
                                <div className="text-xs font-bold text-white truncate" dir="ltr">
                                  {file.fileName}
                                </div>
                                <div className="text-[10px] text-neutral-400 font-mono tabular-nums">
                                  {file.relativePath} · {formatFileSize(file.sizeBytes)}
                                  {file.header.isPa4xCompressedOrEncrypted && (
                                    <span className="text-amber-300"> · Pa4X Compressed</span>
                                  )}
                                </div>
                              </div>
                            </button>

                            <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0">
                              {(file.folder === 'SOUND' ||
                                file.folder === 'PERFORM' ||
                                file.ext === 'PCG' ||
                                file.ext === 'PRF' ||
                                file.ext === 'KST') && (
                                <button
                                  type="button"
                                  onClick={() => handleOpenSoundInspector(file)}
                                  className="px-2.5 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 border border-amber-400/55 text-amber-300 font-bold text-[11px] inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                                >
                                  <Music2 className="w-3 h-3" />
                                  <span>
                                    {isAr ? 'استعراض الأصوات بالداخل' : 'Inspect Individual Sounds'}
                                  </span>
                                </button>
                              )}

                              {(file.folder === 'PCM' ||
                                file.folder === 'MULTISMP' ||
                                file.ext === 'PCM' ||
                                file.ext === 'KMP' ||
                                file.ext === 'KSF') && (
                                <>
                                  <button
                                    type="button"
                                    disabled={busyWavId === `entry_${file.id}`}
                                    onClick={() => handlePreviewEntryWav(file)}
                                    className={`px-2.5 py-1.5 rounded-lg font-bold text-[11px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 border ${
                                      playingSampleId === `entry_${file.id}`
                                        ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200'
                                        : 'bg-sky-500/15 hover:bg-sky-500/30 border-sky-400/50 text-sky-200'
                                    } disabled:opacity-50`}
                                    title={isAr ? 'استماع للعينات الحقيقية المستخرجة' : 'Preview extracted real WAV audio'}
                                  >
                                    {playingSampleId === `entry_${file.id}` ? (
                                      <Square className="w-3 h-3 fill-current" />
                                    ) : (
                                      <Play className="w-3 h-3 fill-current" />
                                    )}
                                    <span>
                                      {playingSampleId === `entry_${file.id}`
                                        ? isAr
                                          ? 'إيقاف'
                                          : 'Stop'
                                        : isAr
                                        ? 'استماع'
                                        : 'Listen'}
                                    </span>
                                  </button>

                                  <button
                                    type="button"
                                    disabled={busyWavId === `extract_${file.id}`}
                                    onClick={() => handleOpenPcmExtractorModal(file)}
                                    className="px-2.5 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 border border-emerald-400/50 text-emerald-300 font-bold text-[11px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-50"
                                    title={isAr ? 'استعراض واستخراج كل عينات WAV الحقيقية بالداخل' : 'Extract all real .WAV samples inside'}
                                  >
                                    <FileAudio className="w-3 h-3" />
                                    <span>{isAr ? 'استخراج عينات' : 'Extract Samples'}</span>
                                  </button>

                                  <button
                                    type="button"
                                    disabled={busyWavId === `export_${file.id}`}
                                    onClick={() => handleExportEntryWav(file)}
                                    className="px-2.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/30 border border-emerald-400/55 text-emerald-200 font-bold text-[11px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-50"
                                    title={isAr ? 'تصدير ملف .WAV حقيقي جاهز للأورج' : 'Export real .WAV for keyboard'}
                                  >
                                    <Download className="w-3 h-3" />
                                    <span>{isAr ? 'تصدير .WAV' : 'Export .WAV'}</span>
                                  </button>
                                </>
                              )}

                              <button
                                type="button"
                                onClick={() => handleCopyPathsToTarget([file.relativePath])}
                                className="px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/30 border border-amber-400/40 text-amber-200 font-bold text-[11px] inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                              >
                                <Copy className="w-3 h-3" />
                                <span>{isAr ? 'نسخ' : 'Copy'}</span>
                              </button>
                            </div>
                          </div>

                          {renderHeaderInspector(file)}
                        </div>
                      );
                    })
                  )}
                </div>
              </>
            ) : (
              <div className="py-12 px-4 text-center border border-dashed border-amber-500/30 rounded-xl bg-black/40 space-y-3">
                <FolderOpen className="w-8 h-8 text-amber-400 mx-auto" />
                <div className="text-sm font-bold text-amber-200">
                  {isAr ? 'اختر مجلد .SET أو ملف .ZIP حقيقي للبدء' : 'Load a Real .SET Folder or .ZIP Archive'}
                </div>
                <p className="text-xs text-neutral-400 max-w-md mx-auto leading-relaxed">
                  {isAr
                    ? 'لن تظهر أي بيانات وهمية هنا — بمجرد اختيار مجلد من الهاتف أو فلاشة USB OTG أو ملف .ZIP، سيتم فحص STYLE و SOUND و PERFORM و PAD و MULTISMP و PCM بأحجامها الحقيقية.'
                    : 'Zero mock data: open a real .SET folder from device storage, USB OTG, or a .ZIP archive to inspect real STYLE, SOUND, PERFORM, PAD, MULTISMP, and PCM files.'}
                </p>
              </div>
            )}
          </div>

          {/* Copy Selected Button */}
          {sourceSet && (
            <div className="pt-2 border-t border-white/10 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-neutral-400 font-mono tabular-nums">
                {isAr
                  ? `المحدد: ${selectedSourcePaths.size} عنصر`
                  : `Selected: ${selectedSourcePaths.size} item(s)`}
              </span>
              <button
                type="button"
                disabled={selectedSourcePaths.size === 0}
                onClick={() => handleCopyPathsToTarget(Array.from(selectedSourcePaths))}
                className="hardware-keycap-gold active-press px-4 py-2 rounded-xl text-black font-black text-xs inline-flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>
                  {isAr
                    ? `نسخ المحدد إلى السيت الهدف (${selectedSourcePaths.size})`
                    : `Copy Selected to Target (${selectedSourcePaths.size})`}
                </span>
              </button>
            </div>
          )}
        </section>

        {/* RIGHT PANE: Target New .SET Builder */}
        <section className="retina-gold-card rounded-2xl p-4 flex flex-col justify-between space-y-3">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-white/10">
              <div>
                <h3 className="text-sm font-black text-amber-300">
                  {isAr ? '2. السيت الجديد قيد البناء (Target .SET)' : '2. Target .SET Builder'}
                </h3>
                <div className="text-[11px] text-neutral-400 font-mono tabular-nums mt-0.5">
                  {normalizeSetName(targetSet.setName)} · {targetStats.totalFiles} {isAr ? 'ملف' : 'files'} ·{' '}
                  {formatFileSize(targetStats.totalBytes)}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={undoStack.length === 0}
                  onClick={handleUndo}
                  className="px-3 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 border border-amber-400/40 text-amber-200 font-bold text-xs inline-flex items-center gap-1.5 disabled:opacity-35 whitespace-nowrap"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  <span>
                    {isAr ? `تراجع (${undoStack.length})` : `Undo (${undoStack.length})`}
                  </span>
                </button>
              </div>
            </div>

            {/* Explicit Pa4X Compression Warning for Pa3X / Pa600 / Pa900 */}
            {targetStats.pa4xCompressedWarnings.length > 0 && (
              <div className="p-3 rounded-xl bg-rose-950/60 border border-rose-500/60 text-rose-100 text-xs space-y-1.5">
                <div className="font-black text-rose-300 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    {isAr
                      ? `تحذير توافق Pa4X: ${targetStats.pa4xCompressedWarnings.length} ملف يحتوي عينات مضغوطة/مشفرة لا يعمل على ${selectedModelSpec.name} بدون PA Manager!`
                      : `Pa4X Compression Warning: ${targetStats.pa4xCompressedWarnings.length} file(s) contain compressed/encrypted Pa4X samples unsupported on ${selectedModelSpec.name} without PA Manager!`}
                  </span>
                </div>
                <ul className="list-disc list-inside text-[11px] text-rose-200 font-mono space-y-0.5 max-h-24 overflow-y-auto">
                  {targetStats.pa4xCompressedWarnings.map((w) => (
                    <li key={w.relativePath}>
                      {w.relativePath} — {isAr ? w.reasonAr : w.reasonEn}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Target Subdirectory Tabs */}
            <div className="flex flex-wrap gap-1.5">
              {[...KORG_CANONICAL_FOLDERS, ...(targetStats.folderCounts.OTHER > 0 ? (['OTHER'] as const) : [])].map(
                (folder) => {
                  const count = targetStats.folderCounts[folder] || 0;
                  const active = targetFolderTab === folder;
                  return (
                    <button
                      key={folder}
                      type="button"
                      onClick={() => setTargetFolderTab(folder)}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-colors whitespace-nowrap shrink-0 tabular-nums border ${
                        active
                          ? 'bg-amber-400 text-black border-amber-300'
                          : 'bg-neutral-950 text-neutral-300 border-white/10 hover:border-amber-500/40'
                      }`}
                    >
                      {folder} ({count})
                    </button>
                  );
                }
              )}
            </div>

            {/* Search Filter in Target */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-neutral-500 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
              <input
                type="text"
                value={targetSearch}
                onChange={(e) => setTargetSearch(e.target.value)}
                placeholder={
                  isAr
                    ? `بحث داخل ${targetFolderTab} في السيت الجديد...`
                    : `Filter ${targetFolderTab} in target .SET...`
                }
                className="w-full ps-8 pe-3 py-1.5 rounded-lg bg-black border border-white/15 text-xs text-white placeholder:text-neutral-500 focus:outline-none focus:border-amber-400"
              />
            </div>

            {/* Real Target Files List */}
            <div
              className="max-h-[380px] overflow-y-auto space-y-1.5 pe-1 stage-smooth-surface"
              style={{ touchAction: 'pan-y' }}
            >
              {visibleTargetFiles.length === 0 ? (
                <div className="py-10 text-center text-xs text-neutral-500 border border-dashed border-white/10 rounded-xl">
                  {targetSet.files.length === 0
                    ? isAr
                      ? 'السيت الهدف فارغ حالياً. انسخ إيقاعات أو أصوات من السيت المصدر لبناء سيتك المدمج.'
                      : 'Target .SET is empty. Copy Styles, Sounds, Performances, or Pads from Source.'
                    : isAr
                    ? `لا توجد ملفات في مجلد ${FOLDER_LABELS[targetFolderTab].ar}.`
                    : `No files in ${targetFolderTab}.`}
                </div>
              ) : (
                visibleTargetFiles.map((file) => (
                  <div
                    key={file.id}
                    className="p-2.5 rounded-xl bg-neutral-950/90 border border-white/10 hover:border-amber-500/35"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-amber-200 truncate" dir="ltr">
                          {file.fileName}
                        </div>
                        <div className="text-[10px] text-neutral-400 font-mono tabular-nums">
                          {file.relativePath} · {formatFileSize(file.sizeBytes)}
                          {file.sourceSetName ? ` · ${file.sourceSetName}` : ''}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {(file.folder === 'PCM' ||
                          file.folder === 'MULTISMP' ||
                          file.ext === 'PCM' ||
                          file.ext === 'KMP' ||
                          file.ext === 'KSF') && (
                          <>
                            <button
                              type="button"
                              disabled={busyWavId === `entry_${file.id}`}
                              onClick={() => handlePreviewEntryWav(file)}
                              className={`px-2 py-1.5 rounded-lg font-bold text-[11px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 border ${
                                playingSampleId === `entry_${file.id}`
                                  ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200'
                                  : 'bg-sky-500/15 hover:bg-sky-500/30 border-sky-400/50 text-sky-200'
                              } disabled:opacity-50`}
                            >
                              {playingSampleId === `entry_${file.id}` ? (
                                <Square className="w-3 h-3 fill-current" />
                              ) : (
                                <Play className="w-3 h-3 fill-current" />
                              )}
                              <span>
                                {playingSampleId === `entry_${file.id}`
                                  ? isAr
                                    ? 'إيقاف'
                                    : 'Stop'
                                  : isAr
                                  ? 'استماع'
                                  : 'Listen'}
                              </span>
                            </button>

                            <button
                              type="button"
                              disabled={busyWavId === `export_${file.id}`}
                              onClick={() => handleExportEntryWav(file)}
                              className="px-2 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/30 border border-emerald-400/55 text-emerald-200 font-bold text-[11px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-50"
                            >
                              <Download className="w-3 h-3" />
                              <span>.WAV</span>
                            </button>
                          </>
                        )}

                        <button
                          type="button"
                          onClick={() => handleDeleteTargetFile(file.relativePath)}
                          className="px-2.5 py-1.5 rounded-lg bg-rose-950/60 hover:bg-rose-900/70 border border-rose-500/40 text-rose-200 font-bold text-[11px] inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                          title={isAr ? 'حذف الملف' : 'Delete file'}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>{isAr ? 'حذف' : 'Delete'}</span>
                        </button>
                      </div>
                    </div>

                    {renderHeaderInspector(file)}
                  </div>
                ))
              )}
            </div>
          </div>

          {/* 32-Byte Header Patch Preview Drawer Toggle */}
          {headerPatchReports.length > 0 && (
            <div className="pt-2 border-t border-white/10">
              <button
                type="button"
                onClick={() => setShowPatchPreview((v) => !v)}
                className="w-full flex items-center justify-between text-xs font-bold text-amber-300 hover:text-amber-200 py-1"
              >
                <span>
                  {isAr
                    ? `معاينة تعديل الـ 32 بايت الأولى (.STY / .PCG / .PRF) لموديل ${selectedModelSpec.name} (${headerPatchReports.length} ملف)`
                    : `32-Byte Header Patch Preview for ${selectedModelSpec.name} (${headerPatchReports.length} files)`}
                </span>
                {showPatchPreview ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </button>

              {showPatchPreview && (
                <div className="mt-2 max-h-40 overflow-y-auto space-y-1.5 bg-black/75 border border-white/10 rounded-xl p-2.5 text-[10px] font-mono">
                  {headerPatchReports.map((rep) => (
                    <div key={rep.relativePath} className="pb-1.5 border-b border-white/10 last:border-b-0">
                      <div className="flex items-center justify-between gap-2 text-amber-200">
                        <span>{rep.relativePath}</span>
                        <span className={rep.wasPatched ? 'text-emerald-400' : 'text-neutral-400'}>
                          {rep.wasPatched ? 'PATCHED' : 'PRESERVED'}
                        </span>
                      </div>
                      <div className="text-neutral-400">{rep.note}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Export & Direct USB / KORG DISK Write Section */}
      <section className="oled-metal-panel border border-amber-500/35 rounded-2xl p-4 sm:p-5 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1">
            <h3 className="text-sm font-black text-amber-300 flex items-center gap-2">
              <Usb className="w-4 h-4 text-amber-400 shrink-0" />
              <span>
                {isAr
                  ? '3. التصدير والكتابة المباشرة إلى فلاشة USB OTG أو قرص الأورج (KORG DISK)'
                  : '3. Export & Direct Write to USB OTG / KORG DISK'}
              </span>
            </h3>
            <p className="text-[11px] text-neutral-400">
              {isAr
                ? 'صدّر السيت الجديد كملف .SET.ZIP مضغوط، أو احفظ مجلد .SET مباشرة على القرص/الفلاشة عبر المتصفح الداعم.'
                : 'Export as compressed .SET.ZIP or write the complete .SET folder directly via supported browsers.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {canWriteDirectFolder && (
              <button
                type="button"
                disabled={isExporting || targetSet.files.length === 0}
                onClick={handleWriteDirectToDisk}
                className="hardware-keycap-gold active-press px-4 py-2.5 rounded-xl text-black font-black text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-45"
              >
                <Usb className="w-4 h-4 shrink-0" />
                <span>
                  {isAr ? 'كتابة مجلد .SET مباشرة على القرص' : 'Write .SET Folder Directly'}
                </span>
              </button>
            )}

            <button
              type="button"
              disabled={isExporting || targetSet.files.length === 0}
              onClick={handleExportZip}
              className="hardware-keycap-gold active-press px-4 py-2.5 rounded-xl text-black font-black text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-45"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span>
                {isExporting
                  ? isAr
                    ? 'جاري التصدير...'
                    : 'Exporting...'
                  : isAr
                  ? 'تصدير .SET.ZIP'
                  : 'Export .SET.ZIP'}
              </span>
            </button>
          </div>
        </div>

        {/* Live Write Progress */}
        {exportProgress && (
          <div className="space-y-1 pt-2 border-t border-white/10">
            <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-amber-200">
              <span className="truncate">{exportProgress.file}</span>
              <span>
                {exportProgress.current} / {exportProgress.total}
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-neutral-900 overflow-hidden">
              <div
                className="h-full bg-amber-400 transition-all duration-150"
                style={{
                  width: `${
                    exportProgress.total > 0
                      ? Math.round((exportProgress.current / exportProgress.total) * 100)
                      : 0
                  }%`,
                }}
              />
            </div>
          </div>
        )}
      </section>
        </>
      )}

      {paWorkspaceTab === 'extractor' && (
        <section
          onDragOver={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onDrop={handleExtractorDrop}
          className="oled-metal-panel border border-amber-500/45 rounded-2xl p-4 sm:p-6 space-y-5 shadow-2xl"
        >
          {/* Header & Primary Large Action Buttons */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-amber-500/20">
            <div>
              <h2 className="text-lg sm:text-xl font-black text-amber-300 flex items-center gap-2.5">
                <FileAudio className="w-5 h-5 text-amber-400 shrink-0" />
                <span>
                  {isAr
                    ? 'مستخرج الأصوات والطبلة والإيقاعات — Kronos, Korg Pa & Yamaha'
                    : 'Kronos, Korg Pa & Yamaha Real Audio & Style Extractor'}
                </span>
              </h2>
              <p className="text-xs text-neutral-400 mt-1">
                {isAr
                  ? 'استخراج الأصوات وضربات الطبلة واللوبات بصيغة 44100 Hz 16-bit Mono WAV، وتحويل إيقاعات .STY إلى .MID قياسي جاهز للأورج.'
                  : 'Extract genuine voices, drum hits & loops as 44100 Hz 16-bit Mono WAV, and convert Korg Pa & Yamaha .STY styles into clean .MID.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                disabled={isBatchExtracting}
                onClick={() => extractorFilesInputRef.current?.click()}
                className="hardware-keycap-gold active-press px-4 py-3 rounded-xl text-black font-black text-xs sm:text-sm inline-flex items-center gap-2 whitespace-nowrap disabled:opacity-50"
              >
                <Upload className="w-4 h-4 shrink-0" />
                <span>
                  {isBatchExtracting
                    ? isAr
                      ? 'جاري الاستخراج...'
                      : 'Extracting...'
                    : isAr
                    ? 'استيراد ملفات (Kronos / Pa / Yamaha)'
                    : 'Import Files (Kronos / Pa / Yamaha)'}
                </span>
              </button>

              <button
                type="button"
                disabled={isBatchExtracting}
                onClick={() => extractorZipInputRef.current?.click()}
                className="hardware-keycap-dark active-press px-4 py-3 rounded-xl text-amber-200 font-bold text-xs sm:text-sm inline-flex items-center gap-2 whitespace-nowrap disabled:opacity-50"
              >
                <FileArchive className="w-4 h-4 shrink-0 text-amber-400" />
                <span>{isAr ? 'فتح سيت .ZIP / .PPF' : 'Open .ZIP / .PPF'}</span>
              </button>

              {sourceSet && (
                <button
                  type="button"
                  disabled={isBatchExtracting}
                  onClick={handleExtractFromOpenedSourceSet}
                  className="px-4 py-3 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/50 text-amber-200 font-black text-xs sm:text-sm inline-flex items-center gap-2 whitespace-nowrap disabled:opacity-50"
                >
                  <FolderOpen className="w-4 h-4 shrink-0 text-amber-300" />
                  <span>
                    {isAr
                      ? `استخراج من السيت المفتوح (${sourceSet.setName})`
                      : `Extract from Loaded Set (${sourceSet.setName})`}
                  </span>
                </button>
              )}
            </div>
          </div>

          {/* Warning / Error Banner (shown only if extraction failed or hit encrypted files) */}
          {unifiedOutcome && (unifiedOutcome.errorAr || unifiedOutcome.skippedEncryptedFiles.length > 0) && (
            <div className="px-4 py-3 rounded-xl bg-amber-500/10 border border-amber-500/40 text-amber-200 text-xs flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                {unifiedOutcome.errorAr && (
                  <div className="font-bold">
                    {isAr ? unifiedOutcome.errorAr : unifiedOutcome.errorEn}
                  </div>
                )}
                {unifiedOutcome.skippedEncryptedFiles.length > 0 && (
                  <div className="text-amber-300/90">
                    {isAr
                      ? `ملفات محمية أو غير مدعومة تم تجاوزها: ${unifiedOutcome.skippedEncryptedFiles.slice(0, 6).join('، ')}`
                      : `Skipped protected/unsupported files: ${unifiedOutcome.skippedEncryptedFiles.slice(0, 6).join(', ')}`}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Empty / Drop State vs Real Extracted Items */}
          {!unifiedOutcome ? (
            <div className="py-12 px-4 rounded-2xl border-2 border-dashed border-amber-500/35 bg-black/55 text-center space-y-4">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-amber-500/15 border border-amber-400/40 flex items-center justify-center">
                <Volume2 className="w-7 h-7 text-amber-400" />
              </div>
              <div className="space-y-1.5">
                <div className="text-sm sm:text-base font-black text-amber-200">
                  {isAr
                    ? 'اختر ملفات Kronos أو Korg Pa أو Yamaha أو أسقط مجلد السيت هنا'
                    : 'Select Korg Kronos, Korg Pa, or Yamaha files or drop a folder here'}
                </div>
                <div className="text-xs text-neutral-400 leading-relaxed">
                  {isAr
                    ? 'Korg Pa (.sty · .pcm · .kmp · .pcg · .zip) | Yamaha (.ppf · .uvn · .uvd · .tvn · .tvd · .udr · .tdr · .sty) | Kronos (.ksc · .ksf · .kmp)'
                    : 'Korg Pa (.sty, .pcm, .kmp, .pcg, .zip) | Yamaha (.ppf, .uvn, .uvd, .tvn, .tvd, .udr, .tdr, .sty) | Kronos (.ksc, .ksf, .kmp)'}
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => extractorFilesInputRef.current?.click()}
                  className="hardware-keycap-gold active-press px-5 py-3 rounded-xl text-black font-black text-sm inline-flex items-center gap-2"
                >
                  <Upload className="w-4 h-4" />
                  <span>{isAr ? 'اختر ملفات الأصوات والطبلة والإيقاعات' : 'Choose Audio / Style Files'}</span>
                </button>
                {sourceSet && (
                  <button
                    type="button"
                    onClick={handleExtractFromOpenedSourceSet}
                    className="hardware-keycap-dark active-press px-5 py-3 rounded-xl text-amber-200 font-bold text-sm inline-flex items-center gap-2"
                  >
                    <FolderOpen className="w-4 h-4 text-amber-400" />
                    <span>{isAr ? 'استخراج من السيت المفتوح' : 'Use Opened Set'}</span>
                  </button>
                )}
              </div>
            </div>
          ) : unifiedOutcome.items.length === 0 ? (
            <div className="py-10 px-4 rounded-2xl border border-dashed border-white/15 bg-black/45 text-center text-xs text-neutral-400">
              {isAr
                ? 'لم يتم العثور على عينات صوتية أو إيقاعات غير مشفرة في الملفات المختارة.'
                : 'No unencrypted audio samples or styles found in the selected files.'}
            </div>
          ) : (
            <div className="space-y-4">
              {/* Quick Category Filter Bar + Search */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  {(
                    [
                      {
                        id: 'all',
                        labelAr: `الكل (${extractorCounts.all})`,
                        labelEn: `All (${extractorCounts.all})`,
                      },
                      {
                        id: 'voice_wav',
                        labelAr: `أصوات WAV (${extractorCounts.voice_wav})`,
                        labelEn: `Voices WAV (${extractorCounts.voice_wav})`,
                      },
                      {
                        id: 'drum_wav',
                        labelAr: `طبلة ولوبات WAV (${extractorCounts.drum_wav})`,
                        labelEn: `Drums & Loops WAV (${extractorCounts.drum_wav})`,
                      },
                      {
                        id: 'style_mid',
                        labelAr: `إيقاعات STY → MID (${extractorCounts.style_mid})`,
                        labelEn: `Styles STY → MID (${extractorCounts.style_mid})`,
                      },
                    ] as const
                  ).map((tab) => {
                    const active = extractorFilter === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setExtractorFilter(tab.id)}
                        className={`px-3.5 py-2 rounded-xl text-xs font-black transition-all whitespace-nowrap border ${
                          active
                            ? 'hardware-keycap-gold text-black border-amber-300 shadow-md'
                            : 'bg-black/80 hover:bg-neutral-900 text-amber-200/85 border-amber-500/30'
                        }`}
                      >
                        {isAr ? tab.labelAr : tab.labelEn}
                      </button>
                    );
                  })}
                </div>

                <div className="relative w-full lg:w-80 shrink-0">
                  <Search className="w-4 h-4 text-neutral-500 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
                  <input
                    type="text"
                    value={batchSearch}
                    onChange={(e) => setBatchSearch(e.target.value)}
                    placeholder={
                      isAr
                        ? 'ابحث بالاسم أو رقم الملف أو الدرجة (C4 / Violin / Maksum)...'
                        : 'Search instrument, style, file #, or note (C4, Violin)...'
                    }
                    className="w-full ps-9 pe-3 py-2 rounded-xl bg-black border border-amber-500/30 text-xs text-white placeholder:text-neutral-500 focus:outline-none focus:border-amber-400"
                  />
                </div>
              </div>

              {/* Clean Pa5X Black & Gold Sample & Style Cards */}
              {filteredUnifiedItems.length === 0 ? (
                <div className="py-8 text-center text-xs text-neutral-400 border border-dashed border-white/10 rounded-xl">
                  {isAr ? 'لا توجد عناصر تطابق الفلتر أو البحث.' : 'No items match the selected filter or search.'}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-[62dvh] overflow-y-auto pe-1 stage-smooth-surface">
                  {filteredUnifiedItems.map((item) => {
                    const isPlayingThis = playingSampleId === item.id;
                    const isBusyExport = busyWavId === `sample_export_${item.id}`;
                    const platformBadgeClass =
                      item.platformBadge === 'YAMAHA'
                        ? 'bg-sky-500/15 border-sky-400/60 text-sky-300'
                        : item.platformBadge === 'KRONOS'
                        ? 'bg-emerald-500/15 border-emerald-400/60 text-emerald-300'
                        : 'bg-amber-500/15 border-amber-400/60 text-amber-300';

                    const categoryBadgeLabel =
                      item.category === 'style_mid'
                        ? isAr
                          ? 'إيقاع STY → MID'
                          : 'STYLE MID'
                        : item.category === 'drum_wav'
                        ? isAr
                          ? 'طبلة/لوب WAV'
                          : 'DRUM / LOOP WAV'
                        : isAr
                        ? 'صوت WAV'
                        : 'VOICE WAV';

                    return (
                      <div
                        key={item.id}
                        className={`rounded-2xl p-4 border transition-all flex flex-col justify-between gap-3 ${
                          isPlayingThis
                            ? 'bg-amber-500/15 border-amber-400 shadow-lg shadow-amber-500/10'
                            : 'bg-neutral-950/95 border-amber-500/25 hover:border-amber-400/60'
                        }`}
                      >
                        <div className="min-w-0 space-y-2">
                          {/* Top Badges Row: Platform + Category + Root Key / BPM */}
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`rounded-md border px-2 py-0.5 text-[10px] font-black tracking-wide ${platformBadgeClass}`}
                              >
                                {item.platformBadge}
                              </span>
                              <span className="rounded-md bg-white/5 border border-white/15 text-neutral-300 px-2 py-0.5 text-[10px] font-bold">
                                {categoryBadgeLabel}
                              </span>
                            </div>

                            {item.rootKeyLabel && (
                              <span
                                className="shrink-0 rounded-md bg-amber-500/20 border border-amber-400/70 text-amber-300 font-black px-2 py-0.5 text-[11px] font-mono tabular-nums whitespace-nowrap"
                                dir="auto"
                              >
                                {item.category === 'style_mid'
                                  ? item.rootKeyLabel
                                  : isAr
                                  ? `درجة: ${item.rootKeyLabel}`
                                  : `Root: ${item.rootKeyLabel}`}
                              </span>
                            )}
                          </div>

                          {/* Real Instrument / Drum / Style Name */}
                          <div
                            className="text-sm sm:text-base font-black text-amber-200 truncate"
                            dir="ltr"
                            title={item.displayTitle}
                          >
                            {item.displayTitle}
                          </div>

                          {/* Technical Summary Row */}
                          <div className="text-xs text-neutral-400 font-mono tabular-nums flex flex-wrap items-center gap-x-2" dir="ltr">
                            <span>{item.durationSeconds.toFixed(2)} s</span>
                            <span>· {item.sizeKb.toFixed(1)} KB</span>
                            {item.category === 'style_mid' ? (
                              <span>
                                · {item.noteCount || 0} MIDI events
                              </span>
                            ) : (
                              <span>· 44100 Hz 16-bit WAV</span>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2.5">
                          <button
                            type="button"
                            onClick={() => handlePlayUnifiedItem(item)}
                            className={`px-3 py-2.5 rounded-xl font-black text-xs sm:text-sm inline-flex items-center justify-center gap-2 border transition-colors ${
                              isPlayingThis
                                ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200'
                                : 'bg-black hover:bg-neutral-900 border-amber-500/40 text-amber-200'
                            }`}
                          >
                            {isPlayingThis ? (
                              <Square className="w-3.5 h-3.5 fill-current" />
                            ) : (
                              <Play className="w-3.5 h-3.5 fill-current" />
                            )}
                            <span>
                              {isPlayingThis
                                ? isAr
                                  ? 'إيقاف'
                                  : 'Stop'
                                : isAr
                                ? '▶ استماع'
                                : '▶ Listen'}
                            </span>
                          </button>

                          <button
                            type="button"
                            disabled={isBusyExport}
                            onClick={() => handleExportUnifiedItem(item)}
                            className="hardware-keycap-gold active-press px-3 py-2.5 rounded-xl text-black font-black text-xs sm:text-sm inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                          >
                            <Download className="w-3.5 h-3.5 shrink-0" />
                            <span>
                              {item.category === 'style_mid'
                                ? isAr
                                  ? 'تصدير MID للأورج'
                                  : 'Export .MID'
                                : isAr
                                ? 'تصدير WAV للأورج'
                                : 'Export WAV'}
                            </span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Individual Sound / Performance Binary Inspector Modal */}
      {soundInspection && (
        <div className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-3">
          <div className="oled-metal-panel border border-amber-500/60 rounded-2xl p-4 sm:p-5 max-w-2xl w-full max-h-[88dvh] flex flex-col space-y-3 shadow-2xl">
            <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-white/10">
              <div>
                <h3 className="text-sm sm:text-base font-black text-amber-300 flex items-center gap-2">
                  <Music2 className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>
                    {isAr
                      ? `الأصوات الفردية داخل ${soundInspection.entry.fileName}`
                      : `Individual Sounds inside ${soundInspection.entry.fileName}`}
                  </span>
                </h3>
                <div className="text-[11px] text-neutral-400 font-mono mt-0.5">
                  {soundInspection.bankLabel} · MSB {soundInspection.msb} / LSB {soundInspection.lsb} ·{' '}
                  {soundInspection.sounds.length} {isAr ? 'صوت مكتشف' : 'sound(s) found'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSoundInspection(null);
                  setSelectedIndividualSoundIds(new Set());
                }}
                className="text-neutral-400 hover:text-white p-1"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Search & Batch Controls */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[180px]">
                <Search className="w-3.5 h-3.5 text-neutral-500 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
                <input
                  type="text"
                  value={soundInspectorSearch}
                  onChange={(e) => setSoundInspectorSearch(e.target.value)}
                  placeholder={isAr ? 'ابحث باسم الصوت أو رقمه...' : 'Filter by sound name or #...'}
                  className="w-full ps-8 pe-3 py-1.5 rounded-lg bg-black border border-white/15 text-xs text-white placeholder:text-neutral-500 focus:outline-none focus:border-amber-400"
                />
              </div>
              <button
                type="button"
                disabled={filteredInspectorSounds.length === 0}
                onClick={() =>
                  setSelectedIndividualSoundIds((prev) => {
                    const next = new Set(prev);
                    filteredInspectorSounds.forEach((s) => next.add(s.id));
                    return next;
                  })
                }
                className="px-2.5 py-1.5 rounded-lg bg-neutral-900 border border-white/15 text-[11px] font-bold text-neutral-200 hover:border-amber-400/50 disabled:opacity-40 whitespace-nowrap"
              >
                {isAr ? 'تحديد الكل' : 'Select All'}
              </button>
              <button
                type="button"
                disabled={selectedIndividualSoundIds.size === 0}
                onClick={() => setSelectedIndividualSoundIds(new Set())}
                className="px-2.5 py-1.5 rounded-lg bg-neutral-900 border border-white/15 text-[11px] font-bold text-neutral-400 hover:text-white disabled:opacity-40 whitespace-nowrap"
              >
                {isAr ? 'إلغاء' : 'Clear'}
              </button>
            </div>

            {/* Extracted Individual Sounds List */}
            <div
              className="flex-1 min-h-[200px] max-h-[48dvh] overflow-y-auto space-y-1.5 pe-1 stage-smooth-surface"
              style={{ touchAction: 'pan-y' }}
            >
              {filteredInspectorSounds.length === 0 ? (
                <div className="py-10 px-4 text-center text-xs text-neutral-400 border border-dashed border-white/15 rounded-xl">
                  {soundInspection.sounds.length === 0
                    ? isAr
                      ? 'لم يتم العثور على أسماء أصوات مقروءة داخل هذا الملف (قد يكون مشفراً أو فارغاً). يمكنك نسخ الملف كاملاً من القائمة الرئيسية.'
                      : 'No readable unencrypted sound slots detected inside this binary file. You can still copy the full bank file.'
                    : isAr
                    ? 'لا توجد أصوات تطابق البحث.'
                    : 'No sounds match your filter.'}
                </div>
              ) : (
                filteredInspectorSounds.map((snd) => {
                  const checked = selectedIndividualSoundIds.has(snd.id);
                  const totalLinkedCount = snd.linkedKmpPaths.length + snd.linkedPcmPaths.length;
                  const playKey = `ind_${snd.id}`;
                  const isPlayingThis = playingSampleId === playKey;
                  const isBusyThis =
                    busyWavId === playKey || busyWavId === `ind_exp_${snd.id}`;
                  return (
                    <div
                      key={snd.id}
                      className={`w-full p-2.5 rounded-xl border transition-colors flex flex-wrap items-center justify-between gap-2 ${
                        checked
                          ? 'bg-amber-500/15 border-amber-400/70'
                          : 'bg-neutral-950/90 border-white/10 hover:border-white/25'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => toggleIndividualSoundSelection(snd.id)}
                        className="flex items-center gap-2.5 min-w-0 flex-1 text-start"
                      >
                        <span
                          className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 ${
                            checked
                              ? 'bg-amber-400 border-amber-300 text-black'
                              : 'bg-black border-neutral-600'
                          }`}
                        >
                          {checked && <Check className="w-3 h-3 stroke-[3]" />}
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-black text-amber-200 truncate" dir="ltr">
                            #{String(snd.programNumber).padStart(2, '0')} · {snd.name}
                          </div>
                          <div className="text-[10px] text-neutral-400 font-mono truncate">
                            {snd.locationLabel}
                          </div>
                        </div>
                      </button>

                      <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0 font-mono tabular-nums text-[10px]">
                        {totalLinkedCount > 0 ? (
                          <>
                            <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-400/35 text-amber-300">
                              {snd.linkedKmpPaths.length} KMP · {snd.linkedPcmPaths.length} PCM (
                              {formatFileSize(snd.linkedSamplesBytes)})
                            </span>
                            <button
                              type="button"
                              disabled={isBusyThis}
                              onClick={() => handlePreviewIndividualSoundWav(snd)}
                              className={`px-2 py-1 rounded-lg font-sans font-bold text-[11px] inline-flex items-center gap-1 border whitespace-nowrap ${
                                isPlayingThis
                                  ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200'
                                  : 'bg-sky-500/15 hover:bg-sky-500/30 border-sky-400/50 text-sky-200'
                              } disabled:opacity-50`}
                              title={isAr ? 'استماع للعينة الحقيقية قبل التصدير' : 'Preview extracted WAV audio'}
                            >
                              {isPlayingThis ? (
                                <Square className="w-3 h-3 fill-current" />
                              ) : (
                                <Play className="w-3 h-3 fill-current" />
                              )}
                              <span>
                                {isPlayingThis
                                  ? isAr
                                    ? 'إيقاف'
                                    : 'Stop'
                                  : isAr
                                  ? 'استماع'
                                  : 'Listen'}
                              </span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusyThis}
                              onClick={() => handleExportIndividualSoundWav(snd)}
                              className="px-2 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/30 border border-emerald-400/55 text-emerald-200 font-sans font-bold text-[11px] inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-50"
                              title={isAr ? 'تصدير .WAV حقيقي للأورج' : 'Export real .WAV for keyboard'}
                            >
                              <Download className="w-3 h-3" />
                              <span>{isAr ? 'تصدير .WAV' : 'Export .WAV'}</span>
                            </button>
                          </>
                        ) : (
                          <span className="text-neutral-500">
                            {isAr ? 'داخلي / بدون PCM' : 'Internal / No PCM'}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Footer Action */}
            <div className="pt-2.5 border-t border-white/10 flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-1.5 text-[11px] text-amber-200 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeDependencies}
                  onChange={(e) => setIncludeDependencies(e.target.checked)}
                  className="accent-amber-400 w-3.5 h-3.5"
                />
                <span>
                  {isAr
                    ? 'نسخ MULTISMP و PCM الخاصة بالأصوات المحددة فقط'
                    : 'Copy MULTISMP & PCM for selected sounds only'}
                </span>
              </label>

              <button
                type="button"
                disabled={selectedIndividualSoundIds.size === 0}
                onClick={handleCopySelectedIndividualSounds}
                className="hardware-keycap-gold active-press px-4 py-2 rounded-xl text-black font-black text-xs inline-flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>
                  {isAr
                    ? `نسخ الأصوات المحددة إلى السيت الهدف (${selectedIndividualSoundIds.size})`
                    : `Copy Selected Sounds to Target (${selectedIndividualSoundIds.size})`}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Real Korg PCM/KMP -> WAV Extractor & Audio Preview Modal */}
      {pcmExtractorResult && (
        <div className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-3">
          <div className="oled-metal-panel border border-emerald-400/60 rounded-2xl p-4 sm:p-5 max-w-2xl w-full max-h-[88dvh] flex flex-col space-y-3 shadow-2xl">
            <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-white/10">
              <div>
                <h3 className="text-sm sm:text-base font-black text-emerald-300 flex items-center gap-2">
                  <Volume2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>
                    {isAr
                      ? `مستخرج العينات الحقيقية (.WAV) — ${pcmExtractorResult.sourceEntry.fileName}`
                      : `Real KORG Audio Extractor (.WAV) — ${pcmExtractorResult.sourceEntry.fileName}`}
                  </span>
                </h3>
                <div className="text-[11px] text-neutral-400 font-mono mt-0.5">
                  16-bit Little-Endian Mono · 44100 Hz RIFF/WAVE ·{' '}
                  {pcmExtractorResult.samples.length}{' '}
                  {isAr ? 'عينة صوتية حقيقية' : 'real audio sample(s)'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  stopWavPreview();
                  setPcmExtractorResult(null);
                }}
                className="text-neutral-400 hover:text-white p-1"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {pcmExtractorResult.samples.length > 0 && (
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-neutral-500 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
                <input
                  type="text"
                  value={pcmExtractorSearch}
                  onChange={(e) => setPcmExtractorSearch(e.target.value)}
                  placeholder={isAr ? 'ابحث باسم العينة الصوتية...' : 'Filter extracted samples...'}
                  className="w-full ps-8 pe-3 py-1.5 rounded-lg bg-black border border-white/15 text-xs text-white placeholder:text-neutral-500 focus:outline-none focus:border-emerald-400"
                />
              </div>
            )}

            <div
              className="flex-1 min-h-[200px] max-h-[50dvh] overflow-y-auto space-y-1.5 pe-1 stage-smooth-surface"
              style={{ touchAction: 'pan-y' }}
            >
              {pcmExtractorResult.samples.length === 0 ? (
                <div className="py-10 px-4 text-center text-xs text-amber-200 border border-dashed border-amber-500/35 rounded-xl space-y-1.5">
                  <AlertTriangle className="w-6 h-6 text-amber-400 mx-auto" />
                  <div>
                    {isAr
                      ? pcmExtractorResult.errorAr || 'تعذر استخراج عينات غير مشفرة من هذا الملف.'
                      : pcmExtractorResult.errorEn || 'Could not extract unencrypted samples from this file.'}
                  </div>
                </div>
              ) : filteredExtractorSamples.length === 0 ? (
                <div className="py-10 px-4 text-center text-xs text-neutral-400 border border-dashed border-white/15 rounded-xl">
                  {isAr ? 'لا توجد عينات تطابق البحث.' : 'No extracted samples match your filter.'}
                </div>
              ) : (
                filteredExtractorSamples.map((sample) => {
                  const isPlayingThis = playingSampleId === sample.id;
                  const isBusyExport = busyWavId === `sample_export_${sample.id}`;
                  return (
                    <div
                      key={sample.id}
                      className={`p-2.5 rounded-xl border transition-colors flex flex-wrap items-center justify-between gap-2 ${
                        isPlayingThis
                          ? 'bg-emerald-500/15 border-emerald-400/70'
                          : 'bg-neutral-950/90 border-white/10 hover:border-emerald-500/40'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <div className="text-xs font-black text-white truncate" dir="ltr">
                            {sample.displayTitle || sample.name}
                          </div>
                          {sample.rootKeyLabel && (
                            <span
                              className="shrink-0 rounded-md bg-amber-500/20 border border-amber-400/60 text-amber-300 font-black px-1.5 py-0.5 text-[10px] font-mono tabular-nums whitespace-nowrap"
                              dir="auto"
                            >
                              {isAr ? `درجة: ${sample.rootKeyLabel}` : `Root: ${sample.rootKeyLabel}`}
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-neutral-400 font-mono tabular-nums flex flex-wrap gap-x-2 mt-0.5">
                          <span>{sample.durationSeconds.toFixed(2)}s</span>
                          <span>· {sample.sizeKb.toFixed(1)} KB WAV</span>
                          <span>
                            · {sample.sourceSampleRate !== 44100 ? `${sample.sourceSampleRate}→44100 Hz` : '44100 Hz'} 16-bit Mono
                          </span>
                          {sample.wasDecompressed && (
                            <span className="text-emerald-300">· ZLIB Decompressed</span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => playExtractedWavSample(sample.id, sample)}
                          className={`px-2.5 py-1.5 rounded-lg font-bold text-[11px] inline-flex items-center gap-1 border whitespace-nowrap ${
                            isPlayingThis
                              ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200'
                              : 'bg-sky-500/15 hover:bg-sky-500/30 border-sky-400/50 text-sky-200'
                          }`}
                        >
                          {isPlayingThis ? (
                            <Square className="w-3 h-3 fill-current" />
                          ) : (
                            <Play className="w-3 h-3 fill-current" />
                          )}
                          <span>
                            {isPlayingThis
                              ? isAr
                                ? 'إيقاف'
                                : 'Stop'
                              : isAr
                              ? 'استماع'
                              : 'Listen'}
                          </span>
                        </button>

                        <button
                          type="button"
                          disabled={isBusyExport}
                          onClick={() => handleExportSampleDirectWav(sample)}
                          className="hardware-keycap-gold active-press px-2.5 py-1.5 rounded-lg text-black font-black text-[11px] inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-50"
                        >
                          <Download className="w-3 h-3" />
                          <span>{isAr ? 'تصدير .WAV' : 'Export .WAV'}</span>
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="pt-2 border-t border-white/10 flex flex-wrap items-center justify-between gap-2 text-[11px] text-neutral-400">
              <span>
                {isAr
                  ? 'للاستيراد في الأورج: Sound → Record → Menu → Import WAV (Mono 44100 Hz 16-bit)'
                  : 'Import on Korg Pa: Sound → Record → Menu → Import WAV (Mono 44100 Hz 16-bit)'}
              </span>
              <button
                type="button"
                onClick={() => {
                  stopWavPreview();
                  setPcmExtractorResult(null);
                }}
                className="px-3 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 border border-white/15 text-xs font-bold text-neutral-200"
              >
                {isAr ? 'إغلاق' : 'Close'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
