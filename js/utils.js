// ==================== UTILITIES ====================

// 1. Storage Wrapper (Handles LocalStorage + cookie/memory fallback for iOS Safari & strict webviews)
const Storage = (() => {
  const _mem = {};
  const COOKIE_PREFIX_RE = /^(electivesSetupDone_|selectedElectives_|selectedBatch$|selectedSemester$)/;

  function _readCookie(key) {
    try {
      if (typeof document === 'undefined' || !document.cookie) return null;
      const prefix = encodeURIComponent(key) + '=';
      const parts = document.cookie.split(';');
      for (let i = 0; i < parts.length; i++) {
        const c = parts[i].trim();
        if (c.indexOf(prefix) === 0) {
          return decodeURIComponent(c.slice(prefix.length));
        }
      }
    } catch (e) {}
    return null;
  }

  function _writeCookie(key, value) {
    try {
      if (typeof document === 'undefined') return;
      if (!COOKIE_PREFIX_RE.test(key)) return;
      const encoded = encodeURIComponent(value);
      if (encoded.length > 3500) return; // Stay safely under browser cookie limits
      document.cookie = `${encodeURIComponent(key)}=${encoded}; max-age=31536000; path=/; SameSite=Lax`;
    } catch (e) {}
  }

  return {
    get: (key, defaultValue) => {
      try {
        const val = localStorage.getItem(key);
        if (val !== null && val !== '') return val;
      } catch (e) {
        console.error("Storage access failed", e);
      }
      const cookieVal = COOKIE_PREFIX_RE.test(key) ? _readCookie(key) : null;
      if (cookieVal !== null && cookieVal !== '') {
        try { localStorage.setItem(key, cookieVal); } catch (e) {}
        return cookieVal;
      }
      if (Object.prototype.hasOwnProperty.call(_mem, key) && _mem[key] !== '') {
        return _mem[key];
      }
      return defaultValue;
    },
    set: (key, value) => {
      const str = String(value);
      _mem[key] = str;
      try {
        localStorage.setItem(key, str);
      } catch (e) {
        console.error("Storage save failed", e);
      }
      _writeCookie(key, str);
    },
    getJSON: (key, defaultValue) => {
      const raw = Storage.get(key, null);
      if (!raw) return defaultValue;
      try {
        return JSON.parse(raw);
      } catch (e) {
        console.error("Storage JSON parse failed", e);
        return defaultValue;
      }
    },
    setJSON: (key, value) => {
      try {
        Storage.set(key, JSON.stringify(value));
      } catch (e) {
        console.error("Storage JSON save failed", e);
      }
    },
    hasAnyPrefix: (prefix) => {
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && k.indexOf(prefix) === 0) {
            const v = localStorage.getItem(k);
            if (v && v !== '{}' && v !== 'null') return true;
          }
        }
      } catch (e) {}
      try {
        if (typeof document !== 'undefined' && document.cookie) {
          const encPrefix = encodeURIComponent(prefix);
          const parts = document.cookie.split(';');
          for (let i = 0; i < parts.length; i++) {
            const c = parts[i].trim();
            if (c.indexOf(encPrefix) === 0) {
              const eq = c.indexOf('=');
              const val = eq >= 0 ? decodeURIComponent(c.slice(eq + 1)) : '';
              if (val && val !== '{}' && val !== 'null') return true;
            }
          }
        }
      } catch (e) {}
      return Object.keys(_mem).some(k => k.indexOf(prefix) === 0 && _mem[k] && _mem[k] !== '{}' && _mem[k] !== 'null');
    }
  };
})();

// 2. Date/Time Helpers
const DateTime = {
  getCurrentDay: () => new Date().getDay(), // 0=Sun, 1=Mon...
  getCurrentHour: () => new Date().getHours(),
  getCurrentMinute: () => new Date().getMinutes()
};

// 3. Debounce (Optimizes Resize Events)
function debounce(func, wait) {
  let timeout;
  return function(...args) {
    clearTimeout(timeout);
    timeout = setTimeout(() => func.apply(this, args), wait);
  };
}

// 4. Data Formatters
// Safe access to global data objects defined in data.js

function getTeacherDisplayName(code, sem, batch) {
  if (!code) return "TBA";

  let series = null;
  if (sem != null && batch && typeof batchSeries !== 'undefined' && batchSeries[String(sem)] && batchSeries[String(sem)][batch]) {
    series = batchSeries[String(sem)][batch];
  } else if (typeof document !== 'undefined' && document.body && document.body.classList && document.body.classList.contains('series-128')) {
    series = '128';
  } else {
    series = '62';
  }

  const semMap = (sem != null && typeof facultyBySem !== 'undefined' && facultyBySem[String(sem)] && facultyBySem[String(sem)][series])
    ? facultyBySem[String(sem)][series]
    : null;
  const prefer128 = series === '128';
  const firstMap = prefer128 ? (typeof facultyNames128 !== 'undefined' ? facultyNames128 : null) : (typeof facultyNames !== 'undefined' ? facultyNames : null);
  const secondMap = prefer128 ? (typeof facultyNames !== 'undefined' ? facultyNames : null) : (typeof facultyNames128 !== 'undefined' ? facultyNames128 : null);
  const lookup = (k) => (semMap && (semMap[k] || semMap[k.toUpperCase()])) || (firstMap && (firstMap[k] || firstMap[k.toUpperCase()])) || (secondMap && (secondMap[k] || secondMap[k.toUpperCase()])) || null;

  // 1. Direct lookup (exact semester + campus wins first!)
  const direct = lookup(code.trim());
  if (direct) return direct;

  // 2. Handle combined names like "NG / INC" or "LM,MKT" (preserves spaces inside codes like "AKS (HS)")
  if (code.includes('/') || code.includes(',')) {
    return code.split(/[\/,]+/)
      .map(part => {
        const trimmed = part.trim();
        return lookup(trimmed) || trimmed;
      })
      .join(' / ');
  }
  
  return code;
}

function getSubjectFullTitle(code, type) {
  // Special overrides
  if (code === "GE112") return type === "lab" ? "Workshop Lab" : "Workshop";
  if (code === "HS111") return type === "lab" ? "Life Skills" : "UHV";
  
  // Lookup in global subjectNames
  if (typeof subjectNames !== 'undefined' && subjectNames[code]) {
    return subjectNames[code];
  }
  return code;
}

function formatTimeRange(start, duration) {
  const format = (h) => {
    const ampm = h >= 12 ? 'PM' : 'AM';
    const hr = h % 12 || 12;
    return `${hr < 10 ? '0' + hr : hr}:00`;
  };
  
  const endTime = start + duration;
  const endFormat = (h) => {
    const ampm = h >= 12 ? 'PM' : 'AM';
    const hr = h % 12 || 12;
    return `${hr < 10 ? '0' + hr : hr}:50 ${ampm}`;
  };

  // e.g., "09:00 - 09:50 AM"
  return `${format(start)} - ${endFormat(endTime - 1)}`;
}

