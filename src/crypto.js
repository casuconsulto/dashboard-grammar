// dashboard grammar v1, slice c: split-field encryption primitives.
// javascript/bun, webcrypto only, no dependencies.
//
// model:
// - each encrypted instance gets a random 256-bit instance key.
// - task content (title/body/notes) is aes-gcm encrypted under that key.
// - the store never holds the instance key. it holds wrapped copies only:
//   one wrapped by a key derived from the tenant passcode (pbkdf2-sha256),
//   and optionally one wrapped for an agent rsa-oaep public key.
// - the passcode verifier is a separate pbkdf2 output with its own salt, so
//   the stored verifier cannot be used as the wrapping key.
// limits are documented honestly in ../README.md.

const subtle = globalThis.crypto.subtle;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const PBKDF2_ITERATIONS = 210_000;

export function b64encode(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = "";
  for (let i = 0; i < arr.length; i += 0x8000) {
    bin += String.fromCharCode(...arr.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

export function b64decode(text) {
  const bin = atob(String(text));
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return arr;
}

export function randomBytes(length) {
  return globalThis.crypto.getRandomValues(new Uint8Array(length));
}

export function randomId(prefix = "") {
  return prefix + b64encode(randomBytes(18)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export function randomToken() {
  return "dg_" + b64encode(randomBytes(32)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export async function sha256Hex(text) {
  const digest = await subtle.digest("SHA-256", encoder.encode(String(text)));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// constant-time compare for equal-length strings/bytes; length itself is not secret here.
export function timingSafeEqual(a, b) {
  const aa = typeof a === "string" ? encoder.encode(a) : a;
  const bb = typeof b === "string" ? encoder.encode(b) : b;
  if (aa.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < aa.length; i++) diff |= aa[i] ^ bb[i];
  return diff === 0;
}

async function pbkdf2(passcode, salt, iterations, bits = 256) {
  const material = await subtle.importKey("raw", encoder.encode(String(passcode)), "PBKDF2", false, ["deriveBits"]);
  const derived = await subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    material,
    bits,
  );
  return new Uint8Array(derived);
}

// passcode verifier: stored, proves knowledge of the passcode, unwraps nothing.
export async function makePasscodeVerifier(passcode, iterations = PBKDF2_ITERATIONS) {
  const salt = randomBytes(16);
  const hash = await pbkdf2(passcode, salt, iterations);
  return { alg: "pbkdf2-sha256", iterations, salt: b64encode(salt), hash: b64encode(hash) };
}

export async function verifyPasscode(passcode, verifier) {
  if (!verifier?.salt || !verifier?.hash) return false;
  const hash = await pbkdf2(passcode, b64decode(verifier.salt), verifier.iterations || PBKDF2_ITERATIONS);
  return timingSafeEqual(hash, b64decode(verifier.hash));
}

export function generateInstanceKeyRaw() {
  return randomBytes(32);
}

async function importAesGcm(raw, usages) {
  return subtle.importKey("raw", raw, { name: "AES-GCM" }, false, usages);
}

// wrap = aes-gcm encrypt the raw instance key under a passcode-derived key.
// a fresh salt means the wrapping key differs from the verifier output.
export async function wrapInstanceKeyForPasscode(instanceKeyRaw, passcode, iterations = PBKDF2_ITERATIONS) {
  const salt = randomBytes(16);
  const kekRaw = await pbkdf2(passcode, salt, iterations);
  const kek = await importAesGcm(kekRaw, ["encrypt"]);
  const iv = randomBytes(12);
  const ct = await subtle.encrypt({ name: "AES-GCM", iv }, kek, instanceKeyRaw);
  return {
    alg: "pbkdf2-sha256+aes-gcm",
    iterations,
    salt: b64encode(salt),
    iv: b64encode(iv),
    ct: b64encode(new Uint8Array(ct)),
  };
}

export async function unwrapInstanceKeyWithPasscode(wrapped, passcode) {
  const kekRaw = await pbkdf2(passcode, b64decode(wrapped.salt), wrapped.iterations || PBKDF2_ITERATIONS);
  const kek = await importAesGcm(kekRaw, ["decrypt"]);
  const raw = await subtle.decrypt(
    { name: "AES-GCM", iv: b64decode(wrapped.iv) },
    kek,
    b64decode(wrapped.ct),
  );
  return new Uint8Array(raw);
}

// agent copy: rsa-oaep. the private key is never stored by the server; it is
// returned once to whoever provisions the instance, same shown-once rule as tokens.
export async function generateAgentKeyPair() {
  const pair = await subtle.generateKey(
    {
      name: "RSA-OAEP",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["encrypt", "decrypt"],
  );
  return {
    publicKeyJwk: await subtle.exportKey("jwk", pair.publicKey),
    privateKeyJwk: await subtle.exportKey("jwk", pair.privateKey),
  };
}

export async function wrapInstanceKeyForAgent(instanceKeyRaw, publicKeyJwk) {
  const publicKey = await subtle.importKey(
    "jwk",
    publicKeyJwk,
    { name: "RSA-OAEP", hash: "SHA-256" },
    false,
    ["encrypt"],
  );
  const ct = await subtle.encrypt({ name: "RSA-OAEP" }, publicKey, instanceKeyRaw);
  return { alg: "rsa-oaep-sha256", ct: b64encode(new Uint8Array(ct)) };
}

export async function unwrapInstanceKeyWithAgentKey(wrapped, privateKeyJwk) {
  const privateKey = await subtle.importKey(
    "jwk",
    privateKeyJwk,
    { name: "RSA-OAEP", hash: "SHA-256" },
    false,
    ["decrypt"],
  );
  const raw = await subtle.decrypt({ name: "RSA-OAEP" }, privateKey, b64decode(wrapped.ct));
  return new Uint8Array(raw);
}

// one content blob per task: {title, body, notes} as json, aes-gcm, fresh iv.
export async function encryptContent(instanceKeyRaw, content) {
  const key = await importAesGcm(instanceKeyRaw, ["encrypt"]);
  const iv = randomBytes(12);
  const plaintext = encoder.encode(JSON.stringify({
    title: content?.title ?? "",
    body: content?.body ?? "",
    notes: content?.notes ?? "",
  }));
  const ct = await subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext);
  return { alg: "aes-gcm-256", iv: b64encode(iv), ct: b64encode(new Uint8Array(ct)) };
}

export async function decryptContent(instanceKeyRaw, blob) {
  const key = await importAesGcm(instanceKeyRaw, ["decrypt"]);
  const plaintext = await subtle.decrypt(
    { name: "AES-GCM", iv: b64decode(blob.iv) },
    key,
    b64decode(blob.ct),
  );
  return JSON.parse(decoder.decode(plaintext));
}
