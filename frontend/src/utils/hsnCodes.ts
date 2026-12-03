export type HsnEntry = {
  code: string;
  description: string;
  gstRate: number;
};

export const COMMON_HSN_CODES: HsnEntry[] = [
  { code: '8471', description: 'Laptops, desktops & automatic data processing machines', gstRate: 18 },
  { code: '8517', description: 'Mobile phones, smartphones, routers & telecom gear', gstRate: 18 },
  { code: '8443', description: 'Printers, scanners, copiers & cartridges', gstRate: 18 },
  { code: '8528', description: 'Monitors, projectors & display units', gstRate: 18 },
  { code: '8544', description: 'Cables, USB cords, HDMI & insulated wires', gstRate: 18 },
  { code: '8504', description: 'Chargers, power adapters, UPS & transformers', gstRate: 18 },
  { code: '8507', description: 'Batteries & power banks (lithium-ion / lead-acid)', gstRate: 18 },
  { code: '8473', description: 'Computer parts, RAM, SSD, motherboard & accessories', gstRate: 18 },
  { code: '8518', description: 'Headphones, speakers, microphones & audio gear', gstRate: 18 },
  { code: '8523', description: 'Pen drives, memory cards & storage media', gstRate: 18 },
  { code: '9987', description: 'SAC: Repair, maintenance & installation services', gstRate: 18 },
  { code: '9983', description: 'SAC: IT, software, web & technical services', gstRate: 18 },
  { code: '9982', description: 'SAC: Accounting, legal & consulting services', gstRate: 18 },
  { code: '4820', description: 'Registers, notebooks, diaries & paper stationery', gstRate: 12 },
  { code: '9403', description: 'Office & home furniture', gstRate: 18 },
  { code: '6203', description: 'Readymade garments & apparel', gstRate: 12 },
  { code: '3004', description: 'Medicines & pharmaceutical products', gstRate: 12 },
  { code: '3926', description: 'Plastic cases, covers & moulded articles', gstRate: 18 },
];

export function searchHsnCodes(query: string): HsnEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return COMMON_HSN_CODES.slice(0, 6);
  return COMMON_HSN_CODES.filter(
    (item) => item.code.includes(q) || item.description.toLowerCase().includes(q),
  ).slice(0, 8);
}
