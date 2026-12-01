export const formatName = (filename) =>
  String(filename || '').replace(/\.[a-zA-Z0-9]+$/, '').replace(/_/g, ' ');

export const secToClock = (totalSec) => {
  const t = Math.max(0, Math.round(totalSec || 0));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  return [h, m, s].map((v) => String(v).padStart(2, '0')).join(':');
};

export const clockToSec = (clock) => {
  const parts = String(clock).split(':').map((v) => parseInt(v, 10) || 0);
  while (parts.length < 3) parts.unshift(0);
  return parts[0] * 3600 + parts[1] * 60 + parts[2];
};
