// dashboard grammar v1, slice b: webauthn passkey verification.
// javascript/bun, webcrypto only, no dependencies.
//
// conventions (casu auth): passkeys are per-host — the property host is the
// rp id (a configured rp id must be a registrable suffix of the request
// host). residentKey required, transports internal+hybrid, user
// verification required, attestation "none" (accepted, and the only format
// accepted). passcode remains bootstrap/fallback; enrollment is
// session-only (enforced in server.js, which also owns challenges:
// single-use, tenant/session bound, short ttl).
//
// this module is the pure ceremony math: clientDataJSON checks (type,
// challenge, origin = own origin only), authenticatorData checks
// (rpIdHash, user-presence + user-verification flags, sign count), cose
// public-key extraction from attested credential data, and assertion
// signature verification for es256 (-7) and rs256 (-257).
//
// honest limit: a passkey session does not unwrap the instance key (no prf
// extension yet), so on encrypted instances it authenticates but content
// stays ciphertext until a passcode login unlocks it. see README.

const subtle = globalThis.crypto.subtle;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const PASSKEY_ALGS = [
  { type: "public-key", alg: -7 }, // es256
  { type: "public-key", alg: -257 }, // rs256
];
export const PASSKEY_TRANSPORTS = ["internal", "hybrid"];

export function b64urlEncode(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = "";
  for (let i = 0; i < arr.length; i += 0x8000) {
    bin += String.fromCharCode(...arr.subarray(i, i + 0x8000));
  }
  return btoa(bin).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export function b64urlDecode(text) {
  const b64 = String(text).replaceAll("-", "+").replaceAll("_", "/");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return arr;
}

export async function sha256Bytes(data) {
  const bytes = typeof data === "string" ? encoder.encode(data) : data;
  return new Uint8Array(await subtle.digest("SHA-256", bytes));
}

function timingSafeEqualBytes(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

// ---------- minimal cbor decoder ----------
// enough for attestationObject + cose_key: unsigned/negative ints, byte and
// text strings, arrays, maps, tags (unwrapped), false/true/null, floats.
// returns { value, offset } so embedded cose keys can be read mid-buffer.

export function decodeCbor(bytes, offset = 0) {
  if (offset >= bytes.length) throw new Error("cbor: unexpected end");
  const first = bytes[offset];
  const major = first >> 5;
  const minor = first & 0x1f;
  let pos = offset + 1;
  let arg;
  if (minor < 24) arg = minor;
  else if (minor === 24) { arg = bytes[pos]; pos += 1; }
  else if (minor === 25) {
    if (major === 7) {
      const view = new DataView(bytes.buffer, bytes.byteOffset + pos, 2);
      return { value: view.getFloat16 ? view.getFloat16(0) : 0, offset: pos + 2 };
    }
    arg = (bytes[pos] << 8) | bytes[pos + 1]; pos += 2;
  } else if (minor === 26) {
    if (major === 7) {
      const view = new DataView(bytes.buffer, bytes.byteOffset + pos, 4);
      return { value: view.getFloat32(0), offset: pos + 4 };
    }
    arg = bytes[pos] * 2 ** 24 + (bytes[pos + 1] << 16) + (bytes[pos + 2] << 8) + bytes[pos + 3];
    pos += 4;
  } else if (minor === 27) {
    if (major === 7) {
      const view = new DataView(bytes.buffer, bytes.byteOffset + pos, 8);
      return { value: view.getFloat64(0), offset: pos + 8 };
    }
    let value = 0n;
    for (let i = 0; i < 8; i++) value = (value << 8n) | BigInt(bytes[pos + i]);
    pos += 8;
    if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("cbor: integer too large");
    arg = Number(value);
  } else {
    throw new Error("cbor: indefinite lengths are not accepted");
  }

  switch (major) {
    case 0: return { value: arg, offset: pos };
    case 1: return { value: -1 - arg, offset: pos };
    case 2: {
      const value = bytes.slice(pos, pos + arg);
      if (value.length !== arg) throw new Error("cbor: truncated byte string");
      return { value, offset: pos + arg };
    }
    case 3: {
      const raw = bytes.slice(pos, pos + arg);
      if (raw.length !== arg) throw new Error("cbor: truncated text string");
      return { value: decoder.decode(raw), offset: pos + arg };
    }
    case 4: {
      const value = [];
      for (let i = 0; i < arg; i++) {
        const item = decodeCbor(bytes, pos);
        value.push(item.value);
        pos = item.offset;
      }
      return { value, offset: pos };
    }
    case 5: {
      const value = new Map();
      for (let i = 0; i < arg; i++) {
        const key = decodeCbor(bytes, pos);
        const item = decodeCbor(bytes, key.offset);
        value.set(key.value, item.value);
        pos = item.offset;
      }
      return { value, offset: pos };
    }
    case 6: return decodeCbor(bytes, pos); // tag: unwrap
    case 7: {
      if (minor === 20) return { value: false, offset: pos };
      if (minor === 21) return { value: true, offset: pos };
      if (minor === 22 || minor === 23) return { value: null, offset: pos };
      throw new Error("cbor: unsupported simple value");
    }
    default: throw new Error("cbor: unsupported major type");
  }
}

// ---------- authenticator data ----------

export function parseAuthData(authData) {
  if (!(authData instanceof Uint8Array) || authData.length < 37) {
    throw new Error("authenticator data too short");
  }
  const rpIdHash = authData.slice(0, 32);
  const flags = authData[32];
  const signCount = new DataView(authData.buffer, authData.byteOffset + 33, 4).getUint32(0);
  const parsed = {
    rpIdHash,
    flags,
    userPresent: Boolean(flags & 0x01),
    userVerified: Boolean(flags & 0x04),
    backupEligible: Boolean(flags & 0x08),
    backedUp: Boolean(flags & 0x10),
    attestedCredentialData: Boolean(flags & 0x40),
    extensions: Boolean(flags & 0x80),
    signCount,
    credentialId: null,
    coseKey: null,
  };
  let pos = 37;
  if (parsed.attestedCredentialData) {
    if (authData.length < pos + 18) throw new Error("attested credential data truncated");
    pos += 16; // aaguid
    const credIdLen = (authData[pos] << 8) | authData[pos + 1];
    pos += 2;
    parsed.credentialId = authData.slice(pos, pos + credIdLen);
    if (parsed.credentialId.length !== credIdLen) throw new Error("credential id truncated");
    pos += credIdLen;
    const cose = decodeCbor(authData, pos);
    parsed.coseKey = cose.value;
    pos = cose.offset;
  }
  return parsed;
}

// cose_key -> jwk for the two algs we offer. anything else fails loud.
export function coseKeyToJwk(coseKey) {
  if (!(coseKey instanceof Map)) throw new Error("cose key is not a map");
  const kty = coseKey.get(1);
  const alg = coseKey.get(3);
  if (kty === 2 && alg === -7) {
    if (coseKey.get(-1) !== 1) throw new Error("es256 key is not p-256");
    const x = coseKey.get(-2);
    const y = coseKey.get(-3);
    if (!(x instanceof Uint8Array) || !(y instanceof Uint8Array) || x.length !== 32 || y.length !== 32) {
      throw new Error("es256 key coordinates malformed");
    }
    return { alg, jwk: { kty: "EC", crv: "P-256", x: b64urlEncode(x), y: b64urlEncode(y) } };
  }
  if (kty === 3 && alg === -257) {
    const n = coseKey.get(-1);
    const e = coseKey.get(-2);
    if (!(n instanceof Uint8Array) || !(e instanceof Uint8Array) || !n.length || !e.length) {
      throw new Error("rs256 key parameters malformed");
    }
    return { alg, jwk: { kty: "RSA", n: b64urlEncode(n), e: b64urlEncode(e), alg: "RS256" } };
  }
  throw new Error(`unsupported cose key: kty ${kty}, alg ${alg}`);
}

// ---------- shared ceremony checks ----------

function parseClientData(clientDataJSON, { expectedType, expectedChallenge, expectedOrigin }) {
  let clientData;
  try {
    clientData = JSON.parse(decoder.decode(clientDataJSON));
  } catch {
    throw new Error("clientDataJSON is not json");
  }
  if (clientData.type !== expectedType) {
    throw new Error(`clientData type must be ${expectedType}`);
  }
  if (clientData.challenge !== expectedChallenge) {
    throw new Error("challenge mismatch");
  }
  // origin allowlist is exactly our own origin, nothing else.
  if (clientData.origin !== expectedOrigin) {
    throw new Error("origin not allowed");
  }
  if (clientData.crossOrigin) throw new Error("cross-origin ceremony refused");
  return clientData;
}

async function checkAuthData(authData, rpId) {
  const parsed = parseAuthData(authData);
  const expectedHash = await sha256Bytes(rpId);
  if (!timingSafeEqualBytes(parsed.rpIdHash, expectedHash)) {
    throw new Error("rp id hash mismatch");
  }
  if (!parsed.userPresent) throw new Error("user presence flag missing");
  // user verification required per convention (options ask for it too).
  if (!parsed.userVerified) throw new Error("user verification required");
  return parsed;
}

// normalize the shapes browsers / synthetic authenticators send:
// { id, rawId, type, response: {...} } with base64url fields, or the same
// fields flattened onto the body. returns byte fields.
export function normalizeCredential(body) {
  const credential = body?.credential || body || {};
  const response = credential.response || credential;
  const field = (name) => {
    const value = response[name] ?? credential[name];
    return typeof value === "string" && value ? b64urlDecode(value) : null;
  };
  const rawId = field("rawId") || (credential.id ? b64urlDecode(credential.id) : null);
  return {
    credentialId: rawId ? b64urlEncode(rawId) : null,
    clientDataJSON: field("clientDataJSON"),
    attestationObject: field("attestationObject"),
    authenticatorData: field("authenticatorData"),
    signature: field("signature"),
    userHandle: field("userHandle"),
    transports: Array.isArray(response.transports) ? response.transports : [],
  };
}

// ---------- registration (enroll) ----------

// verifies a webauthn.create response with attestation "none".
// returns the record to store on the tenant instance (public material only).
export async function verifyRegistration(credential, { expectedChallenge, expectedOrigin, rpId }) {
  if (!credential.clientDataJSON || !credential.attestationObject) {
    throw new Error("enroll needs clientDataJSON and attestationObject");
  }
  parseClientData(credential.clientDataJSON, {
    expectedType: "webauthn.create",
    expectedChallenge,
    expectedOrigin,
  });
  const { value: attestation } = decodeCbor(credential.attestationObject);
  if (!(attestation instanceof Map)) throw new Error("attestationObject is not a map");
  const fmt = attestation.get("fmt");
  if (fmt !== "none") throw new Error(`attestation format not accepted: ${fmt}`);
  const authData = attestation.get("authData");
  if (!(authData instanceof Uint8Array)) throw new Error("attestation authData missing");
  const parsed = await checkAuthData(authData, rpId);
  if (!parsed.attestedCredentialData || !parsed.credentialId || !parsed.coseKey) {
    throw new Error("attested credential data missing");
  }
  const credentialId = b64urlEncode(parsed.credentialId);
  if (credential.credentialId && credential.credentialId !== credentialId) {
    throw new Error("credential id does not match attested credential data");
  }
  const { alg, jwk } = coseKeyToJwk(parsed.coseKey);
  const transports = credential.transports.filter((t) => PASSKEY_TRANSPORTS.includes(t));
  return {
    id: credentialId,
    publicKeyJwk: jwk,
    alg,
    signCount: parsed.signCount,
    transports: transports.length ? transports : [...PASSKEY_TRANSPORTS],
    rpId,
    backupEligible: parsed.backupEligible,
    backedUp: parsed.backedUp,
    createdAt: new Date().toISOString(),
    lastUsedAt: null,
    label: "",
  };
}

// ---------- assertion (login) ----------

// es256 signatures arrive der-encoded; webcrypto wants raw r||s.
export function derToRawEcdsa(der, size = 32) {
  if (der.length < 8 || der[0] !== 0x30) throw new Error("signature is not der");
  let pos = 2;
  if (der[1] & 0x80) pos = 2 + (der[1] & 0x7f);
  const readInt = () => {
    if (der[pos] !== 0x02) throw new Error("signature is not der");
    const len = der[pos + 1];
    let value = der.slice(pos + 2, pos + 2 + len);
    pos += 2 + len;
    while (value.length > size && value[0] === 0) value = value.slice(1);
    if (value.length > size) throw new Error("ecdsa integer too large");
    const out = new Uint8Array(size);
    out.set(value, size - value.length);
    return out;
  };
  const r = readInt();
  const s = readInt();
  const raw = new Uint8Array(size * 2);
  raw.set(r, 0);
  raw.set(s, size);
  return raw;
}

// verifies a webauthn.get response against a stored credential record.
// returns { signCount } for the caller to persist.
export async function verifyAssertion(stored, credential, { expectedChallenge, expectedOrigin, rpId }) {
  if (!credential.clientDataJSON || !credential.authenticatorData || !credential.signature) {
    throw new Error("verify needs clientDataJSON, authenticatorData and signature");
  }
  if (credential.credentialId !== stored.id) {
    throw new Error("credential id does not match stored credential");
  }
  parseClientData(credential.clientDataJSON, {
    expectedType: "webauthn.get",
    expectedChallenge,
    expectedOrigin,
  });
  const parsed = await checkAuthData(credential.authenticatorData, rpId);
  // clone detection: a counter that goes backwards (when counters are used
  // at all — many passkeys always report 0) means a cloned authenticator.
  if (parsed.signCount > 0 && stored.signCount > 0 && parsed.signCount <= stored.signCount) {
    throw new Error("sign count did not increase");
  }
  const signed = new Uint8Array(credential.authenticatorData.length + 32);
  signed.set(credential.authenticatorData, 0);
  signed.set(await sha256Bytes(credential.clientDataJSON), credential.authenticatorData.length);

  let ok = false;
  if (stored.alg === -7) {
    const key = await subtle.importKey(
      "jwk", stored.publicKeyJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"],
    );
    ok = await subtle.verify(
      { name: "ECDSA", hash: "SHA-256" }, key, derToRawEcdsa(credential.signature), signed,
    );
  } else if (stored.alg === -257) {
    const key = await subtle.importKey(
      "jwk", stored.publicKeyJwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"],
    );
    ok = await subtle.verify({ name: "RSASSA-PKCS1-v1_5" }, key, credential.signature, signed);
  } else {
    throw new Error(`unsupported stored credential alg: ${stored.alg}`);
  }
  if (!ok) throw new Error("signature verification failed");
  return { signCount: parsed.signCount };
}
