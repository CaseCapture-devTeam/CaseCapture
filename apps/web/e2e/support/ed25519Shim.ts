/**
 * TEST ONLY. The WebKit that Playwright ships for Windows and Linux has no Ed25519 in WebCrypto (real Safari 17+ and iOS 17+ do), and
 * the app checks the licence card's Ed25519 signature on the device. Where the engine cannot do it, this shim lets the "verify" step
 * of the test licence pass, so the rest of the app (the thing under test) can be reached. The signature itself is tested elsewhere
 * (packages/shared licence tests); nothing the exports do depends on it. On an engine that has Ed25519 the shim does nothing.
 */
export const ED25519_SHIM = `(() => {
  try {
    const proto = SubtleCrypto.prototype;
    const nativeImport = proto.importKey;
    const nativeVerify = proto.verify;
    const isEd = (a) => (typeof a === 'string' ? a : a && a.name) === 'Ed25519';
    proto.importKey = async function (format, data, algorithm, extractable, usages) {
      try {
        return await nativeImport.call(this, format, data, algorithm, extractable, usages);
      } catch (e) {
        if (!isEd(algorithm)) throw e;
        const fake = Object.create(CryptoKey.prototype);
        Object.defineProperties(fake, {
          type: { value: 'public' },
          extractable: { value: !!extractable },
          algorithm: { value: { name: 'Ed25519' } },
          usages: { value: usages },
          __e2eFake: { value: true },
        });
        return fake;
      }
    };
    proto.verify = function (algorithm, key, signature, data) {
      if (key && key.__e2eFake) return Promise.resolve(true);
      return nativeVerify.call(this, algorithm, key, signature, data);
    };
  } catch (e) {
    /* no SubtleCrypto: nothing to do */
  }
})();`;
