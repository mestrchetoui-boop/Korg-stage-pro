/**
 * Legacy Android WebView (Chrome 60+) & Safari 11+ Runtime Polyfills.
 * Imported first in src/main.tsx before any UI or library modules execute.
 */

(function applyLegacyBrowserPolyfills() {
  try {
    // 1. globalThis (Chrome < 71, Safari < 12.1)
    if (typeof globalThis === 'undefined') {
      const g =
        typeof window !== 'undefined'
          ? window
          : typeof self !== 'undefined'
          ? self
          : ({} as Record<string, unknown>);
      try {
        Object.defineProperty(g, 'globalThis', {
          value: g,
          writable: true,
          configurable: true,
        });
      } catch {
        (g as Record<string, unknown>).globalThis = g;
      }
    }

    const rootObj: Record<string, any> =
      typeof globalThis !== 'undefined'
        ? (globalThis as Record<string, any>)
        : typeof window !== 'undefined'
        ? (window as Record<string, any>)
        : {};

    // 2. queueMicrotask (Chrome < 71, Safari < 12.1)
    if (typeof rootObj.queueMicrotask !== 'function') {
      rootObj.queueMicrotask = function (cb: () => void) {
        Promise.resolve()
          .then(cb)
          .catch(function (err) {
            setTimeout(function () {
              throw err;
            }, 0);
          });
      };
    }

    // 3. Array.prototype.at (Chrome < 92, Safari < 15.4)
    if (typeof Array.prototype.at !== 'function') {
      Object.defineProperty(Array.prototype, 'at', {
        value: function (n: number) {
          const len = this.length >>> 0;
          let k = Math.trunc(Number(n)) || 0;
          if (k < 0) k += len;
          if (k < 0 || k >= len) return undefined;
          return this[k];
        },
        writable: true,
        configurable: true,
      });
    }

    // TypedArray.prototype.at (Chrome < 92)
    const typedProtos = [
      typeof Int8Array !== 'undefined' ? Int8Array.prototype : null,
      typeof Uint8Array !== 'undefined' ? Uint8Array.prototype : null,
      typeof Uint8ClampedArray !== 'undefined' ? Uint8ClampedArray.prototype : null,
      typeof Int16Array !== 'undefined' ? Int16Array.prototype : null,
      typeof Uint16Array !== 'undefined' ? Uint16Array.prototype : null,
      typeof Int32Array !== 'undefined' ? Int32Array.prototype : null,
      typeof Uint32Array !== 'undefined' ? Uint32Array.prototype : null,
      typeof Float32Array !== 'undefined' ? Float32Array.prototype : null,
      typeof Float64Array !== 'undefined' ? Float64Array.prototype : null,
    ];
    for (let i = 0; i < typedProtos.length; i++) {
      const proto = typedProtos[i];
      if (proto && typeof (proto as any).at !== 'function') {
        try {
          Object.defineProperty(proto, 'at', {
            value: function (n: number) {
              const len = this.length >>> 0;
              let k = Math.trunc(Number(n)) || 0;
              if (k < 0) k += len;
              if (k < 0 || k >= len) return undefined;
              return this[k];
            },
            writable: true,
            configurable: true,
          });
        } catch {}
      }
    }

    // 4. String.prototype.replaceAll (Chrome < 85, Safari < 13.1)
    if (typeof String.prototype.replaceAll !== 'function') {
      Object.defineProperty(String.prototype, 'replaceAll', {
        value: function (search: string | RegExp, replacement: any) {
          const str = String(this);
          if (search instanceof RegExp) {
            if (!search.global) {
              throw new TypeError('String.prototype.replaceAll called with a non-global RegExp');
            }
            return str.replace(search, replacement);
          }
          const searchStr = String(search);
          if (searchStr === '') {
            if (typeof replacement === 'function') {
              let out = replacement('', 0, str);
              for (let i = 0; i < str.length; i++) {
                out += str[i] + replacement('', i + 1, str);
              }
              return out;
            }
            return str.split('').join(String(replacement));
          }
          if (typeof replacement === 'function') {
            const escaped = searchStr.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            return str.replace(new RegExp(escaped, 'g'), replacement);
          }
          return str.split(searchStr).join(String(replacement));
        },
        writable: true,
        configurable: true,
      });
    }

    // 5. Object.hasOwn (Chrome < 93, Safari < 15.4)
    if (typeof (Object as any).hasOwn !== 'function') {
      Object.defineProperty(Object, 'hasOwn', {
        value: function (obj: object, prop: PropertyKey) {
          if (obj === null || obj === undefined) {
            throw new TypeError('Cannot convert undefined or null to object');
          }
          return Object.prototype.hasOwnProperty.call(Object(obj), prop);
        },
        writable: true,
        configurable: true,
      });
    }

    // 6. Object.fromEntries (Chrome < 73, Safari < 12.1)
    if (typeof Object.fromEntries !== 'function') {
      Object.defineProperty(Object, 'fromEntries', {
        value: function (iterable: Iterable<readonly [PropertyKey, any]>) {
          const obj: Record<string, any> = {};
          const arr = Array.from(iterable || []);
          for (let i = 0; i < arr.length; i++) {
            const pair = arr[i];
            if (pair && pair.length >= 2) {
              obj[pair[0] as any] = pair[1];
            }
          }
          return obj;
        },
        writable: true,
        configurable: true,
      });
    }

    // 7. Array.prototype.flat & flatMap (Chrome < 69, Safari < 12)
    if (typeof Array.prototype.flat !== 'function') {
      Object.defineProperty(Array.prototype, 'flat', {
        value: function (depth: number = 1) {
          const d = depth === undefined ? 1 : Number(depth);
          const flatten = (arr: any[], lvl: number): any[] => {
            const out: any[] = [];
            for (let i = 0; i < arr.length; i++) {
              if (i in arr) {
                const item = arr[i];
                if (Array.isArray(item) && lvl > 0) {
                  out.push(...flatten(item, lvl - 1));
                } else {
                  out.push(item);
                }
              }
            }
            return out;
          };
          return flatten(Array.prototype.slice.call(this), isNaN(d) ? 0 : d);
        },
        writable: true,
        configurable: true,
      });
    }

    if (typeof Array.prototype.flatMap !== 'function') {
      Object.defineProperty(Array.prototype, 'flatMap', {
        value: function (cb: (val: any, idx: number, arr: any[]) => any, thisArg?: any) {
          return this.map(cb, thisArg).flat(1);
        },
        writable: true,
        configurable: true,
      });
    }

    // 8. Promise.allSettled (Chrome < 76, Safari < 13)
    if (typeof Promise.allSettled !== 'function') {
      Promise.allSettled = function (promises: Iterable<any>) {
        return Promise.all(
          Array.from(promises).map((p) =>
            Promise.resolve(p).then(
              (value) => ({ status: 'fulfilled' as const, value }),
              (reason) => ({ status: 'rejected' as const, reason })
            )
          )
        );
      } as any;
    }

    // 9. structuredClone (Chrome < 98, Safari < 15.4)
    if (typeof rootObj.structuredClone !== 'function') {
      const cloneDeep = (value: any, seen = new WeakMap<object, any>()): any => {
        if (value === null || typeof value !== 'object') return value;
        if (seen.has(value)) return seen.get(value);
        if (value instanceof Date) return new Date(value.getTime());
        if (value instanceof RegExp) return new RegExp(value.source, value.flags);
        if (typeof ArrayBuffer !== 'undefined' && value instanceof ArrayBuffer) {
          return value.slice(0);
        }
        if (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView(value)) {
          const Ctor = value.constructor as any;
          if (typeof Ctor === 'function') {
            try {
              return new Ctor(value);
            } catch {}
          }
        }
        if (value instanceof Map) {
          const out = new Map();
          seen.set(value, out);
          value.forEach((v, k) => out.set(cloneDeep(k, seen), cloneDeep(v, seen)));
          return out;
        }
        if (value instanceof Set) {
          const out = new Set();
          seen.set(value, out);
          value.forEach((v) => out.add(cloneDeep(v, seen)));
          return out;
        }
        if (Array.isArray(value)) {
          const out: any[] = [];
          seen.set(value, out);
          for (let i = 0; i < value.length; i++) {
            out[i] = cloneDeep(value[i], seen);
          }
          return out;
        }
        const out: Record<string, any> = {};
        seen.set(value, out);
        const keys = Object.keys(value);
        for (let i = 0; i < keys.length; i++) {
          const k = keys[i];
          out[k] = cloneDeep(value[k], seen);
        }
        return out;
      };
      rootObj.structuredClone = function (value: any) {
        return cloneDeep(value);
      };
    }

    // 10. crypto.randomUUID (Chrome < 92, Safari < 15.4, insecure HTTP WebViews)
    const generateFallbackUuid = () => {
      const bytes = new Uint8Array(16);
      if (rootObj.crypto && typeof rootObj.crypto.getRandomValues === 'function') {
        try {
          rootObj.crypto.getRandomValues(bytes);
        } catch {
          for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
        }
      } else {
        for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
      }
      bytes[6] = (bytes[6] & 0x0f) | 0x40;
      bytes[8] = (bytes[8] & 0x3f) | 0x80;
      const hex: string[] = [];
      for (let i = 0; i < 16; i++) {
        hex.push((bytes[i] + 0x100).toString(16).slice(1));
      }
      return (
        hex[0] + hex[1] + hex[2] + hex[3] + '-' +
        hex[4] + hex[5] + '-' +
        hex[6] + hex[7] + '-' +
        hex[8] + hex[9] + '-' +
        hex[10] + hex[11] + hex[12] + hex[13] + hex[14] + hex[15]
      );
    };

    try {
      if (!rootObj.crypto) {
        Object.defineProperty(rootObj, 'crypto', {
          value: { randomUUID: generateFallbackUuid },
          configurable: true,
        });
      } else if (typeof rootObj.crypto.randomUUID !== 'function') {
        Object.defineProperty(rootObj.crypto, 'randomUUID', {
          value: generateFallbackUuid,
          writable: true,
          configurable: true,
        });
      }
    } catch {
      try {
        if (rootObj.crypto) {
          rootObj.crypto.randomUUID = generateFallbackUuid;
        }
      } catch {}
    }

    // 11. AbortController fallback (Chrome < 66, Safari < 12.1)
    if (typeof rootObj.AbortController === 'undefined') {
      class FallbackAbortSignal {
        public aborted = false;
        public reason: unknown = undefined;
        public onabort: (() => void) | null = null;
        private listeners: Array<() => void> = [];
        public addEventListener(_type: string, cb: () => void) {
          if (typeof cb === 'function') this.listeners.push(cb);
        }
        public removeEventListener(_type: string, cb: () => void) {
          this.listeners = this.listeners.filter((fn) => fn !== cb);
        }
        public _trigger(reason?: unknown) {
          if (this.aborted) return;
          this.aborted = true;
          this.reason = reason;
          try { this.onabort?.(); } catch {}
          for (let i = 0; i < this.listeners.length; i++) {
            try { this.listeners[i](); } catch {}
          }
        }
      }
      rootObj.AbortController = class FallbackAbortController {
        public signal = new FallbackAbortSignal();
        public abort(reason?: unknown) {
          this.signal._trigger(reason);
        }
      };
    }

    // 12. Safe ResizeObserver & IntersectionObserver fallbacks for Chrome < 64 / Safari < 13.1
    if (typeof rootObj.ResizeObserver === 'undefined') {
      rootObj.ResizeObserver = class SafeResizeObserverFallback {
        public observe() {}
        public unobserve() {}
        public disconnect() {}
      };
    }
    if (typeof rootObj.IntersectionObserver === 'undefined') {
      rootObj.IntersectionObserver = class SafeIntersectionObserverFallback {
        public root = null;
        public rootMargin = '0px';
        public thresholds = [0];
        public observe() {}
        public unobserve() {}
        public disconnect() {}
        public takeRecords() { return []; }
      };
    }
  } catch {
    // Never allow polyfill initialization to block app boot
  }
})();
