export const todayISO = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
export const daysUntil = (iso) => Math.round((Date.parse(iso) - Date.parse(todayISO())) / 86400000);
export const iqamaStatus = (w) => {
  const d = daysUntil(w.iqamaExpiry);
  return d < 0 ? 'Expired' : d <= 90 ? 'Expiring soon' : 'Valid';
};

/**
 * Today in Asia/Riyadh as 'YYYY-MM-DD' (the server's "future date" rule), whatever the browser's time zone.
 * Built from Intl parts, never by parsing a date string back through `new Date()`.
 */
export const todayRiyadh = (now = new Date()) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(now).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
};

/** An ISO instant as the browser's local date and time, with Latin digits in Arabic too (as on the Activity card). */
export const formatDateTime = (iso, lang) =>
  new Date(iso).toLocaleString(lang === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' });
