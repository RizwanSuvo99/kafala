export const todayISO = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
export const daysUntil = (iso) => Math.round((Date.parse(iso) - Date.parse(todayISO())) / 86400000);
export const iqamaStatus = (w) => {
  const d = daysUntil(w.iqamaExpiry);
  return d < 0 ? 'Expired' : d <= 90 ? 'Expiring soon' : 'Valid';
};
