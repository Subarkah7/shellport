import { hkdfSync, randomBytes } from 'node:crypto'
import type {
  ChangeAccountPasswordInput,
  KdfParams,
  RecoverFinishInput,
  RegisterInput,
  RotateRecoveryKeyInput
} from '../../shared/account'
import { DEFAULT_ARGON2_PARAMS, KEY_LENGTH, decrypt, deriveKey, encrypt } from '../vault/crypto'
import { generateRecoveryEntropy } from '../vault/recovery-key'

/**
 * Kriptografi akun di sisi client (docs/SYNC-PLAN.md › Kriptografi akun). Murni, tanpa Electron.
 *
 *   masterKey = Argon2id(password, salt)       ← tidak pernah keluar dari fungsi ini
 *   authKey   = HKDF(masterKey, "shellport-auth")  → dikirim ke server sebagai bukti login
 *   wrapKey   = HKDF(masterKey, "shellport-wrap")  → membungkus AK, tidak pernah dikirim
 *   AK        = 32 byte acak (kunci data akun / sync)
 *   recovery  : wrapKey & authKey diturunkan dari entropi recovery key dengan HKDF
 */

export const DEFAULT_ACCOUNT_KDF: KdfParams = { name: 'argon2id', ...DEFAULT_ARGON2_PARAMS }

function hkdf(ikm: Buffer, info: string): Buffer {
  return Buffer.from(hkdfSync('sha256', ikm, Buffer.alloc(0), info, KEY_LENGTH))
}

export interface PasswordKeys {
  authKey: Buffer
  wrapKey: Buffer
}

export async function derivePasswordKeys(
  password: string,
  saltB64: string,
  kdf: KdfParams
): Promise<PasswordKeys> {
  const masterKey = await deriveKey(password, Buffer.from(saltB64, 'base64'), kdf)
  try {
    return {
      authKey: hkdf(masterKey, 'shellport-auth'),
      wrapKey: hkdf(masterKey, 'shellport-wrap')
    }
  } finally {
    masterKey.fill(0)
  }
}

export function recoveryKeys(entropy: Buffer): PasswordKeys {
  return {
    authKey: hkdf(entropy, 'shellport-account-recovery-auth'),
    wrapKey: hkdf(entropy, 'shellport-account-recovery-wrap')
  }
}

const AK_AAD = 'shellport-account-ak-v1'

export function wrapAk(wrapKey: Buffer, ak: Buffer): string {
  return encrypt(wrapKey, ak.toString('base64'), AK_AAD)
}

/** Melempar bila wrapKey salah atau data diubah. */
export function unwrapAk(wrapKey: Buffer, wrapped: string): Buffer {
  const ak = Buffer.from(decrypt(wrapKey, wrapped, AK_AAD), 'base64')
  if (ak.length !== KEY_LENGTH) throw new Error('Invalid account key')
  return ak
}

export interface Registration {
  request: RegisterInput
  ak: Buffer
  recoveryEntropy: Buffer
}

export async function buildRegistration(
  email: string,
  password: string,
  kdf: KdfParams = DEFAULT_ACCOUNT_KDF
): Promise<Registration> {
  const salt = randomBytes(16).toString('base64')
  const ak = randomBytes(KEY_LENGTH)
  const recoveryEntropy = generateRecoveryEntropy()
  const pw = await derivePasswordKeys(password, salt, kdf)
  const rec = recoveryKeys(recoveryEntropy)
  return {
    request: {
      email,
      salt,
      kdf,
      authKey: pw.authKey.toString('base64'),
      wrappedAk: wrapAk(pw.wrapKey, ak),
      wrappedAkRecovery: wrapAk(rec.wrapKey, ak),
      recoveryAuth: rec.authKey.toString('base64')
    },
    ak,
    recoveryEntropy
  }
}

/** Password baru dengan salt baru; AK sama. */
async function rewrap(
  ak: Buffer,
  password: string,
  kdf: KdfParams
): Promise<{ salt: string; kdf: KdfParams; authKey: string; wrappedAk: string }> {
  const salt = randomBytes(16).toString('base64')
  const pw = await derivePasswordKeys(password, salt, kdf)
  return { salt, kdf, authKey: pw.authKey.toString('base64'), wrappedAk: wrapAk(pw.wrapKey, ak) }
}

export async function buildRecoverFinish(
  email: string,
  recoveryEntropy: Buffer,
  wrappedAkRecovery: string,
  newPassword: string,
  kdf: KdfParams = DEFAULT_ACCOUNT_KDF
): Promise<{ request: RecoverFinishInput; ak: Buffer }> {
  const rec = recoveryKeys(recoveryEntropy)
  const ak = unwrapAk(rec.wrapKey, wrappedAkRecovery)
  return {
    request: {
      email,
      recoveryAuth: rec.authKey.toString('base64'),
      ...(await rewrap(ak, newPassword, kdf))
    },
    ak
  }
}

export async function buildPasswordChange(
  ak: Buffer,
  currentAuthKey: Buffer,
  newPassword: string,
  kdf: KdfParams = DEFAULT_ACCOUNT_KDF
): Promise<ChangeAccountPasswordInput> {
  return {
    currentAuthKey: currentAuthKey.toString('base64'),
    ...(await rewrap(ak, newPassword, kdf))
  }
}

/** Recovery key akun baru untuk AK yang sama. */
export function buildRecoveryRotation(
  ak: Buffer,
  currentAuthKey: Buffer
): { request: RotateRecoveryKeyInput; recoveryEntropy: Buffer } {
  const recoveryEntropy = generateRecoveryEntropy()
  const rec = recoveryKeys(recoveryEntropy)
  return {
    request: {
      currentAuthKey: currentAuthKey.toString('base64'),
      wrappedAkRecovery: wrapAk(rec.wrapKey, ak),
      recoveryAuth: rec.authKey.toString('base64')
    },
    recoveryEntropy
  }
}
