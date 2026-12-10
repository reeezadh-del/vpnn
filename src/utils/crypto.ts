import { ml_kem768_x25519 } from '@noble/post-quantum/hybrid.js';
import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import { ml_kem1024 } from '@noble/post-quantum/ml-kem.js';
import { cleanBytes, concatBytes } from '@noble/post-quantum/utils.js';
import type { CryptoBundle } from '../types/vpn';

const KEY_DB_NAME = 'dh-vault-keystore';
const KEY_STORE_NAME = 'keys';
const LEGACY_DEVICE_KEY_ID = 'aes256-gcm-v1';
const PQ_WRAP_KEY_ID = 'pq-device-wrap-aes256-v2';
const PQ_IDENTITY_ID = 'pq-identity-v2';

const PQ_ENVELOPE_PREFIX = 'pqv2';
const PQ_HKDF_INFO = new TextEncoder().encode('dh-pqc-vault-aes256-v2');
const PQ_AAD = new TextEncoder().encode('dh-vpn-pqc-v2|aes256-gcm|mlkem1024|x25519|mldsa87');
const PQ_SIG_DOMAIN = new TextEncoder().encode('dh-mldsa87-envelope-v2');
const LEGACY_AAD = new TextEncoder().encode('dh-vpn-telemetry-v1');

interface WrappedSecretRecord {
  iv: Uint8Array;
  ct: Uint8Array;
}

interface StoredPqIdentity {
  version: 2;
  kemPk: Uint8Array;
  hybridPk: Uint8Array;
  dsaPk: Uint8Array;
  wrappedKemSk: WrappedSecretRecord;
  wrappedHybridSk: WrappedSecretRecord;
  wrappedDsaSk: WrappedSecretRecord;
}

function toArrayBuffer(view: Uint8Array): ArrayBuffer {
  return view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength) as ArrayBuffer;
}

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
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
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
    wsPath: `/ws-${randomHex(32)}`,
    generatedAt: new Date().toISOString(),
  };
}

function openKeyDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(KEY_DB_NAME, 2);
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

async function idbGet<T>(db: IDBDatabase, key: string): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(KEY_STORE_NAME, 'readonly');
    const req = tx.objectStore(KEY_STORE_NAME).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

async function idbPut(db: IDBDatabase, key: string, value: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(KEY_STORE_NAME, 'readwrite');
    const req = tx.objectStore(KEY_STORE_NAME).put(value, key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

async function getKeyById(keyId: string): Promise<CryptoKey | null> {
  if (typeof crypto === 'undefined' || !crypto.subtle) return null;
  let db: IDBDatabase | null = null;
  try {
    db = await openKeyDatabase();
    const existing = await idbGet<CryptoKey>(db, keyId);
    return existing ?? null;
  } catch {
    return null;
  } finally {
    db?.close();
  }
}

async function getOrCreateWrapKey(): Promise<CryptoKey | null> {
  if (typeof crypto === 'undefined' || !crypto.subtle) return null;
  let db: IDBDatabase | null = null;
  try {
    db = await openKeyDatabase();
    const existing = await idbGet<CryptoKey>(db, PQ_WRAP_KEY_ID);
    if (existing) return existing;

    // Non-extractable AES-256-GCM key (128-bit post-quantum Grover security)
    const freshKey = await crypto.subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
    await idbPut(db, PQ_WRAP_KEY_ID, freshKey);
    return freshKey;
  } catch {
    return null;
  } finally {
    db?.close();
  }
}

async function wrapSecretBytes(wrapKey: CryptoKey, secret: Uint8Array): Promise<WrappedSecretRecord> {
  const iv = randomBytes(12);
  const cipherBuffer = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: toArrayBuffer(iv),
      additionalData: toArrayBuffer(PQ_AAD),
      tagLength: 128,
    },
    wrapKey,
    toArrayBuffer(secret)
  );
  return {
    iv,
    ct: new Uint8Array(cipherBuffer),
  };
}

async function unwrapSecretBytes(
  wrapKey: CryptoKey,
  record: WrappedSecretRecord
): Promise<Uint8Array> {
  const plainBuffer = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: toArrayBuffer(record.iv),
      additionalData: toArrayBuffer(PQ_AAD),
      tagLength: 128,
    },
    wrapKey,
    toArrayBuffer(record.ct)
  );
  return new Uint8Array(plainBuffer);
}

async function getOrCreatePqIdentity(
  wrapKey: CryptoKey
): Promise<StoredPqIdentity | null> {
  let db: IDBDatabase | null = null;
  try {
    db = await openKeyDatabase();
    const existing = await idbGet<StoredPqIdentity>(db, PQ_IDENTITY_ID);
    if (existing && existing.version === 2) {
      return existing;
    }

    // Generate NIST FIPS 203 ML-KEM-1024, Hybrid ML-KEM-768+X25519, and FIPS 204 ML-DSA-87 keys
    const kemPair = ml_kem1024.keygen();
    const hybridPair = ml_kem768_x25519.keygen();
    const dsaPair = ml_dsa87.keygen();

    try {
      const [wrappedKemSk, wrappedHybridSk, wrappedDsaSk] = await Promise.all([
        wrapSecretBytes(wrapKey, kemPair.secretKey),
        wrapSecretBytes(wrapKey, hybridPair.secretKey),
        wrapSecretBytes(wrapKey, dsaPair.secretKey),
      ]);

      const identity: StoredPqIdentity = {
        version: 2,
        kemPk: kemPair.publicKey,
        hybridPk: hybridPair.publicKey,
        dsaPk: dsaPair.publicKey,
        wrappedKemSk,
        wrappedHybridSk,
        wrappedDsaSk,
      };
      await idbPut(db, PQ_IDENTITY_ID, identity);
      return identity;
    } finally {
      cleanBytes(kemPair.secretKey, hybridPair.secretKey, dsaPair.secretKey);
    }
  } catch {
    return null;
  } finally {
    db?.close();
  }
}

async function deriveSessionAesKey(
  combinedSecret: Uint8Array,
  salt: Uint8Array
): Promise<CryptoKey> {
  const hkdfBase = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(combinedSecret),
    'HKDF',
    false,
    ['deriveKey']
  );

  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-512',
      salt: toArrayBuffer(salt),
      info: toArrayBuffer(PQ_HKDF_INFO),
    },
    hkdfBase,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/**
 * Encrypts sensitive browser telemetry using a hybrid Post-Quantum envelope:
 * - FIPS 203 ML-KEM-1024 encapsulation (NIST Category 5)
 * - Hybrid X25519 + ML-KEM-768 encapsulation
 * - HKDF-SHA-512 -> non-extractable AES-256-GCM authenticated encryption
 * - FIPS 204 ML-DSA-87 post-quantum signature over the full ciphertext transcript
 */
export async function encryptVaultString(plaintext: string): Promise<string | null> {
  let kemSecret: Uint8Array | null = null;
  let hybridSecret: Uint8Array | null = null;
  let combinedSecret: Uint8Array | null = null;
  let dsaSecretKey: Uint8Array | null = null;

  try {
    const wrapKey = await getOrCreateWrapKey();
    if (!wrapKey) return null;

    const identity = await getOrCreatePqIdentity(wrapKey);
    if (!identity) return null;

    const kemEnc = ml_kem1024.encapsulate(identity.kemPk);
    const hybridEnc = ml_kem768_x25519.encapsulate(identity.hybridPk);
    kemSecret = kemEnc.sharedSecret;
    hybridSecret = hybridEnc.sharedSecret;
    combinedSecret = concatBytes(kemSecret, hybridSecret);

    const salt = randomBytes(16);
    const iv = randomBytes(12);
    const aesKey = await deriveSessionAesKey(combinedSecret, salt);

    const plainBytes = new TextEncoder().encode(plaintext);
    const cipherBuffer = await crypto.subtle.encrypt(
      {
        name: 'AES-GCM',
        iv: toArrayBuffer(iv),
        additionalData: toArrayBuffer(PQ_AAD),
        tagLength: 128,
      },
      aesKey,
      toArrayBuffer(plainBytes)
    );
    const cipherBytes = new Uint8Array(cipherBuffer);

    const transcript = concatBytes(
      PQ_SIG_DOMAIN,
      salt,
      iv,
      kemEnc.cipherText,
      hybridEnc.cipherText,
      cipherBytes
    );

    dsaSecretKey = await unwrapSecretBytes(wrapKey, identity.wrappedDsaSk);
    const signature = ml_dsa87.sign(transcript, dsaSecretKey);

    return [
      PQ_ENVELOPE_PREFIX,
      bytesToBase64(salt),
      bytesToBase64(iv),
      bytesToBase64(kemEnc.cipherText),
      bytesToBase64(hybridEnc.cipherText),
      bytesToBase64(cipherBytes),
      bytesToBase64(signature),
    ].join('.');
  } catch {
    return null;
  } finally {
    if (kemSecret) cleanBytes(kemSecret);
    if (hybridSecret) cleanBytes(hybridSecret);
    if (combinedSecret) cleanBytes(combinedSecret);
    if (dsaSecretKey) cleanBytes(dsaSecretKey);
  }
}

/**
 * Verifies ML-DSA-87 signature first, decapsulates ML-KEM-1024 & X25519+ML-KEM-768,
 * derives the AES-256-GCM key via HKDF-SHA-512, and decrypts the envelope.
 */
export async function decryptVaultString(payload: string): Promise<string | null> {
  let kemSecretKey: Uint8Array | null = null;
  let hybridSecretKey: Uint8Array | null = null;
  let kemSecret: Uint8Array | null = null;
  let hybridSecret: Uint8Array | null = null;
  let combinedSecret: Uint8Array | null = null;

  try {
    const parts = payload.split('.');
    if (parts.length !== 7 || parts[0] !== PQ_ENVELOPE_PREFIX) {
      return null;
    }

    const wrapKey = await getOrCreateWrapKey();
    if (!wrapKey) return null;

    const identity = await getOrCreatePqIdentity(wrapKey);
    if (!identity) return null;

    const salt = base64ToBytes(parts[1]);
    const iv = base64ToBytes(parts[2]);
    const kemCt = base64ToBytes(parts[3]);
    const hybridCt = base64ToBytes(parts[4]);
    const cipherBytes = base64ToBytes(parts[5]);
    const signature = base64ToBytes(parts[6]);

    if (salt.length !== 16 || iv.length !== 12 || cipherBytes.length < 16) {
      return null;
    }

    const transcript = concatBytes(
      PQ_SIG_DOMAIN,
      salt,
      iv,
      kemCt,
      hybridCt,
      cipherBytes
    );

    const validSignature = ml_dsa87.verify(signature, transcript, identity.dsaPk);
    if (!validSignature) {
      return null;
    }

    [kemSecretKey, hybridSecretKey] = await Promise.all([
      unwrapSecretBytes(wrapKey, identity.wrappedKemSk),
      unwrapSecretBytes(wrapKey, identity.wrappedHybridSk),
    ]);

    kemSecret = ml_kem1024.decapsulate(kemCt, kemSecretKey);
    hybridSecret = ml_kem768_x25519.decapsulate(hybridCt, hybridSecretKey);
    combinedSecret = concatBytes(kemSecret, hybridSecret);

    const aesKey = await deriveSessionAesKey(combinedSecret, salt);
    const plainBuffer = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: toArrayBuffer(iv),
        additionalData: toArrayBuffer(PQ_AAD),
        tagLength: 128,
      },
      aesKey,
      toArrayBuffer(cipherBytes)
    );

    return new TextDecoder().decode(plainBuffer);
  } catch {
    return null;
  } finally {
    if (kemSecretKey) cleanBytes(kemSecretKey);
    if (hybridSecretKey) cleanBytes(hybridSecretKey);
    if (kemSecret) cleanBytes(kemSecret);
    if (hybridSecret) cleanBytes(hybridSecret);
    if (combinedSecret) cleanBytes(combinedSecret);
  }
}

/**
 * Reads v1 AES-256-GCM records strictly for seamless one-time migration to pqv2.
 */
export async function decryptLegacyVaultStringV1(payload: string): Promise<string | null> {
  try {
    const parts = payload.split('.');
    if (parts.length !== 2) return null;

    const legacyKey = await getKeyById(LEGACY_DEVICE_KEY_ID);
    if (!legacyKey) return null;

    const iv = base64ToBytes(parts[0]);
    const cipher = base64ToBytes(parts[1]);
    if (iv.length !== 12 || cipher.length < 16) return null;

    const plainBuffer = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: toArrayBuffer(iv),
        additionalData: toArrayBuffer(LEGACY_AAD),
        tagLength: 128,
      },
      legacyKey,
      toArrayBuffer(cipher)
    );

    return new TextDecoder().decode(plainBuffer);
  } catch {
    return null;
  }
}
