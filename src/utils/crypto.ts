import type { CryptoBundle } from '../types/vpn';

const KEY_DB_NAME = 'dh-vault-keystore';
const KEY_STORE_NAME = 'keys';
const DEVICE_KEY_ID = 'aes256-gcm-v1';

function randomBytes(length: number): Uint8Array {
  const arr = new Uint8Array(length);
  crypto.getRandomValues(arr);
  return arr;
}

function randomHex(byteCount: number): string {
  const bytes = randomBytes(byteCount);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function generateUuidV4(): string {
  if (typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const b = randomBytes(16);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = Array.from(b).map((x) => x.toString(16).padStart(2, '0'));
  return `${hex.slice(0, 4).join('')}-${hex.slice(4, 6).join('')}-${hex.slice(6, 8).join('')}-${hex.slice(8, 10).join('')}-${hex.slice(10, 16).join('')}`;
}

export function generateCryptoBundle(): CryptoBundle {
  return {
    vlessUuid: generateUuidV4(),
    wsPath: `/ws-${randomHex(24)}`,
    generatedAt: new Date().toISOString(),
  };
}

function openKeyDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(KEY_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(KEY_STORE_NAME)) {
        db.createObjectStore(KEY_STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IDB open failed'));
  });
}

async function getOrCreateVaultKey(): Promise<CryptoKey | null> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    return null;
  }
  try {
    const db = await openKeyDatabase();
    const existing = await new Promise<CryptoKey | undefined>((resolve, reject) => {
      const tx = db.transaction(KEY_STORE_NAME, 'readonly');
      const req = tx.objectStore(KEY_STORE_NAME).get(DEVICE_KEY_ID);
      req.onsuccess = () => resolve(req.result as CryptoKey | undefined);
      req.onerror = () => reject(req.error);
    });

    if (existing) {
      db.close();
      return existing;
    }

    // Non-extractable AES-256-GCM key: raw key bytes cannot be read by JS
    const freshKey = await crypto.subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(KEY_STORE_NAME, 'readwrite');
      const req = tx.objectStore(KEY_STORE_NAME).put(freshKey, DEVICE_KEY_ID);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });

    db.close();
    return freshKey;
  } catch {
    return null;
  }
}

/**
 * Encrypts sensitive browser telemetry using AES-256-GCM with a non-extractable
 * CryptoKey and a random 96-bit IV + AAD domain separator.
 */
export async function encryptVaultString(plaintext: string): Promise<string | null> {
  try {
    const key = await getOrCreateVaultKey();
    if (!key) return null;

    const iv = randomBytes(12);
    const enc = new TextEncoder();
    const aad = enc.encode('dh-vpn-telemetry-v1');
    const data = enc.encode(plaintext);

    const cipherBuffer = await crypto.subtle.encrypt(
      {
        name: 'AES-GCM',
        iv: iv.buffer.slice(iv.byteOffset, iv.byteOffset + iv.byteLength) as ArrayBuffer,
        additionalData: aad.buffer.slice(aad.byteOffset, aad.byteOffset + aad.byteLength) as ArrayBuffer,
        tagLength: 128,
      },
      key,
      data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer
    );

    return `${bytesToBase64(iv)}.${bytesToBase64(new Uint8Array(cipherBuffer))}`;
  } catch {
    return null;
  }
}

export async function decryptVaultString(payload: string): Promise<string | null> {
  try {
    const parts = payload.split('.');
    if (parts.length !== 2) return null;

    const key = await getOrCreateVaultKey();
    if (!key) return null;

    const iv = base64ToBytes(parts[0]);
    const cipher = base64ToBytes(parts[1]);
    if (iv.length !== 12 || cipher.length < 16) return null;

    const enc = new TextEncoder();
    const aad = enc.encode('dh-vpn-telemetry-v1');

    const plainBuffer = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: iv.buffer.slice(iv.byteOffset, iv.byteOffset + iv.byteLength) as ArrayBuffer,
        additionalData: aad.buffer.slice(aad.byteOffset, aad.byteOffset + aad.byteLength) as ArrayBuffer,
        tagLength: 128,
      },
      key,
      cipher.buffer.slice(cipher.byteOffset, cipher.byteOffset + cipher.byteLength) as ArrayBuffer
    );

    return new TextDecoder().decode(plainBuffer);
  } catch {
    return null;
  }
}
