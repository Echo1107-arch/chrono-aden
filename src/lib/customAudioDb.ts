import type { CustomAudioMeta } from '../types';
import { createId } from './format';

const DB_NAME = 'aden_chronometer_audio_v1';
const STORE_NAME = 'audio_files';
const DB_VERSION = 1;

interface StoredAudioRecord extends CustomAudioMeta {
  blob: Blob;
}

export interface ExportedCustomAudio extends CustomAudioMeta {
  dataBase64: string;
}

function getDesktopBridge() {
  return typeof window !== 'undefined' && window.adenDesktop?.isDesktop
    ? window.adenDesktop
    : null;
}

function openAudioDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB недоступна в этом браузере'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Не удалось открыть базу звуков'));
  });
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error('Не удалось прочитать аудиофайл'));
    reader.readAsDataURL(blob);
  });
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType || 'audio/mpeg' });
}

export async function listCustomSounds(): Promise<CustomAudioMeta[]> {
  const bridge = getDesktopBridge();
  if (bridge) {
    try {
      return await bridge.listAudioFiles();
    } catch {
      return [];
    }
  }
  try {
    const db = await openAudioDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const records = (req.result as StoredAudioRecord[]) || [];
        resolve(
          records
            .map(({ id, name, mimeType, sizeBytes, createdAtMs }) => ({
              id,
              name,
              mimeType,
              sizeBytes,
              createdAtMs,
            }))
            .sort((a, b) => b.createdAtMs - a.createdAtMs),
        );
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveCustomSound(file: File): Promise<CustomAudioMeta> {
  const maxBytes = 8 * 1024 * 1024;
  if (file.size > maxBytes) {
    throw new Error('Файл больше 8 МБ. Выберите более короткий звуковой сигнал.');
  }
  const cleanName = file.name.replace(/\.[^/.]+$/, '').slice(0, 60) || 'Свой сигнал';
  const meta: CustomAudioMeta = {
    id: createId('snd'),
    name: cleanName,
    mimeType: file.type || 'audio/mpeg',
    sizeBytes: file.size,
    createdAtMs: Date.now(),
  };

  const bridge = getDesktopBridge();
  if (bridge) {
    const dataBase64 = await blobToBase64(file);
    const ok = await bridge.saveAudioFile({ ...meta, dataBase64 });
    if (!ok) {
      throw new Error('Не удалось сохранить аудиофайл на диск.');
    }
    return meta;
  }

  const record: StoredAudioRecord = {
    ...meta,
    blob: file,
  };
  const db = await openAudioDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Не удалось сохранить аудиофайл'));
  });
  return meta;
}

export async function getCustomSoundBlob(id: string): Promise<Blob | null> {
  const bridge = getDesktopBridge();
  if (bridge) {
    try {
      const res = await bridge.getAudioFile(id);
      if (!res) return null;
      return base64ToBlob(res.dataBase64, res.mimeType);
    } catch {
      return null;
    }
  }
  try {
    const db = await openAudioDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(id);
      req.onsuccess = () => {
        const rec = req.result as StoredAudioRecord | undefined;
        resolve(rec ? rec.blob : null);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function deleteCustomSound(id: string): Promise<void> {
  const bridge = getDesktopBridge();
  if (bridge) {
    await bridge.deleteAudioFile(id);
    return;
  }
  const db = await openAudioDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearAllCustomSounds(): Promise<void> {
  const bridge = getDesktopBridge();
  if (bridge) {
    await bridge.clearAudioFiles();
    return;
  }
  const db = await openAudioDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function exportAllCustomSounds(): Promise<ExportedCustomAudio[]> {
  const bridge = getDesktopBridge();
  if (bridge) {
    try {
      const metas = await bridge.listAudioFiles();
      const exported: ExportedCustomAudio[] = [];
      for (const meta of metas) {
        const file = await bridge.getAudioFile(meta.id);
        if (!file) continue;
        exported.push({
          ...meta,
          mimeType: file.mimeType || meta.mimeType,
          dataBase64: file.dataBase64,
        });
      }
      return exported;
    } catch {
      return [];
    }
  }

  try {
    const db = await openAudioDb();
    const records = await new Promise<StoredAudioRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => resolve((req.result as StoredAudioRecord[]) || []);
      req.onerror = () => reject(req.error);
    });

    const exported: ExportedCustomAudio[] = [];
    for (const rec of records) {
      if (!(rec.blob instanceof Blob)) continue;
      const dataBase64 = await blobToBase64(rec.blob);
      exported.push({
        id: rec.id,
        name: rec.name,
        mimeType: rec.mimeType || rec.blob.type || 'audio/mpeg',
        sizeBytes: rec.sizeBytes || rec.blob.size,
        createdAtMs: rec.createdAtMs || Date.now(),
        dataBase64,
      });
    }
    return exported.sort((a, b) => b.createdAtMs - a.createdAtMs);
  } catch {
    return [];
  }
}

export async function importCustomSounds(
  entries: ExportedCustomAudio[],
  mode: 'merge' | 'replace',
): Promise<CustomAudioMeta[]> {
  const bridge = getDesktopBridge();
  if (bridge) {
    if (mode === 'replace') {
      await bridge.clearAudioFiles();
    }
    for (const entry of entries) {
      await bridge.saveAudioFile({
        id: entry.id,
        name: entry.name.slice(0, 60) || 'Свой сигнал',
        mimeType: entry.mimeType || 'audio/mpeg',
        sizeBytes: entry.sizeBytes,
        createdAtMs: entry.createdAtMs || Date.now(),
        dataBase64: entry.dataBase64,
      });
    }
    return listCustomSounds();
  }

  const db = await openAudioDb();
  if (mode === 'replace') {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  if (entries.length > 0) {
    const records: StoredAudioRecord[] = [];
    for (const entry of entries) {
      try {
        const blob = base64ToBlob(entry.dataBase64, entry.mimeType);
        records.push({
          id: entry.id,
          name: entry.name.slice(0, 60) || 'Свой сигнал',
          mimeType: entry.mimeType || 'audio/mpeg',
          sizeBytes: blob.size,
          createdAtMs: entry.createdAtMs || Date.now(),
          blob,
        });
      } catch {
        // Skip corrupted audio entry gracefully
      }
    }

    if (records.length > 0) {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        for (const rec of records) {
          store.put(rec);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Не удалось импортировать звуки'));
      });
    }
  }

  return listCustomSounds();
}
