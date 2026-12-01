// HTTP Range başlığı ayrıştırma (önizleme akışı için). Ayrı modül: birim testli.
//
// Desteklenen: "bytes=0-99", "bytes=100-" (sona kadar), "bytes=-500" (son 500 bayt).
// Çoklu aralık ("bytes=0-1,5-9") ve tanınmayan biçimler { full: true } döner; çağıran
// tüm dosyayı 200 ile gönderir (RFC 9110'a uygun).

/**
 * @param {string|undefined} header  Range başlığı
 * @param {number} size              dosya boyutu (bayt)
 * @returns {{full: true} | {unsatisfiable: true} | {start: number, end: number}}
 */
function parseRange(header, size) {
  const m = header ? /^bytes=(\d*)-(\d*)$/.exec(String(header).trim()) : null;
  if (!m || (!m[1] && !m[2])) return { full: true };
  let start;
  let end;
  if (!m[1]) {
    // Sonek aralık: son N bayt
    const n = parseInt(m[2], 10);
    if (n === 0) return { unsatisfiable: true };
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = parseInt(m[1], 10);
    end = m[2] ? Math.min(parseInt(m[2], 10), size - 1) : size - 1;
  }
  if (size === 0 || start >= size || start > end) return { unsatisfiable: true };
  return { start, end };
}

module.exports = { parseRange };
